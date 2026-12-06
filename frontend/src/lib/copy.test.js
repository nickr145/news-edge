import { describe, expect, it } from 'vitest'
import { copy } from './copy'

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
    expect(copy.strengthLine({ label: 'Weak lean', horizon: 5, strength: 0.3 })).toBe('Weak lean (5-day setting)')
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
    expect(copy.ruleLine).toBe('Rule-based lean, not a forecast. It does not know about the market.')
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
    expect(copy.news.tooltip).toBe('News counts for events / (events + 3) of a price vote, scaled by how far its vote is from neutral, so a few headlines or a quiet reading count for little.')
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
    expect(copy.rsi).toEqual({ overbought: 'Overbought: moves may reverse', oversold: 'Oversold: moves may reverse' })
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
    expect(copy.pastCallsTooltip).toBe('Feedback, not proof. With a few dozen calls this is within what luck produces. The chance figure assumes no drift, so it is approximate.')
  })

  it('never says confidence or prediction, and never promises a rise or fall', () => {
    expect(all.length).toBeGreaterThan(30) // the walker really reached the strings
    for (const s of all) {
      expect(s, s).not.toMatch(/confiden|predict/i)
      expect(s, s).not.toMatch(/\bwill (rise|fall|go up|go down)\b/i)
    }
    has('Leans up'); has('Run signal'); has('not a probability'); has('not a forecast'); has('within typical range')
  })

  it('describes the home-page explainer without a Rise/Fall call', () => {
    expect(copy.reads.signalBody).toBe('Each stock gets a lean (up, down or no clear lean) for a 1, 5 or 14-day setting, with the inputs behind it.')
  })
})
