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
            <span className="verdict-note">{quote.partial ? copy.quoteLabel.open : copy.quoteLabel.closed}</span>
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
