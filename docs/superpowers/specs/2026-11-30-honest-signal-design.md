# Honest signal (rule_v5): design

Branch: `signal/honest-rule`. Status: built on this branch for review (rule_v5). Web first; iOS is a separate follow-up PR.

## Problem

The "prediction" is a rule, not a model (`fallback_rule_v2`). It reads one input, news sentiment, and says Rise above +0.15, Fall below -0.15, otherwise Stable. For broad ETFs sentiment sits near 0, so SPY reads Stable at 53% for every horizon. The horizon only changes how fast older news fades. "Confidence" is `0.52 + 0.35 * |signal|`, a formula, not a probability. Price features are computed and never used. Nothing checks whether any call was right.

## Decisions already made

- The verdict stays Rise / Fall / Stable in the data, meaning a **directional lean**. Stable means "the lean is too weak to call" for that ticker and horizon. The UI wording is more cautious (see "Copy").
- News sentiment and price trend are **two separate votes**, combined in a weighted lean (news weighted by how much evidence there is) and shown separately.
- **News mostly adds context; price carries most calls.** News sentiment is weak evidence and, with the dead zone, it stays at or near 0 for most tickers (7 of 16 vote exactly 0 on the 2026-11-30 snapshot). It moves a call only for clearly unusual sentiment on a well-covered ticker. The UI shows the news row for context and does not present it as the driver.
- "Confidence" is replaced by **strength**, `|lean|`.
- A **signal journal** records each call and later scores it against the price.
- The rule stays **client-side** (see "Why client-side").
- **Web first.** iOS follows in its own PR, after the constants settle. The shared test-case file is written now so that port is mechanical.

## Checks before fixing the constants

### Which sentiment model scores the web app?

VADER, in the browser (`frontend/src/lib/local/analytics.js:4`, `:41`). iOS uses FinBERT (Core ML) once downloaded, otherwise Apple's NLTagger. So "FinBERT" is true for iOS only. `SENTIMENT_MODEL=vader` on Railway no longer matters: the Railway deployment and the FastAPI backend were removed (PRs #15, #16).

Consequence: the sentiment constants below are tuned to **VADER**. They will not transfer to iOS's FinBERT scores, which is one more reason to port iOS only after the numbers settle.

### What does the sentiment signal actually look like?

First day of the sentiment log (see "Daily sentiment log"), 2026-11-30, 16 liquid tickers, `signal` at the 5-day horizon, with 18 to 65 events per ticker in that window. The log file is local and not committed; `scripts/log_sentiment_cross_section.mjs` produces it.

| | value |
|---|---|
| range | -0.170 (XOM) to +0.210 (AMZN) |
| mean / median | +0.078 / +0.087 |
| standard deviation | 0.083 |
| tickers above +0.20 | 1 of 16 (AMZN) |
| tickers below 0 | 2 of 16 (XOM -0.170, LSPD -0.015) |

Findings:

1. **VADER skews positive by about +0.08 to +0.09.** A typical ticker reads about +0.09 with no real news edge, and only 2 of 16 read below zero. With a fixed ±0.30 full vote and no correction, an ordinary ticker would already vote +0.3 "bullish".
2. **Coverage in this sample is not thin** (every ticker has at least 18 events in 5 days), so this snapshot cannot show the saturation problem. The evidence weighting below is kept on principle, not on measured need: a recency-weighted mean over one or two events simply equals those events' scores, so a ticker with two headlines could swing to an extreme. A reading of LSPD 0.595 and ICE 0.486 reported from the app could not be reproduced (they read -0.015 and +0.051 here).
3. **Per-ticker normalization against its own history is not feasible yet.** The app keeps only about four weeks of news, so a per-ticker baseline would rest on at most 20 or so daily points, too noisy to estimate a stable baseline. Revisit when the journal and the backtester have months of data.

So instead of per-ticker normalization, the sentiment vote does three things:

- **Treats the VADER bias as a dead zone.** A signal from 0 up to `SENT_BIAS = 0.09` votes 0. Above 0.09 the vote is `(signal - 0.09) / SENT_FULL`. Below 0 the vote is `signal / SENT_FULL`, not shifted by the bias, because a negative reading is already unusual under VADER. A set of articles that all score exactly neutral (signal 0.0) therefore votes 0, not bearish. XOM at -0.170 votes -0.85, and AMZN at +0.210 votes +0.60.
- **Scales by the cross-section's spread** (`SENT_FULL = 0.20`). The 16-ticker standard deviation is 0.083, so 0.20 is about 2.4 sigma. That is close to the price vote, where 2 sigma is a full vote, so both votes saturate at a similar level of surprise. At 0.30 the vote would rarely pass ±0.7, and at 0.40 it would top out near ±0.5, letting price outvote news on almost every call.
- **Weights by evidence** (`w = events / (events + 3)`), so one or two events cannot produce a full vote (see the lean below).

With these settings on the 2026-11-30 snapshot, 7 of 16 tickers vote exactly 0, 13 of 16 vote below ±0.25, and the range is -0.85 to +0.60. In practice news moves the lean for a few unusual tickers and stays quiet for the rest; price carries most calls. That is by design: sentiment is weak evidence.

The bias, spread and weight constants come from one day's snapshot. They are starting points to re-measure, not facts. The daily log will let us recheck in about two weeks; this change does not wait for it.

## The rule

Inputs: `horizon_days` h, `signal` (recency-weighted sentiment, existing), `events`, `closes`, `rsi`.

`closes` are **completed** daily closes. While the market is open Yahoo's last daily bar is today's, still forming, with the latest price as its close; the price source flags it (`partial`) and the signal, the price features and the journal fields all leave it out. Otherwise a call would use an intraday price, and a journal entry scored from that price would start its window partway through a move the call had already seen.

`events` is the **deduplicated event count**: the length of what `eventsFor(ticker, horizon window, relevance >= 0.35)` returns in `client.js`, after articles about the same event are grouped (several outlets echoing one story count once) and storylines are damped. It is not the raw article count. One limit: storyline damping lowers an event's weight in the mean, but a long-running story still counts one event per piece in `events`. If that overstates evidence in practice, `events` can become the sum of event weights (note to revisit once there is real data; the cases file would not change shape).

**Sentiment vote** `s`, in [-1, 1], with evidence weight `w`; none if `events = 0`:

```
w = events / (events + EVIDENCE_K)
s = (signal - SENT_BIAS) / SENT_FULL     if signal > SENT_BIAS
s = 0                                    if 0 <= signal <= SENT_BIAS      // dead zone
s = signal / SENT_FULL                   if signal < 0
s = clamp(s, -1, 1)
```

**Price vote** `p`, in [-1, 1]; none if fewer than 30 bars (or no more bars than the lookback), or zero volatility:

```
L     = max(5, 2 * h)                          // 5, 10, 28 bars for the 1, 5, 14-day buttons
r     = close[n-1] / close[n-1-L] - 1
sigma = sample std of the last 60 daily simple returns
p     = clamp((r / (sigma * sqrt(L))) / 2, -1, 1)   // a 2-sigma move is a full vote
```

**Lean**: the news vote is a weighted average partner of the price vote, and its weight is the evidence `w` times how far the vote is from neutral, `m = w * |s|`. A neutral vote (`s = 0`) therefore has weight 0 and is ignored; thin coverage (`w` near 0) and a mild vote both count for little; and the lean always sits between the two votes. A cap keeps a call that rests on one input from looking strong, and agreeing news lifts that cap smoothly, but only once it counts as a real vote: nothing is lifted until the agreeing evidence `w * s` reaches the vote floor (`VOTE_FLOOR`, 0.10), and the lift is full at `CAP_FULL_EVIDENCE` (0.50). Agreeing news that is weaker than the price vote cannot lower the call: it can only lift the cap.

```
both votes:       m         = w * |s|
                  lean0     = (m*s + p) / (1 + m)
                  agreeing  = max(0, sign(lean0) * w * s)              // news pushing the same way as the call
                  cap       = 0.60 + 0.40 * clamp((agreeing - 0.10) / 0.40, 0, 1)
                                                                       // 0.60 until w*s reaches VOTE_FLOOR (0.10), 1.0 once w*s >= 0.5
                                                                       // (0.10 is VOTE_FLOOR, 0.40 is CAP_FULL_EVIDENCE - VOTE_FLOOR: one constant, no new one)
                  lean      = clamp(lean0, -cap, cap)
                  // news with the same sign as the price vote but weaker than it (0 < |s| < |p|):
                  lean      = sign(p) * min(|p|, cap)                  // the price vote itself, limited only by the cap
price only:       lean = clamp(p,   -0.60, 0.60)
sentiment only:   lean = clamp(w*s, -0.60, 0.60)
neither:          lean = 0
```

**The cap relaxation needs both votes.** With one input (news only because there are fewer than 30 bars, or price only because there is no news) the cap stays at 0.60 however strong or well covered that input is. A news-only call with `w*s = 0.87` is still capped at moderate. This is tested by `news_only_is_capped` (strongly positive, 20 events, under 30 bars) and `strongly_negative_news_only_is_capped` (strongly negative, same), and the reference also checks a grid of event counts up to 1000 and signals from -0.6 to +0.9.

**Agreement label** (both votes exist; for display only, it does not drive the cap). It compares the unweighted votes `s` and `p`, the same comparison the rule uses to pick its floor branch: `neutral` if either vote is under `VOTE_FLOOR` (0.10) in size, checked first; otherwise `weaker` if they have the same sign and `|s| < |p|` (the floor branch: the lean is `sign(p) * min(|p|, cap)`); otherwise `same` if the signs match and `opposite` if they differ. So `weaker` means the floor branch and a news vote at or above the floor; a floor-branch call with a news vote under the floor is `neutral`. One vote: `one_input`. None: `none`. A property test checks `weaker` against "the floor branch and |vote| >= VOTE_FLOOR" for every fixture and sweep point.

**What the lean guarantees.** Each line is tested by the shared cases and sweeps, and the reference implementation also sweeps grids of price votes (-1 to 1), news votes (-1 to 1) and 1 to 200 events:

- *No cliff, in every input.* Strength is continuous in the sentiment signal, the event count and the price vote. On the grid, a 0.001 step in either vote moves the lean by at most 0.001. Sweeping one article across the old |w*s| = 0.10 switch-off point moves strength by about 0.01 per 0.01 of signal (`cap_has_no_cliff`).
- *Neutral news is ignored.* A news vote of exactly 0 (a signal from 0 to 0.09, or all-neutral articles) gives the same call as no news at all, at any event count: a price vote of 0.64 stays at the price-only 0.60 with one neutral article or 1000 (`thin_neutral_news_changes_nothing`, `all_neutral_news_rising_price`, `neutral_news_changes_nothing_at_any_event_count`).
- *News under the vote floor leaves a call alone.* A news vote on the price vote's side and smaller than it, but under `VOTE_FLOOR` in size, gives exactly the price-only strength and verdict, at every event count (a test over event counts 1 to 200). The cap lift starts at the floor: with a price vote of -0.87 and 20 events, a news vote of -0.10 gives 0.60, -0.20 gives 0.674, and -0.30 gives 0.761. Before rule_v5 the lift began at a vote of 0, so on 2026-12-06 NVDA 14d (news vote -0.099, price vote -0.640) was shown as 0.640 and "News adds to the price trend"; it is 0.600 now.
- *Opposing news under the floor is not free.* The no-effect guarantee above covers news on the price vote's side only. A news vote of the other sign and under `VOTE_FLOOR` in size still pulls the lean a little toward itself: it can lower strength by at most 0.064 (0.063 on the grid; the limit as the vote approaches 0.10 and events grow is `(0.1 * |p| + 0.01) / 1.1`, 0.0636 at a price vote of 0.60), and it can turn a weak call into Stable, only when the price-only strength is under about 0.285 (`(0.25 * 1.1) + 0.01`). It never flips a call to the other side. Example: price vote +0.271, news vote -0.099, 1000 events: Rise 0.271 becomes Stable 0.238. On the card this is the `diluted` state, or `verdict_changed` when the call turns Stable (a test over every fixture, six event counts and the votes in question, with two tuned price votes, 0.271 and 0.599).
- *News on the price vote's side never lowers strength.* If the news vote has the same sign as the price vote, strength is at least the price-only strength `min(|p|, 0.60)`, whether the news is weaker or stronger than price (`weaker_agreeing_news_cannot_lower_a_price_call`, `news_as_strong_as_price_never_weakens_the_call`). Weaker agreeing news lifts the 0.60 cap instead once its vote counts, so a price vote of -0.87 with news vote -0.50 and 20 events is shown at 0.87 (`weaker_agreeing_news_lets_the_price_vote_past_the_cap`).
- *Monotone toward the call.* For a fixed price vote and event count, strength never falls as the sentiment signal moves further toward the call's direction, including above the cap, with no tolerance: 0 falls over a grid of price votes -1 to 1 and news votes -1 to 1 in 0.01 steps at six event counts (242,406 points, checked along both votes) and in the sweeps (`agreeing_news_never_weakens`, `weaker_agreeing_news_never_lowers_strength_above_the_cap`).
- *Opposing news lowers strength, in proportion to its vote.* News against the price vote pulls the lean toward the news by weight `w * |s|`, and can end in a call or in Stable. Mild opposing news moves it little; a full vote with 20 events turns a price vote of -1 into Stable 0.07 (`news_and_price_conflict`).
- *The lean is between the two votes*, apart from the cap, which can hold it lower.

**News alone can call a flat price only at a vote of about 0.65 or more, with many events.** With a flat price (`p = 0`) the lean is `m*s / (1 + m)`, which reaches the 0.25 threshold at a news vote of 0.84 with 3 events, 0.71 with 10, 0.68 with 20, 0.66 with 46 and about 0.64 with 1000 (signals 0.26, 0.23, 0.225, 0.22 and 0.22). Example: AMZN 1-day on 2026-12-05 had a signal of 0.196 (vote 0.53) from 46 events on a flat price, which gives Stable 0.18 (`flat_price_news_vote_0_53_does_not_call`); a vote of 0.70 gives a weak Rise 0.28 (`flat_price_news_vote_0_70_calls`, `flat_price_news_alone_needs_a_vote_near_0_65`). Before this change the same reading gave Rise 0.26.

**News only is intended to be weak.** With no usable price history (a new listing, fewer than 30 bars), the call comes from `w*s` alone, capped at moderate. On the 2026-11-30 snapshot, news only would give a call for just 3 of 16 tickers (MSFT and AMZN up, XOM down) and Stable for the other 13. That is intended: the dead zone and the 0.25 threshold mean only clearly unusual sentiment, with enough events, yields a call from news alone. It is also rare in practice, since it needs a ticker with fewer than 30 daily bars.

**Verdict**:

```
strength = round(|lean|, 3)                      // half up; the value the rule returns and the card shows
Rise  if strength >= 0.25 and lean > 0;  Fall if strength >= 0.25 and lean < 0;  else Stable
label: Stable -> none; < 0.45 weak; < 0.70 moderate; else strong      // from the same rounded strength
```

The verdict and the label are decided from the stored (rounded) strength, never from the unrounded lean, so a lean of 0.2496 is a Rise of 0.250 and not a Stable shown as 0.25, and a displayed value, even cut to two decimals, is never on the other side of a threshold from the call. No strength value changes (the thresholds 0.25, 0.45 and 0.70 are whole hundredths, so cutting a stored value to two decimals keeps its class). This was added to rule_v5 before rule_v5 had been pushed or used by any journal entry, so it is part of rule_v5 and not a new version; the 48-prediction replays showed no change in any verdict or label. A property test checks every integer thousandth from 0 to 1000: its class equals the class of the value cut to two decimals.

**RSI** never changes the verdict. Above 70 adds `overbought`, below 30 adds `oversold`.

Output: the existing fields plus `strength`, `strength_label`, `votes: {sentiment, price}`, `sentiment_weight`, `agreement`, `rsi_note`, `price_lookback_bars` (L), `price_return` (r, a fraction), `price_typical_move` (sigma * sqrt(L), a fraction), and `__model: { version: 'rule_v5' }` (kept under `feature_importances`, where the card already looked for it). The route also returns `events` (the deduplicated event count the weight was computed from), `lean` (signed), `price_only_strength` and `price_only_call` (what price alone would give: the same rule run again with the news removed, not a second copy of the formula; both null without a price vote), and `rule_version`, and, for the journal, `price_daily_sigma`, `last_bar_day` and `last_close` (the date and close of the last **completed** bar). `confidence` is removed. The shared cases check the rule's own fields (`recommendation`, `strength`, `strength_label`, `votes`, `sentiment_weight`, `agreement`, `rsi_note` and the three price fields); `price_only_strength` and `price_only_call` are checked by a test that re-runs the rule without the news.

### Constants (one block, all guesses)

```
// sentiment vote
SENT_BIAS 0.09        SENT_FULL 0.20        EVIDENCE_K 3
// price vote
PRICE_FULL_Z 2        LOOKBACK_MIN 5        LOOKBACK_PER_HORIZON 2
VOL_WINDOW 60         MIN_BARS 30
// lean, cap and verdict
ONE_INPUT_CAP 0.60    CAP_FULL_EVIDENCE 0.50
THRESHOLD 0.25        MODERATE 0.45         STRONG 0.70       VOTE_FLOOR 0.10
RSI_HIGH 70           RSI_LOW 30
// explanation
EXPLAIN_SAME 0.02     (strengths this close, with and without the news, count as the same)
// journal
JOURNAL_MIN_CALLS 20  BAND_SIGMA 0.5
CHANCE_RISE 0.309     CHANCE_FALL 0.309     CHANCE_STABLE 0.383
```

They live in one exported object and are mirrored in `data/signal_cases.json`, so a test fails if the two drift apart.

### Known limits (stated in the UI and here)

- With one input only, the lean is that single vote and a price move of 0.5 sigma already crosses the threshold. The cap keeps it at "moderate" at most, and the `one_input` label says why.
- News sentiment often follows price, so the two votes are **not independent**. "Same direction" is therefore not confirmation, and the UI says so.
- **The price vote is not market-relative.** It is the ticker's own trend scaled by its own volatility. In a broad rally most tickers will lean up, and in a selloff most will lean down, so a lean says nothing about whether a stock will do better or worse than the market.
- **Known behavior: news counts only as far as its vote is from neutral.** A call that rests on price is never weakened by quiet news, and quiet news cannot create a call; only a clearly unusual signal on a well-covered ticker moves a verdict (see the flat-price numbers under the guarantees). The earlier form of the rule, a plain weighted average with weight `w` on the news vote, treated a neutral vote as a vote for "no move": on 2026-12-05, 13 of 48 ticker and horizon combinations (16 tickers, 1, 5 and 14 days) had price alone say Rise or Fall and that rule say Stable, 11 of them with a news vote smaller than 0.1 in size. That is the behavior this section replaces.
- The 0.25 threshold, 0.20 scale, 0.60 cap and lookbacks are unvalidated. The backtester should tune them.
- When opposing news under the vote floor turns a weak call into Stable (see the guarantee above), a verdict change wins over the neutral wording: the direction row reads "Opposite directions" (when the explanation says the news changed the call, the row never calls the news typical). It applies only when the small vote is the news and it points against the price vote; a flat price with a large news vote keeps "Price move is within its typical range".

## Copy (what the user sees)

The data keeps `RISE` / `FALL` / `STABLE`; only the words shown change.

**Displayed numbers are cut off, not rounded.** Every strength and every vote shown (the meter's screen-reader label, the explanation lines, the vote in the news row) goes through one helper, `cut2` in `format.js`, which cuts the stored 3-place value off at two decimals on integer thousandths. A strength of 0.699 shows "0.69", a Stable 0.249 shows "0.24", and a vote of -0.099 shows "-0.09", never "-0.10": a shown number is never on the other side of a threshold, or of the vote floor, from the stored one. The raw signal (three decimals), the price return and the typical move (percentages) are not strengths or votes and print as before.

- **Verdict strip:**
  - Word: "Leans up ▲" / "Leans down ▼" / "No clear lean" (a dash).
  - Next to it: "Weak lean · 0.41 (5-day setting)" ("Moderate lean" and "Strong lean" likewise), the number cut off at two decimals (`cut2`). For "No clear lean" show only "(5-day setting)": no number, no separator.
  - Under the meter, in small text: "Strength is how far the inputs lean, not a probability."
  - Meter label for screen readers: "Lean strength 0.42 of 1". No percentage, no "confidence".
  - Empty state: "No signal yet. Run the signal."
- **Signal card ("Signal inputs"):**
  - News sentiment row: always show the raw signal and the event count next to the vote, so the vote is never the only number. Example: "Signal +0.213 from 62 events · vote +0.60". When the vote is 0 because the signal sits in the dead zone (0 to 0.09), say so: "Signal +0.062 from 38 events · within typical range (vote 0)". That way a zero vote does not look like missing data. With no events: "No recent news (no vote)". Tooltip: "News counts for events / (events + 3) of a price vote, scaled by how far its vote is from neutral, so a few headlines or a quiet reading count for little. The vote compares the signal with typical news tone, which skews slightly positive (a signal from 0 to +0.09 votes 0), so a mildly negative reading can still be a below-typical vote." The row is context, not the headline of the card.
  - Price trend vote, with context, e.g. "10-day return -2.1%, usual size of a 10-day move ±3.4%".
  - What the news did (shown only when it changed something): compare the rule with and without the news, verdict first, then strength. A different verdict: "News changed the call" with both verdicts and strengths. The same verdict with the strength more than `EXPLAIN_SAME` apart: lowered (only opposing news lowers a call) or raised (agreeing news, or news strong enough to lift the cap; a news vote under the floor never raises a call, tested over event counts 0 to 200). Within `EXPLAIN_SAME` (compared in thousandths, the precision strength is rounded to): nothing is shown, or "News and price point the same way." when they agree.
  - The explanation lines (final wording): "News and price point opposite ways, so the lean is weaker. Price alone would give 0.60; with news the strength is 0.51." / "News is within its typical range, which pulls the lean toward zero. Price alone would give ..." / "News points the same way and adds to the price trend. Price alone would give ..." / "News changed the call. Price alone would give Leans up (strength 0.27); with news it is No clear lean (strength 0.23)." / "News and price point the same way." The strength itself appears as a number in these lines and in the meter's screen-reader label, not in the visible strength line ("Weak lean (5-day setting)").
  - Direction row: "Same direction" / "Same direction, news weaker" (the news vote is at or above the floor) / "Opposite directions" / "One input". A neutral label (a vote under the floor) says which vote is small, and never that the news is ignored: "News is within its typical range" (news small), "Price move is within its typical range" (price small), "News and price are both within their typical range" (both small); these are the final strings (the news-small one is fixed by the owner; the other two follow it). Under it: "News often follows price, so matching isn't independent confirmation."
  - RSI note when set ("RSI above 70 (overbought by convention)" / "RSI below 30 (oversold by convention)"). It describes the reading and predicts nothing; RSI is not an input to the rule. Hover text on the Inputs heading: how the setting maps to the price lookback (1-day setting: last 5 trading days, 5-day: 10, 14-day: 28; twice the setting, at least 5).
  - Not enough data (no votes): "Not enough price history or news to show a lean."
  - One line: "Rule-based lean, not a forecast. It uses only this stock's recent price moves and news."
  - Button: "Run signal" / "Run again" while idle, "Analyzing…" while running. Empty state: "Run the signal to see what drives it."
- **Past calls line:** see "Signal journal". Section name in the UI: "Past calls, checked against price".
- **Header quote label:** "Last daily close" is wrong while the market is open, because the price shown is then the forming bar's latest price. Show "Latest price (market open)" in that case and "Last daily close" otherwise.
- **Existing strings changed:**

| Now | New | File |
|---|---|---|
| "Run prediction" | "Run signal" | `PredictionCard.jsx` |
| "Run a prediction to see what drives the signal." | "Run the signal to see what drives it." | `PredictionCard.jsx` |
| "No signal yet. Run a prediction." | "No signal yet. Run the signal." | `VerdictStrip.jsx` |
| "Prediction failed. Please try again." | "Signal failed. Please try again." | `TickerPage.jsx` |
| "% confidence" and the confidence meter | strength wording above | `VerdictStrip.jsx` |
| "Each stock gets a Rise, Stable or Fall call for 1, 5 or 14 days, with the inputs that pushed it there." | "Each stock gets a lean (up, down or no clear lean) for a 1, 5 or 14-day setting, with the inputs behind it. Price alone caps strength at 0.60; only news that agrees with the price can lift it higher." (a test ties the 0.60 to `ONE_INPUT_CAP` and checks the behaviour) | `HowItReads.jsx` |

Internal names (`/api/predict/...`, `onPredict`) stay as they are; renaming them is not worth the churn.

## Signal journal

New module `frontend/src/lib/local/journal.js`; `localStorage` key `ne.journal.v1`.

**Record** (on each signal run), one per ticker, horizon and **last bar** (a rerun overwrites). A run on a weekend or holiday sees the same last bar as the run before it, so it overwrites that entry instead of adding a duplicate; the next trading day's bar starts a new entry. `day` is the date of the latest run:

```
{ ticker, horizon, day, call, lean, lastBarDay, lastClose, sigma, ruleVersion, priceOnlyCall, priceVote, newsVote, eventCount }
```

`sigma` is the daily volatility used for the call, so scoring needs no later data about the call itself. `lastClose` is the close on `lastBarDay`. `ruleVersion` is the version string of the rule that made the call (`RULE_VERSION` in `signal.js`, `rule_v5` now); the rule returns it as `rule_version` and the journal saves it. A rerun on the same bar under a newer rule replaces the older entry. `priceOnlyCall` is the call the rule makes with no news (the prediction's `price_only_call`), and `priceVote`, `newsVote` and `eventCount` are the votes and the event count the call was made from, so the news-free call can later be scored against the same outcomes. Each is null when the prediction lacks it, a vote of 0 stays 0, and an entry without them (saved before they existed) is scored and counted exactly like any other. They do not change the rule, so they do not change `ruleVersion`.

**Score** an entry once the ticker's bars include the close `horizon` bars after `lastBarDay`. Bars are counted, not calendar days: a 1-day call made on a Friday resolves with Monday's close. The scoring return is

```
r    = close[i + horizon] / lastClose - 1        // i = the bar of lastBarDay
band = BAND_SIGMA * sigma * sqrt(horizon)        // 0.5 * sigma * sqrt(horizon)
```

A call **matches** if Rise and `r > +band`, Fall and `r < -band`, or Stable and `|r| <= band`. Scoring runs whenever a ticker's bars are loaded; entries for unopened tickers wait. Only closes up to `lastBarDay` feed the call, so there is no look-ahead.

**Display** (shown on the Signal card, across all tickers, not per ticker):

- Count only calls made by the **current rule version**. Entries saved under another version, or before versions were saved, stay in the journal but are not counted in the summary: the track record says how well this rule did. Bump `RULE_VERSION` with any change to the rule, so the count restarts at zero.
- Count only **non-overlapping** calls, not one per day. Per ticker and horizon, take entries earliest first and keep one only if its `lastBarDay` is at or after the bar where the previously kept entry resolves (`horizon` bars after its `lastBarDay`). Skipped entries stay in the journal but are not counted, because consecutive daily calls look at the same price window.
- Show nothing until there are **20 scored calls (non-overlapping per ticker and horizon)** (`JOURNAL_MIN_CALLS`). This thinning is per ticker and horizon only. Calls on different horizons of the same ticker, and calls on different tickers, still share market moves, so 20 such calls hold fewer independent observations than the count suggests.
- Show the result next to the **chance baseline**: "Past calls: 11 of 24 matched; chance alone gives about 8". The 8 is `24 * baseline`.
- The baseline is the average, over those calls, of the chance a call of that type would match under zero drift and normal returns with the band above: Rise 30.9%, Fall 30.9%, Stable 38.3% (`CHANCE_*`). A history of mostly Stable calls therefore has a baseline near 38%, not 33%.
- The baseline is approximate: real returns have drift and fat tails. The tooltip says so ("the chance figure assumes no drift, so it is approximate").
- **This line is feedback, not proof.** With a few dozen calls, 11 matches against 8 expected by chance is within what luck produces (the standard error at 24 calls is about 2.3 matches). The line says nothing about skill until the sample is much larger. The tooltip says "Feedback, not proof. Small samples are noisy"; it names no sample size.

The journal grows only when someone opens tickers. That is a real limit of the client-side choice (below).

## Why client-side

The rule lives in the browser deliberately. Production went backendless: the FastAPI service and Railway were deleted (PRs #15, #16, 2026-11-13), and the web and iOS apps now compute everything on device from allow-listed market-data proxies (`api/proxy.mjs`). An endpoint with a scheduled scoring job would mean rebuilding hosting, a database and a job runner, which is the cost that move removed.

What the server version would buy, and what this design gives up: one rule implementation (no Swift port, no drift) and a track record that grows without anyone opening the app.

What this design does to limit the cost: the rule is a small pure function with a shared JSON test file, so the port and any drift are checked mechanically. If the journal turns out to matter, the backtester (which scores history rather than waiting for live calls) covers the "grows without opening the app" gap more cheaply than a server would.

If you would rather reopen the server option, it should be its own decision, probably alongside the backtester, not part of this change.

## Platform note

iOS keeps the old rule (Rise / Fall / Stable with a "% confidence") until its own PR. Until then the two apps will disagree: they use different rules, and different sentiment engines (VADER on web, FinBERT or NLTagger on iOS).

## Testing

- `data/signal_cases.json`: 25 cases and 7 sweeps. Expected values come from an independent reference implementation of this spec, not from app code. Web tests compare every output field within `tolerance` (0.001); the Swift tests will do the same later.
  - Cases cover: price only (capped), volatile vs calm ticker, the three horizons, RSI note, agree, conflict, a conflict that still ends in a verdict, high-evidence news with a flat price, thin coverage, typical VADER sentiment, one neutral article on a moderate price move (ignored), all-neutral news with a flat price, a rising price (ignored) and no price data, weaker agreeing news that cannot lower a call, weaker agreeing news that lifts the cap, flat price with a news vote of 0.53 (no call) and 0.70 (a call), news only (strongly positive and strongly negative, both checking the cap; mildly bearish; thin), and not enough data.
  - Sweeps cover: no cliff where the cap lift starts at the vote floor (`cap_has_no_cliff`), strength never falling as sentiment strengthens (`agreeing_news_never_weakens`, and again above the cap in `weaker_agreeing_news_never_lowers_strength_above_the_cap`), strong agreeing news never weakening a call, neutral news changing nothing at any event count, the news vote a flat price needs before news alone calls it, and the dead zone being flat and continuous. A sweep takes a base case, varies the sentiment signal over a list of values, and the test checks each point and the stated property (non-decreasing, maximum step, minimum, zero between two values).
- Unit tests for the journal: record and overwrite, scoring at exactly `horizon` bars with `r` measured from `lastClose`, no look-ahead, thinning of overlapping entries, baseline arithmetic, hidden below 20.
- A constants test: the exported constants object equals `constants` in the cases file.
- Existing predict route tests updated for the new fields.
- Component tests for the strip and the card (verdict words, strength label, the "not a probability" and "not independent" notes, hidden past-calls line).

## Out of scope

iOS port, backtester, Portfolio page, any trained model, per-ticker sentiment normalization, tuning the constants (needs the backtester), export of the journal, a market-relative price vote.

## Daily sentiment log (to recheck the constants)

`scripts/log_sentiment_cross_section.mjs` appends one row per ticker per day to `data/sentiment_cross_section.csv` (ignored by git), for a fixed list of 16 liquid tickers:

```
date, ticker, signal_1d, signal_5d, signal_14d, events_1d, events_5d, events_14d, articles_1d
```

`signal_Nd` is the value the rule reads as `signal` for an N-day horizon, and `events_Nd` is the value it reads as `events`, so `w = events / (events + 3)` can be recomputed. `articles_1d` is the raw article count behind the 1-day events. A day already in the file is skipped. The script keeps its news cache in memory for the run; without that, only the first call per ticker would see the one-time indirect-news searches and the horizons would not be comparable.

**Parity with the app.** The logger runs the app's own code (`createLocalApi`), and its `signal_5d` equals the app's 5-day sentiment signal exactly (the signal in the card's news row, "Signal +0.xxx from N events", is the same `signalOf` call, checked on NVDA, AAPL, XOM and SPY). Two differences remain:

- **Grouping.** In a browser the app groups events with MiniLM embeddings when the model loads (`events.semantic.mode` is `on` in `data/news_config.json`). Node has no embedder, so the logger groups lexically. Event counts and signals can therefore differ a little from what the UI shows. To compare: open a ticker, set Horizon to 5 days, and read the signal in the news row of the Signal card ("Signal +0.xxx from N events"); compare it with `signal_5d` from the same hour. The "Stories" figure in the Sentiment panel uses the Window selector (7, 30 or 90 days), so it is not comparable to `events_5d`.
- **Run-to-run noise.** The news sources return slightly different items from one call to the next. Same-day repeats differed by up to 0.03 in signal (NVDA 0.1025 then 0.1168, XOM -0.1704 then -0.1384) and event counts by several (XOM 27 then 19). The log's bias and spread estimates carry noise of that size, which is a reason to average over about two weeks before changing any constant.

In about two weeks, recompute the mean, median and spread of `signal_5d` and the share of tickers inside the dead zone, and update `SENT_BIAS`, `SENT_FULL` and `EVIDENCE_K` if they moved. Running it once a day is a scheduling choice (launchd on the user's machine, 17:00); the script itself does not schedule anything. It reads market data through the deployed proxy, as the app does.

## Review log

1. `SENT_BIAS = 0.09` ships as a named constant, with the daily log above for rechecking. Not blocking.
2. A lone input is capped at "moderate", in both the label and the number, so the meter matches.
3. The neutral-input cap was replaced by a smooth cap that depends on how strongly agreeing news pushes the same way (`CAP_FULL_EVIDENCE`), so there is no switch-off point. In rule_v5 the lift starts only at `VOTE_FLOOR`, so a news vote too small to count cannot lift a call (see the guarantee on news under the vote floor).
4. A dead zone between 0 and `SENT_BIAS` stops all-neutral news voting bearish.
5. Wording moved to "leans", "No clear lean", "Run signal", with an explicit "strength is not a probability" line.
