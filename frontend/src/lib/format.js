/** '+1.23' / '−1.23' / '0.00'. A real minus sign, so direction never depends on colour alone. */
export const signed = (n, digits = 2) =>
  `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}`

/**
 * A strength or a vote as it is shown: cut off (not rounded) at two decimals, so a displayed number never reaches a
 * threshold the stored value has not (0.699 shows "0.69", a Stable 0.249 shows "0.24", a vote of -0.099 shows "-0.09").
 * Works on integer thousandths, which is how strengths and votes are stored, so there is no `x * 100` float error.
 */
export const cut2 = (x) => {
  const hundredths = Math.floor(Math.round(Math.abs(x) * 1000) / 10)
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`
}
/** A vote: cut2 with a sign ("+0.60", "−0.09", a real minus), and no sign when it cuts to zero. */
export const signedCut2 = (x) => {
  const t = cut2(x)
  return t === '0.00' ? t : `${x < 0 ? '−' : '+'}${t}`
}

export const usd = (n) => `$${Number(n).toFixed(2)}`

/** Latest close and its change vs the close before it, from price bars. `partial` says the last bar is still forming (market open). */
export function quoteFromBars(bars) {
  const closes = (bars || []).map((b) => Number(b.close)).filter(Number.isFinite)
  if (!closes.length) return null
  const price = closes[closes.length - 1]
  const prev = closes.length > 1 ? closes[closes.length - 2] : null
  return {
    price,
    change: prev == null ? null : price - prev,
    pct: prev == null || prev === 0 ? null : ((price - prev) / prev) * 100,
    closes,
    partial: Boolean(bars[bars.length - 1]?.partial),
  }
}
