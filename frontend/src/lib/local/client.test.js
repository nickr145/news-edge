import { beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../api/proxy.mjs'
import { priceFeatures } from './analytics'
import { createLocalApi } from './client'
import { createSources } from './sources'

// ---- fixtures -------------------------------------------------------------
const NOW = new Date('2026-11-12T12:00:00Z')
const BASE = new Date('2026-11-11T12:00:00Z') // yesterday noon UTC, so a/b/d share a UTC day
const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), keys: () => [...m.keys()] } }
const score = vi.fn((h) => (h.includes('good') ? 0.8 : h.includes('bad') ? -0.6 : 0))

const search = (items) => JSON.stringify({ news: items.map(({ title, publisher = 'Zacks', time, tickers = ['AAPL'] }) => ({ uuid: `${title}|${publisher}`, title, publisher, link: `https://x.test/${title.replace(/\W/g, '')}${publisher}`, providerPublishTime: Math.floor(time.getTime() / 1000), relatedTickers: tickers })) })
const chart = (closes, stamps) => JSON.stringify({ chart: { result: [{ timestamp: stamps, indicators: { quote: [{ open: closes, high: closes, low: closes, close: closes, volume: closes.map(() => 1) }] } }] } })
const nasdaqJSON = JSON.stringify({ data: { tradesTable: { rows: [
  { date: '11/11/2026', close: '$355.63', volume: '34,453,480', open: '$349.545', high: '$355.91', low: '$349.325' },
  { date: '11/10/2026', close: '$348.51', volume: '29,756,060', open: '$351.35', high: '$353.87', low: '$346.4605' },
  { date: '11/09/2026', close: 'N/A', volume: '1', open: '$1', high: '$1', low: '$1' }] } } })
const RSS = `<?xml version="1.0"?><rss><channel>
<item><title>Apple unveils new chip - The Verge</title><link>https://g.test/1</link><pubDate>Mon, 09 Nov 2026 10:00:00 GMT</pubDate><source url="x">The Verge</source></item>
<item><title><![CDATA[AAPL shares climb on services growth - Reuters]]></title><link>https://g.test/2</link><pubDate>Tue, 10 Nov 2026 10:00:00 GMT</pubDate><source url="x">Reuters</source></item>
<item><title>Oil prices slide again - Bloomberg</title><link>https://g.test/3</link><pubDate>Tue, 10 Nov 2026 12:00:00 GMT</pubDate><source url="x">Bloomberg</source></item>
</channel></rss>`

/** fetch stub: routes on the proxy's `target` param; records hits. */
function net(routes) {
  const hits = {}
  const fn = async (url) => {
    const target = new URL(url, 'http://x').searchParams.get('target')
    hits[target] = (hits[target] || 0) + 1
    const r = routes[target]
    if (!r || r === 'down') throw new TypeError('network down')
    const { status = 200, body = '' } = typeof r === 'function' ? r(url) : r
    return { ok: status >= 200 && status < 300, status, text: async () => body }
  }
  fn.hits = hits
  return fn
}
const make = (routes, extra = {}) => { const fetchImpl = net(routes); const storage = memStorage(); return { fetchImpl, storage, api: createLocalApi({ fetchImpl, storage, score, companyName: () => 'Apple Inc.', now: () => NOW, ...extra }) } }

beforeEach(() => { score.mockClear() })

// ---- parsing --------------------------------------------------------------
describe('sources parsing', () => {
  const src = createSources({ fetchImpl: net({}) })
  it('nasdaq rows: skips bad rows, returns oldest first', () => {
    const bars = src.parseNasdaq(nasdaqJSON)
    expect(bars.map((b) => b.close)).toEqual([348.51, 355.63])
    expect(bars[0].volume).toBe(29_756_060)
    expect(src.parseNasdaq('<html>blocked</html>')).toEqual([])
    expect(src.parseNasdaq('{"data":{"tradesTable":null}}')).toEqual([])
  })
  it('google RSS: strips publisher suffix, CDATA, sorts, tags by mention, limits', () => {
    const items = src.parseGoogleRSS(RSS, 'AAPL', 'Apple Inc.', 30)
    expect(items.map((i) => i.headline)).toEqual(['Oil prices slide again', 'AAPL shares climb on services growth', 'Apple unveils new chip'])
    expect(items.map((i) => i.source)).toEqual(['Bloomberg', 'Reuters', 'The Verge'])
    expect(items.map((i) => i.symbols)).toEqual([[], ['AAPL'], ['AAPL']])
    expect(src.parseGoogleRSS(RSS, 'AAPL', null, 1)).toHaveLength(1)
  })
})

// ---- price sources --------------------------------------------------------
describe('bars', () => {
  it('skips null candles', async () => {
    const { api } = make({ chart: { body: chart([1, null, 3], [1767225600, 1767312000, 1767398400]) } })
    const { data } = await api.get('/api/price/AAPL/bars', { params: { limit: 10 } })
    expect(data.map((b) => b.close)).toEqual([1, 3])
  })
  it('limit only slices: 400 on a 300-bar history returns all 300, 30 returns the last 30', async () => {
    const closes = Array.from({ length: 300 }, (_, i) => 100 + i)
    const stamps = closes.map((_, i) => 1735689600 + i * 86400)
    const { api } = make({ chart: { body: chart(closes, stamps) } })
    expect((await api.get('/api/price/AAPL/bars', { params: { limit: 400 } })).data).toHaveLength(300)
    expect((await api.get('/api/price/AAPL/bars', { params: { limit: 30 } })).data.map((b) => b.close)).toEqual(closes.slice(-30))
  })
  it('falls back Yahoo -> Nasdaq -> cache -> error', async () => {
    const storage = memStorage()
    const a = createLocalApi({ fetchImpl: net({ chart: { status: 500 }, nasdaq: { body: nasdaqJSON } }), storage, now: () => NOW })
    expect((await a.get('/api/price/AAPL/bars')).data.map((b) => b.close)).toEqual([348.51, 355.63])
    const b = createLocalApi({ fetchImpl: net({ chart: 'down', nasdaq: 'down' }), storage, now: () => NOW })
    expect((await b.get('/api/price/AAPL/bars')).data.map((x) => x.close)).toEqual([348.51, 355.63]) // served from localStorage
    const c = createLocalApi({ fetchImpl: net({ chart: 'down', nasdaq: 'down' }), storage: memStorage(), now: () => NOW })
    await expect(c.get('/api/price/AAPL/bars')).rejects.toThrow()
  })
  it('unknown symbol yields [] not an error (Yahoo 404, Nasdaq no rows)', async () => {
    const { api } = make({ chart: { status: 404 }, nasdaq: { body: '{"data":{"tradesTable":{"rows":[]}}}' } })
    expect((await api.get('/api/price/ZZZZQ/bars')).data).toEqual([])
  })
  it('risk of identical series: beta 1, no drawdown', async () => {
    const closes = Array.from({ length: 40 }, (_, i) => 100 + i), stamps = closes.map((_, i) => 1767225600 + i * 86400)
    const { api } = make({ chart: { body: chart(closes, stamps) } })
    const { data } = await api.get('/api/price/AAPL/risk', { params: { benchmark: 'SPY' } })
    expect(data.beta_to_benchmark).toBeCloseTo(1, 9); expect(data.max_drawdown).toBe(0); expect(data.high_water_mark).toBe(139)
  })
})

// ---- news store + endpoints ----------------------------------------------
const ago = (ms, from = BASE) => new Date(from.getTime() - ms)
const H = 3_600_000, D = 86_400_000

describe('news cache', () => {
  it('scores only new articles and merges across reloads', async () => {
    const first = search([{ title: 'AAPL good one', time: BASE }])
    const routes = { search: { body: first }, gnews: 'down' }
    const { api, storage } = make(routes)
    expect((await api.get('/api/news/AAPL', { params: { days: 30 } })).data).toHaveLength(1)
    expect(score).toHaveBeenCalledTimes(1)
    // "relaunch": new client on the same storage sees an old + a new article, scoring only the new one
    const api2 = createLocalApi({ fetchImpl: net({ search: { body: search([{ title: 'AAPL good one', time: BASE }, { title: 'AAPL bad two', time: new Date(BASE.getTime() + 60_000) }]) }, gnews: 'down' }), storage, score, now: () => NOW })
    const { data } = await api2.get('/api/news/AAPL', { params: { days: 30 } })
    expect(data.map((a) => a.headline)).toEqual(['AAPL bad two', 'AAPL good one'])
    expect(score).toHaveBeenCalledTimes(2)
  })
  it('prunes >90 days and backfills from Google once per ticker', async () => {
    const { api, fetchImpl } = make({ search: { body: search([{ title: 'AAPL good fresh', time: BASE }, { title: 'AAPL good ancient', time: ago(100 * D) }]) }, gnews: { body: '<rss><channel></channel></rss>' } })
    expect((await api.get('/api/news/AAPL', { params: { days: 365 } })).data.map((a) => a.headline)).toEqual(['AAPL good fresh'])
    expect(fetchImpl.hits.gnews).toBe(4) // one request per weekly window
    await api.get('/api/news/AAPL', { params: { days: 365 } })
    expect(fetchImpl.hits.gnews).toBe(4) // cache exists: no second backfill
  })
  it('backfills history when Yahoo is empty, then serves the cache offline', async () => {
    const { api, storage } = make({ search: { body: '{"news":[]}' }, gnews: { body: RSS } })
    expect((await api.get('/api/news/AAPL', { params: { days: 30 } })).data.length).toBeGreaterThan(0)
    const offline = createLocalApi({ fetchImpl: net({ search: 'down', gnews: 'down' }), storage, score, now: () => NOW })
    expect((await offline.get('/api/news/AAPL', { params: { days: 30 } })).data.length).toBeGreaterThan(0)
    const empty = createLocalApi({ fetchImpl: net({ search: 'down', gnews: 'down' }), storage: memStorage(), score, now: () => NOW })
    await expect(empty.get('/api/news/AAPL')).rejects.toThrow()
  })
})

describe('endpoints', () => {
  const items = [
    { title: 'AAPL good earnings', time: BASE },
    { title: 'Apple bad news - Reuters', publisher: 'Reuters', time: ago(H) },
    { title: 'Apple bad news - Bloomberg', publisher: 'Bloomberg', time: ago(2 * H) }, // dup of the Reuters one
    { title: 'Market roundup', time: ago(2 * H), tickers: ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMZN', 'GOOG', 'META', 'NFLX'] }, // relevance 0.20
    { title: 'AAPL good old', time: ago(10 * D) }
  ]
  const setup = () => make({ search: { body: search(items) }, gnews: 'down' })

  it('filters, dedups and limits like the backend', async () => {
    const { api } = setup()
    const week = (await api.get('/api/news/AAPL', { params: { days: 7 } })).data
    expect(week.map((a) => a.headline)).toEqual(['AAPL good earnings', 'Apple bad news - Reuters'])
    expect([week[0].relevance_score, week[1].relevance_score]).toEqual([0.85, 0.85]) // 'Apple' is recognised as the company
    expect(week[1].event_size).toBe(2); expect(week[1].event_outlets).toBe(2)    // Reuters + Bloomberg: one event, two outlets
    expect((await api.get('/api/news/AAPL', { params: { days: 30 } })).data).toHaveLength(3)
    expect((await api.get('/api/news/AAPL', { params: { days: 7, min_relevance: 0.2 } })).data).toHaveLength(3)
    expect((await api.get('/api/news/AAPL', { params: { days: 7, limit: 1 } })).data).toHaveLength(1)
  })
  it('summary: weighted mean, recency-weighted EWMA, labels', async () => {
    const { data: s } = await setup().api.get('/api/news/AAPL/sentiment', { params: { days: 7 } })
    expect(s.count).toBe(2)
    expect(s.label_distribution).toEqual({ POSITIVE: 1, NEUTRAL: 0, NEGATIVE: 1 })
    // two events: 'good earnings' (weight 1) and the Reuters+Bloomberg story (value -0.75, weight 1 + 0.5*ln 2 for two outlets)
    const B = 1 + 0.5 * Math.log(2)
    expect(s.mean_compound).toBeCloseTo((0.8 - 0.75 * B) / (1 + B), 9)
    expect(s.article_count).toBe(3)
    // recency-weighted: the story's first report (Bloomberg) is 2h older than a; half-life = 7/3 days, so its recency
    // weight is r = 0.5^((2/24)/(7/3)) of a's, times its coverage boost B
    const r = 0.5 ** ((2 / 24) / (7 / 3))
    expect(s.ewma_compound).toBeCloseTo((0.8 - 0.75 * B * r) / (1 + B * r), 9)
  })
  it('trend buckets by UTC day with ISO bucket strings', async () => {
    const { data: t } = await setup().api.get('/api/news/AAPL/trend', { params: { hours: 24 * 30 } })
    expect(t.points.map((p) => p.article_count)).toEqual([1, 2])
    expect(t.points[1].bucket.slice(0, 10)).toBe('2026-11-11')
    expect(t.points[1].mean_compound).toBeCloseTo((0.8 - 0.75 * (1 + 0.5 * Math.log(2))) / (1 + (1 + 0.5 * Math.log(2))), 9)
  })
  it('subscribe is a no-op and predict returns the rule_v3 signal', async () => {
    const closes = Array.from({ length: 40 }, (_, i) => 100 + i), stamps = closes.map((_, i) => 1767225600 + i * 86400)
    const { api } = make({ search: { body: search(items) }, gnews: 'down', chart: { body: chart(closes, stamps) } })
    expect((await api.post('/api/news/subscribe/AAPL', null, { params: {} })).data.ok).toBe(true)
    const { data: p } = await api.post('/api/predict/AAPL/sync', { horizon_days: 14 })
    expect(p.horizon_days).toBe(14)
    expect(['RISE', 'STABLE', 'FALL']).toContain(p.recommendation)
    expect(p.feature_importances.__model.version).toBe('rule_v3')
    expect(typeof p.strength).toBe('number')
    expect(p.confidence).toBeUndefined()
    expect(p.last_bar_day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(p.last_close).toBe(139)
  })
  it('last_close and last_bar_day come from the final bar (the journal scores against them)', async () => {
    const closes = [...Array.from({ length: 39 }, (_, i) => 100 + i), 120] // the last bar is lower than the one before it
    const stamps = closes.map((_, i) => 1767225600 + i * 86400)
    const { api } = make({ search: { body: search(items) }, gnews: 'down', chart: { body: chart(closes, stamps) } })
    const { data: p } = await api.post('/api/predict/AAPL/sync', { horizon_days: 5 })
    expect(p.last_close).toBe(120)
    expect(p.last_bar_day).toBe(new Date(stamps[39] * 1000).toISOString().slice(0, 10))
  })
  it('subscribe/predict stay wired when the horizon is omitted (defaults to 5 days)', async () => {
    const closes = Array.from({ length: 40 }, (_, i) => 100 + i), stamps = closes.map((_, i) => 1767225600 + i * 86400)
    const { api } = make({ search: { body: search(items) }, gnews: 'down', chart: { body: chart(closes, stamps) } })
    expect((await api.post('/api/predict/AAPL/sync', {})).data.horizon_days).toBe(5)
  })
  describe('the bar still forming during market hours', () => {
    // Yahoo includes today's bar while the session is open; its close is the latest price, not a close.
    const OPEN = Date.parse('2026-11-12T14:30:00Z') / 1000, CLOSE = OPEN + 6.5 * 3600
    const closes = [...Array.from({ length: 39 }, (_, i) => 100 + i), 120] // the last bar is today's, still forming
    const stamps = closes.map((_, i) => OPEN - (39 - i) * 86400)
    const chartWithSession = JSON.stringify({ chart: { result: [{ meta: { currentTradingPeriod: { regular: { start: OPEN, end: CLOSE } } }, timestamp: stamps, indicators: { quote: [{ open: closes, high: closes, low: closes, close: closes, volume: closes.map(() => 1) }] } }] } })
    const apiAt = (clock) => make({ search: { body: search(items) }, gnews: 'down', chart: { body: chartWithSession } }, { now: () => new Date(clock) }).api
    const dayOf = (i) => new Date(stamps[i] * 1000).toISOString().slice(0, 10)

    it('while the session is open, the signal and the journal fields come from the last completed bar', async () => {
      const { data: p } = await apiAt('2026-11-12T18:00:00Z').post('/api/predict/AAPL/sync', { horizon_days: 5 })
      expect(p.last_close).toBe(138)               // yesterday's close, not today's 120
      expect(p.last_bar_day).toBe(dayOf(38))
    })

    it('after the close, and before the open, the bar is final and is used', async () => {
      const after = (await apiAt('2026-11-12T22:00:00Z').post('/api/predict/AAPL/sync', { horizon_days: 5 })).data
      expect([after.last_bar_day, after.last_close]).toEqual([dayOf(39), 120])
      const before = (await apiAt('2026-11-12T12:00:00Z').post('/api/predict/AAPL/sync', { horizon_days: 5 })).data
      expect([before.last_bar_day, before.last_close]).toEqual([dayOf(39), 120]) // a response that already has the bar before the open is not "forming"
    })

    it('the price features (RSI and the rest) are computed from completed bars too', async () => {
      const { data: p } = await apiAt('2026-11-12T18:00:00Z').post('/api/predict/AAPL/sync', { horizon_days: 5 })
      const bar = (c, i) => ({ timestamp: new Date(stamps[i] * 1000).toISOString(), close: c, volume: 1 })
      expect(p.price_rsi).toBeCloseTo(priceFeatures(closes.slice(0, 39).map(bar)).rsi_14, 9)
      expect(p.price_rsi).not.toBeCloseTo(priceFeatures(closes.map(bar)).rsi_14, 3)
    })

    it('a last bar from an earlier day is final even while the session is open (today\'s bar has not appeared yet)', async () => {
      const yesterday = closes.slice(0, 39), yStamps = stamps.slice(0, 39)
      const chartNoToday = JSON.stringify({ chart: { result: [{ meta: { currentTradingPeriod: { regular: { start: OPEN, end: CLOSE } } }, timestamp: yStamps, indicators: { quote: [{ open: yesterday, high: yesterday, low: yesterday, close: yesterday, volume: yesterday.map(() => 1) }] } }] } })
      const { api } = make({ search: { body: search(items) }, gnews: 'down', chart: { body: chartNoToday } }, { now: () => new Date('2026-11-12T18:00:00Z') })
      const { data: p } = await api.post('/api/predict/AAPL/sync', { horizon_days: 5 })
      expect([p.last_bar_day, p.last_close]).toEqual([dayOf(38), 138])
      expect((await api.get('/api/price/AAPL/bars', { params: { limit: 100 } })).data.some((b) => b.partial)).toBe(false)
    })

    it('the bars route still returns the forming bar (the chart and the quote use it), flagged', async () => {
      const bars = (await apiAt('2026-11-12T18:00:00Z').get('/api/price/AAPL/bars', { params: { limit: 100 } })).data
      expect(bars).toHaveLength(40)
      expect(bars.at(-1).partial).toBe(true)
      expect(bars.slice(0, -1).some((b) => b.partial)).toBe(false)
      const closed = (await apiAt('2026-11-12T22:00:00Z').get('/api/price/AAPL/bars', { params: { limit: 100 } })).data
      expect(closed.at(-1).partial).toBeUndefined()
    })
  })

  it('unknown routes fail loudly', async () => {
    await expect(setup().api.get('/api/nope')).rejects.toThrow(/No local handler/)
  })
})

// ---- the proxy ------------------------------------------------------------
// ---- load speed -----------------------------------------------------------
describe('load speed', () => {
  /** Every request takes 20 ms; records how many were in flight at once and how often each target was hit. */
  const slowNet = () => {
    let active = 0, peak = 0
    const hits = {}
    const fn = async (url) => {
      const target = new URL(url, 'http://x').searchParams.get('target')
      hits[target] = (hits[target] || 0) + 1
      active++; peak = Math.max(peak, active)
      await new Promise((r) => setTimeout(r, 20))
      active--
      const body = target === 'chart' ? chart([1, 2], [1762000000, 1762086400]) : target === 'search' ? search([]) : RSS
      return { ok: true, status: 200, text: async () => body }
    }
    return Object.assign(fn, { hits, peak: () => peak })
  }

  it('first visit fetches Yahoo news, the Google backfill and the indirect searches together, not one after another', async () => {
    const fetchImpl = slowNet()
    const api = createLocalApi({ fetchImpl, storage: memStorage(), score, companyName: () => 'Apple Inc.', now: () => NOW })
    await api.get('/api/news/AAPL', { params: { days: 30 } })
    expect(fetchImpl.peak()).toBeGreaterThan(4) // sequential stages topped out at 4 (the four weekly Google windows)
  })

  it('concurrent bars, risk and bars requests share one Yahoo request per symbol', async () => {
    const fetchImpl = slowNet()
    const api = createLocalApi({ fetchImpl, storage: memStorage(), score, now: () => NOW })
    await Promise.all([api.get('/api/price/AAPL/bars'), api.get('/api/price/AAPL/bars'), api.get('/api/price/AAPL/risk')])
    expect(fetchImpl.hits.chart).toBe(2) // AAPL once, SPY once
  })
})

describe('proxy handler', () => {
  it('gsearch accepts conservative search syntax only', async () => {
    const run2 = async (query) => { const res = { headers: {}, setHeader() {}, end(b) { this.body = b } }; await handler({ query }, res); return res }
    for (const q of ['"nvidia ceo" OR "jensen huang" when:7d', 'tsmc OR asml (chips)']) {
      vi.stubGlobal('fetch', async (u) => { run2.url = u; return { status: 200, headers: { get: () => 'text/xml' }, arrayBuffer: async () => new TextEncoder().encode('<rss/>').buffer } })
      expect((await run2({ target: 'gsearch', q })).statusCode).toBe(200)
      expect(new URL(run2.url).host).toBe('news.google.com')
      expect(new URL(run2.url).searchParams.get('q')).toBe(q)
      vi.unstubAllGlobals()
    }
    for (const q of ['<script>', 'a;b', 'x'.repeat(301), '', undefined, 'a|b', 'http://evil']) {
      expect((await run2({ target: 'gsearch', q })).statusCode).toBe(400)
    }
  })
  const run = async (query) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = b } }
    await handler({ query }, res)
    return res
  }
  it('rejects unknown targets and malformed parameters (no open proxy)', async () => {
    for (const q of [{ target: 'evil', symbol: 'AAPL' }, { target: 'chart', symbol: 'AAPL/../x' }, { target: 'chart' }, { target: 'nasdaq', symbol: 'AAPL', assetclass: 'x', fromdate: '2026-01-01', todate: '2026-01-02' },
      { target: 'nasdaq', symbol: 'AAPL', assetclass: 'stocks', fromdate: 'x', todate: '2026-01-02' }, { target: 'gnews', symbol: 'AAPL', after: '2026-01-01', before: 'DROP' }]) {
      expect((await run(q)).statusCode).toBe(400)
    }
  })
  it('forwards only to the fixed upstream hosts', async () => {
    const urls = []
    vi.stubGlobal('fetch', async (u) => { urls.push(u); return { status: 200, headers: { get: () => 'application/json' }, arrayBuffer: async () => new TextEncoder().encode('{}').buffer } })
    await run({ target: 'chart', symbol: 'BRK-B' })
    await run({ target: 'search', symbol: 'AAPL' })
    await run({ target: 'nasdaq', symbol: 'BRK-B', assetclass: 'stocks', fromdate: '2026-01-01', todate: '2026-02-01' })
    await run({ target: 'gnews', symbol: 'AAPL', after: '2026-01-01', before: '2026-01-08' })
    vi.unstubAllGlobals()
    expect(urls.map((u) => new URL(u).host)).toEqual(['query1.finance.yahoo.com', 'query1.finance.yahoo.com', 'api.nasdaq.com', 'news.google.com'])
    expect(urls[2]).toContain('/api/quote/BRK.B/historical')
  })
})

// ---- the window and the horizon actually matter ---------------------------
describe('recency-weighted sentiment', () => {
  // One fresh negative headline (1h old) and three older positives (4 days old).
  const mood = [
    { title: 'AAPL bad flash', time: new Date(NOW.getTime() - H) },
    // three different stories (identical headlines would, correctly, be one event)
    ...['record iphone sales', 'services revenue growth', 'big buyback announced'].map((x) => ({ title: `AAPL good ${x}`, time: new Date(NOW.getTime() - 4 * D) }))
  ]
  const closes = Array.from({ length: 40 }, (_, i) => 100 + i), stamps = closes.map((_, i) => 1767225600 + i * 86400)
  const setup = () => make({ search: { body: search(mood) }, gnews: 'down', chart: { body: chart(closes, stamps) } })

  it('the 1 / 5 / 14 day horizons use different news windows and different price lookbacks', async () => {
    const { api } = setup()
    const rec = async (h) => (await api.post('/api/predict/AAPL/sync', { horizon_days: h })).data
    const [d1, d5, d14] = [await rec(1), await rec(5), await rec(14)]
    expect([d1, d5, d14].map((d) => d.price_lookback_bars)).toEqual([5, 10, 28])
    expect(d1.sentiment_score).toBeCloseTo(-0.6, 9)               // only the fresh negative is inside 1 day
    expect(d1.events).toBe(1)
    expect(d1.votes.sentiment).toBe(-1)                           // -0.6 / 0.20, clamped
    expect(d1.sentiment_score).toBeLessThan(d5.sentiment_score)
    expect(d5.sentiment_score).toBeLessThan(d14.sentiment_score)  // a longer horizon lets the older positives count
    expect(d1.events).toBeLessThan(d14.events)
    expect(d1.votes.price).toBe(1)                                // steadily rising closes
  })

  it('each horizon counts its own events: 1, 3 and 6 at 1, 5 and 14 days, with matching weights', async () => {
    // 1 story 1h old, 2 stories 3 days old, 3 stories 9 days old (all different stories), so the three horizons see 1, 3 and 6
    const stories = [[H, ['AAPL bad flash']], [3 * D, ['AAPL good record iphone sales', 'AAPL good services revenue growth']],
      [9 * D, ['AAPL good big buyback announced', 'AAPL good new chip unveiled', 'AAPL good dividend raised again']]]
    const spread = stories.flatMap(([age, titles]) => titles.map((title) => ({ title, time: new Date(NOW.getTime() - age) })))
    const { api } = make({ search: { body: search(spread) }, gnews: 'down', chart: { body: chart(closes, stamps) } })
    const rec = async (h) => (await api.post('/api/predict/AAPL/sync', { horizon_days: h })).data
    const [d1, d5, d14] = [await rec(1), await rec(5), await rec(14)]
    expect([d1.events, d5.events, d14.events]).toEqual([1, 3, 6])
    expect([d1.sentiment_weight, d5.sentiment_weight, d14.sentiment_weight]).toEqual([0.25, 0.5, 0.667]) // events / (events + 3)
  })

  it('the EWMA stat changes with the window', async () => {
    const { api } = setup()
    const ewma = async (days) => (await api.get('/api/news/AAPL/sentiment', { params: { days } })).data.ewma_compound
    expect((await ewma(30)) - (await ewma(7))).toBeGreaterThan(0.05) // longer window, slower decay, older positives matter more
    expect(await ewma(7)).not.toBeCloseTo(await ewma(5), 3)
  })
})

// ---- indirect news: leadership / supply chain found by search --------------
describe('indirect news', () => {
  const rssItem = (title, source, time) => `<item><title>${title} - ${source}</title><link>https://g.test/${encodeURIComponent(title)}</link><pubDate>${time.toUTCString()}</pubDate><source url="x">${source}</source></item>`
  const gsearchRSS = `<rss><channel>${[
    rssItem('Jensen Huang has been ousted', 'WSJ', new Date(NOW.getTime() - H)),
    rssItem('TSMC warns of capacity shortage', 'Reuters', new Date(NOW.getTime() - 2 * H)),
    rssItem('Chip stocks tumble as rates jump', 'CNBC', new Date(NOW.getTime() - 3 * H)),
    rssItem('Local bakery wins award', 'Gazette', new Date(NOW.getTime() - H))
  ].join('')}</channel></rss>`
  const setup = () => make({ search: { body: search([{ title: 'Nvidia posts record data center revenue', time: new Date(NOW.getTime() - H), tickers: ['NVDA'] }]) }, gnews: 'down', gsearch: { body: gsearchRSS } },
    { companyName: () => 'NVIDIA Corporation' })

  it('keeps items that bear on the ticker (tagged by channel) and drops unrelated ones', async () => {
    const { api, fetchImpl } = setup()
    const { data } = await api.get('/api/news/NVDA', { params: { days: 30, min_relevance: 0.2 } })
    const byChannel = Object.fromEntries(data.map((a) => [a.channel, a.headline]))
    expect(byChannel.direct).toBe('Nvidia posts record data center revenue')
    expect(byChannel.people).toBe('Jensen Huang has been ousted')
    expect(byChannel.supply).toBe('TSMC warns of capacity shortage')
    expect(byChannel.sector).toBe('Chip stocks tumble as rates jump')
    expect(data.some((a) => /bakery/.test(a.headline))).toBe(false)
    expect(fetchImpl.hits.gsearch).toBe(4)                                  // people, supply, sector, macro searches
    await api.get('/api/news/NVDA', { params: { days: 30 } })
    expect(fetchImpl.hits.gsearch).toBe(4)                                  // once per ticker per session
  })

  it('the relevance selector controls which channels count', async () => {
    const { api } = setup()
    const channels = async (min) => (await api.get('/api/news/NVDA', { params: { days: 30, min_relevance: min } })).data.map((a) => a.channel).sort()
    expect(await channels(0.2)).toEqual(['direct', 'people', 'sector', 'supply'])
    expect(await channels(0.35)).toEqual(['direct', 'people', 'sector', 'supply']) // default: sector (0.40) still in
    expect(await channels(0.5)).toEqual(['direct', 'people', 'supply'])
    expect(await channels(0.7)).toEqual(['direct', 'people'])
  })

  it('indirect events count in the sentiment with their lower weight', async () => {
    const { api } = setup()
    const { data: s } = await api.get('/api/news/NVDA/sentiment', { params: { days: 30, min_relevance: 0.5 } })
    expect(s.count).toBe(3)                    // direct + leadership + supply chain events
    expect(s.article_count).toBe(3)
  })
})

// ---- storylines through the API ---------------------------------------------
describe('storylines in the feed', () => {
  // 40 ordinary AAPL stories over three weeks, plus 14 pieces on one developing story in the last two days
  const ordinaryItems = Array.from({ length: 40 }, (_, i) => ({ title: `AAPL covers topic${i} detail${i}`, time: new Date(NOW.getTime() - (3 + i * 12) * H), tickers: ['AAPL'] }))
  const storyItems = Array.from({ length: 14 }, (_, i) => ({ title: `AAPL zorblax angle${i} view${i}`, time: new Date(NOW.getTime() - (1 + i * 3) * H), tickers: ['AAPL'] }))
  const setup = () => make({ search: { body: search([...ordinaryItems, ...storyItems]) }, gnews: 'down', gsearch: 'down' })

  it('flags the story, ranks it from the first report, and reports the damping', async () => {
    const { api } = setup()
    const feed = (await api.get('/api/news/AAPL', { params: { days: 30, limit: 200 } })).data
    const story = feed.filter((a) => a.storyline === 'zorblax').sort((a, b) => a.story_rank - b.story_rank)
    expect(story).toHaveLength(14)
    expect(story[0].story_damp).toBe(1)
    expect(story[13].story_damp).toBeCloseTo(Math.max(0.25, 1 / Math.sqrt(14)), 3)
    feed.filter((a) => !a.storyline).forEach((a) => expect(a.story_damp).toBe(1))
  })

  it('the story counts for less than the same number of unrelated stories', async () => {
    const { api } = setup()
    const feedSent = async (items) => (await make({ search: { body: search(items) }, gnews: 'down', gsearch: 'down' }).api.get('/api/news/AAPL/sentiment', { params: { days: 30 } })).data
    // same 54 articles, but every story headline positive: the pile-on cannot outweigh the 40 ordinary stories
    const pos = (t) => t.replace('AAPL', 'AAPL good')
    const damped = await feedSent([...ordinaryItems.map((i) => ({ ...i, title: i.title.replace('AAPL', 'AAPL bad') })), ...storyItems.map((i) => ({ ...i, title: pos(i.title) }))])
    // 40 negatives (weight 1) vs 14 positives: undamped mean would be (14*0.8 - 40*0.6) / 54 = -0.237; damping the pile-on moves it further negative
    expect(damped.mean_compound).toBeLessThan(-0.237)
    expect(damped.count).toBe(54)
    void api
  })

  it('a 1-day window still sees the storyline (damping uses 30 days of context)', async () => {
    const { api } = setup()
    const day = (await api.get('/api/news/AAPL', { params: { days: 1, limit: 200 } })).data
    expect(day.length).toBeGreaterThan(5)
    expect(day.some((a) => a.storyline === 'zorblax' && a.story_rank > 1)).toBe(true)
  })
})

