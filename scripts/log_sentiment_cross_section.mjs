// Appends today's sentiment cross-section to data/sentiment_cross_section.csv, to recheck SENT_BIAS / SENT_FULL / EVIDENCE_K
// (docs/superpowers/specs/2026-11-30-honest-signal-design.md). Run from frontend/:
//   node_modules/.bin/vite-node ../scripts/log_sentiment_cross_section.mjs
// Safe to run more than once a day: if today's (local) date is already in the CSV, it does nothing.
// Reads through the deployed proxy (override with NEWSEDGE_URL), exactly as the app does.
//
// Columns: signal_Nd is the recency-weighted sentiment for an N-day horizon (what the rule reads as `signal`),
// events_Nd is the deduplicated event count in that window (what the rule reads as `events`, so w = events / (events + 3)
// can be recomputed), articles_1d is the raw article count behind the 1-day events.
import fs from 'node:fs'
import { createLocalApi } from '../frontend/src/lib/local/client.js'

const BASE = process.env.NEWSEDGE_URL || 'https://news-edge-ai.vercel.app'
const OUT = new URL('../data/sentiment_cross_section.csv', import.meta.url)
const HEADER = 'date,ticker,signal_1d,signal_5d,signal_14d,events_1d,events_5d,events_14d,articles_1d'
const TICKERS = ['AAPL', 'NVDA', 'MSFT', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AVGO', 'SPY', 'QQQ', 'JPM', 'XOM', 'KO', 'AMD', 'LSPD', 'ICE']

// Node has no usable localStorage, so give the client a real in-memory store. Without it the news cache never persists
// and only the first call per ticker sees the one-time indirect-news searches, which makes the horizons inconsistent.
const mem = new Map()
const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { mem.set(k, v) } }
const api = createLocalApi({ fetchImpl: (u) => fetch(u.startsWith('/') ? BASE + u : u), embedder: null, storage })
const day = new Date().toLocaleDateString('en-CA') // local YYYY-MM-DD, so an evening test run and the next 17:00 run can't land on the same date

if (fs.existsSync(OUT)) {
  const lines = fs.readFileSync(OUT, 'utf8').split('\n')
  if (lines[0] !== HEADER) { console.error(`${OUT.pathname}: header is not the current schema; move the file aside (see the spec) before logging`); process.exit(1) }
  if (lines.some((line) => line.startsWith(`${day},`))) { console.log(`${day}: already logged, skipping`); process.exit(0) }
}

const round = (x) => Math.round(x * 1e4) / 1e4
const rows = []
for (const t of TICKERS) {
  try {
    const [a, b, c] = (await Promise.all([1, 5, 14].map((days) => api.get(`/api/news/${t}/sentiment`, { params: { days } })))).map((r) => r.data)
    rows.push([day, t, round(a.ewma_compound), round(b.ewma_compound), round(c.ewma_compound), a.count, b.count, c.count, a.article_count].join(','))
  } catch (e) { console.error(`${t}: ${e.message}`) }
}
if (!rows.length) { console.error(`${day}: no ticker succeeded, nothing written`); process.exit(1) } // don't mark the day as logged
if (!fs.existsSync(OUT)) fs.writeFileSync(OUT, HEADER + '\n')
fs.appendFileSync(OUT, rows.join('\n') + '\n')
console.log(`${day}: logged ${rows.length}/${TICKERS.length} tickers`)
