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

// Other readings, shown for context as plain values. The rule itself uses news sentiment and the price trend (RSI only adds a note).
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

function Inputs({ importances }) {
  if (!importances) return null
  const rows = Object.keys(INPUT_FORMAT).filter((k) => Number.isFinite(Number(importances[k])))
  return (
    <div className="drivers">
      <div className="drivers-title">Inputs <span title="The rule uses news sentiment and the price trend; the rest is shown for context">(context, not all used)</span></div>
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
      {prediction && <Inputs importances={prediction.feature_importances} />}
      {pastCalls && <p className="muted-text" title={copy.pastCallsTooltip || undefined}>{copy.pastCalls(pastCalls)}</p>}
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
