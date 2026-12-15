// Turns a prediction into what the strip and the card show. Pure, and string-free: every word comes from copy.js, and
// every number comes from the rule's own output (nothing here recomputes the rule).
import { SIGNAL_CONSTANTS as K } from './local/signal'
import { copy } from './copy'

const TONE = { RISE: 'rise', FALL: 'fall', STABLE: 'stable' }
const AGREES = new Set(['same', 'weaker']) // news on the price vote's side, stronger or weaker than it
const clamp01 = (x) => Math.max(0, Math.min(1, Number(x) || 0))

/**
 * What the news did to the call, from the rule run with and without it (`price_only_call` and `price_only_strength`):
 * a different verdict comes first, then the strength. 'quiet' means the same verdict and the same strength.
 */
export function explainKind(p) {
  if (!p) return 'empty'
  const s = p.votes?.sentiment, pr = p.votes?.price
  if (s == null && pr == null) return 'no_data'
  if (s == null || pr == null) return 'one_input'
  if (p.recommendation !== p.price_only_call) return 'verdict_changed'
  const delta = p.strength - p.price_only_strength
  // in thousandths: strengths are rounded to 3 places, so a gap of 0.020 must not depend on float noise
  if (Math.round(Math.abs(delta) * 1000) <= Math.round(K.EXPLAIN_SAME * 1000)) return AGREES.has(p.agreement) ? 'same_direction' : 'quiet'
  if (delta > 0) return 'raised'
  // Only news against the price vote (or too small to count as a vote) can lower a call; agreeing news never does.
  return p.agreement === 'opposite' ? 'opposite' : 'diluted'
}

// A neutral label means a vote under the floor; which one decides the wording, so the row never implies the news is ignored.
function neutralReason(p) {
  const news = Math.abs(p.votes?.sentiment) < K.VOTE_FLOOR, price = Math.abs(p.votes?.price) < K.VOTE_FLOOR
  return news && price ? 'both' : news ? 'news' : 'price'
}

// The direction row. A verdict change wins over the neutral wording: opposing news under the vote floor can still turn a weak
// call into Stable, and the row must not call that news typical while the line under it says it changed the call.
function agreementTextFor(p, kind) {
  if (p.agreement !== 'neutral') return copy.agreement[p.agreement]
  const s = p.votes?.sentiment, pr = p.votes?.price
  if (kind === 'verdict_changed' && Math.abs(s) < K.VOTE_FLOOR && s * pr < 0) return copy.agreement.opposite
  return copy.agreement.neutral[neutralReason(p)]
}

function newsRow(p) {
  const vote = p.votes?.sentiment
  if (vote == null) return { state: 'none', vote: null, text: copy.news.none }
  const args = { signal: p.sentiment_score, events: p.events, vote, weight: p.sentiment_weight }
  return vote === 0 ? { state: 'quiet', ...args, text: copy.news.quiet(args) } : { state: 'active', ...args, text: copy.news.active(args) }
}

function priceRow(p) {
  const vote = p.votes?.price
  if (vote == null) return { state: 'none', vote: null, text: copy.price.none }
  return { state: 'active', vote, text: copy.price.active({ bars: p.price_lookback_bars, ret: p.price_return, typical: p.price_typical_move }) }
}

export function signalView(p, { predicting = false } = {}) {
  if (!p) {
    return { empty: true, predicting, news: { state: 'none', text: copy.rowEmpty }, price: { state: 'none', text: copy.rowEmpty }, explainKind: 'empty', explanation: null }
  }
  const kind = explainKind(p)
  const horizon = p.horizonDays ?? p.horizon_days
  const priceOnlyStrength = p.price_only_strength ?? null
  return {
    empty: false,
    predicting,
    call: p.recommendation,
    word: copy.verdict[p.recommendation],
    arrow: copy.arrow[p.recommendation],
    tone: TONE[p.recommendation] || 'stable',
    strength: p.strength,
    strengthLabel: p.strength_label,
    meterScale: clamp01(p.strength),
    horizon,
    strengthText: copy.strengthLine({ label: copy.strengthWord[p.strength_label], horizon, strength: p.strength }),
    news: newsRow(p),
    price: priceRow(p),
    agreement: p.agreement,
    agreementText: agreementTextFor(p, kind),
    agreementNote: AGREES.has(p.agreement) ? copy.agreementNote : '',
    explainKind: kind,
    explanation: copy.explain[kind]({ strength: p.strength, priceOnly: priceOnlyStrength, call: p.recommendation, priceOnlyCall: p.price_only_call, cap: K.ONE_INPUT_CAP }),
    priceOnlyStrength,
    rsiText: p.rsi_note ? copy.rsi[p.rsi_note] : null
  }
}
