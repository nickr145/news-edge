// Turns a prediction into what the strip and the card show. Pure, and string-free: every word comes from copy.js, and
// every number comes from the rule's own output (nothing here recomputes the rule).
import { SIGNAL_CONSTANTS as K } from './local/signal'
import { copy } from './copy'

const TONE = { RISE: 'rise', FALL: 'fall', STABLE: 'stable' }
const clamp01 = (x) => Math.max(0, Math.min(1, Number(x) || 0))
const SAME = 0.02 // strengths closer than this count as unchanged

/** Why the strength is what it is, compared with what price alone would give (`price_only_strength`, from the rule). */
export function explainKind(p) {
  if (!p) return 'empty'
  const s = p.votes?.sentiment, pr = p.votes?.price
  if (s == null && pr == null) return 'no_data'
  if (s == null || pr == null) return 'one_input'
  const delta = p.strength - p.price_only_strength
  if (Math.abs(delta) <= SAME) return p.agreement === 'same' ? 'same_direction' : 'unchanged'
  if (delta > 0) return 'raised'
  return p.agreement === 'opposite' ? 'opposite' : p.agreement === 'neutral' ? 'quiet' : 'weaker'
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
    agreementText: copy.agreement[p.agreement],
    agreementNote: p.agreement === 'same' ? copy.agreementNote : '',
    explainKind: kind,
    explanation: copy.explain[kind]({ strength: p.strength, priceOnly: priceOnlyStrength, cap: K.ONE_INPUT_CAP }),
    priceOnlyStrength,
    rsiText: p.rsi_note ? copy.rsi[p.rsi_note] : null
  }
}
