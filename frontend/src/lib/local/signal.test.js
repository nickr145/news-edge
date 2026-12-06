import { describe, expect, it } from 'vitest'
import cases from '../../../../data/signal_cases.json'
import { RULE_VERSION, SIGNAL_CONSTANTS, classify, priceVote, sentimentVote, signalRule } from './signal'

const toArgs = (input) => ({ horizonDays: input.horizon_days, signal: input.signal, events: input.events, closes: input.closes, rsi: input.rsi })
const get = (obj, path) => path.split('.').reduce((o, k) => o[k], obj)
const near = (actual, expected, path) => {
  if (expected === null) return expect(actual, path).toBeNull()
  if (typeof expected === 'number') return expect(Math.abs(actual - expected), `${path}: ${actual} vs ${expected}`).toBeLessThanOrEqual(cases.tolerance + 1e-12)
  return expect(actual, path).toEqual(expected)
}
const EPS = 1e-9

describe('rule_v5 against the shared fixtures', () => {
  it('constants equal the shared file', () => {
    expect(SIGNAL_CONSTANTS).toEqual(cases.constants)
  })

  it('the rule version is rule_v5, equals the shared file, and every result carries it', () => {
    expect(RULE_VERSION).toBe('rule_v5')
    expect(cases.version).toBe(RULE_VERSION)
    for (const c of cases.cases) expect(signalRule(toArgs(c.input)).rule_version, c.name).toBe(RULE_VERSION)
  })

  for (const c of cases.cases) {
    it(`case: ${c.name}`, () => {
      const out = signalRule(toArgs(c.input))
      for (const [key, want] of Object.entries(c.expected)) {
        if (key === 'votes') { near(out.votes.sentiment, want.sentiment, 'votes.sentiment'); near(out.votes.price, want.price, 'votes.price') }
        else near(out[key], want, key)
      }
    })
  }

  for (const s of cases.sweeps) {
    it(`sweep: ${s.name}`, () => {
      const base = cases.cases.find((c) => c.name === s.base_case).input
      const tracked = s.values.map((v) => get(signalRule(toArgs({ ...base, ...s.fixed, [s.vary]: v })), s.track))
      tracked.forEach((x, i) => near(x, s.expected[i], `${s.name} @ ${s.values[i]}`))
      for (const ck of s.checks) {
        tracked.forEach((x, i) => {
          if (ck.type === 'non_decreasing' && i) expect(x, `falls at ${s.values[i]}`).toBeGreaterThanOrEqual(tracked[i - 1] - EPS)
          if (ck.type === 'max_step' && i) expect(Math.abs(x - tracked[i - 1]), `jump at ${s.values[i]}`).toBeLessThanOrEqual(ck.value + EPS)
          if (ck.type === 'min_at_least') expect(x, `below floor at ${s.values[i]}`).toBeGreaterThanOrEqual(ck.value - EPS)
          if (ck.type === 'zero_between' && s.values[i] >= ck.from && s.values[i] <= ck.to) expect(x, `not zero at ${s.values[i]}`).toBe(0)
        })
      }
    })
  }
})

describe('rule_v5 properties', () => {
  it('news alone never exceeds the lone-input cap, however strong or well covered', () => {
    const short = cases.cases.find((c) => c.name === 'not_enough_data').input.closes
    for (const events of [1, 3, 10, 20, 100, 1000]) {
      for (let signal = -0.6; signal <= 0.9; signal += 0.01) {
        const out = signalRule({ horizonDays: 5, signal, events, closes: short, rsi: 50 })
        expect(out.strength).toBeLessThanOrEqual(SIGNAL_CONSTANTS.ONE_INPUT_CAP + EPS)
      }
    }
  })

  it('news on the price vote\'s side, of any strength, or none, never lowers strength', () => {
    const { SENT_BIAS } = SIGNAL_CONSTANTS
    for (const c of cases.cases) {
      const price = signalRule(toArgs(c.input)).votes.price
      if (!price) continue
      const priceOnly = signalRule({ ...toArgs(c.input), events: 0, signal: 0 }).strength
      const [from, to] = price > 0 ? [0, 0.6] : [-0.6, SENT_BIAS] // signals that vote with, or not against, the price direction
      for (const events of [1, 3, 10, 30, 300]) {
        for (let signal = from; signal <= to + 1e-9; signal += 0.01) {
          const out = signalRule({ ...toArgs(c.input), events, signal })
          expect(out.strength, `${c.name} events ${events} signal ${signal}`).toBeGreaterThanOrEqual(priceOnly - EPS)
        }
      }
    }
  })

  it('news pushing against the price vote (or neutral) never lifts the lean in the price direction above the price-only strength', () => {
    const { SENT_BIAS } = SIGNAL_CONSTANTS
    for (const c of cases.cases) {
      const price = signalRule(toArgs(c.input)).votes.price
      if (!price) continue
      const priceOnly = signalRule({ ...toArgs(c.input), events: 0, signal: 0 }).strength
      const [from, to] = price > 0 ? [-0.5, SENT_BIAS] : [0, 0.6] // signals that vote against, or not for, the price direction
      for (const events of [1, 3, 10, 30]) {
        for (let signal = from; signal <= to; signal += 0.02) {
          const out = signalRule({ ...toArgs(c.input), events, signal })
          // signed along the price direction: strong opposing news may flip the call, which is then a lean the other way
          expect(out.lean * Math.sign(price), `${c.name} events ${events} signal ${signal}`).toBeLessThanOrEqual(priceOnly + EPS)
        }
      }
    }
  })
})

describe('rule_v5 boundaries', () => {
  const calm = cases.cases.find((c) => c.name === 'price_only_calm_ticker_rises').input.closes // 65 bars
  const priceVoteOf = (horizonDays, closes) => signalRule({ horizonDays, signal: 0, events: 0, closes, rsi: 50 }).votes.price

  it('needs 30 bars for a price vote: 29 gives none, 30 gives one', () => {
    expect(priceVoteOf(5, calm.slice(-29))).toBeNull()
    expect(priceVoteOf(5, calm.slice(-30))).not.toBeNull()
  })

  it('needs more bars than the lookback: a 20-day horizon looks back 40 bars, so 40 bars give none and 41 give one', () => {
    expect(priceVoteOf(20, calm.slice(-40))).toBeNull()
    expect(priceVoteOf(20, calm.slice(-41))).not.toBeNull()
  })

  it('a lean of exactly the threshold is a call, in both directions', () => {
    const short = cases.cases.find((c) => c.name === 'not_enough_data').input.closes
    // one event has weight 0.25, and a very strong signal is a vote of +/-1, so the lean is exactly +/-0.25
    const up = signalRule({ horizonDays: 5, signal: 0.5, events: 1, closes: short, rsi: 50 })
    const down = signalRule({ horizonDays: 5, signal: -0.5, events: 1, closes: short, rsi: 50 })
    expect([up.recommendation, up.strength, up.strength_label]).toEqual(['RISE', 0.25, 'weak'])
    expect([down.recommendation, down.strength, down.strength_label]).toEqual(['FALL', 0.25, 'weak'])
  })

  it('news alone is labelled weak up to 0.40 and moderate from 0.50, and never strong, however many events', () => {
    const short = cases.cases.find((c) => c.name === 'not_enough_data').input.closes
    const label = (events, signal) => signalRule({ horizonDays: 5, signal, events, closes: short, rsi: 50 }).strength_label
    // news only: lean = w * s with s = 1 once the signal is above 0.29, so lean = events / (events + 3)
    expect(label(1, 0.5)).toBe('weak')        // 0.25
    expect(label(2, 0.5)).toBe('weak')        // 0.40
    expect(label(3, 0.5)).toBe('moderate')    // 0.50
    expect(label(1000, 0.5)).toBe('moderate') // capped at 0.60, never 'strong'
  })
})

describe('price_only_strength: what price alone would give', () => {
  it('is the rule itself run with the news removed, for every fixture', () => {
    for (const c of cases.cases) {
      const out = signalRule(toArgs(c.input))
      const withoutNews = signalRule({ ...toArgs(c.input), events: 0, signal: 0 })
      expect(out.price_only_strength, c.name).toBe(out.votes.price === null ? null : withoutNews.strength)
    }
  })

  it('is null without a price vote, and the strength itself when there is no news', () => {
    const named = (n) => signalRule(toArgs(cases.cases.find((c) => c.name === n).input))
    expect(named('not_enough_data').price_only_strength).toBeNull()
    expect(named('news_only_is_capped').price_only_strength).toBeNull()
    expect(named('price_only_calm_ticker_rises').price_only_strength).toBe(named('price_only_calm_ticker_rises').strength)
  })

  it('shows what news did to a call: unchanged, pulled down by opposing news, or lifted', () => {
    const named = (n) => signalRule(toArgs(cases.cases.find((c) => c.name === n).input))
    expect(named('thin_neutral_news_changes_nothing')).toMatchObject({ price_only_strength: 0.6, strength: 0.6 })
    expect(named('conflict_that_still_ends_in_a_verdict')).toMatchObject({ price_only_strength: 0.6, strength: 0.539 })
    expect(named('news_and_price_conflict').price_only_strength).toBe(0.6)
    expect(named('high_evidence_news_flat_price')).toMatchObject({ price_only_strength: 0, strength: 0.465 })
  })

  it('price_only_call is the verdict of that same news-free run, and null without a price vote', () => {
    for (const c of cases.cases) {
      const out = signalRule(toArgs(c.input))
      const withoutNews = signalRule({ ...toArgs(c.input), events: 0, signal: 0 })
      expect(out.price_only_call, c.name).toBe(out.votes.price === null ? null : withoutNews.recommendation)
    }
  })
})

describe('news weight: neutral news is ignored, agreeing news never lowers a call', () => {
  const priced = cases.cases.filter((c) => signalRule(toArgs(c.input)).votes.price)
  const alone = (c) => signalRule({ ...toArgs(c.input), events: 0, signal: 0 }).strength

  it('neutral news (a signal from 0 to the bias) gives the price-only strength at every event count', () => {
    for (const c of priced) {
      for (const events of [1, 2, 5, 30, 300, 3000]) {
        for (const signal of [0, 0.03, SIGNAL_CONSTANTS.SENT_BIAS]) {
          expect(signalRule({ ...toArgs(c.input), events, signal }).strength, `${c.name} events ${events} signal ${signal}`).toBe(alone(c))
        }
      }
    }
  })

  it('strength never falls as the signal moves toward the call, above the cap too, with no tolerance', () => {
    for (const c of priced) {
      const price = signalRule(toArgs(c.input)).votes.price
      for (const events of [1, 3, 10, 40, 200]) {
        let prev = null
        for (let g = 0; g <= 0.6 + 1e-9; g += 0.005) {
          const { strength } = signalRule({ ...toArgs(c.input), events, signal: Math.sign(price) * g })
          if (prev !== null) expect(strength, `${c.name} events ${events} signal ${g}`).toBeGreaterThanOrEqual(prev - EPS)
          prev = strength
        }
      }
    }
  })

  it('agreeing news weaker than the price vote lets the price vote through, limited only by the cap', () => {
    const K = SIGNAL_CONSTANTS
    const c = cases.cases.find((x) => x.name === 'horizon_14_day') // price vote -0.871, above the 0.60 one-input cap
    for (const events of [3, 20, 200]) {
      for (let signal = -0.01; signal > -0.17; signal -= 0.01) {
        const { s, w } = sentimentVote(signal, events)
        const p = priceVote(14, c.input.closes).p
        const out = signalRule({ ...toArgs(c.input), events, signal })
        const lift = Math.max(0, Math.min(1, (w * Math.abs(s) - K.VOTE_FLOOR) / (K.CAP_FULL_EVIDENCE - K.VOTE_FLOOR))) // starts at the vote floor
        const cap = K.ONE_INPUT_CAP + (1 - K.ONE_INPUT_CAP) * lift
        expect(out.strength, `events ${events} signal ${signal}`).toBeCloseTo(Math.min(Math.abs(p), cap), 3)
      }
    }
  })
})

describe('the agreement label uses the comparison the rule uses', () => {
  const K = SIGNAL_CONSTANTS
  // every fixture, and every point of every sweep
  const points = []
  for (const c of cases.cases) points.push({ where: c.name, input: c.input })
  for (const s of cases.sweeps) {
    const base = cases.cases.find((c) => c.name === s.base_case).input
    for (const v of s.values) points.push({ where: `${s.name} @ ${v}`, input: { ...base, ...s.fixed, [s.vary]: v } })
  }

  it('says "weaker" exactly when the floor branch applies (same sign, |news vote| < |price vote|) and the news vote is at or above the floor', () => {
    let weaker = 0, belowFloor = 0
    for (const { where, input } of points) {
      const out = signalRule(toArgs(input))
      const { s } = sentimentVote(input.signal, input.events)
      const pv = priceVote(input.horizon_days, input.closes)
      if (s == null || !pv) { expect(out.agreement, where).toMatch(/^(one_input|none)$/); continue }
      const floorBranch = s * pv.p > 0 && Math.abs(s) < Math.abs(pv.p)
      expect(out.agreement === 'weaker', where).toBe(floorBranch && Math.abs(s) >= K.VOTE_FLOOR)
      if (floorBranch && Math.abs(s) >= K.VOTE_FLOOR) weaker++
      if (floorBranch && Math.abs(s) < K.VOTE_FLOOR) { belowFloor++; expect(out.agreement, where).toBe('neutral') }
    }
    expect(weaker).toBeGreaterThan(5)     // the property was exercised, not vacuous
    expect(belowFloor).toBeGreaterThan(0) // including the floor-branch points whose news vote is under the floor
  })

  it('and the rest of the label follows the same unweighted votes: same, opposite, or neutral below the vote floor', () => {
    for (const { where, input } of points) {
      const out = signalRule(toArgs(input))
      const { s } = sentimentVote(input.signal, input.events)
      const pv = priceVote(input.horizon_days, input.closes)
      if (s == null || !pv || out.agreement === 'weaker') continue
      const p = pv.p
      const want = Math.abs(s) < K.VOTE_FLOOR || Math.abs(p) < K.VOTE_FLOOR ? 'neutral' : s * p > 0 ? 'same' : 'opposite'
      expect(out.agreement, where).toBe(want) // a vote under the floor is neutral, checked before "weaker"
      if (Math.abs(s) < K.VOTE_FLOOR) expect(out.agreement, where).toBe('neutral')
    }
  })

  it('a news vote just under the floor is neutral and just over it is "weaker", on the same price vote', () => {
    const c = cases.cases.find((x) => x.name === 'horizon_14_day').input // price vote -0.871
    const at = (signal) => ({ ...signalRule(toArgs({ ...c, events: 30, signal })), s: sentimentVote(signal, 30).s })
    expect(at(-0.0199)).toMatchObject({ agreement: 'neutral' })
    expect(Math.abs(at(-0.0199).s)).toBeLessThan(K.VOTE_FLOOR)
    expect(at(-0.0201)).toMatchObject({ agreement: 'weaker' })
    expect(Math.abs(at(-0.0201).s)).toBeGreaterThanOrEqual(K.VOTE_FLOOR)
  })

  it('judges the unweighted votes, so thin opposing news is still "opposite", and a tie is "same", not "weaker"', () => {
    const h5 = cases.cases.find((c) => c.name === 'horizon_5_day').input             // price vote +0.636
    const calm = cases.cases.find((c) => c.name === 'price_only_calm_ticker_rises').input // price vote exactly +1
    // one event: weight 0.25, so a news vote of -0.30 weighs only 0.075, under the 0.10 floor, but the vote itself is not
    expect(signalRule(toArgs({ ...h5, events: 1, signal: -0.06 })).agreement).toBe('opposite')
    expect(signalRule(toArgs({ ...h5, events: 1, signal: 0.05 })).agreement).toBe('neutral')   // vote 0
    expect(signalRule(toArgs({ ...calm, events: 20, signal: 0.5 })).agreement).toBe('same')     // news vote 1 = price vote 1
    expect(signalRule(toArgs({ ...calm, events: 20, signal: 0.28 })).agreement).toBe('weaker')  // news vote 0.95 < price vote 1
  })

  it('on a grid of events and signals the label is the unweighted comparison everywhere', () => {
    for (const c of cases.cases) {
      for (const events of [1, 2, 3, 10, 50]) {
        for (let signal = -0.4; signal <= 0.6 + 1e-9; signal += 0.02) {
          const out = signalRule({ ...toArgs(c.input), events, signal })
          const { s } = sentimentVote(signal, events)
          const pv = priceVote(c.input.horizon_days, c.input.closes)
          if (!pv) continue
          const want = Math.abs(s) < K.VOTE_FLOOR || Math.abs(pv.p) < K.VOTE_FLOOR ? 'neutral'
            : s * pv.p > 0 && Math.abs(s) < Math.abs(pv.p) ? 'weaker' : s * pv.p > 0 ? 'same' : 'opposite'
          expect(out.agreement, `${c.name} events ${events} signal ${signal.toFixed(2)}`).toBe(want)
        }
      }
    }
  })

  it('on the floor branch the strength is the price vote limited by the cap, and never below the price-only strength', () => {
    for (const { where, input } of points) {
      const out = signalRule(toArgs(input))
      const { s } = sentimentVote(input.signal, input.events)
      const pv = priceVote(input.horizon_days, input.closes)
      if (s == null || !pv || !(s * pv.p > 0 && Math.abs(s) < Math.abs(pv.p))) continue // the floor branch, whatever it is labelled
      expect(out.strength, where).toBeGreaterThanOrEqual(out.price_only_strength - EPS)
    }
  })
})


describe('rule_v5: agreeing news lifts the cap only above the vote floor', () => {
  const K = SIGNAL_CONSTANTS
  const priced = cases.cases.filter((c) => signalRule(toArgs(c.input)).votes.price)
  const alone = (c) => signalRule({ ...toArgs(c.input), events: 0, signal: 0 })

  it('same-side news below the floor leaves the strength equal to the price-only strength, at every event count', () => {
    let tested = 0
    for (const c of priced) {
      const p = priceVote(c.input.horizon_days, c.input.closes).p
      // signals whose news vote has the price vote's sign and a size under the floor (0.1): 0.09 to 0.11, or -0.02 to 0
      const signals = []
      for (let k = 1; k <= 19; k++) signals.push(p > 0 ? SIGNAL_CONSTANTS.SENT_BIAS + k * 0.001 : -k * 0.001)
      for (const events of [1, 2, 3, 5, 10, 20, 50, 100, 200]) {
        for (const signal of signals) {
          const { s } = sentimentVote(signal, events)
          if (!(Math.abs(s) < Math.abs(p) && Math.abs(s) < K.VOTE_FLOOR && s * p > 0)) continue // the floor branch with a vote under the floor
          const out = signalRule({ ...toArgs(c.input), events, signal })
          expect(out.strength, `${c.name} events ${events} signal ${signal}`).toBe(alone(c).strength)
          expect(out.recommendation).toBe(alone(c).recommendation)
          tested++
        }
      }
    }
    expect(tested).toBeGreaterThan(500)
  })

  it('the cap lift starts at the vote floor: the same strong price vote, with the news vote on each side of it', () => {
    const c = cases.cases.find((x) => x.name === 'horizon_14_day').input // price vote -0.871, 20 events: w = 0.870
    const strength = (signal) => signalRule(toArgs({ ...c, events: 20, signal })).strength
    expect(strength(-0.02)).toBe(0.6)    // news vote -0.10: w*s = 0.087, under the floor, so no lift
    expect(strength(-0.04)).toBe(0.674)  // news vote -0.20: w*s = 0.174, lift (0.174 - 0.10) / 0.40 of the way to 1.0
    expect(strength(-0.06)).toBe(0.761)
  })

  it('with no agreeing news (neutral or opposing), the lean is exactly what rule_v4 gave', () => {
    const cap = (agreeing) => K.ONE_INPUT_CAP + (1 - K.ONE_INPUT_CAP) * Math.min(1, agreeing / K.CAP_FULL_EVIDENCE) // the old cap
    let tested = 0
    for (const c of priced) {
      const p = priceVote(c.input.horizon_days, c.input.closes).p
      for (const events of [1, 3, 10, 30, 200]) {
        for (let signal = -0.6; signal <= 0.9 + 1e-9; signal += 0.01) {
          const { s, w } = sentimentVote(signal, events)
          const m = w * Math.abs(s), lean0 = (m * s + p) / (1 + m)
          const agreeing = Math.max(0, Math.sign(lean0) * w * s)
          if (agreeing !== 0) continue
          const old = Math.max(-cap(0), Math.min(cap(0), lean0))
          expect(signalRule({ ...toArgs(c.input), events, signal }).lean, `${c.name} events ${events} signal ${signal.toFixed(2)}`).toBeCloseTo(old, 3)
          tested++
        }
      }
    }
    expect(tested).toBeGreaterThan(1000)
  })

  it('continuity: a 0.001 step in the news vote moves the lean by at most 0.001, across the start of the lift too', () => {
    let steps = 0
    for (const c of priced) {
      for (const events of [1, 5, 30, 300]) {
        let prev = null
        for (let k = -300; k <= 1250; k++) { // signals -0.06 to 0.25 in steps of 0.0002: a news vote step of 0.001
          const signal = k * 0.0002
          const { lean } = signalRule({ ...toArgs(c.input), events, signal })
          if (prev !== null) { expect(Math.abs(lean - prev), `${c.name} events ${events} signal ${signal.toFixed(4)}`).toBeLessThanOrEqual(0.001 + EPS); steps++ }
          prev = lean
        }
      }
    }
    expect(steps).toBeGreaterThan(50000)
  })
})

describe('the verdict and the label come from the stored (rounded) strength', () => {
  const pick = (c) => ({ recommendation: c.recommendation, strength: c.strength, strength_label: c.strength_label })

  it('the three thresholds classify correctly on both sides: 0.250/0.249, 0.450/0.449, 0.700/0.699', () => {
    expect(pick(classify(0.25))).toEqual({ recommendation: 'RISE', strength: 0.25, strength_label: 'weak' })
    expect(pick(classify(0.249))).toEqual({ recommendation: 'STABLE', strength: 0.249, strength_label: 'none' })
    expect(pick(classify(-0.25))).toEqual({ recommendation: 'FALL', strength: 0.25, strength_label: 'weak' })
    expect(pick(classify(-0.249))).toEqual({ recommendation: 'STABLE', strength: 0.249, strength_label: 'none' })
    expect(pick(classify(0.45))).toEqual({ recommendation: 'RISE', strength: 0.45, strength_label: 'moderate' })
    expect(pick(classify(0.449))).toEqual({ recommendation: 'RISE', strength: 0.449, strength_label: 'weak' })
    expect(pick(classify(-0.7))).toEqual({ recommendation: 'FALL', strength: 0.7, strength_label: 'strong' })
    expect(pick(classify(-0.699))).toEqual({ recommendation: 'FALL', strength: 0.699, strength_label: 'moderate' })
  })

  it('a lean that rounds up to a threshold is on the threshold\'s side, so what is shown matches the call', () => {
    expect(pick(classify(0.2496))).toEqual({ recommendation: 'RISE', strength: 0.25, strength_label: 'weak' })   // shown 0.25, so a call, not Stable
    expect(pick(classify(-0.2496))).toEqual({ recommendation: 'FALL', strength: 0.25, strength_label: 'weak' })
    expect(pick(classify(0.2494))).toEqual({ recommendation: 'STABLE', strength: 0.249, strength_label: 'none' })
    expect(pick(classify(0.4496))).toEqual({ recommendation: 'RISE', strength: 0.45, strength_label: 'moderate' })
    expect(pick(classify(0.4494))).toEqual({ recommendation: 'RISE', strength: 0.449, strength_label: 'weak' })
    expect(pick(classify(0.6996))).toEqual({ recommendation: 'RISE', strength: 0.7, strength_label: 'strong' })
    expect(pick(classify(0.6994))).toEqual({ recommendation: 'RISE', strength: 0.699, strength_label: 'moderate' })
    expect(pick(classify(0))).toEqual({ recommendation: 'STABLE', strength: 0, strength_label: 'none' })
    expect(pick(classify(-0.0004))).toEqual({ recommendation: 'STABLE', strength: 0, strength_label: 'none' })
  })

  it('for every integer thousandth, the class of v/1000 equals the class of the same value cut to two decimals', () => {
    const cls = (x) => { const c = classify(x); return [c.recommendation, c.strength_label] }
    for (let v = 0; v <= 1000; v++) {
      const cut = v - (v % 10) // trunc2 on integer thousandths: no x * 100 arithmetic
      for (const sign of [1, -1]) {
        expect(cls(sign * (v / 1000)), `v ${v} sign ${sign}`).toEqual(cls(sign * (cut / 1000)))
        expect(classify(sign * (v / 1000)).strength, `v ${v}`).toBe(v / 1000) // no strength value changes
      }
    }
  })

  it('every output of the rule is classified from its own stored strength, including where the unrounded lean is just under a threshold', () => {
    const { THRESHOLD, MODERATE, STRONG } = SIGNAL_CONSTANTS
    const want = (out) => {
      const st = out.strength
      return st < THRESHOLD ? ['STABLE', 'none'] : [out.lean > 0 ? 'RISE' : 'FALL', st >= STRONG ? 'strong' : st >= MODERATE ? 'moderate' : 'weak']
    }
    const names = ['horizon_14_day', 'horizon_5_day', 'conflict_that_still_ends_in_a_verdict', 'news_and_price_agree']
    const hits = { [THRESHOLD]: 0, [MODERATE]: 0, [STRONG]: 0 }
    let n = 0
    for (const name of names) {
      const c = cases.cases.find((x) => x.name === name)
      for (const events of [20, 100]) {
        for (let k = -4000; k <= 12000; k++) { // signals -0.2 to 0.6 in steps of 0.00005
          const out = signalRule({ ...toArgs(c.input), events, signal: k * 0.00005 })
          expect([out.recommendation, out.strength_label], `${name} events ${events} signal ${(k * 0.00005).toFixed(5)} strength ${out.strength}`).toEqual(want(out))
          if (out.strength in hits) hits[out.strength]++
          n++
        }
      }
    }
    expect(n).toBeGreaterThan(100000)
    for (const t of [THRESHOLD, MODERATE, STRONG]) expect(hits[t], `outputs stored exactly at ${t}`).toBeGreaterThan(0)
  })
})

describe('news under the vote floor that opposes the price vote: what it can do', () => {
  const h5 = cases.cases.find((c) => c.name === 'horizon_5_day').input
  const withLast = (last) => { const closes = h5.closes.slice(); closes[closes.length - 1] = last; return { ...h5, closes } }
  const tuned = { weak: withLast(91.75), mid: withLast(92.72) } // price votes 0.271 and 0.599 at 5 days

  it('lowers strength by at most 0.064 (0.063 on the grid), and only a weak call can become Stable, never flip side', () => {
    const inputs = [...cases.cases.map((c) => c.input), ...Object.values(tuned)]
    let worst = 0, flips = 0, tested = 0, flipFrom = 0
    for (const input of inputs) {
      const pv = priceVote(input.horizon_days, input.closes)
      if (!pv) continue
      const alone = signalRule({ ...toArgs(input), events: 0, signal: 0 })
      for (const events of [1, 3, 10, 100, 1000, 100000]) {
        for (let k = 1; k <= 66; k++) {
          const signal = pv.p > 0 ? -k * 0.0003 : SIGNAL_CONSTANTS.SENT_BIAS + k * 0.0003 // a vote of the other sign, size under 0.10 (k = 66: 0.099)
          const { s } = sentimentVote(signal, events)
          if (!(Math.abs(s) < SIGNAL_CONSTANTS.VOTE_FLOOR && s * pv.p < 0)) continue
          const out = signalRule({ ...toArgs(input), events, signal })
          worst = Math.max(worst, alone.strength - out.strength)
          if (out.recommendation !== alone.recommendation) {
            flips++; flipFrom = Math.max(flipFrom, alone.strength)
            expect(out.recommendation, `${events} events, signal ${signal}`).toBe('STABLE') // never to the opposite side
          }
          tested++
        }
      }
    }
    expect(tested).toBeGreaterThan(300)
    expect(worst).toBeLessThanOrEqual(0.064 + EPS)
    expect(worst).toBeGreaterThan(0.06)       // the bound is nearly reached, so it is not a loose number
    expect(flips).toBeGreaterThan(0)          // it does turn a weak call into Stable...
    expect(flipFrom).toBeLessThan(0.285)      // ...but only one whose price-only strength is under about 0.285
  })
})
