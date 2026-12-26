// EdgeHTML CSS compatibility tests: cascade-layer flattening for the UWP
// WebView (no @layer / :host support).
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test windows/web/tests/edgehtml-css.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { flattenCascadeLayers, hasBalancedBraces } from '../shims/native/edgehtml-css.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const stylePath = path.resolve(here, '../dist/assets/style.css')

test('unwraps @layer blocks in source order and drops @layer statements', () => {
  const input = [
    '@layer properties { @supports (x: y) { * { --tw-a: 0 } } }',
    '@layer theme { :root, :host { --color: red } }',
    '@layer base { *, :before { box-sizing: border-box } }',
    '@layer components;',
    '@layer utilities { .flex { display: flex } .bg-red { background: var(--color) } }',
  ].join('\n')
  const out = flattenCascadeLayers(input)
  assert.equal(/@layer/.test(out), false)
  assert.equal(out.includes(':host'), false)
  assert.ok(out.includes('--tw-a: 0'))
  assert.ok(out.includes(':root, :root { --color: red }'))
  assert.ok(out.includes('.flex { display: flex }'))
  // Order preserved: theme before base before utilities.
  assert.ok(out.indexOf('--color: red') < out.indexOf('box-sizing: border-box'))
  assert.ok(out.indexOf('box-sizing: border-box') < out.indexOf('.flex { display: flex }'))
  assert.equal(hasBalancedBraces(out), true)
})

test('handles nested layers, at-rules containing layers, strings and comments', () => {
  const input = '@layer a, b;\n@layer a { .x { content: "@layer nope"; } /* @layer c { } */ @layer inner { .y { color: red } } }\n@media (min-width: 1px) { @layer a { .z { color: blue } } }\n'
  const out = flattenCascadeLayers(input)
  const withoutStringsOrComments = out.replace(/"[^"]*"/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(/@layer/.test(withoutStringsOrComments), false)
  assert.ok(out.includes('.x { content: "@layer nope"; }'), 'string content preserved')
  assert.ok(out.includes('/* @layer c { } */'), 'comment preserved')
  assert.ok(out.includes('.y { color: red }'))
  assert.ok(out.includes('@media (min-width: 1px) {  .z { color: blue }  }'))
  assert.equal(hasBalancedBraces(out), true)
})

test('generated stylesheet (dist/assets/style.css) is EdgeHTML-safe when built', (t) => {
  if (!fs.existsSync(stylePath)) { t.skip('dist/assets/style.css not built yet'); return }
  const css = fs.readFileSync(stylePath, 'utf8')
  const out = flattenCascadeLayers(css)
  assert.equal(/@layer/.test(out), false, 'no @layer left')
  assert.equal(/:host/.test(out), false, 'no :host left')
  assert.equal(hasBalancedBraces(out), true, 'braces balanced')
  // Theme variables + utilities survive.
  assert.ok(out.includes('--font-sans'))
  assert.ok(/\.flex\s*\{[^}]*display:\s*flex/.test(out))
  // When the stylesheet still has layers (pre-flatten build), only the layer
  // wrappers are removed; an already-flattened build is a fixed point.
  const countBlocks = (s) => (s.match(/\{/g) || []).length
  const layerBlocks = (css.match(/@layer[^{;]*\{/g) || []).length
  assert.equal(countBlocks(out), countBlocks(css) - layerBlocks, 'only layer wrappers removed')
  if (layerBlocks === 0) assert.equal(out, css, 'already flattened stylesheet is unchanged')
})

test('leaves CSS without layers unchanged (apart from :host)', () => {
  const css = '.a { color: red }\n@media (min-width: 1px) { .b { color: blue } }\n@keyframes spin { from { transform: rotate(0) } to { transform: rotate(360deg) } }\n'
  assert.equal(flattenCascadeLayers(css), css)
  assert.equal(flattenCascadeLayers(''), '')
})
