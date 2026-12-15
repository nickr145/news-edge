// rule_v5: a directional lean from two votes, news sentiment and price trend.
// Spec: docs/superpowers/specs/2026-11-30-honest-signal-design.md. Pure functions with no imports, so the Swift
// port can follow it line by line. The constants mirror `constants` in data/signal_cases.json (a test checks).
// Saved with every journal entry; only calls made by the current version count in the track record. Bump it with any change to the rule.
export const RULE_VERSION = 'rule_v5'

export const SIGNAL_CONSTANTS = {
  SENT_BIAS: 0.09, SENT_FULL: 0.20, EVIDENCE_K: 3,
  PRICE_FULL_Z: 2, LOOKBACK_MIN: 5, LOOKBACK_PER_HORIZON: 2, VOL_WINDOW: 60, MIN_BARS: 30,
  ONE_INPUT_CAP: 0.60, CAP_FULL_EVIDENCE: 0.5,
  THRESHOLD: 0.25, MODERATE: 0.45, STRONG: 0.70, VOTE_FLOOR: 0.10,
  RSI_HIGH: 70, RSI_LOW: 30,
  EXPLAIN_SAME: 0.02,
  JOURNAL_MIN_CALLS: 20, BAND_SIGMA: 0.5, CHANCE_RISE: 0.309, CHANCE_FALL: 0.309, CHANCE_STABLE: 0.383
}
const K = SIGNAL_CONSTANTS
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const round = (x, places) => { const f = 10 ** places; return Math.round(x * f) / f }

/** Sentiment vote in [-1, 1] and its evidence weight. Signals from 0 up to SENT_BIAS (VADER's positive skew) vote 0. */
export function sentimentVote(signal, events) {
  if (!(events > 0)) return { s: null, w: 0 }
  const w = events / (events + K.EVIDENCE_K)
  const raw = signal > K.SENT_BIAS ? (signal - K.SENT_BIAS) / K.SENT_FULL : signal >= 0 ? 0 : signal / K.SENT_FULL
  return { s: clamp(raw, -1, 1), w }
}

/** Price vote in [-1, 1]: the lookback return in units of the ticker's own volatility. null without enough bars. */
export function priceVote(horizonDays, closes) {
  const L = Math.max(K.LOOKBACK_MIN, K.LOOKBACK_PER_HORIZON * horizonDays)
  const n = closes.length
  if (n < K.MIN_BARS || n <= L) return null
  const rets = []
  for (let i = Math.max(1, n - K.VOL_WINDOW); i < n; i++) rets.push(closes[i] / closes[i - 1] - 1)
  const m = rets.reduce((a, b) => a + b, 0) / rets.length
  const sigma = Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1))
  if (!(sigma > 0)) return null
  const r = closes[n - 1] / closes[n - 1 - L] - 1
  const typical = sigma * Math.sqrt(L)
  return { p: clamp(r / typical / K.PRICE_FULL_Z, -1, 1), L, r, typical, sigma }
}

/**
 * The strength is rounded to 3 places first, and the verdict and the Moderate/Strong label are decided from that stored
 * value, never from the unrounded lean. So a lean of 0.2496 is a Rise of 0.250, not a Stable shown as 0.25, and what the
 * card prints (even cut to two decimals) can never sit on the other side of a threshold from the call.
 */
export function classify(lean) {
  const strength = round(Math.abs(lean), 3)
  const recommendation = strength < K.THRESHOLD ? 'STABLE' : lean > 0 ? 'RISE' : 'FALL'
  const strength_label = recommendation === 'STABLE' ? 'none' : strength >= K.STRONG ? 'strong' : strength >= K.MODERATE ? 'moderate' : 'weak'
  return { recommendation, strength, strength_label }
}

function evaluate({ horizonDays, signal, events, closes, rsi }) {
  const { s, w } = sentimentVote(signal, events)
  const pv = priceVote(horizonDays, closes)
  const p = pv ? pv.p : null

  let lean = 0
  let agreement = 'none'
  if (s != null && p != null) {
    const m = w * Math.abs(s) // the news weight: evidence times how far the vote is from neutral, so a neutral vote counts for nothing
    const lean0 = (m * s + p) / (1 + m)
    const agreeing = Math.max(0, Math.sign(lean0) * w * s) // news pushing the same way as the call
    // Agreeing news lifts the cap only once it is a real vote: nothing below the vote floor, then smoothly up to full at CAP_FULL_EVIDENCE.
    const lift = clamp((agreeing - K.VOTE_FLOOR) / (K.CAP_FULL_EVIDENCE - K.VOTE_FLOOR), 0, 1)
    const cap = K.ONE_INPUT_CAP + (1 - K.ONE_INPUT_CAP) * lift
    // Agreeing news weaker than the price vote cannot lower the call; it can only lift the cap. The label uses the same test.
    const floorBranch = s * p > 0 && Math.abs(s) < Math.abs(p)
    lean = floorBranch ? Math.sign(p) * Math.min(Math.abs(p), cap) : clamp(lean0, -cap, cap)
    // A vote under the floor is neutral first; "weaker" is the floor branch with both votes at or above it.
    agreement = Math.abs(s) < K.VOTE_FLOOR || Math.abs(p) < K.VOTE_FLOOR ? 'neutral' : floorBranch ? 'weaker' : s * p > 0 ? 'same' : 'opposite'
  } else if (p != null) {
    lean = clamp(p, -K.ONE_INPUT_CAP, K.ONE_INPUT_CAP)
    agreement = 'one_input'
  } else if (s != null) {
    lean = clamp(w * s, -K.ONE_INPUT_CAP, K.ONE_INPUT_CAP) // the cap relaxation needs both votes
    agreement = 'one_input'
  }

  const { recommendation, strength, strength_label } = classify(lean)
  return {
    recommendation,
    strength,
    strength_label,
    votes: { sentiment: s == null ? null : round(s, 3), price: p == null ? null : round(p, 3) },
    sentiment_weight: round(w, 3),
    agreement,
    rsi_note: rsi > K.RSI_HIGH ? 'overbought' : rsi < K.RSI_LOW ? 'oversold' : null,
    price_lookback_bars: pv ? pv.L : null,
    price_return: pv ? round(pv.r, 4) : null,
    price_typical_move: pv ? round(pv.typical, 4) : null,
    lean: round(lean, 3),
    price_daily_sigma: pv ? pv.sigma : null
  }
}

/**
 * The signal, plus what price alone would give: `price_only_strength` and `price_only_call`. It is the same rule run
 * again with the news removed (not a second copy of the formula), so the two can never drift apart. null without a
 * price vote.
 */
export function signalRule(args) {
  const out = evaluate(args)
  const alone = out.votes.price === null ? null : args.events > 0 ? evaluate({ ...args, events: 0, signal: 0 }) : out
  return { ...out, price_only_strength: alone && alone.strength, price_only_call: alone && alone.recommendation, rule_version: RULE_VERSION }
}
