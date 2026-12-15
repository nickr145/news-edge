# NewsEdge

Stock news sentiment for a watchlist you choose: it turns headlines into recency-weighted sentiment, risk metrics and a rule-based lean (up, down or no clear lean) that combines news sentiment with the price trend. The lean is a rule, not a probability or a forecast, and not trading advice. The web app and the iOS app currently use different rules (see below). A React web app and a native SwiftUI iOS app (with a widget) both run **without a backend of their own**.

**Live:** https://news-edge-ai.vercel.app

## Architecture

- **Data (public, keyless):** Yahoo Finance (bars, news, symbol search), Nasdaq historical quotes as the price fallback, Google News RSS for first-open history and indirect-relevance searches.
- **Web (`frontend/`):** React + Vite on Vercel. Browsers can't call those sources directly (no CORS), so one allow-listed Vercel Function, `api/proxy.mjs`, forwards five fixed targets with validated parameters. Everything else (sentiment, relevance, grouping, risk, the signal) runs in the browser (`frontend/src/lib/local/`). Articles accrue in `localStorage` for up to 90 days, so history starts at the first visit.
- **iOS (`ios/NewsEdge`):** calls the same sources directly and runs everything on device, with FinBERT (Core ML) for sentiment.
- **Shared data:** `data/news_profiles.json`, `data/news_background.json` and `data/news_config.json` (every tuning threshold for grouping, storylines and embeddings) are the single source of truth; `python3 scripts/sync_news_profiles.py` copies them into the web and iOS apps (`--check` verifies they match). `data/embedding_fixtures.json` holds labelled headline pairs with reference similarities (regenerate with `scripts/build_embedding_fixtures.py`) used to check both embedders and tune thresholds.
- **Embeddings (in progress):** both apps embed each cached article once in the background with all-MiniLM-L6-v2 and store it int8-quantized with the article. Web: quantized ONNX via transformers.js (fetched from huggingface.co and jsdelivr on first use). iOS: Core ML (`scripts/convert_minilm_coreml.py`, 22 MB, downloaded like FinBERT from the `minilm-coreml-v1` release; same vocabulary file as FinBERT). Without the model, grouping stays lexical. Nothing uses the vectors for grouping yet.
- The original FastAPI/Celery/Postgres backend was removed after production moved off Railway. It is in git history up to commit `99fc5b3`.

## Web app

- Autocomplete search by symbol or company name, a watchlist in `localStorage` (7-day EWMA sentiment and article count per ticker), a price and sentiment overlay chart, a sentiment trend and label distribution, a risk panel, a signal card with a 1/5/14-day setting, and an event-grouped news feed refreshed every 30 seconds.
- History window (1/7/30/90 days) and minimum relevance (0.20/0.35/0.50/0.70) selectors.
- **Sentiment:** VADER (`vader-sentiment`). FinBERT does not run in the browser here, and VADER is noticeably cruder on headlines than the FinBERT the iOS app uses.
- **Signal (`rule_v5`):** a rule, not a trained model. It is a lean, not a probability or a forecast, and it does not know about the market. Spec: `docs/superpowers/specs/2026-11-30-honest-signal-design.md`.
  - **Two inputs, each a vote from -1 to +1.** The *news vote* comes from the recency-weighted sentiment over the chosen setting. VADER reads slightly positive on average, so a signal from 0 to +0.09 votes 0; the vote is scaled by how much evidence there is (`events / (events + 3)`, counting grouped events, not articles) and by how far it is from neutral. The *price vote* is the return over a lookback, measured in units of the ticker's own recent daily volatility (a 2-sigma move is a full vote). Completed daily bars only; it needs at least 30 bars.
  - **Lookback by setting:** the 1-day setting uses the last 5 trading days, the 5-day setting 10 and the 14-day setting 28 (twice the setting, at least 5).
  - **Strength and wording.** The lean combines the two votes, with news counting only as far as its vote is from neutral. Strength is the size of the lean, rounded to three places, and is not a probability. Below 0.25 the card says "No clear lean"; otherwise "Leans up" or "Leans down" with a weak (under 0.45), moderate (under 0.70) or strong label. Displayed numbers are cut off at two decimals, never rounded up.
  - **Caps.** A lean that rests on one input (no news, or fewer than 30 bars) is capped at 0.60. With both inputs, only news that agrees with the price can lift the cap: nothing is lifted until its evidence-weighted vote reaches 0.10, and the lift is full at 0.50 (cap 1.0). News on the other side of the price can only weaken the lean.
  - **RSI** adds a descriptive note above 70 or below 30 and never changes the lean.
  - **The card** shows both inputs every time (the news signal with its event count and vote, the price return with its usual size), how they relate, and, when the news changed the result, the strength with and without it. News often follows price, so agreement is not independent confirmation.
  - **Constants** (0.25 threshold, scales, cap, lookbacks, dead zone) are unvalidated starting points. Tests check the code against `data/signal_cases.json`, whose expected values come from an independent reference (`scripts/signal_reference.py`, generated by `scripts/gen_signal_fixtures.py`).
- **Past calls (journal):** each run is saved on this device only (`localStorage`, key `ne.journal.v1`), one entry per ticker, setting and last completed bar, together with the rule version. An entry is scored once the price has had `setting` bars to move: it matches if a lean up or down was followed by a move beyond a band of 0.5 x daily volatility x sqrt(setting) in that direction, or "no clear lean" was followed by a move inside the band. The card shows "Past calls: X of Y matched; chance alone gives about Z" only for the current rule version, counting non-overlapping calls per ticker and setting, and only after 20 scored calls. It is feedback, not proof: samples are small, and the chance figure assumes no drift. The journal grows only when tickers are opened.

```bash
cd frontend && npm install
npm run dev      # http://localhost:5173 (the dev server also serves /api/proxy)
npm test         # rule, journal, wording, analytics and data-layer tests (vitest)
npm run build    # output in frontend/dist
```

Deploy: the Vercel project builds with `vercel.json` and needs no environment variables.

## iOS app
- Native SwiftUI app (`ios/NewsEdge`) — runs with **no backend**, Apple Stocks-style: prices and news come straight from keyless Yahoo Finance endpoints (`YahooClient`), news is accrued on device for up to 90 days (`NewsStore`), and FinBERT sentiment, relevance, risk metrics and the signal rule are computed locally (`Services/Analytics.swift`, a port of the original Python backend's math, with unit tests checked against its output). Dark theme ported 1:1 from the web design tokens.
- Tradeoffs: Yahoo's endpoints are unofficial (daily bars fall back to Nasdaq's historical API, and the last good bars are cached on disk), Yahoo serves only the last day or two of news so the first time a ticker is opened it is backfilled from Google News RSS (sampled across ~4 weeks, so history is sparse and starts at the first open), sentiment is scored on device by FinBERT converted to Core ML (~105 MB, 8-bit weights; generate it with `scripts/convert_finbert_coreml.py` — it is gitignored, and without it the app falls back to Apple's `NLTagger`; the widget always uses `NLTagger`), and there is no trained model. iOS still uses the older sentiment-only rule (Rise above +0.15, Fall below -0.15, else Stable, with a percentage score) until it is ported to the web rule above, so the two apps can disagree.
- Watchlist as card tiles (ticker, EWMA and article count as labeled sub-cells) with swipe-to-remove; tapping a card opens that ticker's detail screen.
- Ticker detail screen: sentiment stats, dual price/sentiment mini-charts, risk metrics, signal card with feature values, and a relevance-filtered news feed that refreshes every 30 seconds.
- Home-screen widget (`NewsEdgeWidget`) showing 7-day EWMA sentiment for watchlisted tickers, refreshing independently of the app (computed from Yahoo news directly).

## Recency-weighted sentiment (iOS app and web)

The original backend's "EWMA" decayed by 0.3 per *article*, so it only ever reflects the latest dozen headlines: changing the window barely moved it, and its signal rule used the 1-day value whatever the horizon. The iOS app and the web app use a recency-weighted mean where an article's weight halves every `window / 3` days:

- The **EWMA stat** uses the selected window (1/7/30/90 days), so the window now changes it.
- The **signal** input uses sentiment over the selected horizon (1/5/14 days, half-life `horizon / 3`), so the horizon buttons can give different answers. On the web it is the news vote of `rule_v5`; iOS applies the older RISE > +0.15 / FALL < -0.15 thresholds directly. Averaging many headlines pulls values toward zero, so "no clear lean" (Stable on iOS) is the common outcome; the thresholds may deserve recalibrating.

## News quality: events and indirect relevance (iOS app and web)

Two problems with counting headlines one by one, and what the clients do about them:

**Same event, many outlets.** Headlines are grouped into *events*: two articles are the same event if, after removing filler words, the publisher suffix and the company's own names, they share most of their words (Jaccard >= 0.5, or >= 75% overlap on 3+ words) within 48 hours. An event is one vote: its value is the weighted mean of its articles, and its weight is `1 + 0.5 * ln(outlets)` (capped at 2.5), so a story carried by ten outlets counts about twice, not ten times. The feed shows one row per event with a "+N outlets" badge, and the "Stories" stat counts events.

**Semantic grouping (web and iOS).** After the lexical rules, `semantic.js` can link events they left apart (paraphrases) using embeddings: pair score = 0.65 x cosine + 0.20 x shared entities (amounts, curated names, capitalised phrases) + 0.15 x closeness in time, merged by *average linkage* above `events.semantic.threshold` (0.90). It only adds links, never undoes a lexical one. `events.semantic.mode` is `off`, `shadow` (computes and logs, changes nothing) or `on` (the shipped default). `newsedge.api.debug.decisions('NVDA')` in the web dev console (`APIClient.shared.decisions(ticker:)` on iOS) shows every merge and near miss with its cosine, entity, time and score. On 12 live tickers (1,116 events) the semantic stage merged only 19 events at 0.88 (1.7%) and 44 at 0.84, with roughly 75-80% of the 0.88 merges being genuine same-event duplicates; below that it increasingly joins same-*storyline* commentary. Sentence embeddings measure topic, not "same occurrence", so a paraphrase such as "CEO resigns" / "chief steps down" (cosine about 0.6) is deliberately *not* merged: the storyline damping handles those. Reproduce with `SHADOW=1 npx vitest run semantic.shadow`.

**Semantic storylines (web and iOS).** The word-based storyline test misses a story told in different words ("CEO resigns", "chief steps down", "who replaces him?"). `semanticStorylines` in `semantic.js` runs the same burst test with "contains the word" replaced by "means about the same as this event": for each event, the events within +/-72h whose embedding cosine is >= `storylines.semantic.similarity` (0.55) *and* that share a named entity (amount, person, supplier, capitalised name; headlines with none in common need cosine >= `no_shared_entity_cosine`, 0.75) form its story. It must be at least `min_local` events, `min_rate` of the window and `min_burst` times denser than elsewhere, so steady coverage (earnings season) never qualifies. The k-th piece gets the same `max(0.25, 1/sqrt(k))` damping, and an event only takes it when that damps *more* than its word-based storyline. `storylines.semantic.mode` is `off`, `shadow` (logs what it would damp, via `newsedge.api.debug.decisions`, or `APIClient.shared.storyDecisions(ticker:)` on iOS) or `on` (the shipped default). On 12 live tickers it changed 70 events at 0.50, 33 at 0.55 and 10 at 0.60; at 0.55 roughly 80% were genuine pile-ons of one story (Huang's exit in Intel's and Microsoft's feeds, the FAA ground stop for Boeing), the rest were templated "position boosted by LLC" filings and a couple of loose topic ties. Without the entity requirement, 0.60 damped 77 events including generic "is this stock a buy" commentary. Reproduce with `SHADOW=1 SHADOW_SIMILARITY=0.55 npx vitest run semantic.shadow`.

**News that doesn't name the company.** Each ticker has a profile (`data/news_profiles.json`): sector templates plus curated overrides for ~57 large caps listing people, suppliers/customers and competitors, and per-sector macro/policy terms. A headline is classified into a *channel*, which sets its relevance, weight and sign:

| Channel | Relevance | Sign | Example for NVDA |
|---|---|---|---|
| direct | scored as before (0.35-0.85+); weight = relevance / 0.8, max 1 | + | "Nvidia posts record revenue" |
| people | 0.80 | + | "Jensen Huang has been ousted" |
| supply chain | 0.50 | + | "TSMC warns of capacity shortage" |
| sector | 0.40 | + | "Chip stocks tumble as rates jump" |
| competitor | 0.30 | - | "AMD wins huge cloud contract" |
| macro / policy | 0.25 | + (some sectors -) | "US widens export controls on China" |

The existing relevance selector decides which channels count (0.35 keeps direct, leadership, supply chain and sector; 0.5 drops sector; 0.2 adds competitor and macro). Indirect news is found by four extra Google News searches per ticker (once per session) and kept only if the profile recognises how it bears on the ticker.

**One story, many angles.** Different pieces about one developing story (a CEO exit: the resignation, the fallout, "what happens now") are different events, but together they would dominate the sentiment. A term is treated as a *storyline* when it bursts: it is in at least 4 events within +/-72h of an event and at least 12% of them, and at least 3x as common there as in the rest of the 30-day set (when the story fills the whole sample, so there is no "rest" to compare with, it needs 6 events and 15% instead). The k-th event of a storyline within that window counts for `1/sqrt(k)` of its weight, floored at 0.25: first reports count in full, the pile-on progressively less. The feed marks them "ongoing . counts N%". Words that can never be a storyline: ordinary headline vocabulary across tickers (`data/news_background.json`, rebuilt from live news by `scripts/build_background_tokens.mjs`), the ticker's own topical vocabulary (aliases, suppliers, sector/macro terms, competitors), and chronic newsmakers (`chronic` in the profiles: Musk at Tesla). People are otherwise *not* excluded, so a leadership story is detectable. Damping uses 30 days of context even for a 1-day window.

**Known limits**
- *Storyline detection is a heuristic.* It works on shared words, so unrelated stories sharing a surname can be damped together (an "Alice Huang" smuggling probe sits in the Jensen Huang storyline), a word that bursts twice in a month is under-damped (the second burst counts as the first one's baseline), and templated headlines ("... Shares Down 1.9% - Here's Why") can form a storyline of their own.
- *Sentiment is about the text, not the impact.* "Sign" only flips or keeps the headline's polarity. Price-direction news ("oil prices surge") is not captured, and the profiles are a curated starter set (names go stale; sector terms are deliberately conservative). Review before relying on them.
- *Lexical grouping misses paraphrases and storylines.* The same event described in different words, or twenty different pieces about one story (a CEO exit, say), stay separate events. Sentence embeddings, or damping repeated entities within a story, would address that.
- Edit `data/news_profiles.json`, then run `python3 scripts/sync_news_profiles.py` (`--check` verifies the three copies match).

## Tests

```bash
cd frontend && npm test                     # web
xcodebuild test -project ios/NewsEdge/NewsEdge.xcodeproj -scheme NewsEdge \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro'   # iOS (any installed simulator works)
```

The math tests use values produced by the original Python backend on the same synthetic inputs.
