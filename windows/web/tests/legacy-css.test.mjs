// Unit tests for the EdgeHTML 15/18 legacy stylesheet pipeline.
//
// Run: node --test windows/web/tests/legacy-css.test.mjs
//
// Covers:
//   - the built dist/assets/style.css is free of constructs EdgeHTML 15/18
//     cannot parse (layers, @property, :where/:is/:host, color-mix, logical
//     properties, range media queries, hex-alpha colors, calc() math, ...);
//   - the transform rewrites the specific Tailwind v4 / uniwind output shapes
//     correctly (colors, leading, border-style, divide, tabular-nums, gap);
//   - the test-only edge-sim variant drops `gap` and activates the fallback;
//   - the audit helper reports modern features in the input and (almost) none
//     in the legacy output.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  auditCss,
  convertHexAlpha,
  makeEdgeSimCss,
  rewriteMediaParams,
  rewriteSelector,
  simplifyCalcs,
  transformCssForEdgeHtml,
} from '../legacy/edgehtml-css.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const distCssPath = path.resolve(here, '../dist/assets/style.css')
const distCss = fs.readFileSync(distCssPath, 'utf8')

const GATE = '@supports not (color: color-mix(in lab, red, red))'

/** Remove the intentional gap-fallback gate before asserting "no X left". */
function withoutGate(css) {
  return css.replaceAll(GATE, '')
}

test('built dist/assets/style.css is the legacy EdgeHTML stylesheet', () => {
  assert.match(distCss, /Zygote legacy EdgeHTML stylesheet/)
  assert.ok(distCss.length > 15000, 'legacy stylesheet looks truncated: ' + distCss.length)
  // Balanced braces.
  let depth = 0
  for (const ch of distCss) {
    if (ch === '{') depth++
    else if (ch === '}') depth--
    assert.ok(depth >= 0, 'unbalanced closing brace')
  }
  assert.equal(depth, 0, 'unbalanced braces')
})

test('legacy output contains none of the EdgeHTML-incompatible constructs', () => {
  const css = withoutGate(distCss)
  const forbidden = [
    ['@layer', /@layer\b/],
    ['@property', /@property\b/],
    ['@supports (only the gap gate is allowed)', /@supports\b/],
    [':where()', /:where\(/],
    [':is()', /:is\(/],
    [':has()', /:has\(/],
    [':host', /:host\b/],
    ['color-mix()', /color-mix\(/],
    ['oklch()/oklab()/lab()/lch()/hwb()/light-dark()', /\b(oklch|oklab|lab|lch|hwb|light-dark)\(/],
    ['relative color rgb(from ...)', /rgb\(\s*from\b/],
    ['#RGBA / #RRGGBBAA hex', /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{4}\b/],
    ['logical margin/padding/border/inset props', /(^|[;{\s])(margin|padding|border|inset)-(inline|block)(-[a-z]+)?\s*:/m],
    ['inset shorthand', /(^|[;{\s])inset\s*:/m],
    ['translate/scale/rotate individual props', /(^|[;{\s])(translate|scale|rotate)\s*:/m],
    ['text-wrap', /(^|[;{\s])text-wrap\s*:/m],
    ['container-type', /(^|[;{\s])container-type\s*:/m],
    ['scroll-margin/scroll-padding', /(^|[;{\s])scroll-(margin|padding)/m],
    ['unprefixed mask-*', /(^|[;{\s])mask-[a-z-]+\s*:/m],
    ['env()', /\benv\(/],
    ['lh/dvh/svh units', /\b[0-9.]+(lh|dvh|svh|lvh)\b/],
    ['empty var() fallback', /var\(--[a-z0-9-]+,\s*\)/],
    ['calc() with * or /', /calc\([^;{}\n]*[*/][^;{}\n]*\)/],
    ['range media query', /\(\s*(width|height)\s*[<>]=?\s*[^)]+\)/],
    ['@container at-rule', /@container\s+[a-z(]/],
    ['@scope/@starting-style', /@(scope|starting-style)\b/],
    ['::backdrop', /::backdrop\b/],
    ['::file-selector-button', /::file-selector-button\b/],
    ['::-moz-* / :-moz-* selectors', /::?-moz-[a-z-]+/],
  ]
  for (const [label, re] of forbidden) {
    const m = css.match(new RegExp(re.source, 'gm')) || []
    assert.equal(m.length, 0, `${label} still present: ${m.slice(0, 3).join(' | ')}`)
  }
  // -moz-osx-font-smoothing is a harmless prefixed property EdgeHTML ignores.
  const moz = css.match(/[^\s;{}]*moz[^\s;{}]*/g) || []
  assert.ok([...new Set(moz)].every((x) => x === '-moz-osx-font-smoothing:'), 'unexpected -moz- construct left: ' + [...new Set(moz)].join(','))
})

test('media queries use the Level 3 min-width form', () => {
  const medias = [...distCss.matchAll(/@media[^{]*/g)].map(m => m[0].trim())
  assert.ok(medias.length >= 6, 'expected the responsive utilities to be kept')
  for (const m of medias) assert.match(m, /^@media \(min-width: \d+rem\)$/)
  assert.ok(distCss.includes('@media (min-width: 40rem)'))
})

test('theme variables, spacing and base resets survive', () => {
  assert.match(distCss, /--spacing:\s*\.25rem/)
  assert.match(distCss, /--text-xl:\s*1\.25rem/)
  assert.match(distCss, /--text-sm--line-height:\s*1\.42857/)
  assert.match(distCss, /:root\s*\{[^}]*--font-sans:/)
  // Preflight is present (unlayered) and physical.
  assert.match(distCss, /\*,\s*:after,\s*:before\s*\{[^}]*box-sizing: border-box/)
  // Precomputed spacing: .p-2 -> .5rem, .h-11 -> 2.75rem, .-top-1 -> -.25rem
  assert.match(distCss, /\.p-2\s*\{\s*padding: \.5rem;?\s*\}/)
  assert.match(distCss, /\.h-11\s*\{\s*height: 2\.75rem;?\s*\}/)
  assert.match(distCss, /\.-top-1\s*\{\s*top: -\.25rem;?\s*\}/)
})

test('unsupported utilities are dropped, not left half-valid', () => {
  assert.ok(!/\.translate-3d\s*\{/.test(distCss))
  assert.ok(!/\.scale-3d\s*\{/.test(distCss))
  assert.ok(!/\.text-balance\s*\{/.test(distCss))
  assert.ok(!/\.scroll-m-20\s*\{/.test(distCss))
  assert.ok(!/\.contain-layout\s*\{/.test(distCss))
  assert.ok(!/\.end-safe\s*\{/.test(distCss))
  // Uniwind "extra" utilities that only existed to feed --tw-* chains are gone.
  assert.ok(!/\.transform\s*\{/.test(distCss))
  assert.ok(!/\.blur\s*\{/.test(distCss))
  assert.ok(!/\.contain-layout\s*\{/.test(distCss))
  // No Tailwind-internal --tw-* custom properties remain (their consumers were
  // rewritten to concrete values or dropped).
  assert.ok(!/--tw-/.test(distCss), 'unexpected --tw-* custom property left')
})

test('flex gap: gap is kept for modern engines and fallback margins are emitted', () => {
  // Native gap still declared (modern Chromium / WebView2 use it).
  assert.match(distCss, /\.gap-2\s*\{[^}]*gap: \.5rem/)
  // Fallback block exists inside the EdgeHTML-only @supports gate.
  assert.ok(distCss.includes(GATE), 'gap fallback gate missing')
  const gateIdx = distCss.indexOf(GATE)
  const block = distCss.slice(gateIdx)
  assert.match(block, /\.gap-2 > \* \+ \* \{ margin-top: \.5rem; \}/)
  assert.match(block, /\.gap-0\\\.5 > \* \+ \* \{ margin-top: \.125rem; \}/)
  assert.match(block, /\.gap-6 > \* \+ \* \{ margin-top: 1\.5rem; \}/)
  assert.match(block, /\.flex-row\.gap-2 > \* \+ \* \{ margin-top: 0; margin-left: \.5rem; \}/)
  assert.match(block, /\.flex-row\.gap-3 > \* \+ \* \{ margin-top: 0; margin-left: \.75rem; \}/)
  assert.match(block, /\.zygote-gap-row\.gap-2 > \* \+ \* \{ margin-top: 0; margin-left: \.5rem; \}/)
  assert.match(block, /\.zygote-gap-row-reverse\.gap-2 > \* \+ \* \{ margin-top: 0; margin-left: 0; margin-right: \.5rem; \}/)
  // RNW atomic gap from RN `style={{ gap: N }}` props (e.g. dialog footer rows):
  // the legacy wrapper records the value and strips the declaration; these
  // rules turn the JS-set --zygote-parent-gap into child margins.
  assert.match(block, /\.zygote-rnw-gap-row\.zygote-rnw-gap-row > \* \+ \* \{ margin-top: 0; margin-left: var\(--zygote-parent-gap\); \}/)
  assert.match(block, /\.zygote-rnw-gap-col\.zygote-rnw-gap-col > \* \+ \* \{ margin-top: var\(--zygote-parent-gap\); \}/)
  assert.match(block, /\.zygote-rnw-gap-row-reverse\.zygote-rnw-gap-row-reverse > \* \+ \* \{ margin-top: 0; margin-left: 0; margin-right: var\(--zygote-parent-gap\); \}/)
  assert.match(block, /\.zygote-rnw-gap-col-reverse\.zygote-rnw-gap-col-reverse > \* \+ \* \{ margin-top: 0; margin-bottom: var\(--zygote-parent-gap\); \}/)
})

test('color-mix tints become rgba fallbacks + runtime-derived variables', () => {
  // The base rule (`var(--c-font)`) stays as the fallback for engines without
  // the derived tint var; the converted color-mix override follows it.
  assert.match(distCss, /\.bg-foreground\\\/15\s*\{\s*background-color: rgba\(244, 244, 244, \.15\);\s*background-color: var\(--c-font-a15, rgba\(244, 244, 244, \.15\)\)/)
  assert.match(distCss, /\.bg-foreground\\\/40\s*\{\s*background-color: rgba\(244, 244, 244, \.4\);\s*background-color: var\(--c-font-a40, rgba\(244, 244, 244, \.4\)\)/)
  assert.match(distCss, /\.text-muted-foreground\\\/70\s*\{\s*color: rgba\(170, 170, 170, \.7\);\s*color: var\(--c-font-label-a70, rgba\(170, 170, 170, \.7\)\)/)
  assert.match(distCss, /\.text-muted-foreground\\\/75\s*\{\s*color: rgba\(170, 170, 170, \.75\);\s*color: var\(--c-font-label-a75, rgba\(170, 170, 170, \.75\)\)/)
  // The plain fallback rules are still there.
  assert.match(distCss, /\.bg-foreground,\s*\.bg-foreground\\\/15\s*\{\s*background-color: var\(--c-font\);?\s*\}/)
  assert.match(distCss, /\.text-muted-foreground,\s*\.text-muted-foreground\\\/70\s*\{\s*color: var\(--c-font-label\);?\s*\}/)
})

test('typography utilities do not depend on --tw-leading inheritance resets', () => {
  // `.text-sm` now uses the plain theme variable; `.leading-*` (emitted later)
  // still overrides line-height directly.
  assert.match(distCss, /\.text-sm\s*\{\s*font-size: var\(--text-sm\);\s*line-height: var\(--text-sm--line-height\)\s*\}/)
  assert.match(distCss, /\.text-xl\s*\{\s*font-size: var\(--text-xl\);\s*line-height: var\(--text-xl--line-height\)\s*\}/)
  assert.ok(!/line-height: var\(--tw-leading/.test(distCss))
  // .leading-4 comes after .text-* in source order (so it wins at equal specificity).
  assert.ok(distCss.indexOf('.leading-4') > distCss.indexOf('.text-4xl'))
  assert.match(distCss, /\.leading-4\s*\{[^}]*line-height: 1rem/)
  assert.match(distCss, /\.leading-\\\[normal\\\]\s*\{[^}]*line-height: normal/)
})

test('tabular-nums is rewritten to a concrete font-variant-numeric value', () => {
  assert.match(distCss, /\.tabular-nums\s*\{[^}]*font-variant-numeric: tabular-nums/)
  assert.match(distCss, /\.normal-nums\s*\{[^}]*font-variant-numeric: normal/)
  assert.ok(!/font-variant-numeric: var\(--tw-/.test(distCss))
})

test('borders and dividers are concrete values', () => {
  assert.match(distCss, /\.border\s*\{\s*border-style: solid;\s*border-width: 1px;?\s*\}/)
  assert.match(distCss, /\.border-b\s*\{\s*border-bottom-style: solid;\s*border-bottom-width: 1px;?\s*\}/)
  assert.match(distCss, /\.border-x\s*\{\s*border-left-style: solid;\s*border-right-style: solid;\s*border-left-width: 1px;\s*border-right-width: 1px;?\s*\}/)
  // divide-y children: top 0 / bottom 1px (reverse utilities are unused).
  assert.match(distCss, /\.divide-y > :not\(:last-child\)\s*\{[^}]*border-top-width: 0px;\s*border-bottom-width: 1px/)
  assert.match(distCss, /\.divide-x > :not\(:last-child\)\s*\{[^}]*border-left-width: 0px;\s*border-right-width: 1px/)
})

test('selectors: :where/:is expansions, attribute selectors, pseudo-classes', () => {
  assert.ok(!distCss.includes(':where('))
  assert.match(distCss, /\.first\\:mt-0:first-child\s*\{\s*margin-top: 0;?\s*\}/)
  assert.match(distCss, /\.focus\\:border-foreground:focus\s*\{\s*border-color: var\(--c-font\);?\s*\}/)
  assert.match(distCss, /\.sm\\:h-9\s*\{\s*height: 2\.25rem;?\s*\}/)
  // hidden reset rewritten without :where().
  assert.match(distCss, /\[hidden\]\s*\{\s*display: none !important;?\s*\}/)
  // Placeholder vendor copies are separate rules (an unknown selector in a
  // list would invalidate the whole rule in EdgeHTML).
  assert.match(distCss, /::-ms-input-placeholder\s*\{\s*color: currentColor;?\s*\}/)
  assert.match(distCss, /::-webkit-input-placeholder\s*\{\s*color: currentColor;?\s*\}/)
})

test('legacy runtime support rules are present', () => {
  assert.match(distCss, /body\s*\{\s*-ms-user-select: none;?\s*\}/)
  assert.match(distCss, /\.zygote-theme-scope\s*\{\s*display: flex;\s*flex-direction: column;\s*flex: 1 1 0%;\s*min-height: 0;\s*min-width: 0;?\s*\}/)
  assert.match(distCss, /\.select-text\s*\{[^}]*-ms-user-select: text/)
})

test('transform helpers behave as specified', () => {
  assert.equal(convertHexAlpha('#0000'), 'rgba(0, 0, 0, 0)')
  assert.equal(convertHexAlpha('#0000001a'), 'rgba(0, 0, 0, .10196)')
  assert.equal(convertHexAlpha('#ffffff80'), 'rgba(255, 255, 255, .50196)')
  assert.equal(convertHexAlpha('#fff'), '#fff')
  assert.equal(simplifyCalcs('calc(var(--spacing) * 2)'), '.5rem')
  assert.equal(simplifyCalcs('calc(var(--spacing) * -1)'), '-.25rem')
  assert.equal(simplifyCalcs('calc(var(--spacing) * 1.5)'), '.375rem')
  assert.equal(simplifyCalcs('calc(1 / .75)'), '1.33333')
  assert.equal(simplifyCalcs('calc(2.25 / 1.875)'), '1.2')
  assert.equal(rewriteMediaParams('(width >= 40rem)'), '(min-width: 40rem)')
  assert.equal(rewriteMediaParams('(width < 30rem)'), '(max-width: 30rem)')
  assert.deepEqual(rewriteSelector('::-moz-selection'), [])
  assert.deepEqual(rewriteSelector(':host'), [])
  assert.deepEqual(rewriteSelector('::-webkit-search-decoration'), ['::-webkit-search-decoration'])
  assert.deepEqual(rewriteSelector('.end-safe:where(:is(:lang(ae)), [dir="rtl"])'), [])
  assert.deepEqual(rewriteSelector('abbr:where([title])'), ['abbr[title]'])
  assert.deepEqual(rewriteSelector('input:where([type="button"], [type="reset"], [type="submit"])'), ['input[type="button"]', 'input[type="reset"]', 'input[type="submit"]'])
})

test('synthetic layered stylesheet: order preserved, layers/property/where removed', () => {
  const input = [
    '@layer properties { @supports (not (margin-trim: block)) { *, :before, :after, ::backdrop { --tw-leading: initial; --tw-border-style: solid; } } }',
    '@layer theme { :root, :host { --spacing: .25rem; --text-sm: .875rem; --text-sm--line-height: calc(1.25 / .875); --font-sans: "Segoe UI", sans-serif; } }',
    '@layer base { *, :after, :before, ::backdrop { box-sizing: border-box; border: 0 solid; margin: 0; padding: 0; } html, :host { line-height: 1.5; } }',
    '@layer components;',
    '@layer utilities {',
    '  .gap-2 { gap: calc(var(--spacing) * 2); }',
    '  .gap-0\\.5 { gap: calc(var(--spacing) * .5); }',
    '  .flex-row { flex-direction: row; }',
    '  .p-2 { padding: calc(var(--spacing) * 2); }',
    '  .text-sm { font-size: var(--text-sm); line-height: var(--tw-leading, var(--text-sm--line-height)); }',
    '  .tabular-nums { --tw-numeric-spacing: tabular-nums; font-variant-numeric: var(--tw-ordinal, ) var(--tw-numeric-spacing, ); }',
    '  .bg-foreground\\/15 { background-color: var(--c-font); }',
    '  @supports (color: color-mix(in lab, red, red)) { .bg-foreground\\/15 { background-color: color-mix(in oklab, var(--c-font) 15%, transparent); } }',
    '  .inset-0 { inset: 0; }',
    '  .px-2 { padding-inline: calc(var(--spacing) * 2); }',
    '  .mt-1 { margin-top: calc(var(--spacing) * 1); }',
    '  .-top-1 { top: calc(var(--spacing) * -1); }',
    '  .translate-3d { translate: var(--tw-translate-x) var(--tw-translate-y); }',
    '  .old { color: #0000001a; background: #0000; }',
    '  .divider { border-inline-start-width: 1px; margin-block: 4px; }',
    '  .rounded-none { border-radius: 0; }',
    '  @media (width >= 40rem) { .sm\\:h-9 { height: calc(var(--spacing) * 9); } }',
    '}',
    '@property --tw-leading { syntax: "*"; inherits: false; initial-value: 1.5; }',
  ].join('\n')
  const out = transformCssForEdgeHtml(input)
  assert.ok(!out.includes('@layer'))
  assert.ok(!out.includes('@property'))
  assert.ok(!out.includes(':where(') && !out.includes(':host'))
  // Cascade order: theme vars -> preflight -> utilities.
  const iTheme = out.indexOf('--font-sans:')
  const iBase = out.indexOf('box-sizing: border-box')
  const iUtil = out.indexOf('.p-2')
  assert.ok(iTheme >= 0 && iBase > iTheme && iUtil > iBase, `order wrong: ${iTheme},${iBase},${iUtil}`)
  // Theme variables and defaults.
  assert.match(out, /:root\s*\{[^}]*--spacing: \.25rem/)
  assert.match(out, /--text-sm--line-height: 1\.42857/)
  // The @property fallback layer / --tw-* custom properties are gone entirely.
  assert.ok(!/--tw-/.test(out), 'unexpected --tw-* custom property left')
  assert.ok(!/@property/.test(out))
  // Utilities.
  assert.match(out, /\.p-2\s*\{\s*padding: \.5rem;?\s*\}/)
  assert.match(out, /\.mt-1\s*\{\s*margin-top: \.25rem;?\s*\}/)
  assert.match(out, /\.-top-1\s*\{\s*top: -\.25rem;?\s*\}/)
  assert.match(out, /\.text-sm\s*\{\s*font-size: var\(--text-sm\);\s*line-height: var\(--text-sm--line-height\);?\s*\}/)
  assert.match(out, /\.tabular-nums\s*\{[^}]*font-variant-numeric: tabular-nums/)
  // Base rule (fallback for engines without the tint var) and the converted
  // color-mix override are two separate rules, as in the layered source.
  assert.match(out, /\.bg-foreground\\\/15\s*\{\s*background-color: var\(--c-font\);?\s*\}/)
  assert.match(out, /\.bg-foreground\\\/15\s*\{\s*background-color: rgba\(244, 244, 244, \.15\);\s*background-color: var\(--c-font-a15, rgba\(244, 244, 244, \.15\)\);?\s*\}/)
  assert.match(out, /\.inset-0\s*\{\s*top: 0;\s*right: 0;\s*bottom: 0;\s*left: 0;?\s*\}/)
  assert.match(out, /\.px-2\s*\{\s*padding-left: \.5rem;\s*padding-right: \.5rem;?\s*\}/)
  assert.match(out, /\.divider\s*\{\s*border-left-width: 1px;\s*margin-top: 4px;\s*margin-bottom: 4px;?\s*\}/)
  assert.match(out, /\.old\s*\{\s*color: rgba\(0, 0, 0, \.10196\);\s*background: rgba\(0, 0, 0, 0\);?\s*\}/)
  assert.ok(!/\.translate-3d\s*\{/.test(out))
  assert.match(out, /@media \(min-width: 40rem\)\s*\{\s*\.sm\\:h-9\s*\{\s*height: 2\.25rem;?\s*\}\s*\}/)
  // Gap fallback gate present with the synthetic gap classes.
  assert.ok(out.includes(GATE))
  assert.match(out, /\.gap-0\\\.5 > \* \+ \* \{ margin-top: \.125rem; \}/)
  // The properties layer (only --tw-* defaults) produces no output at all.
  assert.ok(!/--tw-border-style/.test(out))
})

test('edge-sim variant removes gap declarations and activates the fallback', () => {
  const sim = makeEdgeSimCss(distCss)
  assert.ok(!sim.includes(GATE), 'gate should be unwrapped in edge-sim')
  assert.ok(!/\.gap-2\s*\{[^}]*\bgap:/.test(sim), 'gap declaration should be stripped in edge-sim')
  assert.match(sim, /\.gap-2 > \* \+ \* \{ margin-top: \.5rem; \}/)
  assert.match(sim, /\.flex-row\.gap-2 > \* \+ \* \{ margin-top: 0; margin-left: \.5rem; \}/)
  // Everything else is identical to the shipped legacy sheet.
  assert.ok(sim.includes('.zygote-theme-scope'))
  assert.ok(sim.includes('--c-font-a15'))
})

test('audit: reports modern features in a modern sheet and only harmless leftovers in the built sheet', () => {
  const modern = [
    '@layer utilities { .x { color: oklch(.5 .1 20); } }',
    '@property --tw-leading { syntax: "*"; inherits: false; initial-value: 1.5; }',
    ':root, :host { --a: 1; }',
    '.a:where(.b) { inset: 0; margin-inline: 4px; background: color-mix(in oklab, red 50%, transparent); }',
    '@media (width >= 40rem) { .sm\\:x { translate: 0 1px; } }',
  ].join('\n')
  const found = Object.fromEntries(auditCss(modern).map(f => [f.feature, f.count]))
  assert.ok(found['cascade layers (@layer)'] >= 1)
  assert.ok(found['@property'] >= 1)
  assert.ok(found[':where()'] >= 1)
  assert.ok(found[':host'] >= 1)
  assert.ok(found['color-mix()'] >= 1)
  assert.ok(found['logical properties (margin/padding/border/inset -inline/-block)'] >= 1)
  assert.ok(found['inset shorthand'] >= 1)
  assert.ok(found['media range syntax (width >= X)'] >= 1)
  assert.ok(found['oklch()/oklab()/lab()/lch()/hwb()/light-dark()'] >= 1)

  // Built legacy output: only the documented harmless leftovers may remain.
  const allowed = new Set([
    '::placeholder', // kept as separate rule for Chromium; EdgeHTML drops only that rule (vendor copies work)
    'flex gap (gap/row-gap/column-gap on flex containers)', // native gap kept for modern engines; fallback for EdgeHTML
    '@layer-free legacy output marker',
  ])
  for (const f of auditCss(distCss)) {
    assert.ok(allowed.has(f.feature), `unexpected leftover in legacy output: ${f.feature} x${f.count}: ${f.samples[0]}`)
  }
  // The gate itself is ignored by the audit.
  assert.ok(distCss.includes(GATE))
  assert.equal(auditCss(distCss).filter(f => f.feature === '@supports').length, 0)
})
