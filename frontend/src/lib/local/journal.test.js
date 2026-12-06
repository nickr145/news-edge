import { describe, expect, it } from 'vitest'
import { predict, priceFeatures } from './analytics'
import { RULE_VERSION } from './signal'
import { JOURNAL_BARS, independentScored, loadJournal, matches, pastCalls, recordCall, saveJournal, scoreEntries } from './journal'

const day = (i) => `2026-02-${String(i + 1).padStart(2, '0')}`
const bar = (date, close) => ({ timestamp: `${date}T14:30:00.000Z`, close })
const barsFrom = (closes) => closes.map((close, i) => bar(day(i), close))
const call = (over = {}) => ({ ticker: 'AAPL', horizon: 5, day: day(0), call: 'RISE', lean: 0.5, lastBarDay: day(0), lastClose: 100, sigma: 0.01, ruleVersion: RULE_VERSION, ...over })
const scored = (i, over = {}) => ({ ...call({ day: day(i), lastBarDay: day(i) }), result: { r: 0.05, band: 0.011, matched: true, resolvedDay: day(i + 5) }, ...over })

// A real prediction, as the route returns it. 2026-02-06 is a Friday.
const prediction = (over = {}) => {
  const closes = Array.from({ length: 40 }, (_, i) => 100 + i)
  return { ...predict({ ticker: 'aapl', horizonDays: 5, signal: 0.3, events: 20, closes, lastBarDay: '2026-02-06', ewma1d: 0, ewma7d: 0, sentimentVolatility: 0, articleVolume24h: 0, price: priceFeatures([]), now: new Date('2026-02-06T21:00:00Z') }), ...over }
}

describe('recording calls', () => {
  it('records what predict returns', () => {
    const [e] = recordCall([], prediction())
    expect(e).toMatchObject({ ticker: 'AAPL', horizon: 5, day: '2026-02-06', call: 'RISE', lastBarDay: '2026-02-06', lastClose: 139 })
    expect(e.lean).toBeGreaterThan(0)
    expect(e.sigma).toBeGreaterThan(0)
  })

  it('records the version of the rule that made the call', () => {
    expect(recordCall([], prediction())[0].ruleVersion).toBe(RULE_VERSION)
    expect(recordCall([], prediction({ rule_version: 'rule_v3' }))[0].ruleVersion).toBe('rule_v3')
    expect(recordCall([], prediction({ rule_version: undefined }))[0].ruleVersion).toBeNull() // unknown, so never counted
  })

  it('records the news-free call and the three inputs behind the call, as the prediction carries them', () => {
    const p = prediction()
    const [e] = recordCall([], p)
    expect(e.priceOnlyCall).toBe(p.price_only_call)
    expect(['RISE', 'FALL', 'STABLE']).toContain(e.priceOnlyCall)
    expect(e.priceVote).toBe(p.votes.price)
    expect(e.newsVote).toBe(p.votes.sentiment)
    expect(e.eventCount).toBe(20)
    const [x] = recordCall([], prediction({ price_only_call: 'STABLE', votes: { sentiment: 0.4, price: -0.2 }, events: 12 }))
    expect(x).toMatchObject({ priceOnlyCall: 'STABLE', priceVote: -0.2, newsVote: 0.4, eventCount: 12 })
  })

  it('keeps a vote or an event count of zero as zero, not as missing', () => {
    const [e] = recordCall([], prediction({ votes: { sentiment: 0, price: 0 }, events: 0 }))
    expect(e).toMatchObject({ priceVote: 0, newsVote: 0, eventCount: 0 })
  })

  it('stores null for whatever the prediction lacks: no news vote, no votes at all, no news-free call, no event count', () => {
    expect(recordCall([], prediction({ votes: { sentiment: null, price: 0.5 } }))[0]).toMatchObject({ newsVote: null, priceVote: 0.5 })
    expect(recordCall([], prediction({ votes: { price: 0.3 } }))[0]).toMatchObject({ newsVote: null, priceVote: 0.3 })
    expect(recordCall([], prediction({ votes: undefined }))[0]).toMatchObject({ newsVote: null, priceVote: null })
    expect(recordCall([], prediction({ price_only_call: undefined }))[0].priceOnlyCall).toBeNull()
    expect(recordCall([], prediction({ events: undefined }))[0].eventCount).toBeNull()
    const bare = recordCall([], prediction({ price_only_call: undefined, votes: undefined, events: undefined }))
    expect(bare).toHaveLength(1) // still recorded: these fields are extra, the call can be scored without them
    expect(bare[0]).toMatchObject({ priceOnlyCall: null, priceVote: null, newsVote: null, eventCount: null })
  })

  it('a rerun on the same bar replaces the news-free call and the inputs with the newer ones', () => {
    const first = recordCall([], prediction({ price_only_call: 'RISE', votes: { sentiment: 0.1, price: 0.5 }, events: 5 }))
    const next = recordCall(first, prediction({ price_only_call: 'STABLE', votes: { sentiment: -0.6, price: 0.1 }, events: 9 }))
    expect(next).toHaveLength(1)
    expect(next[0]).toMatchObject({ priceOnlyCall: 'STABLE', priceVote: 0.1, newsVote: -0.6, eventCount: 9 })
  })

  it('scoring keeps the news-free call and the inputs on the resolved entry', () => {
    const entries = recordCall([], prediction({ price_only_call: 'FALL', votes: { sentiment: 0.2, price: -0.4 }, events: 7, last_close: 100, last_bar_day: day(0), price_daily_sigma: 0.01 }))
    const [e] = scoreEntries(entries, 'AAPL', barsFrom([100, 101, 102, 103, 104, 106]))
    expect(e.result).toBeDefined()
    expect(e).toMatchObject({ priceOnlyCall: 'FALL', priceVote: -0.4, newsVote: 0.2, eventCount: 7 })
  })

  it('a rerun under a newer rule on the same bar replaces the older entry instead of sitting beside it', () => {
    const old = recordCall([], prediction({ rule_version: 'rule_v3' }))
    const next = recordCall(old, prediction())
    expect(next).toHaveLength(1)
    expect(next[0].ruleVersion).toBe(RULE_VERSION)
  })

  it('a rerun on the same bar overwrites, a different horizon does not', () => {
    const p = prediction()
    const once = recordCall([], p)
    expect(recordCall(once, p)).toHaveLength(1)
    expect(recordCall(once, { ...p, horizon_days: 14 })).toHaveLength(2)
  })

  it('a different ticker is a different entry', () => {
    const once = recordCall([], prediction())
    expect(recordCall(once, prediction({ ticker: 'MSFT' }))).toHaveLength(2)
  })

  it('a run on a day with no new bar (weekend or holiday) overwrites, never duplicates; the next bar starts a new entry', () => {
    const fri = prediction()
    const sat = prediction({ predicted_at: '2026-02-07T10:00:00.000Z', lean: 0.7 })   // same last bar (Friday)
    const sun = prediction({ predicted_at: '2026-02-08T10:00:00.000Z', lean: 0.8 })
    const weekend = recordCall(recordCall(recordCall([], fri), sat), sun)
    expect(weekend).toHaveLength(1)
    expect(weekend[0]).toMatchObject({ lastBarDay: '2026-02-06', day: '2026-02-08', lean: 0.8 }) // the latest run of that bar wins
    const mon = prediction({ predicted_at: '2026-02-09T15:00:00.000Z', last_bar_day: '2026-02-09', last_close: 141 })
    expect(recordCall(weekend, mon)).toHaveLength(2)
  })

  it('skips a prediction that cannot be scored later (no price vote, no last bar, no close)', () => {
    const entries = []
    expect(recordCall(entries, prediction({ price_daily_sigma: null }))).toBe(entries)
    expect(recordCall(entries, prediction({ last_bar_day: null }))).toBe(entries)
    expect(recordCall(entries, prediction({ last_close: null }))).toBe(entries)
    expect(recordCall(entries, prediction({ last_close: 0 }))).toBe(entries)
  })

  it('does not mutate the journal it was given', () => {
    const entries = [call()]
    const copy = JSON.parse(JSON.stringify(entries))
    recordCall(entries, prediction())
    expect(entries).toEqual(copy)
  })
})

describe('scoring', () => {
  it('matches: Rise above the band, Fall below it, Stable inside it (edges included for Stable)', () => {
    expect(matches('RISE', 0.02, 0.01)).toBe(true)
    expect(matches('RISE', 0.01, 0.01)).toBe(false)
    expect(matches('FALL', -0.02, 0.01)).toBe(true)
    expect(matches('FALL', -0.01, 0.01)).toBe(false)
    expect(matches('FALL', 0.02, 0.01)).toBe(false)
    expect(matches('STABLE', 0.01, 0.01)).toBe(true)
    expect(matches('STABLE', -0.01, 0.01)).toBe(true)
    expect(matches('STABLE', 0.02, 0.01)).toBe(false)
  })

  it('resolves at exactly `horizon` bars after the call and measures from lastClose', () => {
    const entries = [call()]
    expect(scoreEntries(entries, 'AAPL', barsFrom([100, 101, 102, 103, 104]))).toBe(entries) // bar 5 does not exist yet
    const [e] = scoreEntries(entries, 'AAPL', barsFrom([100, 101, 102, 103, 104, 106]))
    expect(e.result.r).toBeCloseTo(0.06, 12)
    expect(e.result.band).toBeCloseTo(0.5 * 0.01 * Math.sqrt(5), 12)
    expect(e.result.matched).toBe(true)
    expect(e.result.resolvedDay).toBe(day(5))
    expect(entries[0].result).toBeUndefined() // input not mutated
  })

  it('uses the bar `horizon` after the call, not a later one (no look-ahead)', () => {
    const [e] = scoreEntries([call()], 'AAPL', barsFrom([100, 101, 102, 103, 104, 106, 90, 80]))
    expect(e.result.r).toBeCloseTo(0.06, 12)
    expect(e.result.resolvedDay).toBe(day(5))
  })

  it('measures from the close the call was made at, even when that differs from the bar close', () => {
    const [e] = scoreEntries([call({ lastClose: 102 })], 'AAPL', barsFrom([100, 101, 102, 103, 104, 106]))
    expect(e.result.r).toBeCloseTo(106 / 102 - 1, 12)
  })

  it('counts bars, not calendar days: a 1-day call made on a Friday resolves with Monday\'s close', () => {
    const fri = call({ horizon: 1, day: '2026-02-06', lastBarDay: '2026-02-06', lastClose: 100 })
    const thuFri = [bar('2026-02-05', 99), bar('2026-02-06', 100)]
    expect(scoreEntries([fri], 'AAPL', thuFri)).toEqual([fri]) // no Monday bar yet: unresolved, however many days have passed
    const [e] = scoreEntries([fri], 'AAPL', [...thuFri, bar('2026-02-09', 106)])
    expect(e.result.resolvedDay).toBe('2026-02-09')
    expect(e.result.r).toBeCloseTo(0.06, 12)
  })

  it('a 5-day call across a holiday gap still resolves 5 bars later', () => {
    const entry = call({ lastBarDay: '2026-02-13', day: '2026-02-13' }) // Friday before Presidents Day (no bar on the 16th)
    const bars = ['2026-02-13', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-23'].map((d, i) => bar(d, 100 + i))
    const [e] = scoreEntries([entry], 'AAPL', bars)
    expect(e.result.resolvedDay).toBe('2026-02-23')
    expect(e.result.r).toBeCloseTo(0.05, 12)
  })

  it('only scores the matching ticker and never rescoring', () => {
    const six = barsFrom([100, 101, 102, 103, 104, 106])
    const [msft] = scoreEntries([call({ ticker: 'MSFT' })], 'AAPL', six)
    expect(msft.result).toBeUndefined()
    const done = scoreEntries([call()], 'AAPL', six)
    expect(scoreEntries(done, 'AAPL', barsFrom([100, 101, 102, 103, 104, 90]))[0].result.r).toBeCloseTo(0.06, 12)
  })

  it('never scores a call against a bar other than its own: a bar that is not loaded leaves it unscored', () => {
    // bars: Thu 5th, Fri 6th, Mon 9th ... a week of them
    const week = ['2026-02-05', '2026-02-06', '2026-02-09', '2026-02-10', '2026-02-11', '2026-02-12', '2026-02-13'].map((d, i) => bar(d, 100 + i))
    const unscored = (lastBarDay, horizon = 1) => {
      const entries = [call({ lastBarDay, day: lastBarDay, horizon })]
      expect(scoreEntries(entries, 'AAPL', week), lastBarDay).toBe(entries) // the very same array: nothing was scored
    }
    unscored('2025-01-02')   // older than every loaded bar (for example outside the window the page fetched)
    unscored('2026-02-04')   // the day before the first loaded bar
    unscored('2026-02-07')   // a Saturday: not a bar, so not the Friday before it and not the Monday after it
    unscored('2026-02-08')   // a Sunday
    unscored('2026-03-01')   // after the last loaded bar
    // and the same call is scored once its own bar is there
    expect(scoreEntries([call({ lastBarDay: '2026-02-06', horizon: 1 })], 'AAPL', week)[0].result.resolvedDay).toBe('2026-02-09')
  })

  it('a call whose bar is loaded but whose resolving bar is not yet stays unscored, not scored against the last bar it has', () => {
    const thru = ['2026-02-09', '2026-02-10', '2026-02-11'].map((d, i) => bar(d, 100 + i))
    const entries = [call({ lastBarDay: '2026-02-10', horizon: 5 })]
    expect(scoreEntries(entries, 'AAPL', thru)).toBe(entries)
  })

  it('a call 200 bars back resolves with the last 400 bars, and stays unscored with only the last 90 (why the journal fetches its own)', () => {
    const d = (i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10)
    const all = Array.from({ length: 500 }, (_, i) => bar(d(i), 100 + i))
    const entries = [call({ lastBarDay: d(300), day: d(300) })] // 200 bars before the end; resolving bar is 195 back
    expect(scoreEntries(entries, 'AAPL', all.slice(-90))).toBe(entries)
    const [e] = scoreEntries(entries, 'AAPL', all.slice(-400))
    expect(e.result.resolvedDay).toBe(d(305))
  })

  it('a call older than the 400 bars the journal loads stays unscored, rather than being scored against a wrong bar', () => {
    const d = (i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10)
    const all = Array.from({ length: 500 }, (_, i) => bar(d(i), 100 + i))
    const entries = [call({ lastBarDay: d(50), day: d(50) })] // 450 bars back: before the first loaded bar (d(100))
    expect(scoreEntries(entries, 'AAPL', all.slice(-JOURNAL_BARS))).toBe(entries)
    expect(scoreEntries([call({ lastBarDay: d(100), day: d(100) })], 'AAPL', all.slice(-JOURNAL_BARS))[0].result.resolvedDay).toBe(d(105)) // the oldest loaded bar scores
  })

  it('JOURNAL_BARS covers at least a year of trading days', () => {
    expect(JOURNAL_BARS).toBeGreaterThanOrEqual(250)
  })
})

describe('independent calls and the summary', () => {
  it('keeps non-overlapping windows per ticker and horizon, earliest first', () => {
    const daily = Array.from({ length: 22 }, (_, i) => scored(i))
    expect(independentScored(daily).map((e) => e.lastBarDay)).toEqual([day(0), day(5), day(10), day(15), day(20)])
  })

  it('does not depend on the order entries are stored in', () => {
    const daily = Array.from({ length: 22 }, (_, i) => scored(i)).reverse()
    expect(independentScored(daily)).toHaveLength(5)
  })

  it('different tickers and horizons are counted separately', () => {
    const list = [scored(0), scored(1), scored(0, { ticker: 'MSFT' }), scored(0, { horizon: 14, result: { r: 0, band: 0, matched: false, resolvedDay: day(14) } })]
    expect(independentScored(list)).toHaveLength(3)
  })

  it('counts only calls made by the current rule: older versions, other versions and unversioned entries are kept but not counted', () => {
    const calls = (n, over) => Array.from({ length: n }, (_, k) => scored(0, { ticker: `T${k}${over.ruleVersion}`, ...over }))
    const current = calls(20, { ruleVersion: RULE_VERSION })
    const others = [...calls(15, { ruleVersion: 'rule_v3' }), ...calls(15, { ruleVersion: undefined }), ...calls(5, { ruleVersion: 'rule_v99' })]
    expect(pastCalls([...current, ...others])).toMatchObject({ total: 20 })
    expect(pastCalls(others)).toBeNull()                       // 35 scored calls, none from this rule
    expect(pastCalls([...calls(19, { ruleVersion: RULE_VERSION }), ...others])).toBeNull() // 19 current + 35 others is still under 20
    expect(independentScored(others)).toEqual([])
  })

  it('entries without the news-free call or the inputs (saved before they existed) count in the track record like any other', () => {
    const bare = (k) => scored(0, { ticker: `T${k}` })                                                      // no priceOnlyCall, priceVote, newsVote or eventCount
    const full = (k) => scored(0, { ticker: `U${k}`, priceOnlyCall: 'STABLE', priceVote: 0.1, newsVote: 0.5, eventCount: 12 })
    const nulls = (k) => scored(0, { ticker: `V${k}`, priceOnlyCall: null, priceVote: null, newsVote: null, eventCount: null })
    const mix = [...Array.from({ length: 7 }, (_, k) => bare(k)), ...Array.from({ length: 7 }, (_, k) => full(k)), ...Array.from({ length: 6 }, (_, k) => nulls(k))]
    expect(pastCalls(mix)).toMatchObject({ total: 20 })
    expect(independentScored(mix)).toHaveLength(20)
  })

  it('shows nothing below 20 scored calls, including an empty or half-written journal; shows from exactly 20', () => {
    const calls = (n) => Array.from({ length: n }, (_, k) => scored(0, { ticker: `T${k}` }))
    expect(pastCalls(calls(19))).toBeNull()
    expect(pastCalls(calls(20))).toMatchObject({ total: 20 })
    expect(pastCalls([])).toBeNull()
    expect(pastCalls([{}, { result: {} }, call()])).toBeNull() // unscored or malformed entries are ignored, not counted, not a crash
  })

  it('ignores scored-looking entries that are missing a resolution day, however many there are', () => {
    const halfWritten = Array.from({ length: 25 }, (_, k) => ({ ...call({ ticker: `T${k}` }), result: { matched: true } }))
    expect(independentScored(halfWritten)).toEqual([])
    expect(pastCalls(halfWritten)).toBeNull()
  })

  it('summarises 11 of 24 with the chance baseline (12 Rise at 30.9% + 12 Stable at 38.3% = 8.3, shown as 8)', () => {
    const list = Array.from({ length: 24 }, (_, k) => scored(0, { ticker: `T${k}`, call: k < 12 ? 'RISE' : 'STABLE', result: { r: 0, band: 0, matched: k < 11, resolvedDay: day(5) } }))
    expect(pastCalls(list)).toEqual({ total: 24, matched: 11, chance: 8 })
  })

  it('rounds the chance figure to the nearest whole call (23 Stable calls: 8.8, shown as 9)', () => {
    const list = Array.from({ length: 23 }, (_, k) => scored(0, { ticker: `T${k}`, call: 'STABLE' }))
    expect(pastCalls(list).chance).toBe(9)
  })

  it('uses the Fall baseline for Fall calls', () => {
    const list = Array.from({ length: 20 }, (_, k) => scored(0, { ticker: `T${k}`, call: k < 10 ? 'FALL' : 'STABLE' }))
    expect(pastCalls(list).chance).toBe(Math.round(10 * 0.309 + 10 * 0.383))
  })
})

describe('storage', () => {
  const store = (initial) => { const m = new Map(initial ? [['ne.journal.v1', initial]] : []); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) } }
  it('round-trips and survives corrupt data or a failing store', () => {
    const s = store()
    saveJournal([call()], s)
    expect(loadJournal(s)).toEqual([call()])
    expect(loadJournal(store('not json'))).toEqual([])
    expect(loadJournal(store('{"a":1}'))).toEqual([])
    expect(loadJournal(store('[1,null,{"ticker":"AAPL"}]'))).toEqual([{ ticker: 'AAPL' }]) // only objects survive
    expect(() => saveJournal([call()], { setItem() { throw new Error('quota') } })).not.toThrow()
  })
  it('with no storage given, reads and writes the global localStorage', () => {
    const s = store()
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: s })
    try {
      saveJournal([call()])
      expect(loadJournal()).toEqual([call()])
      expect(loadJournal(store())).toEqual([]) // and a store that is passed wins over the global
    } finally {
      if (real) Object.defineProperty(globalThis, 'localStorage', real); else delete globalThis.localStorage
    }
  })

  it('never throws when merely touching localStorage throws (site data blocked)', () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError') } })
    try {
      expect(loadJournal()).toEqual([])
      expect(() => saveJournal([call()])).not.toThrow()
    } finally {
      if (real) Object.defineProperty(globalThis, 'localStorage', real); else delete globalThis.localStorage
    }
  })
})
