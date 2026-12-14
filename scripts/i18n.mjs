// Checks the interface translations (src/shared/i18n): every text the code passes to t(), tl(),
// tc(), tp() or tj() has an entry in each dictionary, each entry keeps its text's {name}s, and no
// entry is left over from a text the code no longer has.
//
//   npm run i18n               (-- --dynamic also lists the t() calls on a variable)
//
// Exits 1 when a text is missing or an entry's {name}s don't match.

/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JavaScript: no types to write */

import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";
import ts from "typescript";

const root = join(import.meta.dirname, '..')
const DICTS = ['zh-CN']

function* sources(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) yield* sources(p)
    else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) yield p
  }
}

const literal = (n) =>
  n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined

/** text → where the code uses it */
const used = new Map()
const dynamic = []
const dictDir = join(root, 'src', 'shared', 'i18n')

for (const file of sources(join(root, 'src'))) {
  if (file.startsWith(dictDir) || file.endsWith(join('lib', 'i18n.ts'))) continue
  const code = readFileSync(file, 'utf8')
  // either quote: an editor's import clean-up may write double quotes
  if (!/\bfrom (['"])[./]*(?:lib\/|shared\/)?i18n\1/.test(code)) continue
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
  const at = (n) =>
    `${relative(root, file).replaceAll('\\', '/')}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const fn = n.expression.text
      // tp(n, one, other): Chinese keeps the `other` form
      const arg = ['t', 'tl', 'tj'].includes(fn)
        ? n.arguments[0]
        : fn === 'tp'
          ? n.arguments[2]
          : null
      if (fn === 'tc') {
        // tc(context, text): the entry is "context|text"
        const [c, x] = [literal(n.arguments[0]), literal(n.arguments[1])]
        if (c === undefined || x === undefined) dynamic.push(at(n))
        else used.set(`${c}|${x}`, [...(used.get(`${c}|${x}`) ?? []), at(n)])
      } else if (arg) {
        const text = literal(arg)
        if (text === undefined) dynamic.push(at(n))
        else used.set(text, [...(used.get(text) ?? []), at(n)])
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
}

function dictionary(code) {
  const file = join(dictDir, `${code}.ts`)
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const entries = new Map()
  const visit = (n) => {
    if (ts.isPropertyAssignment(n)) {
      const k = literal(n.name) ?? (ts.isIdentifier(n.name) ? n.name.text : undefined)
      const v = literal(n.initializer)
      if (k !== undefined && v !== undefined) entries.set(k, v)
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return entries
}

const names = (s) =>
  [...s.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(',')

let failed = false
for (const code of DICTS) {
  const dict = dictionary(code)
  const missing = [...used].filter(([text]) => !dict.has(text))
  const unused = [...dict.keys()].filter((k) => !used.has(k))
  const mismatched = [...dict].filter(([k, v]) => names(k) !== names(v))
  console.log(`${code}: ${dict.size} entries, ${used.size} texts in the code`)
  if (missing.length) {
    failed = true
    console.log(`\nMissing (${missing.length}):`)
    for (const [text, where] of missing) console.log(`  ${JSON.stringify(text)}  ${where[0]}`)
  }
  if (mismatched.length) {
    failed = true
    console.log(`\n{name}s that don't match the English (${mismatched.length}):`)
    for (const [k, v] of mismatched) console.log(`  ${JSON.stringify(k)} → ${JSON.stringify(v)}`)
  }
  if (unused.length) {
    console.log(`\nNot used by the code (${unused.length}):`)
    for (const k of unused) console.log(`  ${JSON.stringify(k)}`)
  }
}
// texts marked with tl() where they are defined and passed to t() later: listed with --dynamic
if (dynamic.length && process.argv.includes('--dynamic')) {
  console.log(`\nNot a literal text, so not checked here (${dynamic.length}):`)
  for (const w of dynamic) console.log(`  ${w}`)
}
process.exit(failed ? 1 : 0)
