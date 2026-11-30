import { describe, expect, it } from 'vitest'
import cases from '../../../../data/signal_cases.json'
import { SIGNAL_CONSTANTS, signalRule } from './signal'

const toArgs = (input) => ({ horizonDays: input.horizon_days, signal: input.signal, events: input.events, closes: input.closes, rsi: input.rsi })
const get = (obj, path) => path.split('.').reduce((o, k) => o[k], obj)
const near = (actual, expected, path) => {
  if (expected === null) return expect(actual, path).toBeNull()
  if (typeof expected === 'number') return expect(Math.abs(actual - expected), `${path}: ${actual} vs ${expected}`).toBeLessThanOrEqual(cases.tolerance + 1e-12)
  return expect(actual, path).toEqual(expected)
}
const EPS = 1e-9

describe('rule_v3 against the shared fixtures', () => {
  it('constants equal the shared file', () => {
    expect(SIGNAL_CONSTANTS).toEqual(cases.constants)
  })

  for (const c of cases.cases) {
    it(`case: ${c.name}`, () => {
      const out = signalRule(toArgs(c.input))
      for (const [key, want] of Object.entries(c.expected)) {
        if (key === 'votes') { near(out.votes.sentiment, want.sentiment, 'votes.sentiment'); near(out.votes.price, want.price, 'votes.price') }
        else near(out[key], want, key)
      }
    })
  }

  for (const s of cases.sweeps) {
    it(`sweep: ${s.name}`, () => {
      const base = cases.cases.find((c) => c.name === s.base_case).input
      const tracked = s.values.map((v) => get(signalRule(toArgs({ ...base, ...s.fixed, [s.vary]: v })), s.track))
      tracked.forEach((x, i) => near(x, s.expected[i], `${s.name} @ ${s.values[i]}`))
      for (const ck of s.checks) {
        tracked.forEach((x, i) => {
          if (ck.type === 'non_decreasing' && i) expect(x, `falls at ${s.values[i]}`).toBeGreaterThanOrEqual(tracked[i - 1] - EPS)
          if (ck.type === 'max_step' && i) expect(Math.abs(x - tracked[i - 1]), `jump at ${s.values[i]}`).toBeLessThanOrEqual(ck.value + EPS)
          if (ck.type === 'min_at_least') expect(x, `below floor at ${s.values[i]}`).toBeGreaterThanOrEqual(ck.value - EPS)
          if (ck.type === 'zero_between' && s.values[i] >= ck.from && s.values[i] <= ck.to) expect(x, `not zero at ${s.values[i]}`).toBe(0)
        })
      }
    })
  }
})

describe('rule_v3 properties', () => {
  it('news alone never exceeds the lone-input cap, however strong or well covered', () => {
    const short = cases.cases.find((c) => c.name === 'not_enough_data').input.closes
    for (const events of [1, 3, 10, 20, 100, 1000]) {
      for (let signal = -0.6; signal <= 0.9; signal += 0.01) {
        const out = signalRule({ horizonDays: 5, signal, events, closes: short, rsi: 50 })
        expect(out.strength).toBeLessThanOrEqual(SIGNAL_CONSTANTS.ONE_INPUT_CAP + EPS)
      }
    }
  })

  it('news at least as strong as the price vote never lowers strength', () => {
    for (const c of cases.cases) {
      const price = signalRule(toArgs(c.input)).votes.price
      if (!(price > 0)) continue
      const priceOnly = signalRule({ ...toArgs(c.input), events: 0, signal: 0 }).strength
      const from = SIGNAL_CONSTANTS.SENT_BIAS + price * SIGNAL_CONSTANTS.SENT_FULL
      for (const events of [1, 3, 10, 30]) {
        for (let signal = from; signal <= 0.6; signal += 0.02) {
          const out = signalRule({ ...toArgs(c.input), events, signal })
          expect(out.strength, `${c.name} events ${events} signal ${signal}`).toBeGreaterThanOrEqual(priceOnly - EPS)
        }
      }
    }
  })

  it('news pushing against the price vote (or neutral) never lifts the lean in the price direction above the price-only strength', () => {
    const { SENT_BIAS } = SIGNAL_CONSTANTS
    for (const c of cases.cases) {
      const price = signalRule(toArgs(c.input)).votes.price
      if (!price) continue
      const priceOnly = signalRule({ ...toArgs(c.input), events: 0, signal: 0 }).strength
      const [from, to] = price > 0 ? [-0.5, SENT_BIAS] : [0, 0.6] // signals that vote against, or not for, the price direction
      for (const events of [1, 3, 10, 30]) {
        for (let signal = from; signal <= to; signal += 0.02) {
          const out = signalRule({ ...toArgs(c.input), events, signal })
          // signed along the price direction: strong opposing news may flip the call, which is then a lean the other way
          expect(out.lean * Math.sign(price), `${c.name} events ${events} signal ${signal}`).toBeLessThanOrEqual(priceOnly + EPS)
        }
      }
    }
  })
})
