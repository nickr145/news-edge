// Appends today's sentiment cross-section to data/sentiment_cross_section.csv, to recheck SENT_BIAS / SENT_FULL
// (docs/superpowers/specs/2026-11-30-honest-signal-design.md). Run from frontend/:
//   node_modules/.bin/vite-node ../scripts/log_sentiment_cross_section.mjs
// Safe to run more than once a day: if today's (local) date is already in the CSV, it does nothing.
// Reads through the deployed proxy (override with NEWSEDGE_URL), exactly as the app does.
import fs from 'node:fs'
import { createLocalApi } from '../frontend/src/lib/local/client.js'

const BASE = process.env.NEWSEDGE_URL || 'https://news-edge-ai.vercel.app'
const OUT = new URL('../data/sentiment_cross_section.csv', import.meta.url)
const TICKERS = ['AAPL', 'NVDA', 'MSFT', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AVGO', 'SPY', 'QQQ', 'JPM', 'XOM', 'KO', 'AMD', 'LSPD', 'ICE']

const api = createLocalApi({ fetchImpl: (u) => fetch(u.startsWith('/') ? BASE + u : u), embedder: null })
const day = new Date().toLocaleDateString('en-CA') // local YYYY-MM-DD, so an evening test run and the next 17:00 run can't land on the same date
if (fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8').split('\n').some((line) => line.startsWith(`${day},`))) {
  console.log(`${day}: already logged, skipping`)
  process.exit(0)
}
const rows = []
for (const t of TICKERS) {
  try {
    const [d1, d5, d14] = [1, 5, 14].map((h) => api.post(`/api/predict/${t}/sync`, { horizon_days: h }))
    const [a, b, c] = (await Promise.all([d1, d5, d14])).map((r) => r.data)
    rows.push([day, t, a.sentiment_score, b.sentiment_score, c.sentiment_score, b.feature_importances.article_volume_24h].map((x) => (typeof x === 'number' ? +x.toFixed(4) : x)).join(','))
  } catch (e) { console.error(`${t}: ${e.message}`) }
}
if (!rows.length) { console.error(`${day}: no ticker succeeded, nothing written`); process.exit(1) } // don't mark the day as logged
if (!fs.existsSync(OUT)) fs.writeFileSync(OUT, 'date,ticker,signal_1d,signal_5d,signal_14d,articles_24h\n')
fs.appendFileSync(OUT, rows.join('\n') + '\n')
console.log(`${day}: logged ${rows.length}/${TICKERS.length} tickers`)
