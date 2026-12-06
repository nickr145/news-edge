// The signal journal: each call is saved on the device and scored once the price has had `horizon` bars to move.
// Spec: "Signal journal". Pure functions over an array of entries, plus two storage helpers that never throw.
import { RULE_VERSION, SIGNAL_CONSTANTS as K } from './signal'

const KEY = 'ne.journal.v1'
export const JOURNAL_BARS = 400 // bars the page asks for when scoring: a slice of history it already cached
const CHANCE = { RISE: K.CHANCE_RISE, FALL: K.CHANCE_FALL, STABLE: K.CHANCE_STABLE }

// `storage` is read inside the try: browsers can throw on merely touching `localStorage` (site data blocked).
export function loadJournal(storage) {
  try {
    const v = JSON.parse((storage ?? globalThis.localStorage).getItem(KEY) || '[]')
    return Array.isArray(v) ? v.filter((e) => e && typeof e === 'object') : []
  } catch { return [] }
}

export function saveJournal(entries, storage) {
  try { (storage ?? globalThis.localStorage).setItem(KEY, JSON.stringify(entries)) } catch { /* private mode or quota: the journal is a convenience */ }
}

/**
 * One entry per ticker, horizon and last bar. A run on a weekend or holiday sees the same last bar as the run before it,
 * so it overwrites that entry instead of adding a duplicate; the next trading day's bar starts a new one. A call with
 * no price vote cannot be scored, so it is skipped.
 */
export function recordCall(entries, p) {
  if (!p.last_bar_day || !(p.last_close > 0) || !(p.price_daily_sigma > 0)) return entries
  const entry = {
    ticker: p.ticker, horizon: p.horizon_days, day: String(p.predicted_at).slice(0, 10), call: p.recommendation, lean: p.lean,
    lastBarDay: p.last_bar_day, lastClose: p.last_close, sigma: p.price_daily_sigma,
    ruleVersion: p.rule_version ?? null, // which rule made the call; only calls by the current rule count in the track record
    // What the call was made from, so the call without news can later be scored against the same outcome. Each is null
    // when the prediction lacks it (entries saved before these fields existed have none); a vote of 0 stays 0.
    priceOnlyCall: p.price_only_call ?? null, priceVote: p.votes?.price ?? null, newsVote: p.votes?.sentiment ?? null, eventCount: p.events ?? null
  }
  const same = (e) => e.ticker === entry.ticker && e.horizon === entry.horizon && e.lastBarDay === entry.lastBarDay
  return [...entries.filter((e) => !same(e)), entry]
}

export const matches = (call, r, band) => (call === 'RISE' ? r > band : call === 'FALL' ? r < -band : Math.abs(r) <= band)

/**
 * Resolves the entries of `ticker` that the bars now cover: the close `horizon` BARS after the call's bar (a weekend
 * or holiday is not a bar), measured from the close the call was made at. Returns the same array when nothing changed.
 */
export function scoreEntries(entries, ticker, bars) {
  const days = bars.map((b) => String(b.timestamp).slice(0, 10))
  let changed = false
  const next = entries.map((e) => {
    if (e.ticker !== ticker || e.result) return e
    const i = days.indexOf(e.lastBarDay)
    if (i < 0 || i + e.horizon >= bars.length) return e
    const r = bars[i + e.horizon].close / e.lastClose - 1
    const band = K.BAND_SIGMA * e.sigma * Math.sqrt(e.horizon)
    changed = true
    return { ...e, result: { r, band, matched: matches(e.call, r, band), resolvedDay: days[i + e.horizon] } }
  })
  return changed ? next : entries
}

/**
 * Scored calls made by the current rule, thinned per ticker and horizon so no two counted calls share a price window.
 * Entries from another rule version (or from before versions were saved) stay in storage but are not counted: the
 * track record says how well this rule did, not how well an earlier one did.
 */
export function independentScored(entries) {
  const groups = new Map()
  for (const e of entries) {
    if (e.ruleVersion !== RULE_VERSION || !e.result || !e.lastBarDay || !e.result.resolvedDay) continue
    const key = `${e.ticker}|${e.horizon}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(e)
  }
  const kept = []
  for (const list of groups.values()) {
    list.sort((a, b) => a.lastBarDay.localeCompare(b.lastBarDay))
    let until = ''
    for (const e of list) {
      if (e.lastBarDay >= until) { kept.push(e); until = e.result.resolvedDay }
    }
  }
  return kept
}

/** null until there are JOURNAL_MIN_CALLS independent scored calls; `chance` is the expected number of matches by luck. */
export function pastCalls(entries) {
  const calls = independentScored(entries)
  if (calls.length < K.JOURNAL_MIN_CALLS) return null
  return {
    total: calls.length,
    matched: calls.filter((e) => e.result.matched).length,
    chance: Math.round(calls.reduce((sum, e) => sum + CHANCE[e.call], 0))
  }
}
