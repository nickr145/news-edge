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

// The on-device rule reports its raw inputs, not contributions, so show them as plain values:
// no bars, no +/- colour (a bar there would just compare RSI's 0-100 scale with a -1..1 sentiment).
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
      <div className="drivers-title">Inputs <span title="The rule uses news sentiment only; price inputs are shown for context">(context, not all used)</span></div>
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

/** Inputs behind the signal (the verdict itself lives in the strip above), plus horizon and re-run. */
export default function PredictionCard({ prediction, onPredict, predicting, horizonDays, onHorizonChange }) {
  return (
    <div className="card">
      <h2 className="card-title">Signal inputs</h2>
      {prediction ? (
        <>
          <div className="kv">
            <div className="kv-row">
              <span className="kv-label">Sentiment signal ({prediction.horizonDays}-day)</span>
              <span className="kv-value">{Number(prediction.sentiment_score || 0).toFixed(3)}</span>
            </div>
          </div>
          <Inputs importances={prediction.feature_importances} />
        </>
      ) : (
        <p className="muted-text">{predicting ? 'Calculating…' : 'Run a prediction to see what drives the signal.'}</p>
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
          {predicting ? 'Analyzing…' : prediction ? 'Run again' : 'Run prediction'}
        </button>
      </div>
    </div>
  )
}
