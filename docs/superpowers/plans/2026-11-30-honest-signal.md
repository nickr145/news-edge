# Honest signal (rule_v5) Implementation Plan

> **The code listings in this plan are superseded by the spec and `frontend/src/lib/local/signal.js` (rule_v5). Follow those, not the listings.**

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline, one step at a time). This plan is NOT for subagent-driven execution: the user reviews after every step. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the sentiment-only prediction rule with the approved two-vote lean (`rule_v5`), show both inputs on the Signal card at all times, add the past-calls journal, and change the wording, all on web only.

**Architecture:** A pure rule module (`signal.js`) tested against the shared fixtures in `data/signal_cases.json`. The predict route calls it and returns the new fields. A pure view-model (`signalView.js`) turns a prediction into display data, with every user-facing string in one `copy.js`, so wording is its own reviewable step. A pure journal module (`journal.js`) records and scores calls in `localStorage`.

**Tech Stack:** React 18, Vite 7, vitest 4 (Node environment, no DOM), plain JS modules in `frontend/src`.

**Spec:** `docs/superpowers/specs/2026-11-30-honest-signal-design.md` (approved). **Fixtures:** `data/signal_cases.json` (25 cases, 7 sweeps).

## Process rules

- Stop after each step and report. Do not start the next step on your own.
- Only an explicit "go" or "approved" from the user starts the next step.
- "resume" or "continue" means orient and report where things stand. It does not mean proceed.
- Work done ahead of approval stays uncommitted until the user has reviewed it.
- No push and no merge unless the user asks.

## Global Constraints

- Branch `signal/honest-rule`. **No iOS work. No push. No merge.**
- **Stop after every step** and report what changed. Do not start the next step until the user says to. Commit only when the user approves that step (one commit per step, message given in the step). Commit messages carry no `Co-Authored-By` trailer and no Claude footer.
- **Tests first** in every step that has logic: write the test, run it, see it fail for the stated reason, then implement, then see it pass.
- **Copy is its own step (Step 7).** Steps 4 to 6 use the interim strings in `copy.js` and never hard-code a user-facing string in a component or in logic.
- The Signal card renders the news row and the price row **at all times** (also when one input is missing, and before the first result), and explains on screen why strength is lower than price alone when news pulls it down.
- Constants live only in `SIGNAL_CONSTANTS` (`signal.js`) and mirror `constants` in `data/signal_cases.json`. Do not change a constant value; if one looks wrong, stop and ask.
- Do not download the MiniLM embedder. The user compares the UI signal against `signal_5d` themselves.
- Frontend tests run in the Node environment (no jsdom). Component logic is therefore tested through the pure view-model, and components stay thin. (The spec's "component tests" become view-model tests; adding jsdom is a separate decision.)
- Run tests from `frontend/`: `npx vitest run <file>`; full suite `npx vitest run`. Baseline before this plan: 96 passed, 2 skipped.

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `frontend/src/lib/local/signal.js` | create | `SIGNAL_CONSTANTS`, `sentimentVote`, `priceVote`, `signalRule` (pure) |
| `frontend/src/lib/local/signal.test.js` | create | constants, 25 cases, 7 sweeps, property grids |
| `frontend/src/lib/local/analytics.js` | modify | `predict` builds the rule_v5 result via `signalRule` |
| `frontend/src/lib/local/client.js` | modify | predict route passes `events`, `closes`, `lastBarDay` |
| `frontend/src/lib/local/analytics.test.js`, `client.test.js` | modify | update the old-rule assertions |
| `frontend/src/lib/local/journal.js` | create | record, score, thin, summarise past calls; storage helpers (pure) |
| `frontend/src/lib/local/journal.test.js` | create | journal behaviour |
| `frontend/src/lib/copy.js` | create (interim), replace (Step 7) | every user-facing string of the signal UI |
| `frontend/src/lib/signalView.js` | create | prediction to display data, including `explainKind` |
| `frontend/src/lib/signalView.test.js` | create | both rows always, explanation kinds, priceOnlyStrength |
| `frontend/src/lib/copy.test.js` | create (Step 7) | final wording and forbidden words |
| `frontend/src/components/VerdictStrip.jsx`, `PredictionCard.jsx` | modify | render the view-model |
| `frontend/src/hooks/useJournal.js` | create | wires the journal to the page |
| `frontend/src/pages/TickerPage.jsx` | modify | records calls, scores them, passes past calls to the card |
| `frontend/src/components/HowItReads.jsx` | modify (Step 7) | wording only |
| `docs/superpowers/specs/2026-11-30-honest-signal-design.md` | modify | output fields and test wording amendments |

## Spec amendments this plan makes (in the steps that need them)

- Output gains `events` (needed for the news row), `lean` (signed, needed by the journal), `price_daily_sigma`, `last_bar_day` and `last_close` (needed to score a call later). The cases file does not check these.
- "Component tests" become view-model tests (no DOM environment).
- rule_v5 (after Step 6): agreeing news lifts the cap only above the vote floor; the agreement label checks `neutral` before `weaker`; a neutral label has three interim wordings (news, price or both small); journal entries also store `priceOnlyCall`, `priceVote`, `newsVote` and `eventCount`. The Step 1 and Step 2 listings below are the first version of the rule; the rule in `signal.js` and the spec are current.

---

## Step 0: Baseline

- [ ] **0.1** Confirm branch and clean tree.

Run: `cd /Users/nrebello/Documents/NewsEdge && git branch --show-current && git status --short`
Expected: `signal/honest-rule`, only `?? .claude/`.

- [ ] **0.2** Run the suite.

Run: `cd frontend && npx vitest run 2>&1 | tail -5`
Expected: `Tests  96 passed | 2 skipped (98)`.

No commit. Continue directly to Step 1.

---

## Step 1: The rule module, tested against the shared fixtures

**Files:**
- Create: `frontend/src/lib/local/signal.test.js`
- Create: `frontend/src/lib/local/signal.js`

**Interfaces:**
- Produces: `SIGNAL_CONSTANTS` (object, same keys and values as `cases.constants`), `sentimentVote(signal, events) -> { s: number|null, w: number }`, `priceVote(horizonDays, closes) -> { p, L, r, typical, sigma } | null`, `signalRule({ horizonDays, signal, events, closes, rsi }) -> result` where result has `recommendation` (`'RISE'|'FALL'|'STABLE'`), `strength`, `strength_label`, `votes: { sentiment, price }`, `sentiment_weight`, `agreement`, `rsi_note`, `price_lookback_bars`, `price_return`, `price_typical_move`, plus extras `lean` (signed, 3 dp) and `price_daily_sigma` (daily volatility, or `null`).

- [ ] **1.1: Write the failing test** `frontend/src/lib/local/signal.test.js`

```js
import { describe, expect, it } from 'vitest'
import cases from '../../../../data/signal_cases.json'
import { SIGNAL_CONSTANTS, signalRule } from './signal'

const toArgs = (input) => ({ horizonDays: input.horizon_days, signal: input.signal, events: input.events, closes: input.closes, rsi: input.rsi })
const get = (obj, path) => path.split('.').reduce((o, k) => o[k], obj)
const near = (actual, expected, path) => {
  if (expected === null) return expect(actual, path).toBeNull()
  if (typeof expected === 'number') return expect(Math.abs(actual - expected), `${path}: ${actual} vs ${expected}`).toBeLessThanOrEqual(cases.tolerance + 1e-12)
  return expect(actual, path).toEqual(expected)
}
const EPS = 1e-9

describe('rule_v5 against the shared fixtures', () => {
  it('constants equal the shared file', () => {
    expect(SIGNAL_CONSTANTS).toEqual(cases.constants)
  })

  for (const c of cases.cases) {
    it(`case: ${c.name}`, () => {
      const out = signalRule(toArgs(c.input))
      for (const [key, want] of Object.entries(c.expected)) {
        if (key === 'votes') { near(out.votes.sentiment, want.sentiment, 'votes.sentiment'); near(out.votes.price, want.price, 'votes.price') }
        else near(out[key], want, key)
      }
    })
  }

  for (const s of cases.sweeps) {
    it(`sweep: ${s.name}`, () => {
      const base = cases.cases.find((c) => c.name === s.base_case).input
      const tracked = s.values.map((v) => get(signalRule(toArgs({ ...base, ...s.fixed, [s.vary]: v })), s.track))
      tracked.forEach((x, i) => near(x, s.expected[i], `${s.name} @ ${s.values[i]}`))
      for (const ck of s.checks) {
        tracked.forEach((x, i) => {
          if (ck.type === 'non_decreasing' && i) expect(x, `falls at ${s.values[i]}`).toBeGreaterThanOrEqual(tracked[i - 1] - EPS)
          if (ck.type === 'max_step' && i) expect(Math.abs(x - tracked[i - 1]), `jump at ${s.values[i]}`).toBeLessThanOrEqual(ck.value + EPS)
          if (ck.type === 'min_at_least') expect(x, `below floor at ${s.values[i]}`).toBeGreaterThanOrEqual(ck.value - EPS)
          if (ck.type === 'zero_between' && s.values[i] >= ck.from && s.values[i] <= ck.to) expect(x, `not zero at ${s.values[i]}`).toBe(0)
        })
      }
    })
  }
})

describe('rule_v5 properties', () => {
  it('news alone never exceeds the lone-input cap, however strong or well covered', () => {
    const short = cases.cases.find((c) => c.name === 'not_enough_data').input.closes
    for (const events of [1, 3, 10, 20, 100, 1000]) {
      for (let signal = -0.6; signal <= 0.9; signal += 0.01) {
        const out = signalRule({ horizonDays: 5, signal, events, closes: short, rsi: 50 })
        expect(out.strength).toBeLessThanOrEqual(SIGNAL_CONSTANTS.ONE_INPUT_CAP + EPS)
      }
    }
  })

  it('news at least as strong as the price vote never lowers strength', () => {
    for (const c of cases.cases) {
      const price = signalRule(toArgs(c.input)).votes.price
      if (!(price > 0)) continue
      const priceOnly = signalRule({ ...toArgs(c.input), events: 0, signal: 0 }).strength
      const from = SIGNAL_CONSTANTS.SENT_BIAS + price * SIGNAL_CONSTANTS.SENT_FULL
      for (const events of [1, 3, 10, 30]) {
        for (let signal = from; signal <= 0.6; signal += 0.02) {
          const out = signalRule({ ...toArgs(c.input), events, signal })
          expect(out.strength, `${c.name} events ${events} signal ${signal}`).toBeGreaterThanOrEqual(priceOnly - EPS)
        }
      }
    }
  })

  it('news pushing against the price vote (or neutral) never lifts the lean in the price direction above the price-only strength', () => {
    const { SENT_BIAS } = SIGNAL_CONSTANTS
    for (const c of cases.cases) {
      const price = signalRule(toArgs(c.input)).votes.price
      if (!price) continue
      const priceOnly = signalRule({ ...toArgs(c.input), events: 0, signal: 0 }).strength
      const [from, to] = price > 0 ? [-0.5, SENT_BIAS] : [0, 0.6] // signals that vote against, or not for, the price direction
      for (const events of [1, 3, 10, 30]) {
        for (let signal = from; signal <= to; signal += 0.02) {
          const out = signalRule({ ...toArgs(c.input), events, signal })
          // signed along the price direction: strong opposing news may flip the call, which is then a lean the other way
          expect(out.lean * Math.sign(price), `${c.name} events ${events} signal ${signal}`).toBeLessThanOrEqual(priceOnly + EPS)
        }
      }
    }
  })
})
```

- [ ] **1.2: Run it and see it fail**

Run: `cd frontend && npx vitest run src/lib/local/signal.test.js 2>&1 | tail -8`
Expected: FAIL with `Failed to resolve import "./signal"` (the module does not exist yet).

- [ ] **1.3: Write the implementation** `frontend/src/lib/local/signal.js`

```js
// rule_v5: a directional lean from two votes, news sentiment and price trend.
// Spec: docs/superpowers/specs/2026-11-30-honest-signal-design.md. Pure functions with no imports, so the Swift
// port can follow it line by line. The constants mirror `constants` in data/signal_cases.json (a test checks).
export const SIGNAL_CONSTANTS = {
  SENT_BIAS: 0.09, SENT_FULL: 0.20, EVIDENCE_K: 3,
  PRICE_FULL_Z: 2, LOOKBACK_MIN: 5, LOOKBACK_PER_HORIZON: 2, VOL_WINDOW: 60, MIN_BARS: 30,
  ONE_INPUT_CAP: 0.60, CAP_FULL_EVIDENCE: 0.5,
  THRESHOLD: 0.25, MODERATE: 0.45, STRONG: 0.70, VOTE_FLOOR: 0.10,
  RSI_HIGH: 70, RSI_LOW: 30,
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

export function signalRule({ horizonDays, signal, events, closes, rsi }) {
  const { s, w } = sentimentVote(signal, events)
  const pv = priceVote(horizonDays, closes)
  const p = pv ? pv.p : null

  let lean = 0
  let agreement = 'none'
  if (s != null && p != null) {
    const lean0 = (w * s + p) / (1 + w)
    const agreeing = Math.max(0, Math.sign(lean0) * w * s) // news pushing the same way as the call
    const lift = clamp((agreeing - K.VOTE_FLOOR) / (K.CAP_FULL_EVIDENCE - K.VOTE_FLOOR), 0, 1) // the lift starts at the vote floor
    const cap = K.ONE_INPUT_CAP + (1 - K.ONE_INPUT_CAP) * lift
    lean = clamp(lean0, -cap, cap)
    agreement = Math.abs(w * s) < K.VOTE_FLOOR || Math.abs(p) < K.VOTE_FLOOR ? 'neutral' : w * s * p > 0 ? 'same' : 'opposite'
  } else if (p != null) {
    lean = clamp(p, -K.ONE_INPUT_CAP, K.ONE_INPUT_CAP)
    agreement = 'one_input'
  } else if (s != null) {
    lean = clamp(w * s, -K.ONE_INPUT_CAP, K.ONE_INPUT_CAP) // the cap relaxation needs both votes
    agreement = 'one_input'
  }

  const recommendation = lean >= K.THRESHOLD ? 'RISE' : lean <= -K.THRESHOLD ? 'FALL' : 'STABLE'
  const strength = Math.abs(lean)
  const strength_label = recommendation === 'STABLE' ? 'none' : strength >= K.STRONG ? 'strong' : strength >= K.MODERATE ? 'moderate' : 'weak'
  return {
    recommendation,
    strength: round(strength, 3),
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
```

- [ ] **1.4: Run the test and see it pass**

Run: `cd frontend && npx vitest run src/lib/local/signal.test.js 2>&1 | tail -8`
Expected: all pass (constants, 25 cases, 7 sweeps and the property tests; the counts changed when the news weight changed). If a case fails, compare with the reference expectations in `data/signal_cases.json` before changing anything; the cases are the contract.

- [ ] **1.5: Run the full suite**

Run: `cd frontend && npx vitest run 2>&1 | tail -4`
Expected: 96 + 29 passed, 2 skipped.

- [ ] **1.6: STOP.** Report to the user: files added, test counts, any deviation. Proposed commit (only after approval): `git add frontend/src/lib/local/signal.js frontend/src/lib/local/signal.test.js && git commit -m "rule_v5: pure signal rule tested against the shared fixtures"`.

---

## Step 2: Wire the rule into the predict route

**Files:**
- Modify: `frontend/src/lib/local/analytics.js:124-150` (`predict`, plus one import)
- Modify: `frontend/src/lib/local/client.js:167-177` (predict route)
- Modify: `frontend/src/lib/local/analytics.test.js:65-71`, `frontend/src/lib/local/client.test.js:162-169` and `:263-275`
- Modify: `docs/superpowers/specs/2026-11-30-honest-signal-design.md` (output list)

**Interfaces:**
- Consumes: `signalRule` from Step 1.
- Produces: `predict({ ticker, horizonDays, signal, events, closes, lastBarDay, ewma1d, ewma7d, sentimentVolatility, articleVolume24h, price, now })` returning every `signalRule` field, plus `events`, `sentiment_score` (the signal), `price_rsi`, `last_bar_day`, `last_close`, `feature_importances` (unchanged keys, `__model.version` is `'rule_v5'`), `horizon_days`, `id`, `ticker`, `predicted_at`. **`confidence` no longer exists.**

- [ ] **2.1: Update the tests first (they fail against the old rule).**

In `analytics.test.js` replace the `'prediction rule'` test (lines 65 to 71) with:

```js
  it('prediction carries the rule_v5 fields', () => {
    const closes = Array.from({ length: 40 }, (_, i) => 100 + i)
    const p = A.predict({ ticker: 'aapl', horizonDays: 5, signal: 0.3, events: 20, closes, lastBarDay: '2026-02-09', ewma1d: 0, ewma7d: 0, sentimentVolatility: 0, articleVolume24h: 0, price: A.priceFeatures([]) })
    expect(p.ticker).toBe('AAPL')
    expect(p.recommendation).toBe('RISE')
    expect(p.strength).toBe(1)
    expect(p.events).toBe(20)
    expect(p.votes.price).toBe(1)
    expect(p.price_lookback_bars).toBe(10)
    expect(p.last_close).toBe(139)
    expect(p.last_bar_day).toBe('2026-02-09')
    expect(p.confidence).toBeUndefined()
    expect(p.feature_importances.__model.version).toBe('rule_v5')
  })
```

In `client.test.js` change the test at line 162 to read:

```js
  it('subscribe is a no-op and predict returns the rule_v5 signal', async () => {
    const closes = Array.from({ length: 40 }, (_, i) => 100 + i), stamps = closes.map((_, i) => 1767225600 + i * 86400)
    const { api } = make({ search: { body: search(items) }, gnews: 'down', chart: { body: chart(closes, stamps) } })
    expect((await api.post('/api/news/subscribe/AAPL', null, { params: {} })).data.ok).toBe(true)
    const { data: p } = await api.post('/api/predict/AAPL/sync', { horizon_days: 14 })
    expect(p.horizon_days).toBe(14)
    expect(['RISE', 'STABLE', 'FALL']).toContain(p.recommendation)
    expect(p.feature_importances.__model.version).toBe('rule_v5')
    expect(typeof p.strength).toBe('number')
    expect(p.confidence).toBeUndefined()
    expect(p.last_bar_day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(p.last_close).toBe(139)
  })
```

and replace the test `'the 1 / 5 / 14 day horizons give different recommendations'` (line 263) with:

```js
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
```

Also in `client.test.js`, next to the `predict returns the rule_v5 signal` test, add this one. A wrong `last_close` or `last_bar_day` would silently corrupt every journal entry, so it uses a final bar that is *not* the highest close and not the first or second to last:

```js
  it('last_close and last_bar_day come from the final bar (the journal scores against them)', async () => {
    const closes = [...Array.from({ length: 39 }, (_, i) => 100 + i), 120] // the last bar is lower than the one before it
    const stamps = closes.map((_, i) => 1767225600 + i * 86400)
    const { api } = make({ search: { body: search(items) }, gnews: 'down', chart: { body: chart(closes, stamps) } })
    const { data: p } = await api.post('/api/predict/AAPL/sync', { horizon_days: 5 })
    expect(p.last_close).toBe(120)
    expect(p.last_bar_day).toBe(new Date(stamps[39] * 1000).toISOString().slice(0, 10))
  })
```

and in `analytics.test.js` add, after the `'prediction carries the rule_v5 fields'` test:

```js
  it('last_close is the final close and last_bar_day is passed through untouched', () => {
    const closes = [...Array.from({ length: 39 }, (_, i) => 100 + i), 120]
    const p = A.predict({ ticker: 'aapl', horizonDays: 5, signal: 0, events: 0, closes, lastBarDay: '2026-02-09', ewma1d: 0, ewma7d: 0, sentimentVolatility: 0, articleVolume24h: 0, price: A.priceFeatures([]) })
    expect(p.last_close).toBe(120)
    expect(p.last_bar_day).toBe('2026-02-09')
    expect(A.predict({ ticker: 'aapl', horizonDays: 5, signal: 0, events: 0, closes: [], ewma1d: 0, ewma7d: 0, sentimentVolatility: 0, articleVolume24h: 0, price: A.priceFeatures([]) }).last_close).toBeNull()
  })
```

- [ ] **2.2: Run and see them fail**

Run: `cd frontend && npx vitest run src/lib/local/analytics.test.js src/lib/local/client.test.js 2>&1 | tail -15`
Expected: the edited and added tests FAIL (`p.events` or `p.last_close` undefined / version `fallback_rule_v2`); the rest pass.

- [ ] **2.3: Implement.** In `analytics.js` add the import below the existing `vader` import:

```js
import { signalRule } from './signal'
```

and replace the doc comment and `predict` (lines 124 to 150) with:

```js
/**
 * The on-device signal (rule_v5, see signal.js and the spec). `signal` is the recency-weighted sentiment over the chosen
 * horizon, `events` the deduplicated event count in that window, `closes` the daily closes (oldest first).
 */
export function predict({ ticker, horizonDays, signal, events, closes, lastBarDay, ewma1d, ewma7d, sentimentVolatility, articleVolume24h, price, now = new Date() }) {
  const r = signalRule({ horizonDays, signal, events, closes, rsi: price.rsi_14 })
  return {
    id: Math.floor(now.getTime() / 1000),
    ticker: String(ticker).toUpperCase(),
    predicted_at: now.toISOString(),
    ...r,
    events,
    sentiment_score: signal,
    price_rsi: price.rsi_14,
    last_bar_day: lastBarDay ?? null,
    last_close: closes.length ? closes[closes.length - 1] : null,
    feature_importances: {
      ewma_sentiment_1d: ewma1d,
      ewma_sentiment_7d: ewma7d,
      sentiment_volatility: sentimentVolatility,
      article_volume_24h: articleVolume24h,
      rsi_14: price.rsi_14,
      momentum_5d: price.momentum_5d,
      bb_position: price.bb_position,
      volume_ratio: price.volume_ratio,
      __model: { version: 'rule_v5', reason: 'on_device_rule' }
    },
    horizon_days: horizonDays
  }
}
```

In `client.js` replace the `return A.predict({ ... })` call (lines 171 to 176) with:

```js
      return A.predict({
        ticker: t, horizonDays: horizon, signal: signalOf(inHorizon, horizon), events: inHorizon.length,
        closes: bars.map((b) => b.close), lastBarDay: (bars.at(-1)?.timestamp || '').slice(0, 10) || null,
        ewma1d: signalOf(one, 1), ewma7d: signalOf(seven, 7), sentimentVolatility: A.weightedStd(seven.map((e) => e.value), seven.map((e) => e.weight)),
        articleVolume24h: all.filter((a) => Date.parse(a.published_at) >= daysAgo(1)).length,
        price: A.priceFeatures(bars), now: now()
      })
```

- [ ] **2.4: Run and see them pass**

Run: `cd frontend && npx vitest run 2>&1 | tail -5`
Expected: all pass. If the horizon test's `d1.events` is not 1, print the route output and check it against the fixture (one 1-hour-old negative headline) before changing the assertion.

- [ ] **2.5: Amend the spec output list.** In the spec's "Output:" paragraph add: `events` (deduplicated event count), `lean` (signed), `price_daily_sigma`, `last_bar_day`, `last_close` (the last three feed the journal).

- [ ] **2.6: Check the old card and strip still render.** The strip reads `prediction.confidence` (now undefined, so it shows 0%) and the card reads `__model.version`. They are replaced in Step 5; for Step 2 only confirm `npm run build` passes:

Run: `cd frontend && npm run build 2>&1 | tail -4`
Expected: build succeeds.

- [ ] **2.7: STOP.** Report. Tell the user that until Step 5 the strip shows "0% confidence" and the card falls back to its old bar view (no user-facing build is shipped between steps; this is a local branch). Proposed commit: `git add -A frontend docs && git commit -m "Predict route returns the rule_v5 signal"` (stage only the files listed above).

---

## Step 3: The journal core

**Files:**
- Create: `frontend/src/lib/local/journal.test.js`
- Create: `frontend/src/lib/local/journal.js`

**Interfaces:**
- Consumes: `SIGNAL_CONSTANTS` (Step 1), `predict` output (Step 2).
- Produces:
  - `recordCall(entries, p) -> entries`: adds one entry for a prediction `p`, replacing the same ticker, horizon and day; returns `entries` unchanged when `p` lacks `last_bar_day`, a positive `last_close` or a positive `price_daily_sigma`. Entry: `{ ticker, horizon, day, call, lean, lastBarDay, lastClose, sigma }`.
  - `matches(call, r, band) -> boolean`.
  - `scoreEntries(entries, ticker, bars) -> entries`: `bars` is `[{ timestamp, close }]`, oldest first. Resolves entries of `ticker` whose bar `horizon` after `lastBarDay` exists; sets `result: { r, band, matched, resolvedDay }`. Returns the **same array** when nothing changes.
  - `independentScored(entries) -> entries`: scored entries, non-overlapping per ticker and horizon.
  - `pastCalls(entries) -> null | { total, matched, chance }` (null below `JOURNAL_MIN_CALLS`).
  - `loadJournal(storage?)`, `saveJournal(entries, storage?)`: key `ne.journal.v1`, never throw.

> **As built (read this first).** The overwrite key is ticker + horizon + **last bar day**, not the run day, so a weekend or holiday run overwrites instead of duplicating; scoring counts bars, never calendar days. The code blocks below predate that change; `journal.js` and `journal.test.js` are the source of truth (23 tests; 37 break-it mutations, all caught).

- [ ] **3.1: Write the failing test** `frontend/src/lib/local/journal.test.js`

```js
import { describe, expect, it } from 'vitest'
import { predict, priceFeatures } from './analytics'
import { independentScored, loadJournal, matches, pastCalls, recordCall, saveJournal, scoreEntries } from './journal'

const day = (i) => `2026-02-${String(i + 1).padStart(2, '0')}`
const barsFrom = (closes) => closes.map((close, i) => ({ timestamp: `${day(i)}T00:00:00.000Z`, close }))
const call = (over = {}) => ({ ticker: 'AAPL', horizon: 5, day: day(0), call: 'RISE', lean: 0.5, lastBarDay: day(0), lastClose: 100, sigma: 0.01, ...over })
const scored = (i, over = {}) => ({ ...call({ day: day(i), lastBarDay: day(i) }), result: { r: 0.05, band: 0.011, matched: true, resolvedDay: day(i + 5) }, ...over })

const risingPrediction = () => {
  const closes = Array.from({ length: 40 }, (_, i) => 100 + i)
  return predict({ ticker: 'aapl', horizonDays: 5, signal: 0.3, events: 20, closes, lastBarDay: '2026-02-09', ewma1d: 0, ewma7d: 0, sentimentVolatility: 0, articleVolume24h: 0, price: priceFeatures([]), now: new Date('2026-02-09T15:00:00Z') })
}

describe('recording calls', () => {
  it('records what predict returns', () => {
    const [e] = recordCall([], risingPrediction())
    expect(e).toMatchObject({ ticker: 'AAPL', horizon: 5, day: '2026-02-09', call: 'RISE', lastBarDay: '2026-02-09', lastClose: 139 })
    expect(e.lean).toBeGreaterThan(0)
    expect(e.sigma).toBeGreaterThan(0)
  })
  it('a rerun the same day overwrites, a different horizon does not', () => {
    const p = risingPrediction()
    const once = recordCall([], p)
    expect(recordCall(once, p)).toHaveLength(1)
    expect(recordCall(once, { ...p, horizon_days: 14 })).toHaveLength(2)
  })
  it('skips a prediction that cannot be scored later (no price vote)', () => {
    const p = { ...risingPrediction(), price_daily_sigma: null }
    const entries = []
    expect(recordCall(entries, p)).toBe(entries)
  })
})

describe('scoring', () => {
  it('matches: Rise above the band, Fall below it, Stable inside it (edges included for Stable)', () => {
    expect(matches('RISE', 0.02, 0.01)).toBe(true)
    expect(matches('RISE', 0.01, 0.01)).toBe(false)
    expect(matches('FALL', -0.02, 0.01)).toBe(true)
    expect(matches('FALL', 0.02, 0.01)).toBe(false)
    expect(matches('STABLE', 0.01, 0.01)).toBe(true)
    expect(matches('STABLE', 0.02, 0.01)).toBe(false)
  })
  it('resolves at exactly `horizon` bars after the call and measures from lastClose', () => {
    const entries = [call()]
    const five = barsFrom([100, 101, 102, 103, 104])
    expect(scoreEntries(entries, 'AAPL', five)).toBe(entries) // bar 5 does not exist yet
    const six = barsFrom([100, 101, 102, 103, 104, 106])
    const [e] = scoreEntries(entries, 'AAPL', six)
    expect(e.result.r).toBeCloseTo(0.06, 12)
    expect(e.result.band).toBeCloseTo(0.5 * 0.01 * Math.sqrt(5), 12)
    expect(e.result.matched).toBe(true)
    expect(e.result.resolvedDay).toBe(day(5))
    expect(entries[0].result).toBeUndefined() // input not mutated
  })
  it('only scores the matching ticker and never rescoring', () => {
    const six = barsFrom([100, 101, 102, 103, 104, 106])
    const [msft] = scoreEntries([call({ ticker: 'MSFT' })], 'AAPL', six)
    expect(msft.result).toBeUndefined()
    const done = scoreEntries([call()], 'AAPL', six)
    expect(scoreEntries(done, 'AAPL', barsFrom([100, 101, 102, 103, 104, 90]))[0].result.r).toBeCloseTo(0.06, 12)
  })
})

describe('independent calls and the summary', () => {
  it('keeps non-overlapping windows per ticker and horizon, earliest first', () => {
    const daily = Array.from({ length: 22 }, (_, i) => scored(i))
    expect(independentScored(daily).map((e) => e.lastBarDay)).toEqual([day(0), day(5), day(10), day(15), day(20)])
  })
  it('different tickers and horizons are counted separately', () => {
    const list = [scored(0), scored(1), scored(0, { ticker: 'MSFT' }), scored(0, { horizon: 14, result: { r: 0, band: 0, matched: false, resolvedDay: day(14) } })]
    expect(independentScored(list)).toHaveLength(3)
  })
  it('shows nothing below 20 scored calls, including an empty or half-written journal', () => {
    const nineteen = Array.from({ length: 19 }, (_, k) => scored(0, { ticker: `T${k}` }))
    expect(pastCalls(nineteen)).toBeNull()
    expect(pastCalls([])).toBeNull()
    expect(pastCalls([{}, { result: {} }, call()])).toBeNull() // unscored or malformed entries are ignored, not counted, not a crash
  })
  it('summarises 11 of 24 with the chance baseline (12 Rise at 30.9% + 12 Stable at 38.3% = 8.3, shown as 8)', () => {
    const list = Array.from({ length: 24 }, (_, k) => scored(0, { ticker: `T${k}`, call: k < 12 ? 'RISE' : 'STABLE', result: { r: 0, band: 0, matched: k < 11, resolvedDay: day(5) } }))
    const s = pastCalls(list)
    expect(s.total).toBe(24)
    expect(s.matched).toBe(11)
    expect(s.chance).toBe(8)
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
})
```

- [ ] **3.2: Run and see it fail**

Run: `cd frontend && npx vitest run src/lib/local/journal.test.js 2>&1 | tail -6`
Expected: FAIL, `Failed to resolve import "./journal"`.

- [ ] **3.3: Write the implementation** `frontend/src/lib/local/journal.js`

```js
// The signal journal: each call is saved on the device and scored once the price has had `horizon` bars to move.
// Spec: "Signal journal". Pure functions over an array of entries, plus two storage helpers that never throw.
import { SIGNAL_CONSTANTS as K } from './signal'

const KEY = 'ne.journal.v1'
const CHANCE = { RISE: K.CHANCE_RISE, FALL: K.CHANCE_FALL, STABLE: K.CHANCE_STABLE }

export function loadJournal(storage = globalThis.localStorage) {
  try {
    const v = JSON.parse(storage.getItem(KEY) || '[]')
    return Array.isArray(v) ? v.filter((e) => e && typeof e === 'object') : []
  } catch { return [] }
}

export function saveJournal(entries, storage = globalThis.localStorage) {
  try { storage.setItem(KEY, JSON.stringify(entries)) } catch { /* private mode or quota: the journal is a convenience */ }
}

/** One entry per ticker, horizon and day; a rerun overwrites. A call with no price vote cannot be scored, so it is skipped. */
export function recordCall(entries, p) {
  if (!p.last_bar_day || !(p.last_close > 0) || !(p.price_daily_sigma > 0)) return entries
  const entry = {
    ticker: p.ticker, horizon: p.horizon_days, day: String(p.predicted_at).slice(0, 10), call: p.recommendation, lean: p.lean,
    lastBarDay: p.last_bar_day, lastClose: p.last_close, sigma: p.price_daily_sigma
  }
  return [...entries.filter((e) => !(e.ticker === entry.ticker && e.horizon === entry.horizon && e.day === entry.day)), entry]
}

export const matches = (call, r, band) => (call === 'RISE' ? r > band : call === 'FALL' ? r < -band : Math.abs(r) <= band)

/** Resolves the entries of `ticker` that the bars now cover. Returns the same array when nothing changed. */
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

/** Scored calls, thinned per ticker and horizon so no two counted calls share a price window. */
export function independentScored(entries) {
  const groups = new Map()
  for (const e of entries) {
    if (!e.result || !e.lastBarDay || !e.result.resolvedDay) continue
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
```

- [ ] **3.4: Run and see it pass**

Run: `cd frontend && npx vitest run src/lib/local/journal.test.js 2>&1 | tail -6`
Expected: all journal tests pass. Then `npx vitest run 2>&1 | tail -4` for the full suite.

- [ ] **3.4a: Break it on purpose (required, as for Step 1).** Save a copy of `journal.js`, apply each mutation below, run `npx vitest run src/lib/local/journal.test.js`, record whether it fails, restore, and confirm the file is identical at the end. Any mutation that survives gets a test (in the test file) before the step is reported.
  - Off-by-one on the scoring bar: `i + e.horizon` to `i + e.horizon - 1` and to `i + e.horizon + 1` (both in the index and in the "not yet resolved" check).
  - Look-ahead: score from the call's own bar (`bars[i]`) or from the last bar available instead of `bars[i + e.horizon]`; also measure the return from `bars[i + 1].close` instead of `e.lastClose`.
  - Band: `BAND_SIGMA` removed, `sqrt(horizon)` replaced by `horizon`.
  - `matches`: `>` and `<=` swapped at the edges; Stable using `<` instead of `<=`.
  - Thinning: keep every entry; `>=` changed to `>` (drops the entry that starts exactly when the last one resolves); thin across tickers instead of per ticker and horizon.
  - Overwrite: key on ticker and day only (drops the horizon), or never overwrite.
  - Display threshold: `<` to `<=` at `JOURNAL_MIN_CALLS`; rounding of `chance` changed to floor.
  - Storage: drop the object filter in `loadJournal`.

- [ ] **3.5: STOP.** Report, including the mutation table. Proposed commit: `git add frontend/src/lib/local/journal.js frontend/src/lib/local/journal.test.js && git commit -m "Signal journal: record, score, thin, summarise"`.

---

## Step 4: The view-model and the interim copy

**Files:**
- Create: `frontend/src/lib/copy.js` (interim strings)
- Create: `frontend/src/lib/signalView.test.js`
- Create: `frontend/src/lib/signalView.js`

**Interfaces:**
- Consumes: `SIGNAL_CONSTANTS`, `signalRule`, the prediction shape from Step 2.
- Produces: `explainKind(p) -> 'empty'|'no_data'|'one_input'|'opposite'|'quiet'|'weaker'|'raised'|'same_direction'|'unchanged'` and `signalView(p, { predicting }) -> view`.
  - `view` always has `news: { state: 'none'|'quiet'|'active', text }` and `price: { state: 'none'|'active', text }` (both rows, even when empty).
  - With a prediction it also has `call, word, arrow, tone, strength, strengthLabel, meterScale, horizon, strengthText, agreement, agreementText, agreementNote, explainKind, explanation, priceOnlyStrength, rsiText, empty: false`.
  - With none: `empty: true, predicting`.
- `copy.js` exports `copy`. Its **shape is final**; Step 7 changes only the values and adds keys' final wording.

- [ ] **4.1: Write the interim copy file** `frontend/src/lib/copy.js`. These are plain, functional strings: the existing wording where it exists, and factual text for the new elements. Step 7 replaces them.

```js
import { signed } from './format'

const s2 = (n) => signed(Number(n), 2)
const s3 = (n) => signed(Number(n), 3)
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// INTERIM wording (Step 4). Step 7 replaces every value here with the approved wording; the shape stays the same.
export const copy = {
  verdict: { RISE: 'Rise', FALL: 'Fall', STABLE: 'Stable' },
  arrow: { RISE: '▲', FALL: '▼', STABLE: '–' },
  strengthWord: { weak: 'weak', moderate: 'moderate', strong: 'strong', none: '' },
  strengthLine: ({ label, horizon, strength }) => `Strength ${strength.toFixed(2)}${label ? ` (${label})` : ''} · ${horizon}-day`,
  strengthNote: '',
  meterLabel: (strength) => `Strength ${strength.toFixed(2)} of 1`,
  stripEmpty: 'No signal yet. Run a prediction.',
  stripCalculating: 'Calculating the signal…',
  cardEmpty: 'Run a prediction to see what drives the signal.',
  cardCalculating: 'Calculating…',
  button: { idle: 'Run prediction', again: 'Run again', busy: 'Analyzing…' },
  error: 'Prediction failed. Please try again.',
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
    active: ({ bars, ret, typical }) => `${bars}-day return ${s2(ret * 100)}%, typical move ${(typical * 100).toFixed(1)}%`
  },
  agreement: { same: 'same', opposite: 'opposite', neutral: 'one input neutral', one_input: 'one input', none: 'none' },
  agreementNote: '',
  rsi: { overbought: 'RSI above 70', oversold: 'RSI below 30' },
  explain: {
    opposite: ({ strength, priceOnly }) => `News opposes the price trend. Price alone: ${priceOnly.toFixed(2)}. With news: ${strength.toFixed(2)}.`,
    quiet: ({ strength, priceOnly }) => `News is within its typical range. Price alone: ${priceOnly.toFixed(2)}. With news: ${strength.toFixed(2)}.`,
    weaker: ({ strength, priceOnly }) => `News agrees but is weaker than the price trend. Price alone: ${priceOnly.toFixed(2)}. With news: ${strength.toFixed(2)}.`,
    raised: ({ strength, priceOnly }) => `News adds to the price trend. Price alone: ${priceOnly.toFixed(2)}. With news: ${strength.toFixed(2)}.`,
    same_direction: () => 'News and price point the same way.',
    unchanged: () => null,
    one_input: ({ cap }) => `Only one input is available, so strength is capped at ${cap.toFixed(2)}.`,
    no_data: () => 'Not enough price history or news.',
    empty: () => null
  },
  ruleLine: '',
  pastCalls: ({ matched, total, chance }) => `Past calls: ${matched} of ${total} matched (chance ${chance})`,
  pastCallsTooltip: '',
  pastCallsTitle: 'Past calls',
  reads: { signalBody: 'Each stock gets a Rise, Stable or Fall call for 1, 5 or 14 days, with the inputs that pushed it there.' }
}
```

- [ ] **4.2: Write the failing test** `frontend/src/lib/signalView.test.js`

```js
import { describe, expect, it } from 'vitest'
import cases from '../../../data/signal_cases.json'
import { signalRule } from './local/signal'
import { signalView } from './signalView'

const prediction = (c) => ({
  ...signalRule({ horizonDays: c.input.horizon_days, signal: c.input.signal, events: c.input.events, closes: c.input.closes, rsi: c.input.rsi }),
  events: c.input.events, sentiment_score: c.input.signal, horizonDays: c.input.horizon_days, horizon_days: c.input.horizon_days
})
const byName = (name) => cases.cases.find((c) => c.name === name)

const KIND = {
  price_only_calm_ticker_rises: 'one_input', price_only_volatile_ticker_stays_stable: 'one_input', horizon_1_day: 'one_input',
  horizon_5_day: 'one_input', horizon_14_day: 'one_input', overbought_note_only: 'one_input',
  news_and_price_agree: 'raised', news_and_price_conflict: 'opposite', conflict_that_still_ends_in_a_verdict: 'opposite',
  high_evidence_news_flat_price: 'raised', thin_coverage_cannot_saturate: 'raised', typical_vader_positive_is_neutral: 'unchanged',
  thin_neutral_news_dilutes_only_a_little: 'quiet', all_neutral_news_flat_price: 'unchanged', all_neutral_news_rising_price: 'quiet',
  all_neutral_news_no_price: 'one_input', news_only_is_capped: 'one_input', strongly_negative_news_only_is_capped: 'one_input',
  bearish_news_only: 'one_input', thin_news_only: 'one_input', not_enough_data: 'no_data'
}

describe('signalView', () => {
  it('shows both inputs for every case, whether or not the input exists', () => {
    for (const c of cases.cases) {
      const v = signalView(prediction(c))
      expect(v.news.text, c.name).toBeTruthy()
      expect(v.price.text, c.name).toBeTruthy()
      expect(v.news.state === 'none', c.name).toBe(c.input.events === 0)
      expect(v.price.state === 'none', c.name).toBe(c.expected.votes.price === null)
    }
  })

  it('shows both rows before the first result and while one is calculating', () => {
    for (const predicting of [false, true]) {
      const v = signalView(null, { predicting })
      expect(v.empty).toBe(true)
      expect(v.news.text).toBeTruthy()
      expect(v.price.text).toBeTruthy()
      expect(v.predicting).toBe(predicting)
    }
  })

  it('classifies why strength is what it is, for every case', () => {
    for (const c of cases.cases) expect(signalView(prediction(c)).explainKind, c.name).toBe(KIND[c.name])
  })

  it('exposes the price-only strength, so a drop after news arrives can be explained with both numbers', () => {
    const thin = signalView(prediction(byName('thin_neutral_news_dilutes_only_a_little')))
    expect(thin.priceOnlyStrength).toBe(0.6)
    expect(thin.strength).toBeCloseTo(0.509, 3)
    expect(thin.strength).toBeLessThan(thin.priceOnlyStrength)
    expect(thin.explanation).toBeTruthy()
    const none = signalView(prediction(byName('not_enough_data')))
    expect(none.priceOnlyStrength).toBeNull()
  })

  it('labels a zero vote as quiet news, not missing news', () => {
    const v = signalView(prediction(byName('all_neutral_news_flat_price')))
    expect(v.news.state).toBe('quiet')
    const missing = signalView(prediction(byName('price_only_calm_ticker_rises')))
    expect(missing.news.state).toBe('none')
  })

  it('maps the verdict to tone, strength to the meter, and the horizon the call was asked for', () => {
    const rise = signalView({ ...prediction(byName('news_and_price_agree')), horizonDays: 14 })
    expect(rise.tone).toBe('rise')
    expect(rise.meterScale).toBeCloseTo(0.872, 3)
    expect(rise.horizon).toBe(14)
    expect(signalView(prediction(byName('conflict_that_still_ends_in_a_verdict'))).tone).toBe('fall')
    expect(signalView(prediction(byName('not_enough_data'))).tone).toBe('stable')
  })
})
```

- [ ] **4.3: Run and see it fail**

Run: `cd frontend && npx vitest run src/lib/signalView.test.js 2>&1 | tail -6`
Expected: FAIL, `Failed to resolve import "./signalView"`.

- [ ] **4.4: Write the implementation** `frontend/src/lib/signalView.js`

```js
// Turns a prediction into what the strip and the card show. Pure and string-free: every word comes from copy.js.
import { SIGNAL_CONSTANTS as K } from './local/signal'
import { copy } from './copy'

const TONE = { RISE: 'rise', FALL: 'fall', STABLE: 'stable' }
const clamp01 = (x) => Math.max(0, Math.min(1, Number(x) || 0))
const SAME = 0.02 // strengths closer than this count as unchanged

/** Why the strength is what it is, compared with what price alone would give. */
export function explainKind(p) {
  if (!p) return 'empty'
  const s = p.votes?.sentiment, pr = p.votes?.price
  if (s == null && pr == null) return 'no_data'
  if (s == null || pr == null) return 'one_input'
  const delta = p.strength - Math.min(Math.abs(pr), K.ONE_INPUT_CAP)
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
  const pr = p.votes?.price
  const priceOnlyStrength = pr == null ? null : Math.min(Math.abs(pr), K.ONE_INPUT_CAP)
  const kind = explainKind(p)
  const horizon = p.horizonDays ?? p.horizon_days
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
```

- [ ] **4.5: Run and see it pass**

Run: `cd frontend && npx vitest run src/lib/signalView.test.js 2>&1 | tail -8` then the full suite.
Expected: all pass. If a `KIND` entry disagrees with the code, the spec's rule (compare strength with price alone, within 0.02) decides; investigate before editing the table.

- [ ] **4.6: Amend the spec's Testing section.** Replace the "Component tests for the strip and the card ..." bullet with: "View-model tests (`signalView.test.js`): both rows always present, why strength changed, price-only strength exposed, quiet vs missing news. Components stay thin. Wording is tested separately in `copy.test.js`."

- [ ] **4.7: STOP.** Report. Proposed commit: `git add frontend/src/lib/copy.js frontend/src/lib/signalView.js frontend/src/lib/signalView.test.js docs && git commit -m "Signal view-model with interim copy"`.

---

## Step 5: Strip and card show both inputs, with the explanation

**Files:**
- Modify (rewrite): `frontend/src/components/VerdictStrip.jsx`
- Modify (rewrite): `frontend/src/components/PredictionCard.jsx`

> **As built.** The components got render tests after all: `frontend/src/components/signalComponents.test.jsx` renders both components to static markup with `react-dom/server` (no DOM library needed) for all 21 fixtures, plus tests that stub `copy` strings and walk the element tree to reach the button and dropdown handlers. 34 break-it mutations of the two components are all caught (12 survived the first version of the tests). The dead bar-chart branch was removed first, in its own commit (`aac3858`).

Previously planned: "no new test: this step is the thin rendering of the tested view-model." Verification is the build, the suite, and a look at the page.

- [ ] **5.0: Remove the unreachable bar view, as its own commit.** In `PredictionCard.jsx` the `Drivers` function has a SHAP branch that only runs for a trained model, and no trained model exists. Make the smallest change that removes it, before anything else changes:
  - Delete the whole `Drivers` function (the one that computes `entries`, `maxAbs` and renders `driver-row`s).
  - Change the usage `<Drivers importances={prediction.feature_importances} />` to `<Inputs importances={prediction.feature_importances} />`.
  - In `Inputs`, add `if (!importances) return null` as its first line.
  - Run `cd frontend && npm run build 2>&1 | tail -3 && npx vitest run 2>&1 | tail -4`. Expected: both pass.
  - **Commit this on its own** (after the user approves it): `git add frontend/src/components/PredictionCard.jsx && git commit -m "Remove the unreachable trained-model view from the signal card"`. Report it as a separate item, then continue.

- [ ] **5.1: Rewrite `VerdictStrip.jsx`**

```jsx
import { copy } from '../lib/copy'
import { signed, usd } from '../lib/format'
import { signalView } from '../lib/signalView'

/** Top of the stock page: who it is, where it trades, and the lean, on one line. */
export default function VerdictStrip({ ticker, companyName, quote, prediction, predicting }) {
  const view = signalView(prediction, { predicting })
  const up = quote?.change > 0
  const down = quote?.change < 0

  return (
    <section className="verdict" aria-label={`${ticker} summary`}>
      <div className="verdict-id">
        <h1 className="verdict-symbol">{ticker}</h1>
        {companyName && <div className="verdict-name">{companyName}</div>}
      </div>

      <div className="verdict-quote">
        {quote ? (
          <>
            <span className="verdict-price">{usd(quote.price)}</span>
            {quote.change != null && (
              <span className={`verdict-change ${up ? 'up' : down ? 'down' : 'flat'}`}>
                {up ? '▲' : down ? '▼' : ''} {signed(quote.change)} ({signed(quote.pct)}%)
              </span>
            )}
            <span className="verdict-note">Last daily close</span>
          </>
        ) : (
          <span className="verdict-note">No price data</span>
        )}
      </div>

      <div className="verdict-signal" aria-live="polite">
        {view.empty ? (
          <span className="verdict-pending">{predicting ? copy.stripCalculating : copy.stripEmpty}</span>
        ) : (
          <>
            <div className="verdict-call">
              <span className={`verdict-word ${view.tone}`}>{view.word} {view.arrow}</span>
              <span className="verdict-conf">{view.strengthText}</span>
            </div>
            <div className="meter" role="img" aria-label={copy.meterLabel(view.strength)}>
              <div className={`meter-fill ${view.tone}`} style={{ transform: `scaleX(${view.meterScale})` }} />
            </div>
            {copy.strengthNote && <div className="verdict-note">{copy.strengthNote}</div>}
          </>
        )}
      </div>
    </section>
  )
}
```

- [ ] **5.2: Rewrite `PredictionCard.jsx`** (the SHAP branch is already gone after 5.0). It always renders both input rows.

```jsx
import { copy } from '../lib/copy'
import { signalView } from '../lib/signalView'

const FEATURE_LABELS = {
  ewma_sentiment_1d: 'Sentiment 1d',
  ewma_sentiment_7d: 'Sentiment 7d',
  sentiment_volatility: 'Sent. volatility',
  article_volume_24h: 'News volume',
  rsi_14: 'RSI (14)',
  momentum_5d: 'Momentum 5d',
  bb_position: 'Bollinger band',
  volume_ratio: 'Volume ratio',
}

// Other readings shown for context, as plain values (the rule uses sentiment and price trend, plus RSI as a note).
const INPUT_FORMAT = {
  ewma_sentiment_1d: (v) => v.toFixed(3),
  ewma_sentiment_7d: (v) => v.toFixed(3),
  sentiment_volatility: (v) => v.toFixed(3),
  article_volume_24h: (v) => String(Math.round(v)),
  rsi_14: (v) => v.toFixed(1),
  momentum_5d: (v) => `${(v * 100).toFixed(1)}%`,
  bb_position: (v) => v.toFixed(2),
  volume_ratio: (v) => `${v.toFixed(2)}×`,
}

function Context({ importances }) {
  if (!importances) return null
  const rows = Object.keys(INPUT_FORMAT).filter((k) => Number.isFinite(Number(importances[k])))
  return (
    <div className="drivers">
      <div className="drivers-title">Inputs <span title="The rule uses news sentiment and price trend; the rest is shown for context">(context, not all used)</span></div>
      <div className="kv">
        {rows.map((k) => (
          <div key={k} className="kv-row">
            <span className="kv-label">{FEATURE_LABELS[k]}</span>
            <span className="kv-value">{INPUT_FORMAT[k](Number(importances[k]))}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function Row({ label, title, children }) {
  return (
    <div className="kv-row">
      <span className="kv-label">{label}</span>
      <span className="kv-value" title={title || undefined}>{children}</span>
    </div>
  )
}

/** The inputs behind the signal (the verdict itself lives in the strip above), plus horizon and re-run. */
export default function PredictionCard({ prediction, onPredict, predicting, horizonDays, onHorizonChange, pastCalls }) {
  const view = signalView(prediction, { predicting })
  return (
    <div className="card">
      <h2 className="card-title">Signal inputs</h2>
      <div className="kv">
        <Row label={copy.rowNews} title={copy.news.tooltip}>{view.news.text}</Row>
        <Row label={copy.rowPrice}>{view.price.text}</Row>
        {!view.empty && <Row label={copy.rowDirection}>{view.agreementText}</Row>}
      </div>
      {view.explanation && <p className="muted-text" aria-live="polite">{view.explanation}</p>}
      {view.agreementNote && <p className="muted-text">{view.agreementNote}</p>}
      {view.rsiText && <p className="muted-text">{view.rsiText}</p>}
      {view.empty && <p className="muted-text">{predicting ? copy.cardCalculating : copy.cardEmpty}</p>}
      {copy.ruleLine && <p className="muted-text">{copy.ruleLine}</p>}
      {prediction && <Context importances={prediction.feature_importances} />}
      {pastCalls && (
        <p className="muted-text" title={copy.pastCallsTooltip || undefined}>{copy.pastCalls(pastCalls)}</p>
      )}
      <div className="model-controls">
        <label className="field">
          Horizon
          <select className="select" value={horizonDays} onChange={(e) => onHorizonChange(Number(e.target.value))}>
            <option value={1}>1 day</option>
            <option value={5}>5 days</option>
            <option value={14}>14 days</option>
          </select>
        </label>
        <button className="btn btn--primary" onClick={onPredict} disabled={predicting}>
          {predicting ? copy.button.busy : prediction ? copy.button.again : copy.button.idle}
        </button>
      </div>
    </div>
  )
}
```

(`pastCalls` is a new optional prop wired in Step 6; until then it is `undefined` and the line is hidden.)

- [ ] **5.3: Verify**

Run: `cd frontend && npm run build 2>&1 | tail -4 && npx vitest run 2>&1 | tail -4`
Expected: build succeeds, suite passes.

- [ ] **5.4: Look at the page.** Run `cd frontend && npm run dev` (port 5173; if it is already running, just reload) and open `/ticker/NVDA`, `/ticker/SPY` and a ticker with little news. Check, and report what you see (the Chrome extension was not connected in earlier sessions; if it is still not, say you could not look and ask the user to):
  - Both rows show on first paint (as dashes), then fill in.
  - Changing Horizon and clicking Run again changes the price row's lookback (5, 10 or 28 day) and, when news moves it, the explanation line.
  - The news row shows the raw signal (the parity number to compare with `signal_5d`) and the event count.

- [ ] **5.5: STOP.** Report, including what you could and could not see. Two commits for this step, in this order: first the dead-code removal from 5.0 (if not already committed), then `git add frontend/src/components/VerdictStrip.jsx frontend/src/components/PredictionCard.jsx && git commit -m "Strip and card render the signal view-model; both inputs always shown"`.

---

## Step 6: Record and score calls on the page

**Files:**
- Create: `frontend/src/hooks/useJournal.js`
- Modify: `frontend/src/pages/TickerPage.jsx` (3 small edits)

Logic is already tested in Step 3; the hook only connects it. Verify by looking at `localStorage` in the browser.

- [ ] **6.0: Storage must never break the page (required).** Before the hook: `loadJournal` and `saveJournal` currently read `globalThis.localStorage` in a default parameter, which is evaluated outside their `try` (browsers can throw on merely touching `localStorage`, for example with site data blocked). Move that access inside the `try`, with tests first: define a `localStorage` getter that throws and check that `loadJournal()` returns `[]` and `saveJournal([...])` does not throw; a `setItem` that throws (quota, private mode) must not throw either (already tested). Note for the user: `useWatchlist.js` writes `localStorage` without a `try` in its effect, so a failing `setItem` there can already break the page; it is outside this plan, so report it, do not fix it unasked.

- [ ] **6.0b: Tests first for the journal's own bars (required).** Add to `journal.test.js`: (a) an entry whose bar is 200 bars back (so its resolving bar is 195 back, between bar 90 and bar 400) scores correctly when given the last 400 bars, and stays unscored when given only the last 90 (which is exactly what the extra fetch is for); (b) export `JOURNAL_BARS = 400` from `journal.js` and assert it is at least 250 (a year of trading days). Add to `client.test.js`: the bars route called with `limit: 400` on a 300-bar fixture returns all 300 bars, and with `limit: 30` returns the last 30. Run them red (the export is missing), then add `export const JOURNAL_BARS = 400` to `journal.js`.

- [ ] **6.1: Write the hook** `frontend/src/hooks/useJournal.js`. It fetches its own bars, so the page's chart limit stays at 30. The fetch is a slice of price history the page already loaded and cached (5 minutes, in-flight requests shared), so it adds no network request.

```js
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { JOURNAL_BARS, loadJournal, pastCalls, recordCall, saveJournal, scoreEntries } from '../lib/local/journal'

/** Past calls on this device: `record` saves a call; opening a ticker resolves the calls its bars now cover. */
export function useJournal(ticker) {
  const [entries, setEntries] = useState(() => loadJournal())

  const update = useCallback((fn) => {
    setEntries((prev) => {
      const next = fn(prev)
      if (next !== prev) saveJournal(next)
      return next
    })
  }, [])

  useEffect(() => {
    if (!ticker) return undefined
    let live = true
    api.get(`/api/price/${ticker}/bars`, { params: { limit: JOURNAL_BARS } })
      .then((res) => { if (live) update((prev) => scoreEntries(prev, ticker, res.data || [])) })
      .catch(() => { /* no bars, nothing to score; the journal is a convenience */ })
    return () => { live = false }
  }, [ticker, update])

  const record = useCallback((prediction) => update((prev) => recordCall(prev, prediction)), [update])
  const summary = useMemo(() => pastCalls(entries), [entries])
  return { record, summary }
}
```

- [ ] **6.2: Edit `TickerPage.jsx`.**

1. Add the import after the `useWatchlist` import (line 10):
```js
import { useJournal } from '../hooks/useJournal'
```
2. Add directly after the `const [predicting, setPredicting] = useState(false)` line (line 30):
```js
  const journal = useJournal(ticker)
```
3. Leave `barLimit` as it is (`Math.max(windowDays, 30)`): the journal fetches its own bars.
4. Record each result: in `triggerPrediction`, after `setPrediction({ ...queued.data, horizonDays })` (line 93) add:
```js
      journal.record(queued.data)
```
5. Pass the summary to the card: in the `<PredictionCard ... />` element (around line 158) add the prop `pastCalls={journal.summary}`.

- [ ] **6.3: Verify**

Run: `cd frontend && npm run build 2>&1 | tail -4 && npx vitest run 2>&1 | tail -4`
Expected: build succeeds, suite passes.

- [ ] **6.3a: Prove the 400-bar journal fetch adds no network calls.** The bars route is `(await src.bars(t)).slice(-(p.limit ?? 100))` (`client.js:161`): `src.bars` fetches the price history once, caches it for 5 minutes and shares concurrent requests, and `limit` only slices the result. Confirm with a throwaway script in the scratchpad (not committed) that counts proxy requests through `createLocalApi` with a counting `fetchImpl` and an in-memory `storage`: bars with `limit` 30, then 400, then the risk route. Expected: the same number of `target=chart` requests as with `limit` 30 alone (one per symbol, the ticker and SPY), the second and third calls served from the cache. Report the counts.

- [ ] **6.4: Look at it.** Reload a ticker page, then in the browser console run `JSON.parse(localStorage.getItem('ne.journal.v1'))`: one entry for the ticker, horizon and day, with `lastBarDay`, `lastClose` and `sigma`. Reload again: still one entry (overwrite). Change Horizon and run: a second entry. The "Past calls" line stays hidden (fewer than 20 scored calls): there must be no "Past calls" text, no empty paragraph, no extra gap above the Horizon control, and no "0 of 0", `NaN` or `undefined` anywhere in the card (look at the card's DOM in the inspector, not only at the screen).

What to check in the browser for the journal's 400-bar fetch (tell the user this list):
  1. DevTools, Network, filter `api/proxy`: opening a ticker shows the same number of `target=chart` requests as before (one per symbol: the ticker and SPY for the risk panel), and no `429` or failed requests.
  2. Reload the same ticker within 5 minutes: the chart request is not repeated (cache), and the page loads at the same speed as before.
  3. The price chart and the header quote look exactly as before (the chart limit did not change).
  4. With site data blocked or in a private window, the page still loads and works; the journal just does not persist.

- [ ] **6.5: STOP.** Report. Proposed commit: `git add frontend/src/hooks/useJournal.js frontend/src/pages/TickerPage.jsx && git commit -m "Record and score signal calls on the stock page"`.

---

## Step 7: Copy (wording only)

This step changes only strings and the tests that pin them. No logic, no layout.

**Files:**
- Replace: `frontend/src/lib/copy.js` (values; same shape)
- Create: `frontend/src/lib/copy.test.js`
- Modify: `frontend/src/components/HowItReads.jsx` (use `copy.reads.signalBody`)
- Modify: `frontend/src/pages/TickerPage.jsx` (error string from `copy.error`)

- [ ] **7.0: Also in this step: the header quote label.** The strip says "Last daily close" next to the price, but while the market is open that price is intraday (the forming bar). Add a key `quoteLabel` to `copy.js` and use it in `VerdictStrip.jsx`: "Latest price (market open)" while the quote's bar is still forming and "Last daily close" otherwise. `useQuote`/`quoteFromBars` need to pass through whether the last bar is `partial` (the source already flags it); add a view-level test for both labels before changing the component.

- [ ] **7.0b: Also in this step: one helper for the displayed strength, cut off (not rounded) at two decimals.** The rule now decides the verdict and the label from the stored 3-place strength, so a displayed number can no longer disagree with the call about the thresholds 0.25, 0.45 and 0.70; but rounding to two decimals for display still can (0.699 shows "0.70" next to "moderate", and a Stable 0.249 shows "0.25"). Add one helper in the view-model (for example `displayStrength(x)`, working on integer thousandths, no `x * 100` float arithmetic) that returns the strength cut off at two decimals, and use it everywhere the number is printed: the strength line, the meter's screen-reader label, and both numbers in the explanation lines ("Price alone", "With news"). `copy.js` formats, the helper decides. Tests first: 0.699 shows "0.69" and 0.249 shows "0.24"; a Rise at exactly 0.250 shows "0.25", 0.450 shows "0.45" and 0.700 shows "0.70", each with its own label; 0.2 shows "0.20"; and a property over every integer thousandth v from 0 to 1000: the class of the displayed number (verdict and label) equals the class of the stored v / 1000. A grep-style test that no other `toFixed(2)` prints a strength.

- [ ] **7.0c: Also in this step: polish the three neutral direction wordings** (interim, from rule_v5): "News is within its typical range", "Price move is within its typical range", "News and price are both within their typical range", and "same, news weaker". Keep `copy.agreement.neutral` as `{ news, price, both }`; none may say the news is ignored.

- [ ] **7.0d: Also in this step: a verdict change wins over the neutral direction wording.** When opposing news under the vote floor turns a weak call into Stable, the card says "News is within its typical range" and, one line down, "News changed the call" (price vote +0.271, news vote -0.099, 1000 events: Rise 0.27 becomes Stable 0.24). Fix: when `explainKind` is `verdict_changed` and the news vote is the small one, the direction row uses `copy.agreement.opposite` instead of the neutral wording (a flat price with a large news vote keeps "Price move is within its typical range"). Today's card is pinned by the test 'opposing news under the vote floor that changes the call' in `signalView.test.js`, marked as expected to change: change its last assertion to `copy.agreement.opposite` first (red), then the view-model.

- [ ] **7.1: Write the failing test** `frontend/src/lib/copy.test.js`

```js
import { describe, expect, it } from 'vitest'
import { copy } from './copy'

// Calls every function in copy with realistic arguments and collects every string it produces.
const sample = { signal: 0.062, events: 38, vote: 0, weight: 0.93, bars: 10, ret: -0.021, typical: 0.034, strength: 0.51, priceOnly: 0.6, cap: 0.6, label: 'Weak lean', horizon: 5, matched: 11, total: 24, chance: 8 }
const callWith = (fn) => {
  for (const arg of [{ ...sample }, 0.42]) { // most take an object, meterLabel takes a number
    try { const v = fn(arg); if (typeof v === 'string') return [v] } catch { /* wrong argument shape, try the next */ }
  }
  return []
}
const strings = (node) => {
  if (typeof node === 'string') return [node]
  if (typeof node === 'function') return callWith(node)
  if (node && typeof node === 'object') return Object.values(node).flatMap(strings)
  return []
}
const all = strings(copy)
const has = (text) => expect(all.some((s) => s.includes(text)), `missing: ${text}`).toBe(true)

describe('signal wording', () => {
  it('uses the cautious verdict words', () => {
    expect(copy.verdict).toEqual({ RISE: 'Leans up', FALL: 'Leans down', STABLE: 'No clear lean' })
    expect(copy.strengthWord).toEqual({ weak: 'Weak lean', moderate: 'Moderate lean', strong: 'Strong lean', none: '' })
    expect(copy.strengthLine({ label: 'Weak lean', horizon: 5, strength: 0.3 })).toBe('Weak lean (5-day setting)')
    expect(copy.strengthLine({ label: '', horizon: 5, strength: 0.1 })).toBe('(5-day setting)')
  })

  it('says run the signal, never prediction', () => {
    expect(copy.button).toEqual({ idle: 'Run signal', again: 'Run again', busy: 'Analyzing…' })
    expect(copy.stripEmpty).toBe('No signal yet. Run the signal.')
    expect(copy.cardEmpty).toBe('Run the signal to see what drives it.')
    expect(copy.error).toBe('Signal failed. Please try again.')
  })

  it('states what strength and the rule are not', () => {
    expect(copy.strengthNote).toBe('Strength is how far the inputs lean, not a probability.')
    expect(copy.ruleLine).toBe('Rule-based lean, not a forecast. It does not know about the market.')
    expect(copy.agreementNote).toBe("News often follows price, so matching isn't independent confirmation.")
    expect(copy.meterLabel(0.42)).toBe('Lean strength 0.42 of 1')
  })

  it('shows the raw signal and event count, and says a zero vote is within the typical range', () => {
    expect(copy.news.active({ signal: 0.213, events: 62, vote: 0.6 })).toBe('Signal +0.213 from 62 events · vote +0.60')
    expect(copy.news.quiet({ signal: 0.062, events: 38 })).toBe('Signal +0.062 from 38 events · within typical range (vote 0)')
    expect(copy.news.quiet({ signal: 0.05, events: 1 })).toContain('from 1 event ·')
    expect(copy.news.none).toBe('No recent news (no vote)')
    expect(copy.news.tooltip).toBe('News counts for events / (events + 3) of a price vote, so a few headlines count for little.')
  })

  it('describes the price trend with its usual size', () => {
    expect(copy.price.active({ bars: 10, ret: -0.021, typical: 0.034 })).toBe('10-day return −2.1%, usual size of a 10-day move ±3.4%')
  })

  it('explains a change in strength with both numbers', () => {
    for (const kind of ['opposite', 'quiet', 'weaker', 'raised']) {
      const text = copy.explain[kind]({ strength: 0.51, priceOnly: 0.6 })
      expect(text, kind).toContain('0.60')
      expect(text, kind).toContain('0.51')
    }
    expect(copy.explain.one_input({ cap: 0.6 })).toContain('0.60')
  })

  it('words the past-calls line as feedback with the chance baseline', () => {
    expect(copy.pastCalls({ matched: 11, total: 24, chance: 8 })).toBe('Past calls: 11 of 24 matched; chance alone gives about 8')
    expect(copy.pastCallsTitle).toBe('Past calls, checked against price')
    expect(copy.pastCallsTooltip).toContain('Feedback, not proof')
  })

  it('never says confidence or prediction, and never promises a rise or fall', () => {
    for (const s of all) {
      expect(s, s).not.toMatch(/confidence|prediction|predict\b/i)
      expect(s, s).not.toMatch(/\bwill (rise|fall|go up|go down)\b/i)
    }
    has('Leans up'); has('Run signal'); has('not a probability'); has('not a forecast'); has('within typical range')
  })

  it('describes the home-page explainer without a Rise/Fall call', () => {
    expect(copy.reads.signalBody).toBe('Each stock gets a lean (up, down or no clear lean) for a 1, 5 or 14-day setting, with the inputs behind it.')
  })
})
```

- [ ] **7.2: Run and see it fail**

Run: `cd frontend && npx vitest run src/lib/copy.test.js 2>&1 | tail -10`
Expected: FAIL on the first assertions (interim wording).

- [ ] **7.3: Replace `frontend/src/lib/copy.js` with the approved wording**

```js
import { signed } from './format'

const s2 = (n) => signed(Number(n), 2)
const s3 = (n) => signed(Number(n), 3)
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// Every user-facing word of the signal UI. Approved wording: docs/superpowers/specs/2026-11-30-honest-signal-design.md ("Copy").
// The data keeps RISE / FALL / STABLE; only the words shown change.
export const copy = {
  verdict: { RISE: 'Leans up', FALL: 'Leans down', STABLE: 'No clear lean' },
  arrow: { RISE: '▲', FALL: '▼', STABLE: '–' },
  strengthWord: { weak: 'Weak lean', moderate: 'Moderate lean', strong: 'Strong lean', none: '' },
  strengthLine: ({ label, horizon }) => (label ? `${label} (${horizon}-day setting)` : `(${horizon}-day setting)`),
  strengthNote: 'Strength is how far the inputs lean, not a probability.',
  meterLabel: (strength) => `Lean strength ${strength.toFixed(2)} of 1`,
  stripEmpty: 'No signal yet. Run the signal.',
  stripCalculating: 'Calculating the signal…',
  cardEmpty: 'Run the signal to see what drives it.',
  cardCalculating: 'Calculating…',
  button: { idle: 'Run signal', again: 'Run again', busy: 'Analyzing…' },
  error: 'Signal failed. Please try again.',
  rowNews: 'News sentiment',
  rowPrice: 'Price trend',
  rowDirection: 'Direction',
  rowEmpty: '—',
  news: {
    none: 'No recent news (no vote)',
    active: ({ signal, events, vote }) => `Signal ${s3(signal)} from ${plural(events, 'event')} · vote ${s2(vote)}`,
    quiet: ({ signal, events }) => `Signal ${s3(signal)} from ${plural(events, 'event')} · within typical range (vote 0)`,
    tooltip: 'News counts for events / (events + 3) of a price vote, so a few headlines count for little.'
  },
  price: {
    none: 'Not enough price history (needs 30 days)',
    active: ({ bars, ret, typical }) => `${bars}-day return ${signed(ret * 100, 1)}%, usual size of a ${bars}-day move ±${(typical * 100).toFixed(1)}%`
  },
  agreement: { same: 'Same direction', opposite: 'Opposite directions', neutral: 'One input is neutral', one_input: 'One input', none: 'No inputs' },
  agreementNote: "News often follows price, so matching isn't independent confirmation.",
  rsi: { overbought: 'Overbought: moves may reverse', oversold: 'Oversold: moves may reverse' },
  explain: {
    opposite: ({ strength, priceOnly }) => `News and price point opposite ways, so the lean is weaker. Price alone would give ${priceOnly.toFixed(2)}; with news the strength is ${strength.toFixed(2)}.`,
    quiet: ({ strength, priceOnly }) => `News is within its typical range, which pulls the lean toward zero. Price alone would give ${priceOnly.toFixed(2)}; with news the strength is ${strength.toFixed(2)}.`,
    weaker: ({ strength, priceOnly }) => `News agrees but is weaker than the price trend, so it pulls the lean down. Price alone would give ${priceOnly.toFixed(2)}; with news the strength is ${strength.toFixed(2)}.`,
    raised: ({ strength, priceOnly }) => `News points the same way and adds to the price trend. Price alone would give ${priceOnly.toFixed(2)}; with news the strength is ${strength.toFixed(2)}.`,
    same_direction: () => 'News and price point the same way.',
    unchanged: () => null,
    one_input: ({ cap }) => `Only one input is available, so strength is capped at ${cap.toFixed(2)}.`,
    no_data: () => 'Not enough price history or news to show a lean.',
    empty: () => null
  },
  ruleLine: 'Rule-based lean, not a forecast. It does not know about the market.',
  pastCallsTitle: 'Past calls, checked against price',
  pastCalls: ({ matched, total, chance }) => `Past calls: ${matched} of ${total} matched; chance alone gives about ${chance}`,
  pastCallsTooltip: 'Feedback, not proof. With a few dozen calls this is within what luck produces. The chance figure assumes no drift, so it is approximate.',
  reads: { signalBody: 'Each stock gets a lean (up, down or no clear lean) for a 1, 5 or 14-day setting, with the inputs behind it.' }
}
```

- [ ] **7.4: Point the two remaining strings at `copy`.**

In `HowItReads.jsx` add `import { copy } from '../lib/copy'` and change the third item's body to `body: copy.reads.signalBody,`.
In `TickerPage.jsx` add `import { copy } from '../lib/copy'` (after the `api` import) and change `setError('Prediction failed. Please try again.')` to `setError(copy.error)`.

- [ ] **7.5: Run and see it pass**

Run: `cd frontend && npx vitest run 2>&1 | tail -5 && npm run build 2>&1 | tail -3`
Expected: all pass (the Step 4 view-model tests assert kinds and numbers, not strings, so they are unaffected), build succeeds. If `price.active` prints `-2.1` with a hyphen instead of `−`, fix `signed` usage, not the test.

- [ ] **7.6: Look at the page** for the new wording: strip ("Leans up ▲", "Weak lean (5-day setting)", the strength note), card (news row with signal and events, "within typical range" when the vote is 0, explanation line, "Run signal"), home page explainer.

- [ ] **7.7: STOP.** Report the wording diff as a table (old to new) for review. Proposed commit: `git add frontend/src/lib/copy.js frontend/src/lib/copy.test.js frontend/src/components/HowItReads.jsx frontend/src/pages/TickerPage.jsx && git commit -m "Signal wording: leans, run signal, strength is not a probability, past calls"`.

---

## Step 8: Wrap-up

- [ ] **8.1: Full verification.** Run `cd frontend && npx vitest run 2>&1 | tail -5 && npm run build 2>&1 | tail -3`, and `grep -rn "confidence\|Run prediction\|fallback_rule_v2" frontend/src | grep -v "\.test\."` (expected: no matches in app code).
- [ ] **8.2: Parity note for the user.** Remind them how to compare: open a ticker, Horizon 5 days, read the signal in the news row ("Signal +0.xxx from N events"), compare it with `signal_5d` from the same hour; a gap well over 0.03 points to the lexical-versus-semantic grouping difference. Do not download the MiniLM model.
- [ ] **8.3: Review the diff.** `git log --oneline main..HEAD` and `git diff main --stat`; list files outside this plan's File Structure (expected: none).
- [ ] **8.4: STOP.** Report. Do not push or merge. Ask whether to open a PR.

---

## Self-review (done while writing)

- **Spec coverage:** rule and cap/dead zone (Step 1), fixtures and the four sweeps plus the news-only cap (Step 1), output fields (Step 2), journal and past-calls thinning/baseline/threshold (Step 3), both inputs always shown and the explanation of a strength drop (Steps 4, 5), news row with raw signal, count and "within typical range" (Steps 5, 7), wording changes including HowItReads and error strings (Step 7), parity instructions (Step 8). Not covered by design: iOS, backtester, market-relative vote (out of scope in the spec).
- **Placeholders:** none; interim strings in Step 4 are real functional strings, replaced wholesale in Step 7.
- **Type consistency:** prediction fields used by `signalView` (`votes`, `strength`, `strength_label`, `agreement`, `sentiment_weight`, `sentiment_score`, `events`, `price_lookback_bars`, `price_return`, `price_typical_move`, `rsi_note`, `horizonDays`/`horizon_days`) are all produced by `signalRule`/`predict` in Steps 1 and 2; the journal reads `p.last_bar_day`, `p.last_close`, `p.price_daily_sigma`, `p.lean`, `p.horizon_days`, `p.predicted_at`, `p.recommendation`, `p.ticker`, all in the Step 2 output.
- **Known judgement calls to confirm at review:** `barLimit` raised from 30 to 90 days in Step 6 (so older calls can be scored); the SHAP branch in the card is removed as dead code (no trained model exists); `d1.events` equal to 1 in the horizon test is an assumption from the fixture comment and is verified when Step 2 runs.
