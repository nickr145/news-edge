# NewsEdge demo script (~5 min)

**Setup:** web at https://news-edge-ai.vercel.app in a browser, iOS app in the simulator beside it. Pre-add 3–4 tickers to the watchlist (e.g. AAPL, TSLA, AMZN, BAC) so both home screens look populated.

## 0:00 Pitch (20s)
"NewsEdge turns the stock news firehose into a sentiment signal. News comes in live, gets scored by a financial-domain NLP model, and feeds a rule-based lean on where the stock is headed. A React web app and a native iOS app, neither needing a server of its own."

## 0:20 Web home (40s)
- Show the watchlist cards: ticker, 7-day EWMA sentiment, article count.
- Type `bank america` in search → autocomplete resolves to BAC. Mention it matches company names, not just symbols, and supports keyboard navigation.

## 1:00 Ticker page (90s)
- Open AAPL. Say: "On first open the app backfills history from Google News, then accrues news in the browser. Web scores headlines with VADER; the iOS app uses FinBERT on device."
- **Price & sentiment overlay:** close price and daily sentiment on one time axis.
- Flip the history window (1/7/30/90d) and min-relevance (0.20→0.70). "Relevance filtering drops weak cross-market articles, so the feed is mostly on-topic."
- **News feed:** one row per event ("+N outlets" badge), refreshed every 30 seconds.
- **Risk panel:** volatility, beta vs SPY, max drawdown, cumulative return.

## 2:30 Signal (60s)
- Point at the card at the top: "Leans down", a strength number and a strength bar. Say: "That number is how far the inputs lean, not a probability."
- Open **Signal inputs**. Two rows, always both shown: news sentiment (over the chosen horizon, with its event count) and price trend (10-day return against that stock's usual move). The **Direction** row says whether they agree.
- Be upfront: there is no trained model, it is a fixed rule. News and price each cast a vote, a vote below the floor counts as zero, and a lean backed by one input is capped at 0.60. Price alone can carry a lean; news within its typical range pulls it toward zero.
- Good tickers to show: one where price carries the call alone (AAPL), one where news adds to price (HOG), one where within-range news weakens it (KO). If TSLA is up on the day but leans down, say why: the lean is from the 10-day trend.
- Flip the horizon 1 / 5 / 14 days and **Run again**. The lean can change with the horizon.
- The **Inputs** list (RSI, momentum, Bollinger, volume ratio) is context only. RSI never feeds the rule.
- Past calls: each run is saved in the browser journal and scored later. The "Past calls" line only appears after 20 scored calls, so it will not show in a demo. Say it is there to check the rule against what happened, not as proof.

## 3:30 iOS (75s)
- Switch to the simulator. Same watchlist as native card tiles.
- Swipe a card left → red remove button. Tap a card → detail screen.
- Detail screen has stats, mini price/sentiment charts, risk, a prediction and the news feed. Skip the prediction card on camera or say plainly it is the older sentiment-only rule (Rise/Stable/Fall) and has not been ported to the web's signal yet.
- Call out that the iOS app has no backend: it pulls Yahoo Finance directly and scores sentiment on device, like Apple Stocks.
- Mention the home-screen widget showing 7-day EWMA per watchlisted ticker.

## 4:45 Architecture + wrap (45s)
"No server of our own. Yahoo Finance, Nasdaq and Google News feed both clients; the web app reaches them through one tiny allow-listed Vercel function, the iOS app calls them directly. Sentiment, relevance, event grouping, risk and the signal are all computed on the device or in the browser. Web is on Vercel; the iOS app and widget are on-device."

## Before you go live
- [ ] Open each demo ticker once so the first-open news backfill is done (web stores it per browser, so use the same browser).
- [ ] Simulator already on the watchlist screen.
- [ ] Pick tickers that show different leans (up, down, no clear lean); the market can make every ticker lean the same way.
- [ ] Have a fallback: if a ticker's feed is quiet, switch to a busier one (AAPL, TSLA, NVDA).
