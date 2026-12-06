import { describe, expect, it } from 'vitest'
import { quoteFromBars } from './format'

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
