import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transformSync } from 'esbuild'
import { describe, expect, it } from 'vitest'

// The words the product no longer uses for the signal: predict*, forecast*, confiden*. This scans what a user can read:
// JSX text and string literals (copy.js, the components, the pages), not identifiers, comments or test files.
const BANNED = /predict|forecast|confiden/i

/** Every string a source file can show: JSX text and string/template literals. Comments and identifiers are not strings. */
export function userVisibleStrings(source, filename) {
  // esbuild drops comments and turns JSX text and attribute strings into plain string literals; what is left to read is code.
  const { code } = transformSync(source, { loader: filename.endsWith('x') ? 'jsx' : 'js', jsx: 'transform', charset: 'utf8' })
  const out = []
  const scan = (i, endAt) => { // scans code from i until the unmatched `endAt` (or the end); returns the index it stopped at
    let depth = 0
    while (i < code.length) {
      const c = code[i]
      if (c === '"' || c === "'") {
        let j = i + 1, text = ''
        while (code[j] !== c) { if (code[j] === undefined || code[j] === '\n') throw new Error(`unterminated string near: ${code.slice(i, i + 60)}`); if (code[j] === '\\') { text += code[j] + code[j + 1]; j += 2 } else text += code[j++] }
        if (!/(?:\bfrom|\bimport|\bimport\()\s*$/.test(code.slice(Math.max(0, i - 12), i))) out.push(text) // a module path is not shown
        i = j + 1
      } else if (c === '`') {
        let j = i + 1, text = ''
        while (code[j] !== '`') {
          if (code[j] === '\\') { text += code[j] + code[j + 1]; j += 2 }
          else if (code[j] === '$' && code[j + 1] === '{') { out.push(text); text = ''; j = scan(j + 2, '}') + 1 }
          else text += code[j++]
        }
        out.push(text); i = j + 1
      } else if (c === '/' && code[i + 1] === '/') { while (i < code.length && code[i] !== '\n') i++ } // a stray line comment
      else if (c === '/' && code[i + 1] === '*') { i = code.indexOf('*/', i + 2) + 2 }
      else if (c === '/' && /(?:[(,=:[!&|?{};]|return)$|^$/.test(code.slice(Math.max(0, i - 7), i).trimEnd())) { // a regex literal: its quotes are not strings
        let j = i + 1, inClass = false
        while (code[j] !== '/' || inClass) { if (code[j] === '\\') j++; else if (code[j] === '[') inClass = true; else if (code[j] === ']') inClass = false; j++ }
        i = j + 1
      } else {
        if (c === '{') depth++
        if (c === '}') { if (endAt === '}' && depth === 0) return i; depth-- }
        i++
      }
    }
    return i
  }
  scan(0, null)
  return out
}

const hits = (source, filename) => userVisibleStrings(source, filename).filter((s) => BANNED.test(s))

// Every hit that is allowed, with the reason. A hit is the exact string in a file; anything else fails the scan.
const ALLOWED = [
  { file: 'lib/copy.js', text: "Rule-based lean, not a forecast. It uses only this stock's recent price moves and news.", why: 'approved wording that denies the word: the rule line says the lean is not a forecast' },
  { file: 'pages/TickerPage.jsx', text: '/api/predict/', why: 'internal API route; the spec keeps /api/predict/... and onPredict as they are' },
]

const SRC = fileURLToPath(new URL('..', import.meta.url))
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name)
  return statSync(path).isDirectory() ? walk(path) : [path]
})
const files = walk(SRC).filter((f) => /\.(js|jsx)$/.test(f) && !/\.test\.jsx?$/.test(f))

describe('the retired words never reach the user', () => {
  it('scans the real source files (copy, components, pages, the engine)', () => {
    const rel = files.map((f) => relative(SRC, f))
    for (const must of ['lib/copy.js', 'components/VerdictStrip.jsx', 'components/PredictionCard.jsx', 'components/HowItReads.jsx', 'pages/TickerPage.jsx', 'lib/signalView.js']) expect(rel, must).toContain(must)
    const total = files.reduce((n, f) => n + userVisibleStrings(readFileSync(f, 'utf8'), f).length, 0)
    expect(total).toBeGreaterThan(100)
  })

  it('finds no predict*, forecast* or confiden* in any user-visible string, except the allowlisted ones', () => {
    const found = []
    for (const f of files) for (const text of hits(readFileSync(f, 'utf8'), f)) found.push({ file: relative(SRC, f), text })
    const allowed = ALLOWED.map(({ file, text }) => JSON.stringify({ file, text }))
    const unexpected = found.filter((h) => !allowed.includes(JSON.stringify(h)))
    expect(unexpected).toEqual([])
    // every allowlist entry is still in use, so the list cannot go stale
    for (const a of ALLOWED) expect(found.some((h) => h.file === a.file && h.text === a.text), `unused allowlist entry: ${a.file}`).toBe(true)
    for (const a of ALLOWED) expect(a.why.length, a.file).toBeGreaterThan(15)
  })

  it('the scanner itself: finds banned words in JSX text, attributes, string literals and templates; ignores comments, identifiers, imports and regexes', () => {
    const planted = (body) => hits(`export default function A({ prediction, onPredict }) { // Prediction in a comment\n  /* forecast in a comment */\n  const predicted_at = 1\n  return ${body} }`, 'A.jsx')
    expect(planted('<b>ok</b>')).toEqual([])
    expect(planted('<b>Prediction</b>')).toEqual(['Prediction'])
    expect(planted('<b title="Forecast tip">x</b>')).toEqual(['Forecast tip'])
    expect(planted("<b>{prediction ? 'Run prediction' : 'x'}</b>")).toEqual(['Run prediction'])
    expect(planted('<b>{`High confidence: ${prediction}`}</b>')).toEqual(['High confidence: '])
    expect(planted('<b>{`${prediction} and ${onPredict}`}</b>')).toEqual([])
    expect(hits("export const copy = { label: 'Predictions', k: { x: () => `n ${1} forecast` } }", 'copy.js')).toEqual(['Predictions', ' forecast'])
    expect(hits("import P from '../components/PredictionCard'\nconst r = /predict'/; export const k = 1", 'x.js')).toEqual([])
    expect(hits("const a = { predict: 1 }; const b = a.predict; function predictNow() {}", 'x.js')).toEqual([])
  })
})
