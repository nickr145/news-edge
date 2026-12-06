import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { classify } from './local/signal'
import { copy } from './copy'
import { cut2, quoteFromBars, signedCut2 } from './format'

const bar = (close, extra = {}) => ({ timestamp: '2026-12-04T14:30:00.000Z', close, ...extra })

describe('quoteFromBars passes through whether the last bar is still forming', () => {
  it('is partial when the last bar is the forming bar', () => {
    expect(quoteFromBars([bar(100), bar(101), bar(102, { partial: true })]).partial).toBe(true)
  })

  it('is not partial when the bars are all complete, or the flag is absent', () => {
    expect(quoteFromBars([bar(100), bar(101)]).partial).toBe(false)
    expect(quoteFromBars([bar(100, { partial: false }), bar(101, { partial: false })]).partial).toBe(false)
  })

  it('looks only at the last bar, and keeps the price and change it had', () => {
    expect(quoteFromBars([bar(100, { partial: true }), bar(101)]).partial).toBe(false)
    const q = quoteFromBars([bar(100), bar(102, { partial: true })])
    expect(q).toMatchObject({ price: 102, change: 2, pct: 2, partial: true })
  })

  it('is still null with no bars', () => {
    expect(quoteFromBars([])).toBeNull()
    expect(quoteFromBars(null)).toBeNull()
  })
})

describe('cut2: a strength or a vote shown cut off (not rounded) at two decimals', () => {
  it('cuts, never rounds up: 0.699 is 0.69, 0.249 is 0.24', () => {
    for (const [x, want] of [[0.699, '0.69'], [0.249, '0.24'], [0.25, '0.25'], [0.45, '0.45'], [0.7, '0.70'], [0.2, '0.20'], [0.6, '0.60'], [0, '0.00'], [1, '1.00'], [0.999, '0.99'], [0.099, '0.09']]) {
      expect(cut2(x), String(x)).toBe(want)
    }
  })

  it('does not trip on the values where x * 100 misses a whole number (0.29, 0.57, 0.58)', () => {
    expect(0.29 * 100).toBeLessThan(29) // the float trap this helper avoids
    for (const [x, want] of [[0.29, '0.29'], [0.57, '0.57'], [0.58, '0.58'], [0.141, '0.14'], [0.862, '0.86']]) expect(cut2(x), String(x)).toBe(want)
  })

  it('for every integer thousandth v, cut2 is v cut to hundredths, and the class of what is shown equals the class of what is stored', () => {
    for (let v = 0; v <= 1000; v++) {
      const cut = v - (v % 10) // integer thousandths
      const shown = cut2(v / 1000)
      expect(Number(shown), `v ${v}`).toBe(cut / 1000)
      expect(shown, `v ${v}`).toMatch(/^\d\.\d\d$/)
      for (const sign of [1, -1]) {
        const a = classify(sign * Number(shown)), b = classify(sign * (v / 1000))
        expect([a.recommendation, a.strength_label], `v ${v} sign ${sign}`).toEqual([b.recommendation, b.strength_label])
      }
    }
  })

  it('a vote keeps its sign and is cut toward zero: -0.099 is -0.09, never -0.10; a vote that cuts to zero has no sign', () => {
    for (const [x, want] of [[-0.099, '−0.09'], [0.6, '+0.60'], [-1, '−1.00'], [0.055, '+0.05'], [-0.005, '0.00'], [0.009, '0.00'], [0, '0.00'], [0.1, '+0.10'], [-0.1, '−0.10']]) {
      expect(signedCut2(x), String(x)).toBe(want)
    }
    for (let v = 0; v <= 1000; v++) {
      for (const sign of [1, -1]) {
        const shown = signedCut2(sign * (v / 1000)), mag = Math.abs(Number(shown.replace('−', '-')))
        expect(mag, `v ${v}`).toBeLessThanOrEqual(v / 1000)   // never above the stored size
        expect(v / 1000 - mag, `v ${v}`).toBeLessThan(0.0100001)
      }
    }
  })
})

describe('the strength and the votes print through cut2, everywhere', () => {
  it('the meter label, the explanation lines, the cap note and the vote in the news row', () => {
    expect(copy.meterLabel(0.699)).toContain('0.69')
    expect(copy.meterLabel(0.249)).toContain('0.24')
    expect(copy.strengthLine({ label: 'Weak lean', horizon: 5, strength: 0.249 })).toBe('Weak lean (5-day setting)') // the line carries no number; the meter label and the explanation lines do
    for (const kind of ['opposite', 'diluted', 'raised']) {
      const text = copy.explain[kind]({ strength: 0.249, priceOnly: 0.699 })
      expect(text, kind).toContain('0.24'); expect(text, kind).toContain('0.69')
      expect(text, kind).not.toMatch(/0\.25|0\.70/)
    }
    expect(copy.explain.verdict_changed({ strength: 0.249, priceOnly: 0.271, call: 'STABLE', priceOnlyCall: 'RISE' })).toMatch(/strength 0\.27\).*strength 0\.24\)/)
    expect(copy.explain.one_input({ cap: 0.6 })).toContain('0.60')
    expect(copy.news.active({ signal: -0.0198, events: 1000, vote: -0.099 })).toContain('vote −0.09')
    expect(copy.news.active({ signal: -0.0198, events: 1000, vote: -0.099 })).not.toContain('0.10')
    expect(copy.news.active({ signal: 0.213, events: 62, vote: 0.6 })).toContain('vote +0.60')
  })

  it('no other toFixed(2) or two-decimal signed() prints a strength or a vote in the copy, the view-model or the strip', () => {
    const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').split('\n').map((l) => l.replace(/\/\/.*$/, ''))
    for (const rel of ['./copy.js', './signalView.js', '../components/VerdictStrip.jsx']) {
      const bad = read(rel).filter((l) => /toFixed\(2\)|\bs2\(|signed\([^)]*,\s*2\)/.test(l))
      expect(bad, rel).toEqual([])
    }
    // PredictionCard prints two context readings at two decimals; neither is a strength or a vote.
    const card = read('../components/PredictionCard.jsx').filter((l) => /toFixed\(2\)/.test(l))
    expect(card.map((l) => l.trim().split(':')[0])).toEqual(['bb_position', 'volume_ratio'])
  })
})
