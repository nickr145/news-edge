import { cut2, signed, signedCut2 } from './format'

const s3 = (n) => signed(Number(n), 3)
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// Every user-facing word of the signal UI. Approved wording: docs/superpowers/specs/2026-11-30-honest-signal-design.md ("Copy").
// The data keeps RISE / FALL / STABLE; only the words shown change. Strengths and votes print through cut2 (cut off at two
// decimals, never rounded up), so a shown number is never past a threshold the stored one has not reached.
export const copy = {
  verdict: { RISE: 'Leans up', FALL: 'Leans down', STABLE: 'No clear lean' },
  arrow: { RISE: '▲', FALL: '▼', STABLE: '–' },
  strengthWord: { weak: 'Weak lean', moderate: 'Moderate lean', strong: 'Strong lean', none: '' },
  strengthLine: ({ label, horizon, strength }) => (label ? `${label} · ${cut2(strength)} (${horizon}-day setting)` : `(${horizon}-day setting)`), // a lean shows its strength; no clear lean shows none
  strengthNote: 'Strength is how far the inputs lean, not a probability.',
  meterLabel: (strength) => `Lean strength ${cut2(strength)} of 1`,
  quoteLabel: { open: 'Latest price (market open)', closed: 'Last daily close' },
  stripEmpty: 'No signal yet. Run the signal.',
  stripCalculating: 'Calculating the signal…',
  cardEmpty: 'Run the signal to see what drives it.',
  cardCalculating: 'Calculating…',
  button: { idle: 'Run signal', again: 'Run again', busy: 'Analyzing…' },
  error: 'Signal failed. Please try again.',
  rowNews: 'News sentiment',
  rowPrice: 'Price trend',
  rowDirection: 'Direction',
  rowEmpty: '—',
  news: {
    none: 'No recent news (no vote)',
    active: ({ signal, events, vote }) => `Signal ${s3(signal)} from ${plural(events, 'event')} · vote ${signedCut2(vote)}`,
    quiet: ({ signal, events }) => `Signal ${s3(signal)} from ${plural(events, 'event')} · within typical range (vote 0)`,
    tooltip: 'News counts for events / (events + 3) of a price vote, scaled by how far its vote is from neutral, so a few headlines or a quiet reading count for little. The vote compares the signal with typical news tone, which skews slightly positive (a signal from 0 to +0.09 votes 0), so a mildly negative reading can still be a below-typical vote.'
  },
  price: {
    none: 'Not enough price history (needs 30 days)',
    active: ({ bars, ret, typical }) => `${bars}-day return ${signed(ret * 100, 1)}%, usual size of a ${bars}-day move ±${(typical * 100).toFixed(1)}%`
  },
  agreement: {
    same: 'Same direction',
    weaker: 'Same direction, news weaker',
    opposite: 'Opposite directions',
    neutral: { news: 'News is within its typical range', price: 'Price move is within its typical range', both: 'News and price are both within their typical range' },
    one_input: 'One input',
    none: 'No inputs'
  },
  agreementNote: "News often follows price, so matching isn't independent confirmation.",
  rsi: { overbought: 'RSI above 70 (overbought by convention)', oversold: 'RSI below 30 (oversold by convention)' },
  inputsTooltip: 'The rule uses news sentiment and the price trend; the rest is shown for context. The price trend is the return over the last 5 trading days for the 1-day setting, 10 for the 5-day setting and 28 for the 14-day setting.',
  explain: {
    opposite: ({ strength, priceOnly }) => `News and price point opposite ways, so the lean is weaker. Price alone would give ${cut2(priceOnly)}; with news the strength is ${cut2(strength)}.`,
    verdict_changed: ({ strength, priceOnly, call, priceOnlyCall }) => `News changed the call. Price alone would give ${copy.verdict[priceOnlyCall]} (strength ${cut2(priceOnly)}); with news it is ${copy.verdict[call]} (strength ${cut2(strength)}).`,
    diluted: ({ strength, priceOnly }) => `News is within its typical range, which pulls the lean toward zero. Price alone would give ${cut2(priceOnly)}; with news the strength is ${cut2(strength)}.`,
    raised: ({ strength, priceOnly }) => `News points the same way and adds to the price trend. Price alone would give ${cut2(priceOnly)}; with news the strength is ${cut2(strength)}.`,
    same_direction: () => 'News and price point the same way.',
    quiet: () => null,
    one_input: ({ cap }) => `Only one input is available, so strength is capped at ${cut2(cap)}.`,
    no_data: () => 'Not enough price history or news to show a lean.',
    empty: () => null
  },
  ruleLine: "Rule-based lean, not a forecast. It uses only this stock's recent price moves and news.",
  pastCallsTitle: 'Past calls, checked against price',
  pastCalls: ({ matched, total, chance }) => `Past calls: ${matched} of ${total} matched; chance alone gives about ${chance}`,
  pastCallsTooltip: 'Feedback, not proof. Small samples are noisy, and the chance figure assumes no drift, so it is approximate.',
  reads: { signalBody: 'Each stock gets a lean (up, down or no clear lean) for a 1, 5 or 14-day setting, with the inputs behind it. Price alone caps strength at 0.60; only news that agrees with the price can lift it higher.' }
}
