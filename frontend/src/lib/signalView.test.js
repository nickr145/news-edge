import { describe, expect, it, vi } from 'vitest'
import cases from '../../../data/signal_cases.json'
import { predict } from './local/analytics'
import { SIGNAL_CONSTANTS as K, signalRule } from './local/signal'
import { copy } from './copy'
import { cut2 } from './format'
import { explainKind, signalView } from './signalView'

// A prediction built the way the route builds it, from a fixture's inputs.
const prediction = (c, over = {}) => ({
  ...predict({
    ticker: 'AAPL', horizonDays: c.input.horizon_days, signal: c.input.signal, events: c.input.events, closes: c.input.closes, lastBarDay: '2026-02-09',
    ewma1d: 0, ewma7d: 0, sentimentVolatility: 0, articleVolume24h: 0, price: { rsi_14: c.input.rsi, momentum_5d: 0, bb_position: 0.5, volume_ratio: 1 }
  }),
  horizonDays: c.input.horizon_days,
  ...over
})
// What the rule itself says for the same inputs, called separately.
const rule = (c) => signalRule({ horizonDays: c.input.horizon_days, signal: c.input.signal, events: c.input.events, closes: c.input.closes, rsi: c.input.rsi })
const byName = (name) => cases.cases.find((c) => c.name === name)
const c = byName

const KIND = {
  price_only_calm_ticker_rises: 'one_input', price_only_volatile_ticker_stays_stable: 'one_input', horizon_1_day: 'one_input',
  horizon_5_day: 'one_input', horizon_14_day: 'one_input', overbought_note_only: 'one_input',
  news_and_price_agree: 'raised', news_and_price_conflict: 'verdict_changed', conflict_that_still_ends_in_a_verdict: 'opposite',
  high_evidence_news_flat_price: 'verdict_changed', thin_coverage_cannot_saturate: 'raised', typical_vader_positive_is_neutral: 'quiet',
  thin_neutral_news_changes_nothing: 'quiet', all_neutral_news_flat_price: 'quiet', all_neutral_news_rising_price: 'quiet',
  weaker_agreeing_news_cannot_lower_a_price_call: 'raised', weaker_agreeing_news_lets_the_price_vote_past_the_cap: 'raised',
  flat_price_news_vote_0_53_does_not_call: 'raised', flat_price_news_vote_0_70_calls: 'verdict_changed',
  all_neutral_news_no_price: 'one_input', news_only_is_capped: 'one_input', strongly_negative_news_only_is_capped: 'one_input',
  bearish_news_only: 'one_input', thin_news_only: 'one_input', not_enough_data: 'no_data'
}

describe('signalView shows the rule\'s numbers, for every fixture', () => {
  for (const c of cases.cases) {
    it(c.name, () => {
      const out = rule(c)
      const v = signalView(prediction(c))

      // the numbers on screen are the rule's own outputs
      expect(v.strength).toBe(out.strength)
      expect(v.meterScale).toBe(out.strength)
      expect(v.priceOnlyStrength).toBe(out.price_only_strength)
      expect(v.news.vote).toBe(out.votes.sentiment)
      expect(v.price.vote).toBe(out.votes.price)
      expect(v.call).toBe(out.recommendation)
      expect(v.word).toBe(copy.verdict[out.recommendation])
      expect(v.agreement).toBe(out.agreement)
      expect(v.explainKind).toBe(KIND[c.name])

      // both inputs are always on the card, whether or not the input exists
      expect(v.news.text, 'news row').toBeTruthy()
      expect(v.price.text, 'price row').toBeTruthy()
      expect(v.news.state === 'none').toBe(out.votes.sentiment === null)
      expect(v.price.state === 'none').toBe(out.votes.price === null)

      // the text carries the rule's numbers
      if (out.votes.sentiment !== null) {
        expect(v.news.text).toContain(Math.abs(c.input.signal).toFixed(3))
        expect(v.news.text).toContain(String(c.input.events))
      }
      if (out.votes.price !== null) {
        expect(v.price.text).toContain(`${out.price_lookback_bars}-day`)
        expect(v.price.text).toContain(Math.abs(out.price_return * 100).toFixed(1))
        expect(v.price.text).toContain((out.price_typical_move * 100).toFixed(1))
      }
      if (v.explainKind === 'quiet') expect(v.explanation).toBeNull()
      if (['raised', 'opposite', 'diluted', 'weaker', 'verdict_changed'].includes(v.explainKind)) {
        expect(v.explanation).toContain(cut2(out.price_only_strength)) // cut off at two decimals, not rounded
        expect(v.explanation).toContain(cut2(out.strength))
      }
      if (v.explainKind === 'one_input') expect(v.explanation).toContain('0.60')
    })
  }
})

describe('signalView', () => {
  it('shows both rows before the first result and while one is calculating', () => {
    for (const predicting of [false, true]) {
      const v = signalView(null, { predicting })
      expect(v.empty).toBe(true)
      expect(v.news.text).toBeTruthy()
      expect(v.price.text).toBeTruthy()
      expect(v.predicting).toBe(predicting)
      expect(v.explanation).toBeNull()
    }
  })

  it('explains a drop after news arrives with both numbers: price alone, and with news', () => {
    const v = signalView(prediction(byName('conflict_that_still_ends_in_a_verdict')))
    expect(v.priceOnlyStrength).toBe(0.6)
    expect(v.strength).toBeLessThan(v.priceOnlyStrength)
    expect(v.explainKind).toBe('opposite')
    expect(v.explanation).toContain('0.60')
    expect(v.explanation).toContain('0.53') // 0.539, cut off at two decimals
  })

  it('does not explain anything when news changed nothing', () => {
    expect(signalView(prediction(byName('typical_vader_positive_is_neutral'))).explanation).toBeNull()
  })

  it('labels a zero vote as quiet news, not missing news', () => {
    expect(signalView(prediction(byName('all_neutral_news_flat_price'))).news.state).toBe('quiet')
    expect(signalView(prediction(byName('price_only_calm_ticker_rises'))).news.state).toBe('none')
  })

  it('reads the horizon the call was asked for, not the dropdown\'s current value', () => {
    expect(signalView({ ...prediction(byName('news_and_price_agree')), horizonDays: 14 }).horizon).toBe(14)
    expect(signalView({ ...prediction(byName('news_and_price_agree')), horizonDays: undefined }).horizon).toBe(5)
  })

  it('maps the verdict to the meter tone', () => {
    expect(signalView(prediction(byName('news_and_price_agree'))).tone).toBe('rise')
    expect(signalView(prediction(byName('conflict_that_still_ends_in_a_verdict'))).tone).toBe('fall')
    expect(signalView(prediction(byName('not_enough_data'))).tone).toBe('stable')
  })

  it('shows the same-direction note only when news and price agree', () => {
    expect(signalView(prediction(byName('news_and_price_agree'))).agreementNote).toBe(copy.agreementNote)
    expect(signalView(prediction(byName('news_and_price_conflict'))).agreementNote).toBe('')
  })

  it('classifies a result with no price-only strength as no price vote', () => {
    expect(explainKind({ votes: { sentiment: 0.5, price: null }, strength: 0.4, agreement: 'one_input' })).toBe('one_input')
    expect(explainKind(null)).toBe('empty')
  })

  it('the strength line shows the cut-off strength for a lean and nothing but the setting for no clear lean', () => {
    for (const c of cases.cases) {
      const v = signalView(prediction(c)), out = rule(c)
      if (out.recommendation === 'STABLE') expect(v.strengthText, c.name).toBe(`(${c.input.horizon_days}-day setting)`)
      else expect(v.strengthText, c.name).toBe(`${copy.strengthWord[out.strength_label]} · ${cut2(out.strength)} (${c.input.horizon_days}-day setting)`)
      expect(v.strengthText, c.name).not.toMatch(/^[ ·]|[ ·]$|· \(/)
    }
  })

  it('RSI never feeds the rule: any RSI gives the same call, strength, votes and agreement, and only the note changes', () => {
    for (const c of cases.cases) {
      const args = { horizonDays: c.input.horizon_days, signal: c.input.signal, events: c.input.events, closes: c.input.closes }
      const base = signalRule({ ...args, rsi: 50 })
      for (const rsi of [0, 10, 29.9, 30, 50, 70, 70.1, 90, 100]) {
        const out = signalRule({ ...args, rsi })
        const { rsi_note, ...rest } = out, { rsi_note: _n, ...baseRest } = base
        expect(rest, `${c.name} rsi ${rsi}`).toEqual(baseRest)
        expect(rsi_note, `${c.name} rsi ${rsi}`).toBe(rsi > K.RSI_HIGH ? 'overbought' : rsi < K.RSI_LOW ? 'oversold' : null)
      }
    }
  })

  it('shows the RSI note only when there is one', () => {
    expect(signalView(prediction(byName('overbought_note_only'))).rsiText).toBe(copy.rsi.overbought)
    expect(signalView(prediction(byName('news_and_price_agree'))).rsiText).toBeNull()
  })
})

describe('signalView: details the fixtures do not reach', () => {
  const both = (over = {}) => ({ recommendation: 'RISE', strength: 0.3, strength_label: 'weak', agreement: 'same', votes: { sentiment: 0.5, price: 0.8 }, price_only_strength: 0.3, price_only_call: 'RISE', sentiment_score: 0.2, events: 10, sentiment_weight: 0.77, horizon_days: 5, price_lookback_bars: 10, price_return: 0.02, price_typical_move: 0.03, rsi_note: null, ...over })

  it('news and price agreeing without changing the strength is reported as same direction', () => {
    expect(explainKind(both())).toBe('same_direction')
    expect(explainKind(both({ agreement: 'neutral' }))).toBe('quiet')
  })

  it('reads the price-only strength the rule supplied, and does not work it out again', () => {
    // a price vote of 0.8 would give 0.60 if this view recomputed it; the rule said 0.3, so nothing changed
    expect(explainKind(both({ strength: 0.3, price_only_strength: 0.3 }))).toBe('same_direction')
    expect(explainKind(both({ agreement: 'opposite', strength: 0.3, price_only_strength: 0.6 }))).toBe('opposite')
  })

  it('a small non-zero news vote is active, not quiet; only an exact zero is quiet', () => {
    const small = { ...c('typical_vader_positive_is_neutral'), input: { ...c('typical_vader_positive_is_neutral').input, signal: 0.1 } } // vote (0.1 - 0.09) / 0.2 = 0.05
    const v = signalView(prediction(small))
    expect(v.news.vote).toBeCloseTo(0.05, 3)
    expect(v.news.state).toBe('active')
    expect(signalView(prediction(c('typical_vader_positive_is_neutral'))).news.state).toBe('quiet')
  })

  it('hands the explanation the rule\'s two numbers, the right way round', () => {
    for (const name of ['conflict_that_still_ends_in_a_verdict', 'news_and_price_conflict', 'news_and_price_agree']) {
      const out = rule(c(name))
      const kind = signalView(prediction(c(name))).explainKind
      const spy = vi.spyOn(copy.explain, kind).mockImplementation((args) => `${JSON.stringify(args)}`)
      try {
        const args = JSON.parse(signalView(prediction(c(name))).explanation)
        expect(args.priceOnly, name).toBe(out.price_only_strength)
        expect(args.strength, name).toBe(out.strength)
      } finally { spy.mockRestore() }
    }
  })

  it('shows the same-direction note only for a same-direction result, whatever the note says', () => {
    const saved = copy.agreementNote
    copy.agreementNote = 'NOTE'
    try {
      expect(signalView(prediction(c('news_and_price_agree'))).agreementNote).toBe('NOTE')
      expect(signalView(prediction(c('news_and_price_conflict'))).agreementNote).toBe('')
      expect(signalView(prediction(c('price_only_calm_ticker_rises'))).agreementNote).toBe('')
    } finally { copy.agreementNote = saved }
  })
})

describe('explainKind: derived from the rule with and without the news, comparing verdict and strength', () => {
  // KO on a 5-day horizon: price alone says Fall at 0.465 (price vote -0.465); a 10-bar slide in a ticker with a 1% daily swing.
  const closes = (() => { const c = Array.from({ length: 60 }, (_, i) => 100 * (1 + 0.01 * (i % 2 ? 1 : -1))); for (let i = 0; i < 10; i++) c.push(c[c.length - 1] * (1 - 0.0055915)); return c })()
  const ko = (signal, events) => {
    const input = { horizon_days: 5, signal, events, closes, rsi: 50 }
    return prediction({ input })
  }

  it('KO live (signal 0.078, 51 events): the news vote is 0, so the call is the price call and the news changed nothing', () => {
    const p = ko(0.078, 51)
    expect(p.votes).toEqual({ sentiment: 0, price: -0.465 })
    expect([p.price_only_call, p.price_only_strength]).toEqual(['FALL', 0.465])
    expect([p.recommendation, p.strength]).toEqual(['FALL', 0.465]) // the rule used to turn this into Stable 0.24
    const v = signalView(p)
    expect(v.news.state).toBe('quiet')
    expect(v.explainKind).toBe('quiet')
    expect(v.explanation).toBeNull()
  })

  it('KO at signal 0.097 (vote +0.04, 27 events): the news row is active, and the call is still Fall, a hair weaker', () => {
    const p = ko(0.097, 27)
    expect(p.votes.sentiment).toBeCloseTo(0.035, 3)
    const v = signalView(p)
    expect(v.news.state).toBe('active')
    expect([p.recommendation, p.price_only_call]).toEqual(['FALL', 'FALL'])
    expect(p.strength).toBeLessThan(0.465)
    expect(p.strength).toBeGreaterThan(0.44)
    expect(v.explainKind).toBe('quiet') // 0.45 against 0.47: inside the 0.02 tolerance
  })

  it('a verdict the news really changes is still reported as changed: a flat price and news strong enough to call alone', () => {
    const flat = byName('flat_price_news_vote_0_70_calls')
    const v = signalView(prediction(flat))
    expect([v.call, signalRule({ horizonDays: 5, signal: 0, events: 0, closes: flat.input.closes, rsi: 50 }).recommendation]).toEqual(['RISE', 'STABLE'])
    expect(v.explainKind).toBe('verdict_changed')
    expect(v.explanation).toContain(`${copy.verdict.STABLE} (strength 0.00)`)
    expect(v.explanation).toContain(`${copy.verdict.RISE} (strength 0.27)`)
  })

  it('quiet means the same verdict and the same strength with and without the news', () => {
    const base = { recommendation: 'FALL', price_only_call: 'FALL', strength: 0.47, price_only_strength: 0.47, agreement: 'neutral', votes: { sentiment: 0, price: -0.47 } }
    expect(explainKind(base)).toBe('quiet')
    expect(explainKind({ ...base, strength: 0.46 })).toBe('quiet') // within the 0.02 tolerance
    expect(explainKind({ ...base, strength: 0.02, price_only_strength: 0 })).toBe('quiet') // exactly the tolerance still counts as the same
    expect(explainKind({ ...base, strength: 0, price_only_strength: 0.021 })).toBe('diluted') // and one thousandth over does not
    expect(explainKind({ ...base, strength: 0.021, price_only_strength: 0 })).toBe('raised')
    expect(explainKind({ ...base, strength: 0.40 })).toBe('diluted') // same verdict, news pulled the strength down
    expect(explainKind({ ...base, price_only_call: 'STABLE' })).toBe('verdict_changed') // same strength, different verdict
    expect(explainKind({ ...base, agreement: 'same', votes: { sentiment: -0.5, price: -0.47 } })).toBe('same_direction')
  })

  it('a gap of exactly 0.020 is the same on both sides of the float noise, and the tolerance is the shared constant', () => {
    const base = { recommendation: 'FALL', price_only_call: 'FALL', agreement: 'neutral', votes: { sentiment: 0, price: -0.5 } }
    // in doubles, 0.49 - 0.47 is 0.02000000000000002 (above 0.02) and 0.12 - 0.10 is 0.01999999999999999 (below it)
    expect(0.49 - 0.47).toBeGreaterThan(0.02)
    expect(0.12 - 0.10).toBeLessThan(0.02)
    for (const [strength, priceOnly] of [[0.47, 0.49], [0.49, 0.47], [0.10, 0.12], [0.12, 0.10], [0.02, 0], [0, 0.02]]) {
      expect(explainKind({ ...base, strength, price_only_strength: priceOnly }), `${strength} vs ${priceOnly}`).toBe('quiet')
    }
    expect(K.EXPLAIN_SAME).toBe(0.02)
  })

  it('a changed verdict is reported as changed whatever the strengths and the agreement', () => {
    for (const agreement of ['same', 'opposite', 'neutral']) {
      expect(explainKind({ recommendation: 'STABLE', price_only_call: 'RISE', strength: 0.3, price_only_strength: 0.3, agreement, votes: { sentiment: 0.2, price: 0.5 } }), agreement).toBe('verdict_changed')
    }
  })

  it('for every fixture with both inputs, verdict_changed exactly when the rule\'s two verdicts differ', () => {
    for (const c of cases.cases) {
      const p = prediction(c)
      if (p.votes.sentiment == null || p.votes.price == null) continue
      expect(signalView(p).explainKind === 'verdict_changed', c.name).toBe(p.price_only_call !== p.recommendation)
    }
  })
})

describe('the weaker-agreeing state and the dilution state', () => {
  const h5 = byName('horizon_5_day') // price vote +0.636
  const run = (signal, events) => signalView(prediction({ ...h5, input: { ...h5.input, signal, events } }))

  it('agreeing news that is weaker than the price vote is labelled "weaker", shown as agreeing, and never lowers the call', () => {
    const v = run(0.16, 20)
    expect(v.agreement).toBe('weaker')
    expect(v.agreementText).toBe(copy.agreement.weaker)
    expect(v.strength).toBeGreaterThanOrEqual(v.priceOnlyStrength)
    expect(['raised', 'same_direction', 'quiet']).toContain(v.explainKind)
  })

  it('the same-direction note is shown for "same" and "weaker", and not for opposing or neutral news', () => {
    const saved = copy.agreementNote
    copy.agreementNote = 'NOTE'
    try {
      expect(run(0.16, 20).agreementNote).toBe('NOTE')                 // weaker
      expect(run(0.40, 20).agreementNote).toBe('NOTE')                 // same (news vote 1 > price vote 0.64)
      expect(run(-0.20, 20).agreementNote).toBe('')                    // opposite
      expect(run(0.05, 20).agreementNote).toBe('')                     // neutral
    } finally { copy.agreementNote = saved }
  })

  it('the explanation kind "weaker" no longer exists: no fixture, sweep point or grid point reaches it', () => {
    expect(copy.explain.weaker).toBeUndefined()
    const seen = new Set()
    const take = (p) => seen.add(explainKind(p))
    for (const c of cases.cases) take(prediction(c))
    for (const s of cases.sweeps) {
      const base = byName(s.base_case)
      for (const v of s.values) take(prediction({ ...base, input: { ...base.input, ...s.fixed, [s.vary]: v } }))
    }
    for (const c of cases.cases) for (const events of [1, 3, 10, 40, 200]) for (let sg = -0.4; sg <= 0.6; sg += 0.02) take(prediction({ ...c, input: { ...c.input, signal: sg, events } }))
    expect(seen.has('weaker')).toBe(false)
    expect([...seen].every((k) => typeof copy.explain[k] === 'function')).toBe(true) // every kind that can occur has copy
  })

  it('"raised" needs a news vote at or above the floor: sub-floor news never adds to a call, over event counts 0 to 200', () => {
    const counts = [...Array.from({ length: 21 }, (_, i) => i), 25, 30, 40, 50, 75, 100, 150, 200]
    const signals = []
    for (let sg = -0.4; sg <= 0.6 + 1e-9; sg += 0.02) signals.push(sg)
    for (let sg = -0.1; sg <= 0.2 + 1e-9; sg += 0.005) signals.push(sg) // finer around the dead zone and the floor
    let raised = 0, subFloor = 0
    for (const c of cases.cases) {
      for (const events of counts) {
        for (const signal of signals) {
          const p = prediction({ ...c, input: { ...c.input, signal, events } })
          const vote = p.votes.sentiment
          if (vote != null && Math.abs(vote) < K.VOTE_FLOOR) subFloor++
          if (explainKind(p) !== 'raised') continue
          raised++
          expect(Math.abs(vote), `${c.name} events ${events} signal ${signal.toFixed(3)}`).toBeGreaterThanOrEqual(K.VOTE_FLOOR)
        }
      }
    }
    expect(raised).toBeGreaterThan(200)     // the property was exercised
    expect(subFloor).toBeGreaterThan(5000)  // and so were the sub-floor votes it rules out
  })

  it('"diluted" is still reachable: tiny opposing news (below the vote floor) takes a little off a price call', () => {
    const v = run(-0.0198, 1000) // news vote -0.099, price vote +0.636
    expect(v.agreement).toBe('neutral')
    expect(v.strength).toBeLessThan(v.priceOnlyStrength)
    expect(v.explainKind).toBe('diluted')
  })
})


describe('the direction row for a neutral label says which vote is small, and never claims the news is ignored', () => {
  const h5 = byName('horizon_5_day')                // price vote +0.636
  const flat = byName('high_evidence_news_flat_price') // price vote 0
  const text = (base, signal, events) => signalView(prediction({ ...base, input: { ...base.input, signal, events } }))

  it('news small: "News is within its typical range"', () => {
    const v = text(h5, 0.05, 20) // news vote 0, price vote +0.636
    expect(v.agreement).toBe('neutral')
    expect(v.agreementText).toBe('News is within its typical range')
  })

  it('price small: the price move is within its typical range, while the news has a real vote', () => {
    const v = text(flat, 0.45, 20) // news vote +1, price vote 0
    expect(v.agreement).toBe('neutral')
    expect(v.agreementText).toBe('Price move is within its typical range')
  })

  it('both small: says so for both', () => {
    const v = text(flat, 0.05, 20) // news vote 0, price vote 0
    expect(v.agreement).toBe('neutral')
    expect(v.agreementText).toBe('News and price are both within their typical range')
  })

  it('picks the wording from the votes against the floor, not from the label alone', () => {
    const below = text(h5, -0.0199, 20)  // news vote -0.0995, under the floor
    expect(below.agreementText).toBe(copy.agreement.neutral.news)
    expect(text(flat, 0.0901, 20).agreementText).toBe(copy.agreement.neutral.both) // vote 0.005 and a flat price
  })

  it('no wording says the news is ignored or that there is one input; the other labels keep their words', () => {
    expect(Object.keys(copy.agreement.neutral).sort()).toEqual(['both', 'news', 'price'])
    for (const t of Object.values(copy.agreement.neutral)) {
      expect(t).not.toMatch(/ignor|one input|no news|disregard/i)
    }
    expect(copy.agreement).toEqual({
      same: 'Same direction', weaker: 'Same direction, news weaker', opposite: 'Opposite directions', one_input: 'One input', none: 'No inputs',
      neutral: { news: 'News is within its typical range', price: 'Price move is within its typical range', both: 'News and price are both within their typical range' }
    })
    expect(text(h5, 0.16, 20).agreementText).toBe('Same direction, news weaker')
    expect(text(h5, 0.45, 20).agreementText).toBe('Same direction')
    expect(text(h5, -0.2, 20).agreementText).toBe('Opposite directions')
    expect(text(byName('horizon_5_day'), 0, 0).agreementText).toBe('One input')
  })

  it('every neutral prediction in the fixtures gets one of the three wordings, and one-vote predictions are not neutral', () => {
    const words = new Set(Object.values(copy.agreement.neutral))
    for (const c of cases.cases) {
      const v = signalView(prediction(c))
      if (v.agreement === 'neutral') expect(words.has(v.agreementText), c.name).toBe(true)
      else expect(words.has(v.agreementText), c.name).toBe(false)
    }
  })
})

describe('opposing news under the vote floor that changes the call: the verdict change wins over the neutral direction wording', () => {
  const h5 = byName('horizon_5_day')
  const closes = h5.input.closes.slice()
  closes[closes.length - 1] = 91.75 // price vote +0.271: price alone is a weak Rise
  const v = signalView(prediction({ ...h5, input: { ...h5.input, closes, signal: -0.0198, events: 1000 } })) // news vote -0.099

  it('Rise 0.27 becomes Stable 0.23 (0.238 cut off): the direction row says opposite, and the explanation says it changed the call', () => {
    expect(v.news.vote).toBe(-0.099)
    expect(v.priceOnlyStrength).toBe(0.271)
    expect([v.word, v.strengthLabel, v.strengthText]).toEqual(['No clear lean', 'none', '(5-day setting)'])
    expect(v.agreement).toBe('neutral')
    expect(v.explainKind).toBe('verdict_changed')
    expect(v.explanation).toBe('News changed the call. Price alone would give Leans up (strength 0.27); with news it is No clear lean (strength 0.23).')
    // A verdict change wins over the neutral wording: the row must not call the news typical while the line under it says
    // the news changed the call, so when the news vote is the small one the direction row reads "Opposite directions".
    expect(v.agreementText).toBe(copy.agreement.opposite)
  })
})

describe('the verdict change wins over the neutral wording only when the small vote is the news', () => {
  const flat = byName('flat_price_news_vote_0_70_calls') // price vote 0, news vote +0.70: news calls a flat price
  const h5 = byName('horizon_5_day')

  it('a flat price with a large news vote keeps "Price move is within its typical range"', () => {
    const v = signalView(prediction(flat))
    expect(v.explainKind).toBe('verdict_changed')
    expect(v.agreement).toBe('neutral')
    expect(v.agreementText).toBe(copy.agreement.neutral.price)
  })

  it('over a grid of signals, event counts and weak price votes, a sub-floor opposing news vote that changes the call reads "Opposite directions"', () => {
    let changed = 0, kept = 0
    for (const last of [91.75, 91.9, 92.1, 92.3]) { // price votes of about +0.2 to +0.35: weak Rises
      const closes = h5.input.closes.slice(); closes[closes.length - 1] = last
      for (const events of [5, 30, 100, 1000]) {
        for (let signal = -0.3; signal <= 0.5 + 1e-9; signal += 0.0025) {
          const v = signalView(prediction({ ...h5, input: { ...h5.input, closes, signal, events } }))
          if (v.agreement !== 'neutral') continue
          const small = Math.abs(v.news.vote) < K.VOTE_FLOOR
          if (v.explainKind === 'verdict_changed' && small && v.news.vote * v.price.vote < 0) {
            changed++
            expect(v.agreementText, `last ${last} events ${events} signal ${signal.toFixed(4)}`).toBe(copy.agreement.opposite)
          } else if (small) {
            kept++
            expect(v.agreementText, `last ${last} events ${events} signal ${signal.toFixed(4)}`).toBe(Math.abs(v.price.vote) < K.VOTE_FLOOR ? copy.agreement.neutral.both : copy.agreement.neutral.news)
          }
        }
      }
    }
    expect(changed).toBeGreaterThan(0) // both cases occur on the grid
    expect(kept).toBeGreaterThan(0)
  })

  it('a small price vote against a large news vote that changes the call keeps "Price move is within its typical range"', () => {
    let seen = 0
    for (const bump of [0.9995, 0.9990, 0.9985, 0.9975]) { // a slightly lower last close: a small negative price vote
      const closes = flat.input.closes.slice(); closes[closes.length - 1] *= bump
      const v = signalView(prediction({ ...flat, input: { ...flat.input, closes } }))
      if (v.explainKind !== 'verdict_changed' || !(v.news.vote > K.VOTE_FLOOR) || !(v.price.vote < 0) || !(Math.abs(v.price.vote) < K.VOTE_FLOOR)) continue
      seen++
      expect(v.agreement).toBe('neutral')
      expect(v.agreementText, `bump ${bump}`).toBe(copy.agreement.neutral.price)
    }
    expect(seen).toBeGreaterThan(0)
  })

  it('small news that only dilutes (the call stays) keeps the neutral wording', () => {
    const v = signalView(prediction({ ...h5, input: { ...h5.input, signal: -0.0198, events: 1000 } })) // price vote +0.636, news vote -0.099: 0.60 -> 0.5xx, still a call
    expect(v.explainKind).toBe('diluted')
    expect(v.agreementText).toBe(copy.agreement.neutral.news)
  })

  it('if a neutral news vote ever changed the verdict with the same sign as the price vote, it does not claim opposite directions', () => {
    const p = { recommendation: 'STABLE', price_only_call: 'RISE', strength: 0.2, price_only_strength: 0.3, agreement: 'neutral', votes: { sentiment: 0.05, price: 0.3 }, price_return: 0.01, price_typical_move: 0.02, price_lookback_bars: 5, sentiment_score: 0.1, events: 10, sentiment_weight: 0.7 }
    const v = signalView(p)
    expect(v.explainKind).toBe('verdict_changed')
    expect(v.agreementText).toBe(copy.agreement.neutral.news)
  })
})
