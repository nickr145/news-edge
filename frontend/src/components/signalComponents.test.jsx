import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import cases from '../../../data/signal_cases.json'
import { copy } from '../lib/copy'
import { predict } from '../lib/local/analytics'
import { signalView } from '../lib/signalView'
import HowItReads from './HowItReads'
import PredictionCard from './PredictionCard'
import VerdictStrip from './VerdictStrip'

const prediction = (c) => ({
  ...predict({
    ticker: 'AAPL', horizonDays: c.input.horizon_days, signal: c.input.signal, events: c.input.events, closes: c.input.closes, lastBarDay: '2026-02-09',
    ewma1d: 0.1, ewma7d: 0.2, sentimentVolatility: 0.3, articleVolume24h: 12, price: { rsi_14: c.input.rsi, momentum_5d: -0.021, bb_position: 0.4, volume_ratio: 1.3 }
  }),
  horizonDays: c.input.horizon_days
})
const byName = (name) => cases.cases.find((c) => c.name === name)
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
const noop = () => {}
const card = (p, extra = {}) => renderToStaticMarkup(<PredictionCard prediction={p} onPredict={noop} predicting={false} horizonDays={5} onHorizonChange={noop} {...extra} />)
const strip = (p, extra = {}) => renderToStaticMarkup(<VerdictStrip ticker="NVDA" companyName="NVIDIA" quote={{ price: 100, change: 1, pct: 1 }} prediction={p} predicting={false} {...extra} />)
const clean = (markup) => {
  for (const bad of ['undefined', 'NaN', '[object', 'null']) expect(markup, bad).not.toContain(bad)
  expect(markup, 'an empty paragraph').not.toMatch(/<p[^>]*><\/p>/) // (the meter's fill bar is an empty div on purpose)
}
// Temporarily replaces strings in copy (by dotted path), so a test can see where a string appears even while the interim wording is empty.
const withCopy = (patch, fn) => {
  const saved = Object.entries(patch).map(([path, value]) => { const keys = path.split('.'); const last = keys.pop(); const obj = keys.reduce((o, k) => o[k], copy); const old = obj[last]; obj[last] = value; return [obj, last, old] })
  try { return fn() } finally { for (const [obj, last, old] of saved) obj[last] = old }
}
// Walks the element tree a function component returns (these components use no hooks), to reach handlers without a DOM.
const findAll = (node, test, out = []) => {
  if (!node || typeof node !== 'object') return out
  if (test(node)) out.push(node)
  for (const child of [].concat(node.props?.children ?? [])) findAll(child, test, out)
  return out
}

describe('signal card', () => {
  it('shows both input rows before there is a result, and while one is calculating', () => {
    for (const predicting of [false, true]) {
      const html = card(null, { predicting })
      expect(html).toContain(esc(copy.rowNews))
      expect(html).toContain(esc(copy.rowPrice))
      expect(html.split(esc(copy.rowEmpty)).length - 1, 'a placeholder in each row').toBe(2)
      expect(html).toContain(esc(predicting ? copy.cardCalculating : copy.cardEmpty))
      expect(html).not.toContain(esc(copy.rowDirection))
      expect(html).toContain(esc(predicting ? copy.button.busy : copy.button.idle))
      clean(html)
    }
    expect(card(null, { predicting: true })).toContain('disabled')
  })

  for (const c of cases.cases) {
    it(`shows both inputs and what they did, for ${c.name}`, () => {
      const p = prediction(c)
      const v = signalView(p)
      const html = card(p)
      expect(html).toContain(esc(v.news.text))
      expect(html).toContain(esc(v.price.text))
      expect(html.indexOf(esc(v.news.text)), 'news row comes before the price row').toBeLessThan(html.indexOf(esc(v.price.text)))
      expect(html).toContain(esc(v.agreementText))
      if (v.explanation) expect(html).toContain(esc(v.explanation))
      if (v.rsiText) expect(html).toContain(esc(v.rsiText))
      expect(html).toContain(esc(copy.button.again))
      expect(html, 'the other readings stay as context').toContain('RSI (14)')
      for (const gone of ['Feature values', 'XGB', 'SHAP', 'driver-bar']) expect(html, gone).not.toContain(gone)
      clean(html)
    })
  }

  it('a drop in strength after news arrives is explained on the card, with both numbers', () => {
    const p = prediction(byName('conflict_that_still_ends_in_a_verdict'))
    const html = card(p)
    expect(html).toContain('0.60')
    expect(html).toContain('0.53') // 0.539, cut off at two decimals
    expect(html).toContain(esc(signalView(p).explanation))
  })

  it('agreeing news that is weaker than the price vote is shown as such on the card, and explains nothing was lost', () => {
    const p = prediction(byName('weaker_agreeing_news_cannot_lower_a_price_call'))
    const html = card(p)
    expect(html).toContain(esc(copy.agreement.weaker))
    expect(signalView(p).strength).toBeGreaterThanOrEqual(signalView(p).priceOnlyStrength)
    clean(html)
  })

  it('a neutral direction row names the small vote on the card: news, price, or both', () => {
    const h5 = byName('horizon_5_day'), flat = byName('high_evidence_news_flat_price')
    const withNews = (c, signal) => prediction({ ...c, input: { ...c.input, signal, events: 20 } })
    for (const [p, text] of [[withNews(h5, 0.05), 'News is within its typical range'], [withNews(flat, 0.45), 'Price move is within its typical range'], [withNews(flat, 0.05), 'News and price are both within their typical range']]) {
      const html = card(p)
      expect(html).toContain(esc(text))
      expect(html).not.toContain('one input neutral')
      clean(html)
    }
  })

  it('shows nothing for past calls until there is a summary, and no gap or placeholder in its place', () => {
    const p = prediction(byName('news_and_price_agree'))
    const without = card(p, { pastCalls: null })
    expect(without).not.toContain('Past calls')
    expect(card(p)).toBe(without) // an absent prop and a null summary render the same
    clean(without)
    const withIt = card(p, { pastCalls: { matched: 11, total: 24, chance: 8 } })
    expect(withIt).toContain(esc(copy.pastCalls({ matched: 11, total: 24, chance: 8 })))
    clean(withIt)
  })

  it('reflects the horizon in the dropdown', () => {
    const p = prediction(byName('news_and_price_agree'))
    expect(card(p, { horizonDays: 14 })).toMatch(/<option value="14" selected="">/)
    expect(card(p, { horizonDays: 1 })).toMatch(/<option value="1" selected="">/)
  })
})

describe('signal card: strings and handlers', () => {
  const agree = () => prediction(byName('news_and_price_agree'))

  it('shows the agreement note for a same-direction call only', () => {
    withCopy({ agreementNote: 'AGREE-NOTE' }, () => {
      expect(card(agree())).toContain('AGREE-NOTE')
      expect(card(prediction(byName('news_and_price_conflict')))).not.toContain('AGREE-NOTE')
      expect(card(null)).not.toContain('AGREE-NOTE')
    })
  })

  it('shows the rule line when there is one, and nothing in its place when there is not', () => {
    withCopy({ ruleLine: 'RULE-LINE' }, () => expect(card(agree())).toContain('RULE-LINE'))
    withCopy({ ruleLine: '' }, () => clean(card(agree())))
  })

  it('puts the explanatory tooltips on the news row and the past-calls line', () => {
    withCopy({ 'news.tooltip': 'NEWS-TIP' }, () => expect(card(agree())).toContain('title="NEWS-TIP"'))
    withCopy({ pastCallsTooltip: 'FEEDBACK-TIP' }, () => {
      expect(card(agree(), { pastCalls: { matched: 11, total: 24, chance: 8 } })).toContain('title="FEEDBACK-TIP"')
      expect(card(agree())).not.toContain('FEEDBACK-TIP')
    })
  })

  it('the buttons do what they say: run calls onPredict, the dropdown calls onHorizonChange with a number', () => {
    const calls = []
    const tree = PredictionCard({ prediction: agree(), onPredict: () => calls.push('predict'), predicting: false, horizonDays: 5, onHorizonChange: (h) => calls.push(h) })
    const [button] = findAll(tree, (n) => n.type === 'button')
    const [select] = findAll(tree, (n) => n.type === 'select')
    button.props.onClick()
    select.props.onChange({ target: { value: '14' } })
    expect(calls).toEqual(['predict', 14])
    expect(button.props.disabled).toBe(false)
    expect(select.props.value).toBe(5)
  })
})

describe('verdict strip: details', () => {
  it('colours the meter like the call and announces changes politely', () => {
    const html = strip(prediction(byName('conflict_that_still_ends_in_a_verdict')))
    expect(html).toContain('meter-fill fall')
    expect(html).toContain('aria-live="polite"')
  })

  it('shows a strength note only when there is one', () => {
    const p = prediction(byName('news_and_price_agree'))
    withCopy({ strengthNote: 'STRENGTH-NOTE' }, () => expect(strip(p)).toContain('STRENGTH-NOTE'))
    withCopy({ strengthNote: '' }, () => expect(strip(p).split('verdict-note').length - 1, 'only the quote note').toBe(1))
  })

  it('labels the price by what it is: "Latest price (market open)" while the last bar is forming, "Last daily close" otherwise', () => {
    const p = prediction(byName('news_and_price_agree'))
    const open = strip(p, { quote: { price: 100, change: 1, pct: 1, partial: true } })
    expect(open).toContain(esc(copy.quoteLabel.open))
    expect(open).toContain('Latest price (market open)')
    expect(open).not.toContain('Last daily close')
    for (const quote of [{ price: 100, change: 1, pct: 1, partial: false }, { price: 100, change: 1, pct: 1 }]) {
      const closed = strip(p, { quote })
      expect(closed).toContain(esc(copy.quoteLabel.closed))
      expect(closed).toContain('Last daily close')
      expect(closed).not.toContain('market open')
    }
    expect(strip(null, { quote: { price: 100, change: 1, pct: 1, partial: true } })).toContain('Latest price (market open)') // before a signal too
  })

  it('draws the change arrow in the direction of the change', () => {
    const p = prediction(byName('news_and_price_agree'))
    expect(strip(p, { quote: { price: 100, change: -1, pct: -1 } })).toContain('▼ −1.00')
    expect(strip(p, { quote: { price: 100, change: 1, pct: 1 } })).toContain('▲ +1.00')
    expect(strip(p, { quote: { price: 100, change: 0, pct: 0 } })).not.toMatch(/[▲▼] /)
  })
})

describe('verdict strip', () => {
  for (const c of cases.cases) {
    it(`shows the call and its strength, for ${c.name}`, () => {
      const p = prediction(c)
      const v = signalView(p)
      const html = strip(p)
      expect(html).toContain(esc(`${v.word} ${v.arrow}`))
      expect(html).toContain(esc(v.strengthText))
      expect(html).toContain(`verdict-word ${v.tone}`)
      expect(html).toContain(`transform:scaleX(${v.meterScale})`)
      expect(html).toContain(esc(copy.meterLabel(v.strength)))
      clean(html)
    })
  }

  it('the meter is the rule\'s strength: 0.6 for a lone strong price vote', () => {
    expect(strip(prediction(byName('price_only_calm_ticker_rises')))).toContain('transform:scaleX(0.6)')
  })

  it('before a result it says so, with no meter', () => {
    expect(strip(null)).toContain(esc(copy.stripEmpty))
    expect(strip(null, { predicting: true })).toContain(esc(copy.stripCalculating))
    expect(strip(null)).not.toContain('meter')
  })

  it('keeps the quote and the name', () => {
    const html = strip(prediction(byName('news_and_price_agree')))
    expect(html).toContain('NVDA')
    expect(html).toContain('NVIDIA')
    expect(html).toContain('$100.00')
    expect(html).toContain('+1.00')
    expect(strip(null, { quote: null })).toContain('No price data')
  })
})

describe('the final wording reaches the screen', () => {
  const p = prediction(byName('news_and_price_agree'))

  it('the home-page explainer, the strip and the card render the approved strings', () => {
    expect(renderToStaticMarkup(<HowItReads />)).toContain(esc(copy.reads.signalBody))
    const s = strip(p)
    for (const text of [copy.strengthNote, copy.verdict[p.recommendation], copy.strengthWord[p.strength_label]]) expect(s, text).toContain(esc(text))
    const c = card(p, { pastCalls: { matched: 11, total: 24, chance: 8 } })
    for (const text of [copy.ruleLine, copy.button.again, copy.rowDirection, copy.pastCalls({ matched: 11, total: 24, chance: 8 }), copy.pastCallsTooltip, copy.news.tooltip]) expect(c, text).toContain(esc(text))
    expect(c).toContain(`title="${esc(copy.inputsTooltip)}"`) // on the Inputs heading
    expect(card(null)).toContain(esc(copy.cardEmpty))
    expect(card(null)).toContain(esc(copy.button.idle))
    expect(strip(null)).toContain(esc(copy.stripEmpty))
  })
})
