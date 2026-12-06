import { describe, expect, it } from 'vitest'
import { copy } from './copy'
import { SIGNAL_CONSTANTS as K, signalRule } from './local/signal'

// Calls every function in copy with realistic arguments and collects every string it produces.
const sample = { signal: 0.062, events: 38, vote: 0, weight: 0.93, bars: 10, ret: -0.021, typical: 0.034, strength: 0.51, priceOnly: 0.6, cap: 0.6, label: 'Weak lean', horizon: 5, call: 'RISE', priceOnlyCall: 'RISE', matched: 11, total: 24, chance: 8 }
const callWith = (fn) => {
  for (const arg of [{ ...sample }, 0.42]) { // most take an object, meterLabel takes a number
    try { const v = fn(arg); if (typeof v === 'string') return [v] } catch { /* wrong argument shape, try the next */ }
  }
  return []
}
const strings = (node) => {
  if (typeof node === 'string') return [node]
  if (typeof node === 'function') return callWith(node)
  if (node && typeof node === 'object') return Object.values(node).flatMap(strings)
  return []
}
const all = strings(copy)
const has = (text) => expect(all.some((s) => s.includes(text)), `missing: ${text}`).toBe(true)

describe('signal wording', () => {
  it('uses the cautious verdict words', () => {
    expect(copy.verdict).toEqual({ RISE: 'Leans up', FALL: 'Leans down', STABLE: 'No clear lean' })
    expect(copy.strengthWord).toEqual({ weak: 'Weak lean', moderate: 'Moderate lean', strong: 'Strong lean', none: '' })
    // a lean shows its strength (cut off at two decimals); "No clear lean" shows no number and no separator
    expect(copy.strengthLine({ label: 'Weak lean', horizon: 5, strength: 0.412 })).toBe('Weak lean · 0.41 (5-day setting)')
    expect(copy.strengthLine({ label: 'Strong lean', horizon: 14, strength: 0.699 })).toBe('Strong lean · 0.69 (14-day setting)')
    expect(copy.strengthLine({ label: '', horizon: 5, strength: 0.1 })).toBe('(5-day setting)')
  })

  it('says run the signal, never prediction', () => {
    expect(copy.button).toEqual({ idle: 'Run signal', again: 'Run again', busy: 'Analyzing…' })
    expect(copy.stripEmpty).toBe('No signal yet. Run the signal.')
    expect(copy.cardEmpty).toBe('Run the signal to see what drives it.')
    expect(copy.error).toBe('Signal failed. Please try again.')
  })

  it('states what strength and the rule are not', () => {
    expect(copy.strengthNote).toBe('Strength is how far the inputs lean, not a probability.')
    expect(copy.ruleLine).toBe("Rule-based lean, not a forecast. It uses only this stock's recent price moves and news.")
    expect(copy.agreementNote).toBe("News often follows price, so matching isn't independent confirmation.")
    expect(copy.meterLabel(0.42)).toBe('Lean strength 0.42 of 1')
    expect(copy.meterLabel(0.699)).toBe('Lean strength 0.69 of 1') // cut off, not rounded
  })

  it('labels the header price by what it is', () => {
    expect(copy.quoteLabel).toEqual({ open: 'Latest price (market open)', closed: 'Last daily close' })
  })

  it('shows the raw signal and event count, and says a zero vote is within the typical range', () => {
    expect(copy.news.active({ signal: 0.213, events: 62, vote: 0.6 })).toBe('Signal +0.213 from 62 events · vote +0.60')
    expect(copy.news.active({ signal: -0.0198, events: 1000, vote: -0.099 })).toBe('Signal −0.020 from 1000 events · vote −0.09')
    expect(copy.news.quiet({ signal: 0.062, events: 38 })).toBe('Signal +0.062 from 38 events · within typical range (vote 0)')
    expect(copy.news.quiet({ signal: 0.05, events: 1 })).toContain('from 1 event ·')
    expect(copy.news.none).toBe('No recent news (no vote)')
    expect(copy.news.tooltip).toBe('News counts for events / (events + 3) of a price vote, scaled by how far its vote is from neutral, so a few headlines or a quiet reading count for little. The vote compares the signal with typical news tone, which skews slightly positive (a signal from 0 to +0.09 votes 0), so a mildly negative reading can still be a below-typical vote.')
    expect(copy.news.tooltip).toContain(`+${K.SENT_BIAS.toFixed(2)}`) // the number is the rule's SENT_BIAS
  })

  it('describes the price trend with its usual size', () => {
    expect(copy.price.active({ bars: 10, ret: -0.021, typical: 0.034 })).toBe('10-day return −2.1%, usual size of a 10-day move ±3.4%')
    expect(copy.price.none).toBe('Not enough price history (needs 30 days)')
  })

  it('words the direction row', () => {
    expect(copy.agreement).toEqual({
      same: 'Same direction', weaker: 'Same direction, news weaker', opposite: 'Opposite directions', one_input: 'One input', none: 'No inputs',
      neutral: { news: 'News is within its typical range', price: 'Price move is within its typical range', both: 'News and price are both within their typical range' }
    })
    expect(copy.rsi).toEqual({ overbought: 'RSI above 70 (overbought by convention)', oversold: 'RSI below 30 (oversold by convention)' })
    expect(copy.rsi.overbought).toContain(`above ${K.RSI_HIGH} `) // the thresholds are the code's own
    expect(copy.rsi.oversold).toContain(`below ${K.RSI_LOW} `)
    for (const text of Object.values(copy.rsi)) expect(text).not.toMatch(/revers|will|expect|likely/i) // describes the reading, predicts nothing
  })

  it('explains a change in strength with both numbers, and a change of verdict with both verdicts', () => {
    for (const kind of ['opposite', 'diluted', 'raised']) {
      const text = copy.explain[kind]({ strength: 0.51, priceOnly: 0.6 })
      expect(text, kind).toContain('0.60')
      expect(text, kind).toContain('0.51')
    }
    expect(copy.explain.opposite({ strength: 0.51, priceOnly: 0.6 })).toBe('News and price point opposite ways, so the lean is weaker. Price alone would give 0.60; with news the strength is 0.51.')
    expect(copy.explain.diluted({ strength: 0.51, priceOnly: 0.6 })).toBe('News is within its typical range, which pulls the lean toward zero. Price alone would give 0.60; with news the strength is 0.51.')
    expect(copy.explain.raised({ strength: 0.64, priceOnly: 0.6 })).toBe('News points the same way and adds to the price trend. Price alone would give 0.60; with news the strength is 0.64.')
    expect(copy.explain.verdict_changed({ strength: 0.238, priceOnly: 0.271, call: 'STABLE', priceOnlyCall: 'RISE' }))
      .toBe('News changed the call. Price alone would give Leans up (strength 0.27); with news it is No clear lean (strength 0.23).')
    expect(copy.explain.same_direction()).toBe('News and price point the same way.')
    expect(copy.explain.quiet()).toBeNull()
    expect(copy.explain.empty()).toBeNull()
    expect(copy.explain.one_input({ cap: 0.6 })).toBe('Only one input is available, so strength is capped at 0.60.')
    expect(copy.explain.no_data()).toBe('Not enough price history or news to show a lean.')
  })

  it('words the past-calls line as feedback with the chance baseline', () => {
    expect(copy.pastCalls({ matched: 11, total: 24, chance: 8 })).toBe('Past calls: 11 of 24 matched; chance alone gives about 8')
    expect(copy.pastCallsTitle).toBe('Past calls, checked against price')
    expect(copy.pastCallsTooltip).toBe('Feedback, not proof. Small samples are noisy, and the chance figure assumes no drift, so it is approximate.')
    expect(copy.pastCallsTooltip).not.toMatch(/few dozen|\d/) // no sample size in the sentence
  })

  it('never says confidence or prediction, and never promises a rise or fall', () => {
    expect(all.length).toBeGreaterThan(30) // the walker really reached the strings
    for (const s of all) {
      expect(s, s).not.toMatch(/confiden|predict/i)
      expect(s, s).not.toMatch(/\bwill (rise|fall|go up|go down)\b/i)
    }
    has('Leans up'); has('Run signal'); has('not a probability'); has('not a forecast'); has('within typical range')
  })

  it('the Inputs tooltip says how the setting maps to the price lookback, from the rule\'s own constants', () => {
    const lookback = (h) => Math.max(K.LOOKBACK_MIN, K.LOOKBACK_PER_HORIZON * h) // the rule's lookback in bars (signal.js priceVote)
    expect([1, 5, 14].map(lookback)).toEqual([5, 10, 28])
    expect(copy.inputsTooltip).toBe('The rule uses news sentiment and the price trend; the rest is shown for context. The price trend is the return over the last 5 trading days for the 1-day setting, 10 for the 5-day setting and 28 for the 14-day setting.')
    expect(copy.inputsTooltip).toContain(`last ${lookback(1)} trading days for the 1-day setting, ${lookback(5)} for the 5-day setting and ${lookback(14)} for the 14-day setting`) // the numbers are the rule's
  })

  it('describes the home-page explainer without a Rise/Fall call', () => {
    expect(copy.reads.signalBody).toBe('Each stock gets a lean (up, down or no clear lean) for a 1, 5 or 14-day setting, with the inputs behind it. Price alone caps strength at 0.60; only news that agrees with the price can lift it higher.')
  })

  it('the explainer\'s cap is the rule\'s own: 0.60 from price alone, and only agreeing news gets past it', () => {
    expect(copy.reads.signalBody).toContain(`caps strength at ${K.ONE_INPUT_CAP.toFixed(2)}`)
    const long = (up) => Array.from({ length: 80 }, (_, i) => 100 * (1 + 0.01 * (i % 2 ? 1 : -1)) * (i >= 70 ? (up ? 1.01 : 0.99) ** (i - 69) : 1))
    const up = long(true)
    const run = (signal, events) => signalRule({ horizonDays: 5, signal, events, closes: up, rsi: 50 })
    const alone = run(0, 0)
    expect(alone.votes.price).toBeGreaterThan(K.ONE_INPUT_CAP) // a price move strong enough for the cap to bind
    expect(alone.strength).toBe(K.ONE_INPUT_CAP) // price alone: capped
    expect(run(0.6, 200).strength).toBeGreaterThan(K.ONE_INPUT_CAP) // agreeing news lifts it
    expect(run(-0.6, 200).strength).toBeLessThanOrEqual(K.ONE_INPUT_CAP) // opposing news cannot
    expect(run(0.10, 200).votes.sentiment).toBeLessThan(K.VOTE_FLOOR) // a vote of 0.05
    expect(run(0.10, 200).strength).toBeLessThanOrEqual(K.ONE_INPUT_CAP) // news under the vote floor cannot
    expect(run(0.6, 0).strength).toBe(K.ONE_INPUT_CAP) // no events, no news
  })
})
