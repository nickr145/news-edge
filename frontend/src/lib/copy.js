import { signed } from './format'

const s2 = (n) => signed(Number(n), 2)
const s3 = (n) => signed(Number(n), 3)
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// INTERIM wording (Step 4). Step 7 replaces every value with the approved wording; the shape stays the same.
// The keys marked LEGACY hold the wording the app has today, which Step 7 rewrites. Every other string is new and
// already avoids the retired words ("confidence", "prediction").
export const copy = {
  verdict: { RISE: 'Rise', FALL: 'Fall', STABLE: 'Stable' },
  arrow: { RISE: '▲', FALL: '▼', STABLE: '–' },
  strengthWord: { weak: 'weak', moderate: 'moderate', strong: 'strong', none: '' },
  strengthLine: ({ label, horizon, strength }) => `Strength ${strength.toFixed(2)}${label ? ` (${label})` : ''} · ${horizon}-day`,
  strengthNote: '',
  meterLabel: (strength) => `Strength ${strength.toFixed(2)} of 1`,
  quoteLabel: { open: 'Latest price (market open)', closed: 'Last daily close' },
  stripEmpty: 'No signal yet. Run a prediction.', // LEGACY
  stripCalculating: 'Calculating the signal…',
  cardEmpty: 'Run a prediction to see what drives the signal.', // LEGACY
  cardCalculating: 'Calculating…',
  button: { idle: 'Run prediction', again: 'Run again', busy: 'Analyzing…' }, // LEGACY
  error: 'Prediction failed. Please try again.', // LEGACY
  rowNews: 'News sentiment',
  rowPrice: 'Price trend',
  rowDirection: 'Direction',
  rowEmpty: '—',
  news: {
    none: 'No recent news (no vote)',
    active: ({ signal, events, vote }) => `Signal ${s3(signal)}, ${plural(events, 'event')}, vote ${s2(vote)}`,
    quiet: ({ signal, events }) => `Signal ${s3(signal)}, ${plural(events, 'event')}, vote 0`,
    tooltip: ''
  },
  price: {
    none: 'Not enough price history',
    active: ({ bars, ret, typical }) => `${bars}-day return ${signed(ret * 100, 1)}%, typical move ${(typical * 100).toFixed(1)}%`
  },
  agreement: { same: 'same', weaker: 'same, news weaker', opposite: 'opposite', neutral: { news: 'News is within its typical range', price: 'Price move is within its typical range', both: 'News and price are both within their typical range' }, one_input: 'one input', none: 'none' },
  agreementNote: '',
  rsi: { overbought: 'RSI above 70', oversold: 'RSI below 30' },
  explain: {
    opposite: ({ strength, priceOnly }) => `News opposes the price trend. Price alone: ${priceOnly.toFixed(2)}. With news: ${strength.toFixed(2)}.`,
    verdict_changed: ({ strength, priceOnly, call, priceOnlyCall }) => `News changed the call. Price alone: ${copy.verdict[priceOnlyCall]} ${priceOnly.toFixed(2)}. With news: ${copy.verdict[call]} ${strength.toFixed(2)}.`,
    diluted: ({ strength, priceOnly }) => `News is within its typical range. Price alone: ${priceOnly.toFixed(2)}. With news: ${strength.toFixed(2)}.`,
    raised: ({ strength, priceOnly }) => `News adds to the price trend. Price alone: ${priceOnly.toFixed(2)}. With news: ${strength.toFixed(2)}.`,
    same_direction: () => 'News and price point the same way.',
    quiet: () => null,
    one_input: ({ cap }) => `Only one input is available, so strength is capped at ${cap.toFixed(2)}.`,
    no_data: () => 'Not enough price history or news.',
    empty: () => null
  },
  ruleLine: '',
  pastCalls: ({ matched, total, chance }) => `Past calls: ${matched} of ${total} matched (chance ${chance})`,
  pastCallsTooltip: '',
  pastCallsTitle: 'Past calls',
  reads: { signalBody: 'Each stock gets a Rise, Stable or Fall call for 1, 5 or 14 days, with the inputs that pushed it there.' } // LEGACY
}
