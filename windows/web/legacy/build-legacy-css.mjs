#!/usr/bin/env node
// Standalone CLI around the EdgeHTML legacy CSS pipeline (windows/web/legacy/edgehtml-css.mjs).
//
// The Vite plugin (`legacyEdgeHtmlCss()` in vite.config.ts) already transforms
// dist/assets/style.css during `vite build`. This CLI is for:
//   - auditing the built stylesheet (or any Tailwind v4/uniwind stylesheet) for
//     constructs EdgeHTML 15/18 cannot handle;
//   - re-running the transform on a stylesheet produced elsewhere;
//   - generating the test-only edge-sim variant used by
//     windows/web/tests/legacy-browser.mjs.
//
// Usage:
//   node windows/web/legacy/build-legacy-css.mjs --audit
//   node windows/web/legacy/build-legacy-css.mjs --in <modern.css> --out <legacy.css> [--edge-sim <edgesim.css>]
//   node windows/web/legacy/build-legacy-css.mjs --edge-sim windows/web/.artifacts/legacy/style.edgesim.css
//   node windows/web/legacy/build-legacy-css.mjs --in dist/assets/style.css --audit
//
// Options:
//   --in <path>        input stylesheet (default: windows/web/dist/assets/style.css)
//   --out <path>       write the legacy stylesheet here (omit to only audit / generate edge-sim)
//   --edge-sim <path>  write the EdgeHTML-simulated variant (gap removed + fallback active)
//   --audit            print the EdgeHTML compatibility audit of input and output
//   --json             with --audit, print machine-readable JSON instead of a table
//   --force            re-run the transform even if the input already carries the legacy marker
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { auditCss, makeEdgeSimCss, transformCssForEdgeHtml } from './edgehtml-css.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../..')
const args = process.argv.slice(2)
function opt(name) {
  const i = args.indexOf(name)
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined
}
const has = (name) => args.includes(name)

const inPath = path.resolve(opt('--in') || path.join(repoRoot, 'windows/web/dist/assets/style.css'))
if (!fs.existsSync(inPath)) {
  console.error(`Input stylesheet not found: ${inPath}`)
  console.error('Build first: node node_modules/vite/bin/vite.js build --config windows/web/vite.config.ts')
  process.exit(2)
}
const input = fs.readFileSync(inPath, 'utf8')
const isLegacy = input.includes('Zygote legacy EdgeHTML stylesheet')
let legacy
let produced = false
if (isLegacy && !has('--force')) {
  legacy = input
  console.log(`[legacy-css] ${path.relative(repoRoot, inPath)} is already the legacy stylesheet (${input.length} chars); skipping transform. Use --force to re-run.`)
} else {
  const t0 = Date.now()
  legacy = transformCssForEdgeHtml(input)
  produced = true
  console.log(`[legacy-css] transformed ${path.relative(repoRoot, inPath)}: ${input.length} -> ${legacy.length} chars in ${Date.now() - t0}ms`)
}

if (opt('--out')) {
  const outPath = path.resolve(opt('--out'))
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, legacy)
  console.log(`[legacy-css] wrote ${path.relative(repoRoot, outPath)} (${legacy.length} chars)`)
}

if (opt('--edge-sim')) {
  const simPath = path.resolve(opt('--edge-sim'))
  const sim = makeEdgeSimCss(legacy)
  fs.mkdirSync(path.dirname(simPath), { recursive: true })
  fs.writeFileSync(simPath, sim)
  console.log(`[legacy-css] wrote edge-sim variant ${path.relative(repoRoot, simPath)} (${sim.length} chars): gap declarations removed, gap fallback @supports unwrapped`)
}

if (has('--audit')) {
  const inputFindings = auditCss(input)
  const outputFindings = auditCss(legacy)
  const allowedResidual = new Set([
    '::placeholder', // kept as separate rules for Chromium; EdgeHTML drops only those rules (vendor copies are separate)
    'flex gap (gap/row-gap/column-gap on flex containers)', // gap kept for modern engines; EdgeHTML uses the child-margin fallback
    '@layer-free legacy output marker',
  ])
  const unexpected = outputFindings.filter((f) => !allowedResidual.has(f.feature))
  if (has('--json')) {
    console.log(JSON.stringify({ input: inPath, output: isLegacy && !produced ? 'unchanged' : 'legacy', inputFindings, outputFindings, unexpected }, null, 2))
  } else {
    console.log(`\n== EdgeHTML 15/18 compatibility audit: input (${inputFindings.length} feature kinds) ==`)
    for (const f of inputFindings) console.log(`  ${String(f.count).padStart(4)}  ${f.feature}`)
    console.log(`\n== Residual in legacy output ==`)
    if (!outputFindings.length) console.log('  (none)')
    for (const f of outputFindings) console.log(`  ${String(f.count).padStart(4)}  ${f.feature}${allowedResidual.has(f.feature) ? '  [expected/harmless]' : '  [UNEXPECTED]'}`)
    if (unexpected.length) {
      console.log(`\n[legacy-css] ${unexpected.length} unexpected feature kind(s) remain in the output!`)
      process.exitCode = 1
    } else {
      console.log('\n[legacy-css] output is EdgeHTML-safe (only documented harmless leftovers remain).')
    }
  }
}

if (!opt('--out') && !opt('--edge-sim') && !has('--audit')) {
  console.log('Nothing to do: pass --out <path>, --edge-sim <path> and/or --audit. See header of this file.')
}
