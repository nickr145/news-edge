# Honest signal (rule_v3): design

Branch: `signal/honest-rule`. Status: draft for review. Web first; iOS is a separate follow-up PR.

## Problem

The "prediction" is a rule, not a model (`fallback_rule_v2`). It reads one input, news sentiment, and says Rise above +0.15, Fall below -0.15, otherwise Stable. For broad ETFs sentiment sits near 0, so SPY reads Stable at 53% for every horizon. The horizon only changes how fast older news fades. "Confidence" is `0.52 + 0.35 * |signal|`, a formula, not a probability. Price features are computed and never used. Nothing checks whether any call was right.

## Decisions already made

- The verdict stays Rise / Fall / Stable, meaning a **directional lean**. Stable means "the lean is too weak to call" for that ticker and horizon.
- News sentiment and price trend are **two separate votes**, averaged, and shown separately.
- "Confidence" is replaced by **strength**, `|lean|`.
- A **signal journal** records each call and later scores it against the price.
- The rule stays **client-side** (see "Why client-side").
- **Web first.** iOS follows in its own PR, after the constants settle. The shared test-case file is written now so that port is mechanical.

## Checks before fixing the constants

### Which sentiment model scores the web app?

VADER, in the browser (`frontend/src/lib/local/analytics.js:4`, `:41`). iOS uses FinBERT (Core ML) once downloaded, otherwise Apple's NLTagger. So "FinBERT" is true for iOS only. `SENTIMENT_MODEL=vader` on Railway no longer matters: the Railway deployment and the FastAPI backend were removed (PRs #15, #16).

Consequence: the sentiment constants below are tuned to **VADER**. They will not transfer to iOS's FinBERT scores, which is one more reason to port iOS only after the numbers settle.

### What does the sentiment signal actually look like?

Measured on 2026-11-30 through the deployed proxy, 16 tickers, `signal` at the 5-day horizon (`scratchpad/ewma.mjs`):

| | value |
|---|---|
| range | -0.117 (XOM) to +0.241 (AVGO) |
| mean / median | +0.091 / +0.097 |
| tickers above +0.20 | 2 of 16 |
| daily sentiment history per ticker | only 4 to 15 days (news reaches back about four weeks) |

Findings:

1. **VADER skews positive by about +0.09.** A typical ticker reads about +0.10 with no real news edge. With a fixed ±0.30 full vote, an ordinary ticker already votes +0.3 "bullish".
2. **Saturation comes from thin coverage, not from high sentiment on well-covered tickers.** I could not reproduce LSPD 0.595 or ICE 0.486: today both read 0.000 for the 5-day window, with 1 and 6 articles in 24 hours. A decayed mean over one or two events equals those events' scores, so thin-coverage tickers swing to the extremes. The well-covered tickers in the sample (50+ articles in 24 hours) all sit between +0.03 and +0.21.
3. **Per-ticker normalization against its own history is not feasible yet.** 4 to 15 daily points per ticker, with a standard deviation of 0.09 to 0.24, is too noisy to estimate a stable baseline. Revisit when the journal and the backtester have months of data.

So instead of per-ticker normalization, the sentiment vote does three things:

- **Centers on the VADER bias** (`SENT_BIAS = 0.09`, a named constant), so a typical reading is a neutral vote.
- **Scales by the cross-section's spread** (`SENT_FULL = 0.20`). After centering, the 16 tickers have a standard deviation of about 0.09 and a range of -0.21 to +0.15, so 0.20 is about 2.2 sigma. That matches the price vote, where 2 sigma is a full vote, so both votes saturate at a similar level of surprise. At 0.30 the sentiment vote rarely passed ±0.7, and at the 0.40 I first drafted it would have topped out near ±0.5, which would let price outvote news on almost every call.
- **Weights by evidence** (`w = events / (events + 3)`), so one or two articles cannot produce a full vote (see the lean below).

The bias and spread come from one day's snapshot of 16 tickers. They are starting points to re-measure, not facts. A daily cross-section log (below) will let us recheck in about two weeks; this change does not wait for it.

## The rule

Inputs: `horizon_days` h, `signal` (recency-weighted sentiment, existing), `events`, `closes`, `rsi`.

`events` is the **deduplicated event count**: the length of what `eventsFor(ticker, horizon window, relevance >= 0.35)` returns in `client.js`, after articles about the same event are grouped (several outlets echoing one story count once) and storylines are damped. It is not the raw article count. One limit: storyline damping lowers an event's weight in the mean, but a long-running story still counts one event per piece in `events`. If that overstates evidence in practice, `events` can become the sum of event weights; the cases file would not change shape.

**Sentiment vote** `s`, in [-1, 1], with evidence weight `w`; none if `events = 0`:

```
s = clamp((signal - SENT_BIAS) / SENT_FULL, -1, 1)
w = events / (events + EVIDENCE_K)
```

**Price vote** `p`, in [-1, 1]; none if fewer than 30 bars, or zero volatility:

```
L     = max(5, 2 * h)                          // 5, 10, 28 bars for the 1, 5, 14-day buttons
r     = close[n-1] / close[n-1-L] - 1
sigma = sample std of the last 60 daily simple returns
p     = clamp((r / (sigma * sqrt(L))) / 2, -1, 1)   // a 2-sigma move is a full vote
```

**Lean**: news carries weight `w` against a price vote of weight 1, so it fades smoothly into a price-only call as the article count falls to 0 (a plain average would halve the price vote as soon as one article appeared):

```
both votes:       lean = (w*s + p) / (1 + w)
price only:       lean = p
sentiment only:   lean = w*s
neither:          lean = 0
```

**Agreement** (both votes exist): compare `w*s` with `p`. `opposite` if the signs differ and both are at least 0.10 in size, `same` if the same sign and both at least 0.10, otherwise `neutral`. One vote: `one_input`. None: `none`.

**News only is intended to be weak.** With no usable price history (a new listing, fewer than 30 bars), the call comes from `w*s` alone, capped at moderate. On the 2026-11-30 cross-section, using today's numbers, about 6 of 14 tickers with news would still cross the ±0.25 threshold (AAPL, MSFT, AMZN, AVGO up; META, XOM down), so it is not "almost always Stable". It is deliberately more cautious than the two-input case, and rare in practice, since it needs a ticker with fewer than 30 daily bars.

**Lone-input cap**: when agreement is `one_input` or `neutral`, `lean` is clamped to ±0.60 (`ONE_INPUT_CAP`). A neutral second input is not a second opinion, so it must not lift a price-only call back above moderate. The cap changes the number, so the label and the meter match. It never changes the verdict (the cap is above the 0.25 threshold).

**Verdict**:

```
Rise  if lean >= 0.25;  Fall if lean <= -0.25;  else Stable
strength = |lean|
label: Stable -> none; < 0.45 weak; < 0.70 moderate; else strong
```

**RSI** never changes the verdict. Above 70 adds `overbought`, below 30 adds `oversold`.

Output: the existing fields plus `strength`, `strength_label`, `votes: {sentiment, price}`, `sentiment_weight`, `agreement`, `rsi_note`, `price_lookback_bars`, `price_return`, `price_typical_move`, and `__model: { version: 'rule_v3' }`. `confidence` is removed.

### Constants (one block, all guesses)

```
SENT_BIAS 0.09        SENT_FULL 0.20        EVIDENCE_K 3
PRICE_FULL_Z 2        LOOKBACK_MIN 5        LOOKBACK_PER_HORIZON 2
VOL_WINDOW 60         MIN_BARS 30           ONE_INPUT_CAP 0.60
THRESHOLD 0.25        MODERATE 0.45         STRONG 0.70       VOTE_FLOOR 0.10
RSI_HIGH 70           RSI_LOW 30
```

They live in one exported object and are mirrored in `data/signal_cases.json`, so a test fails if the two drift apart.

### Known limits (stated in the UI and here)

- With one input only, the lean is that single vote and a price move of 0.5 sigma already crosses the threshold. The cap keeps it at "moderate" at most, and the `one_input` label says why.
- News sentiment often follows price, so the two votes are **not independent**. "Same direction" is therefore not confirmation, and the UI says so.
- The 0.25 threshold, 0.20 scale and lookbacks are unvalidated. The backtester should tune them.

## What the user sees

- **Verdict strip:** verdict word and arrow, then "Weak / Moderate / Strong lean · 5-day" and a strength meter. No percentage. For Stable: "No clear lean" with the meter still showing `|lean|`.
- **Signal card ("Signal inputs"):**
  - News sentiment vote, with article count (e.g. "+0.31 from 20 events"); "no recent news" when absent.
  - Price trend vote, with the context (e.g. "10-day return -2.1%, typical move ±3.4%").
  - Direction row: "Same direction" / "Opposite directions" / "One input". Under it, a short note: "News often follows price, so matching isn't independent confirmation."
  - RSI note when set.
  - One line: "Rule-based lean, not a forecast."
- **Track record line:** see below.

## Signal journal

New module `frontend/src/lib/local/journal.js`; `localStorage` key `ne.journal.v1`.

**Record** (on each prediction run), one per ticker, horizon and day (a rerun overwrites):

```
{ ticker, horizon, day, call, lean, lastBarDay, lastClose, sigma }
```

`sigma` is the daily volatility used for the call, so scoring needs no later data about the call itself.

**Score** an entry once the ticker's bars include the close `horizon` bars after `lastBarDay`. The noise band is `0.5 * sigma * sqrt(horizon)`. A call **matches** if Rise and the return is above +band, Fall and below -band, or Stable and within ±band. Scoring runs whenever a ticker's bars are loaded; entries for unopened tickers wait. Only closes up to `lastBarDay` feed the call, so there is no look-ahead.

**Display** (shown on the Signal card, across all tickers, not per ticker):

- Count only **independent** calls, using non-overlapping windows, not one per day. Per ticker and horizon, take entries earliest first and keep one only if its `lastBarDay` is at or after the bar where the previously kept entry resolves (`horizon` bars after its `lastBarDay`). Skipped entries stay in the journal but are not counted, because consecutive daily calls look at the same price window.
- Show nothing until there are **20 independent scored calls**.
- Show the result next to the **chance baseline**: "Past calls: 11 of 24 matched (chance about 33%)".
- The baseline is the average, over those calls, of the chance a call of that type would match under zero drift and normal returns with the band above: Rise 30.9%, Fall 30.9%, Stable 38.3%. A history of mostly Stable calls therefore has a baseline near 38%, not 33%.
- The baseline is approximate: real returns have drift and fat tails. The tooltip says so.

The journal grows only when someone opens tickers. That is a real limit of the client-side choice (below).

## Why client-side

The rule lives in the browser deliberately. Production went backendless: the FastAPI service and Railway were deleted (PRs #15, #16, 2026-11-13), and the web and iOS apps now compute everything on device from allow-listed market-data proxies (`api/proxy.mjs`). An endpoint with a scheduled scoring job would mean rebuilding hosting, a database and a job runner, which is the cost that move removed.

What the server version would buy, and what this design gives up: one rule implementation (no Swift port, no drift) and a track record that grows without anyone opening the app.

What this design does to limit the cost: the rule is a small pure function with a shared JSON test file, so the port and any drift are checked mechanically. If the journal turns out to matter, the backtester (which scores history rather than waiting for live calls) covers the "grows without opening the app" gap more cheaply than a server would.

If you would rather reopen the server option, it should be its own decision, probably alongside the backtester, not part of this change.

## Testing

- `data/signal_cases.json` (written now): 13 cases, expected values from an independent reference implementation of this spec, not from app code. Covers price only (capped), volatile vs calm ticker, the three horizons, agree, conflict, thin coverage, typical VADER sentiment, one neutral article not diluting the price vote (strength 0.51, where a plain average gives 0.32), news only (capped), RSI note, not enough data. Web tests load it and compare within `tolerance` (0.002); the Swift tests will do the same later.
- Unit tests for the journal: record and overwrite, scoring at exactly `horizon` bars, no look-ahead, thinning of overlapping entries, baseline arithmetic, hidden below 20.
- Existing predict route tests updated for the new fields.
- Component tests for the strip and the card (verdict, strength label, the "not independent" note, hidden track record).

## Out of scope

iOS port, backtester, Portfolio page, any trained model, per-ticker sentiment normalization, tuning the constants (needs the backtester), export of the journal.

## Daily sentiment log (to recheck the constants)

`scripts/log_sentiment_cross_section.mjs` appends one row per ticker per day (`date, ticker, signal_1d, signal_5d, signal_14d, events_5d`) to `data/sentiment_cross_section.csv`, for a fixed list of about 16 liquid tickers. In about two weeks, recompute the bias and spread and update `SENT_BIAS` and `SENT_FULL` if they moved. Running it once a day is a scheduling choice (cron or launchd on the user's machine); the script itself does not schedule anything. It reads market data through the deployed proxy, as the app does.

## Resolved review items

1. `SENT_BIAS = 0.09` ships as a named constant, with the daily log above for rechecking. Not blocking.
2. A lone input is capped at "moderate", in both the label and the number (`ONE_INPUT_CAP = 0.60`), so the meter matches. The cap also applies when the second input is neutral, otherwise one neutral article would lift a price-only call from 0.60 back to about 0.8.
