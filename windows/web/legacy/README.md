# EdgeHTML 15/18 compatibility layer (Windows 10 Mobile 1703 + desktop UWP WebView)

The UWP app (`windows/ZygoteUwp`) hosts the Vite bundle from `windows/web/dist`
in the system WebView. On Windows 10 / Windows 10 Mobile 1703 that WebView is
**EdgeHTML** (15.15063 on Mobile, 18 on desktop) — not Chromium. EdgeHTML lacks
a large part of the CSS and DOM APIs that Tailwind CSS v4, uniwind and
react-native-web 0.22 rely on. Without this layer the app boots to a blank or
completely unstyled screen in the UWP WebView.

This directory makes the **same** built bundle work in EdgeHTML and Chromium:

| file | role |
| --- | --- |
| `edgehtml-css.mjs` | PostCSS-based transform of the emitted stylesheet + Vite plugin `legacyEdgeHtmlCss()` + audit helper + edge-sim test variant |
| `polyfills-legacy.ts` | Runtime shims imported first in `main.tsx`: `CSS.escape`, `MediaQueryList.addEventListener`, `AbortSignal`, early Promise/Array/String/Object built-ins, functional `ResizeObserver`, `display: contents` theme-scope workaround, color-mix tint variables, gap row tagging (className + RNW atomic gaps) |
| `createOrderedCSSStyleSheet.ts` | RNW stylesheet bridge (copy of `shims/native/createOrderedCSSStyleSheet.ts` + RNW `gap` atomic interception on the EdgeHTML branch); wired in `vite.config.ts` via `rnwOrderedStyleSheetPatch()` |
| `build-legacy-css.mjs` | CLI: `--audit`, `--in/--out`, `--edge-sim` |
| `../../tests/legacy-css.test.mjs` | 16 unit tests for the transform and the built stylesheet |
| `../../tests/legacy-browser.mjs` | 61-check Playwright parity test: modern vs forced-legacy vs EdgeHTML-simulated mode |

The legacy CSS is shipped as **`dist/assets/style.css`** (same filename, no HTML
change): `index.html` keeps `<link rel="stylesheet" href="./assets/style.css">`.
The modern layered stylesheet is replaced at build time by `legacyEdgeHtmlCss()`
(`generateBundle`, last plugin in `windows/web/vite.config.ts`).

## Integration (all applied)

* `windows/web/vite.config.ts`
  * `import { legacyEdgeHtmlCss } from './legacy/edgehtml-css.mjs'`
  * plugin list uses `legacyEdgeHtmlCss()` instead of native's flatten-only
    `edgeHtmlCss()` (native's `shims/native/edgehtml-css.ts` is untouched and
    still covered by `tests/edgehtml-css.test.mjs`).
  * `rnwOrderedStyleSheetPatch()` resolves RNW's `./createOrderedCSSStyleSheet.js`
    to `windows/web/legacy/createOrderedCSSStyleSheet.ts`.
* `windows/web/main.tsx`: `import './legacy/polyfills-legacy'` immediately after
  `import './polyfills'` (before `react-native-web`/`uniwind`/app modules).
* `global.css` (repo root): explicit Tailwind v4 content sources
  `@source './src'; @source './windows/web/shims'; @source './windows/web/index.html';`.
  The Vite root is `windows/web`, so auto-detection never saw `src/`; it only
  worked before because `dist/assets/app.js` and `.artifacts` were scanned (and
  not git-ignored). After `/windows/web/dist/` and `/windows/web/.artifacts/`
  were added to `.gitignore`, the CSS shrank from 41 KB to 11.5 KB and lost real
  utilities (`font-semibold`, `bg-primary`, `sm:h-9`, `leading-[normal]`, …).
  With the explicit sources the raw stylesheet is 30,100 B (real app classes
  only, no artifact-harvested junk) → 20,025 B legacy output.
* `index.html` already used physical `top/right/bottom/left` for `#boot-splash`
  (no `inset` shorthand) and `-ms-user-select` is supplied by the legacy sheet
  (`body { -ms-user-select: none; }`).

Build / test:

```powershell
# build (from repo root)
node node_modules/vite/bin/vite.js build --config windows/web/vite.config.ts
# unit tests
node --test windows/web/tests/legacy-css.test.mjs
# full web unit suite (includes native's edgehtml-css.test.mjs)
node --test windows/web/tests
# browser parity test (needs dist; starts its own static server on :5219)
node windows/web/tests/legacy-browser.mjs
# audit the built stylesheet / any stylesheet
node windows/web/legacy/build-legacy-css.mjs --audit
node windows/web/legacy/build-legacy-css.mjs --in <modern.css> --out <legacy.css> --audit --edge-sim <sim.css>
```

`ZYGOTE_CSS_DUMP=1 node ... vite build` writes the pre-transform stylesheet to
`windows/web/.artifacts/legacy/style.raw.css` for auditing.

## 1. CSS audit

Input: the raw Tailwind v4 + uniwind stylesheet emitted for the app
(`.artifacts/legacy/style.raw.css`, 30,100 B, 370 rule blocks). Counts from
`build-legacy-css.mjs --audit`:

| feature | count | EdgeHTML 15/18 | handling |
| --- | --- | --- | --- |
| `@layer` blocks/statements (properties, theme, base, components, utilities) | 5 | no cascade layers | unwrapped in cascade order |
| `@property --tw-*` | 55 | no `@property` | dropped together with all `--tw-*` custom props (see below) |
| `@supports` | 7 | partial | unwrapped; modern color overrides converted, unsupported declarations dropped |
| `@media (width >= 40rem)` range syntax | 6 | no MQ Level 4 ranges | rewritten to `(min-width: 40rem)` (and `<`/`<=` → `max-width`) |
| `:where()` / `:is()` / `:host` | 9 / 3 / 2 | no | rewritten (`abbr[title]`, `[hidden]`, `select[multiple]`, `button, input[type=…]`, `:where(.divide-y > …)` → `.divide-y > …`) or dropped; `:root, :host` → `:root` |
| `::backdrop` | 2 | no | dropped (only `<dialog>`/popover; unused) |
| `::file-selector-button` | 4 | no | dropped |
| `::-moz-*` / `:-moz-*` | 2 | never matches | dropped |
| `::placeholder` | 3 | only vendor pseudo-elements | emitted as separate `::-webkit-input-placeholder` / `::-ms-input-placeholder` rules + original (separate rule so an unknown selector cannot invalidate the list) |
| `color-mix(in oklab, var(--c-x) N%, transparent)` | 10 occurrences / 4 unique (`bg-foreground/15`, `/40`, `text-muted-foreground/70`, `/75`) | no `color-mix` | converted to static `rgba()` fallback + runtime `var(--c-x-aN, rgba(...))` derived by `polyfills-legacy.ts` from the live theme/artwork vars |
| relative color syntax `rgb(from …)` | 1 | no | only inside a feature-test `@supports` condition; block unwrapped and inner declarations handled |
| `#RGBA` / `#RRGGBBAA` hex colors | 14 | no (Edge 79+) | converted to `rgba()` (`#0000` → `rgba(0,0,0,0)`, `#0000001a` → `rgba(0,0,0,.10196)`, …) |
| logical properties (`margin/padding/border/inset-inline|block*`) | 40 | no (or partial) | expanded to physical LTR longhands (`margin-inline` → left+right, `border-inline-start-width` → `border-left-width`, …) |
| `inset: 0` shorthand | 1 | no (Edge 87+) | expanded to `top/right/bottom/left` |
| `scroll-margin` | 1 | no | dropped (`scroll-m-20` is a web-only typography extra) |
| `translate` / `scale` / `rotate` individual props | 2 | no (Chrome 104+) | dropped (`translate-3d`, `scale-3d`; unused) |
| `text-wrap: balance/wrap` | 2 | no | dropped |
| `container-type` | 1 | no | dropped (`.@container` extra; no container queries used) |
| unprefixed `mask-*` | 1 | no | dropped |
| `env(safe-area-inset-*)` | 2 | no | declarations dropped (no notch on Windows; `.end-safe` unused) |
| `1lh` unit | 1 | no | declaration dropped (webkit datetime rule) |
| `var(--tw-x, )` empty fallbacks | 32 | unreliable | all `--tw-*` custom properties and their consumers are removed/rewritten |
| `calc()` multiplication/division | 105 | supported but unnecessary risk | `calc(var(--spacing) * N)` precomputed to rem (`.25rem * N`); pure numeric `calc(1 / .75)` → `1.33333`; divide widths baked to `0px`/`1px`; **0 `calc()` left** |
| flex `gap` utilities | 8 declarations (7 `.gap-*` + RNW atomics) | no flex gap | `gap` kept for modern engines; EdgeHTML uses child margins inside `@supports not (color: color-mix(in lab, red, red))` (see §3) |

Also handled: `--tw-leading` is no longer read by `.text-*` utilities (they use
`var(--text-X--line-height)` directly; `.leading-*` rules are emitted later and
still override); `border-style: var(--tw-border-style)` → `solid` (`.border-dashed`
keeps its direct `dashed`); `divide-x/y` widths baked; `.tabular-nums` →
`font-variant-numeric: tabular-nums` (the empty `var(--tw-ordinal, ) …` chain is
removed); `user-select` gets `-ms-user-select`; `appearance` gets
`-webkit-appearance`; `.transition` inlines the `--tw-ease`/`--tw-duration`
fallbacks and drops `--tw-gradient-*` from `transition-property`.

**`--tw-*` custom properties are dropped entirely.** After the rewrites above
nothing in the legacy output reads them, which removes the whole `@property`
fallback layer (`*, :before, :after { --tw-*: initial }`) and any dependency on
`initial` resetting inheritance in EdgeHTML. Consequences: uniwind's "extra"
utilities that only exist as `--tw-*` chains (`.shadow`, `.ring`, `.blur`,
`.filter`, `.transform`, `.backdrop-*`, `.contain-*`, `.outline`,
`.touch-pinch-zoom`, `.ease-*` modifiers) become no-ops — none is used by app
code today; only `.transition` survives with concrete fallbacks. If a future
screen uses `shadow`/`ring`/`blur`/`filter`/`transform` utility classes, add a
legacy rule for them (or keep the corresponding `--tw-*` declarations and their
reset).

### Residual in the legacy output (`--audit`)

```
2  ::placeholder        [expected/harmless]  separate rules; EdgeHTML drops only those, vendor copies work
8  flex gap declarations [expected/harmless] kept for modern engines; EdgeHTML takes the fallback branch
1  legacy output marker
```

The one `@supports` left is the intentional gate
`@supports not (color: color-mix(in lab, red, red))` around the gap fallbacks;
the audit ignores it. Output: 20,025 B, 0 `calc()`, 0 `--tw-*`, 0 `@layer`,
0 `@property`, 0 `:where/:is/:host`, 0 logical properties, 0 hex-alpha colors.

## 2. JS runtime audit (EdgeHTML 15/18)

| API / syntax | EdgeHTML | where handled |
| --- | --- | --- |
| `ShadowRoot` global (`root instanceof ShadowRoot` in RNW `createCSSStyleSheet`) | missing | `polyfills.ts` (lead) — must run before RNW import |
| `CSS.escape` (uniwind `CSSListener.getRulesForClassName`, react-dom view transitions) | missing | `legacy/polyfills-legacy.ts` (spec algorithm, verified against Tailwind tokens incl. `bg-foreground/15`, `p-2.5`, `first:mt-0`, `@container`, `px-[0.3rem]`) |
| `MediaQueryList.addEventListener/removeEventListener` (uniwind CSSListener 12 sites) | missing (only `addListener`) | `polyfills-legacy.ts` → delegates `change` to `addListener`/`removeListener`; also guarded in `shims/native/index.ts` |
| `AbortSignal` (`options.signal instanceof AbortSignal` in react-dom event system) | missing → `ReferenceError` | `polyfills-legacy.ts` constructor stub (kept early; native also stubs) |
| `Promise.prototype.finally` / `Promise.allSettled` | missing | `polyfills-legacy.ts` early + `shims/native/index.ts` |
| `Array.prototype.at` / `String.prototype.at` / `Object.hasOwn` | missing (Edge 92/93+) | `polyfills-legacy.ts` early + `shims/native/index.ts` |
| `Array.prototype.findLast/findLastIndex`, `String.prototype.trimStart/trimEnd` | missing | `polyfills-legacy.ts` (defensive; not used by current bundle) |
| `ResizeObserver` (RNW `useElementLayout` → `onLayout`; `useTextLayout`) | missing | `polyfills.ts` installs a no-op; `polyfills-legacy.ts` **replaces the no-op with a functional fallback** (`getBoundingClientRect` on a 250 ms timer + `resize`/`orientationchange` + debounced mutations; reports `contentRect`, `borderBoxSize`, `contentBoxSize`; initial entry on `observe`). Native's `shims/native/resize-observer.ts` is also functional; whichever runs last keeps a non-no-op. Verified in edge-sim (native hidden): `onLayout` fires, RO probe gets 50×20. |
| `Object.fromEntries`, `Array.flat/flatMap`, `String.matchAll/replaceAll`, `structuredClone`, `queueMicrotask`, `requestIdleCallback`, `setImmediate`, `TextEncoder/TextDecoder`, `AbortController`, `Element.replaceChildren`, `Node.isConnected`, `crypto.randomUUID`, `globalThis` | missing | `polyfills.ts` + `index.html` inline bootstrap + `polyfills-legacy.ts` |
| `WeakRef`, `IntersectionObserver`, `MutationObserver` | missing/partial | `shims/native/index.ts` stubs (+ a dependency's own WeakRef/MutationObserver fallback); not hit at module init |
| `Intl.Locale` (RNW `getLocaleDirection`) | missing | **not polyfilled** — RNW wraps `new Intl.Locale(...)` in `try/catch` and falls back to a language-tag table; no crash |
| `BigInt` (`big-integer`) | missing | guarded with `typeof BigInt == "function"`; the library uses its own limb arithmetic on EdgeHTML; comments/strings only otherwise |
| `Symbol.asyncIterator` (esbuild `__asyncValues` helper) | missing | helper checks `typeof Symbol != "undefined"` and falls back to the sync iterator; no crash |
| `URLSearchParams` | missing on EdgeHTML 15 (Edge 17+) | only used behind `typeof URLSearchParams != "undefined"`; no crash. `new URL(...)` (Edge 12+) used for asset URLs / Linking |
| `navigator.share`, `navigator.clipboard`, `document.fonts` | missing | feature-detected / shims (`document.fonts` guarded with `== null`) |
| `Element.getAnimations` / `Element.animate` | missing | only in react-dom's View Transitions code and RN `Animated`'s own `.animate()` method; View Transitions are never enabled |
| `position: sticky` (RNW atomic `.r-…`), `env(safe-area-inset-*)` | missing | not used on Home; degrade gracefully (sticky → static, env padding dropped) |
| `font-variant-numeric` (`tabular-nums`) | uncertain | emitted as a plain declaration; if unsupported it is ignored (proportional digits, harmless) |
| regex lookbehind / named groups / unicode property escapes | missing | **none in the current bundle** (re-scanned: 0 lookbehind, 0 named groups, 0 `\p{}`; see note below) |
| `URL.canParse`, `Object.groupBy`, `Array.toSorted/toReversed`, `findLast` in bundle | — | not present (findLast only in defensive polyfill) |

> Regex note: `windows/web/.artifacts/legacy/audit-js.cjs` scans the built
> `app.js`. The current bundle (21:59:13) has 0 lookbehind `(?<=`/`(?<!`, 0
> named groups and 0 `\p{...}` escapes, and every `BigInt` hit is either a
> comment/string or inside `big-integer`'s `typeof BigInt == "function"` guard.
> `s`-flag and `d`-flag literal hits from the heuristic scan are minified code
> fragments, not regex literals. Re-run the scan after dependency upgrades —
> esbuild does not transpile regex syntax for `target: es2015`.

Also verified by the browser test in all modes: `CSS.escape` outputs, MQL
add/remove listener, `AbortSignal`/`AbortController`, `Promise.finally`,
`Promise.allSettled`, `Array.at`, `String.at`, `Object.hasOwn`, `ShadowRoot`,
`structuredClone`, `replaceChildren`, `isConnected`, `queueMicrotask`.

## 3. Design notes

### Cascade without layers

Modern Chromium: RNW's `<style id="react-native-stylesheet">` is the first child
of `<head>`; uniwind's wrapper puts RNW's base (`$raw` View/Text/Input + initial
rules) in `@layer rnw`, declared first → lowest layer; Tailwind's layers follow;
RNW atomics are unlayered → highest. uniwind passes the **computed styles of the
className utilities** to RNW as `style`, so every Tailwind utility on an RNW
component is also an unlayered RNW atomic. Explicit `style` props are inline.

EdgeHTML branch (native's `createOrderedCSSStyleSheet.ts` logic, kept): RNW
uses its original ordered sheet — all RNW rules (base + atomics) unlayered in
that first `<style>`, before the bundled legacy stylesheet link. Therefore in
EdgeHTML: RNW base (`.css-…`, specificity 0,1,0) < static legacy utilities
(0,1,0, later) < RNW atomics (0,1,0, earlier than static? no — RNW atomics are
in the first `<style>`, static utilities come later, so **static utilities win
ties against RNW atomics**; both carry the same values because RNW atomics for
classNames are derived from those utilities) and inline `style` props always win.

We verified this is visually equivalent on Home + the licence dialog: all
measured rects/colors/fonts match modern exactly (0 diffs). The only computed
difference found is invisible: zero-width borders on elements with no
`.border-*` utility compute `border-color: black` from RNW's base
(`border: 0 solid black`) instead of `currentColor` from Tailwind preflight
(modern), because `.css-…` outranks `*` once layers are gone; border-width is
0px so nothing is painted.

RNW `StyleSheet.create` atomics are unlayered too and are injected before the
static sheet; a static Tailwind utility on the same element would win a tie
where modern would let the RNW atomic win. This was not observed on Home/dialog
(uniwind-derived atomics equal the utilities); it is the main reason to smoke
other screens (PlayDetail, Settings, Comment) on a real device.

### `display: contents` theme wrapper

`uniwind`'s `ScopedVariables` renders
`<div style="display: contents; --c-*: …">` around the app root inside each
screen's column-flex container. EdgeHTML has no `display: contents` → the div
becomes a block flex item, the app root's `flex: 1 1 0%` stops filling the
screen and layouts collapse. `polyfills-legacy.ts` (legacy mode only: no
`CSSLayerBlockRule`, or `__ZYGOTE_FORCE_LEGACY__`) adds `.zygote-theme-scope`
and sets inline `display: flex`; the legacy sheet supplies
`display:flex; flex-direction:column; flex:1 1 0%; min-height:0; min-width:0`.
Modern Chromium keeps native `display: contents` (shim only derives tint vars).
Verified: legacy/edgesim scope `display:flex; flex:1 1 0%; flexDirection:column`
and the app root fills 393×852; modern stays `display:contents`.

### Flex `gap` fallback (EdgeHTML ignores `gap` in flexbox)

All child margins live in the `@supports not (color: color-mix(in lab, red, red))`
block: EdgeHTML evaluates it **true** (no color-mix), Chromium **false** (native
gap used). The gate is the only `@supports` in the output.

1. **Tailwind `.gap-N` utilities** (className): RNW Views default to
   `flex-direction: column` → `.gap-N > * + * { margin-top: <gap> }`.
   `.flex-row.gap-N > * + *` switches to `margin-left` (cancels top).
   `polyfills-legacy.ts` adds `.zygote-gap-row` / `-reverse` to any gap element
   whose computed `flex-direction` is `row`/`row-reverse` — this covers rows
   whose direction comes from a style prop (horizontal ScrollView content
   containers: Download tabs, SortTab, MusicToggleModal tab bar) which have no
   `.flex-row` class. `row-reverse` uses `margin-right`; column-reverse is not
   special-cased (no usage).
2. **RNW atomic gap from RN `style={{ gap: N }}` / `rowGap` / `columnGap`**
   (e.g. PactModal footer `styles.btns = { flexDirection:'row', gap:8 }`,
   AlertContent/ConfirmAlert/LoadingMask/ErrorBoundary button rows,
   CommentFloor `columnGap:10`, PlayLine `gap:5`, ActionBar `gap:8`, …):
   `legacy/createOrderedCSSStyleSheet.ts` records each atomic gap rule in
   `window.__ZYGOTE_RNW_GAPS__` (and keeps the declaration, harmless in
   EdgeHTML). The shim tags the element `.zygote-rnw-gap-row/-col/-reverse` by
   computed direction and sets `--zygote-parent-gap` on its **direct children**
   (a different variable name than any child-owned value, so nested gap
   containers work); doubled-class rules (0,2,0) turn it into child margins and
   win over a `.gap-N` className fallback, matching RNW's atomic priority.
   In edge-sim the wrapper strips the declaration (flag `__ZYGOTE_EDGE_SIM__`)
   so Chromium computes the margin fallback instead of doubling gap+margins.

Evidence: licence footer buttons (modern: native gap 8px → reject x=36.66
w=155.84, accept x=200.5 w=155.84). Edge-sim: gap computes `normal`, reject
`margin-left:0`, accept `margin-left:8px`, `--zygote-parent-gap:8px`; rects
identical. Player bar row (gap-3): modern kids x=16,76,285; edge-sim margins
0/12px/12px, rects identical.

**Gap limitations** (documented, not hit on Home):
* `flex-wrap` rows (`flex-row flex-wrap gap-2` in MetadataEditModal, theme
  picker, backup buttons, debugger, user-api editor, search chips): the first
  item of each wrapped line also gets `margin-left: gap` → slightly indented
  wrapped lines (no negative-margin trick used).
* A child with its own `margin-top`/`margin-bottom` (or `ml`/`mr` in rows)
  inside a gap container: the fallback rule is emitted at the end and may
  override that child margin on the gap axis. Explicit child margins inside
  gap containers are not used on Home; inspect on device if a screen looks off.
* Grid gap is not polyfilled (the app emits no `grid` utilities).
* Rows whose `flex-direction` is set to `row` by RNW style props are tagged by
  JS after the first refresh (one animation frame); until then the column
  fallback (margin-top) applies to them.

### color-mix tints

`color-mix(in oklab, var(--c-x) N%, transparent)` keeps the color and scales
alpha to N% (premultiplied mix with transparent). The transform emits
`rgba(default-dark-rgb, N%)` + `var(--c-x-aN, rgba(...))`. `polyfills-legacy.ts`
reads the inline `--c-font` (#f4f4f4) / `--c-font-label` (#aaaaaa or #dedede for
artwork themes) from each `.zygote-theme-scope`, parses hex/rgb/rgba and sets
`--c-font-a15/-a40`, `--c-font-label-a70/-a75` inline on the wrapper (inline
custom properties survive React re-renders; the MutationObserver recomputes when
the wrapper's style changes). Works in modern Chromium too (legacy CSS is shared),
verified computed values `rgba(170,170,170,0.75)`, `rgba(170,170,170,0.7)`,
`rgba(244,244,244,0.15)`, `rgba(244,244,244,0.4)` in all modes.
Fallback if the shim has not run yet or a future theme uses an unsupported color
syntax (hsl/oklch): the static dark-palette rgba values.

## 4. Verification evidence

Commands (final dist built 2026-12-26 21:59:13):

```
node --test windows/web/tests/legacy-css.test.mjs   -> 16/16 pass
node --test windows/web/tests                       -> 217/217 pass
node windows/web/tests/legacy-browser.mjs           -> 61/61 checks, parity diffs legacy=0 edgesim=0
node windows/web/legacy/build-legacy-css.mjs --audit -> output EdgeHTML-safe (only documented leftovers)
```

`legacy-browser.mjs` runs the built bundle in headless Edge (Chromium) in three
modes and compares everything measured:

* **modern** — untouched Chromium path: RNW layered sheet, native gap, native
  `display:contents`, native `ResizeObserver`.
* **legacy** — `CSSLayerBlockRule` undefined before scripts run → RNW's plain
  unlayered sheet + `polyfills-legacy.ts` legacy DOM shims; shipped legacy CSS.
  Chromium still honours `gap` here (native gap for `.gap-*`; RNW atomic gap
  kept) and the `@supports not (color-mix)` gate is off, as in modern.
* **edgesim** — legacy + test-only edge-sim stylesheet (`makeEdgeSimCss`:
  `gap` declarations removed, fallback gate unwrapped) + `__ZYGOTE_EDGE_SIM__`
  so the RNW wrapper strips atomic gap declarations + native `ResizeObserver`
  hidden so the functional fallback (and RNW `onLayout`) is exercised. This is
  what EdgeHTML computes: `gap` ignored, child margins active, `display:flex`
  wrapper overriding `display:contents`.

Measured parity (all identical across modern / legacy / edgesim unless noted):

| element | computed / geometry |
| --- | --- |
| Home `H1` "搜索" | `rgb(244,244,244)`, 20px, 600, line-height 28px, rect `[16,10,40,28]` |
| Licence accept button | bg `rgb(244,244,244)`, label `rgb(20,20,20)`, rect `[200.5,707.28,155.84,33.98]` |
| Licence reject button | bg `rgb(20,20,20)`, label `rgb(244,244,244)`, rect `[36.66,707.28,155.84,33.98]` |
| Licence dialog card | rect `[19.66,93.72,353.69,664.55]` (fully inside 393×852), `flex-shrink:1`, `flex-direction:column`, bg `rgb(20,20,20)` |
| Top bar | bg `rgb(20,20,20)`, border-bottom `1px solid rgb(54,54,54)` |
| Bottom tabs | 首页 `[0,804,99.75,48]` bg `rgb(30,30,30)` label `rgb(244,244,244)`; others at x=99.75/197.5/295.25 w=97.75, label `rgb(170,170,170)`, no painted border |
| Player bar row | rect `[0,739,393,64]`; kids `[16,747,48,48]`, `[76,747,197,48]`, `[285,749,92,44]` (edge-sim margins 0/12px/12px) |
| Gap containers | 16 visible on Home; directions and rects identical; edge-sim: every row container tagged `zygote-gap-row`, column containers untagged; `gap` computes `normal` in edge-sim vs `8px/4px/6px/12px` native |
| Tint probes | `/75` `rgba(170,170,170,0.75)`, `/70` `rgba(170,170,170,0.7)`, `bg-foreground/15` `rgba(244,244,244,0.15)`, `/40` `rgba(244,244,244,0.4)` |
| tabular-nums / text-sm | `font-variant-numeric: tabular-nums`, 14px |
| Theme scope | modern `display:contents`, no class; legacy/edgesim `.zygote-theme-scope`, `display:flex`, `flex:1 1 0%`, column, rect `[0,0,393,852]`, tints set inline |
| RNW sheet | modern first rule `@layer rnw {…}`; legacy/edgesim first rule `[stylesheet-group="0"]`, 240 rules |
| overflow | doc/body scrollWidth 393, root rect `[0,0,393,852]` in all modes |
| ResizeObserver probe | 50×20 entry delivered in all modes; edgesim uses the legacy fallback (native hidden) |
| console / boot | 0 boot errors, 0 page errors, 0 console errors in all modes |

Screenshots: `windows/web/.artifacts/legacy/legacy-{modern,legacy,edgesim}-{license,home}.png`
(+ report `legacy-report.json`).

## 5. Real-device status and remaining risks

* **Real WebView confirmation (EdgeHTML 18, desktop Windows 10 19045).** The
  `uwp` agent launched the final dist (21:59:13, `style.css` 20,025 B sha256
  `4C356DBCD5C2E3CA…`, `app.js` 2,149,816 B sha256 `0180BA9E15AD27CA…`) in the
  real UWP WebView: bridge alive (outbox polling), **Home + licence (Pact)
  modal rendered, 44 RPCs OK, `bootErrors: []`, `hostErrors: []`**, only the
  benign RNW `useNativeDriver` warning in the console; no blank/unstyled
  layout. Screenshot: `windows/package/screenshots/real-launch-home.png`.
  The earlier dist 21:53:52 also booted Home + Pact. This confirms the core
  EdgeHTML path (legacy CSS parse, RNW unlayered branch, `display:contents`
  wrapper, `CSS.escape`, MQL listener, gate → gap fallback, theme tints) works
  on the real engine; the remaining items below are about breadth/edge cases,
  not boot viability. Still worth eyeballing on device:
  (a) flex spacing in dialog footers/modals (RNW atomic gap fallback — the
  Pact footer buttons should show 8px between them), (b) `flex-wrap gap-2`
  rows (slight indent on wrapped lines), (c) other screens (PlayDetail,
  Settings, Comment, Search).
* **Gate risk / mitigation.** The gap fallback relies on EdgeHTML treating
  `@supports not (color: color-mix(in lab, red, red))` as true. That follows
  CSS Conditional Rules 3 (`color-mix` unknown → declaration invalid → false →
  not → true) and EdgeHTML has supported `@supports` + `not` since Edge 12, but
  it cannot be executed here. If the real WebView shows no gaps at all in the
  fallback, ship the **edge-sim variant for all engines**: run
  `node windows/web/legacy/build-legacy-css.mjs --out <style.css> --edge-sim <style.css>`
  — it removes `gap` declarations and unwraps the gate, and that exact variant
  passed 0-diff parity above in Chromium (including RNW atomic gaps). (Do not
  ship edge-sim alongside the gate active — margins would double in Chromium.)
* **Screens not exhaustively compared.** Parity is measured on Home, the
  first-run licence dialog and synthetic probes. Other screens rely on the same
  transform but may hit the gap limitations in §3 or the RNW-atomic-vs-static
  tie case. Smoke PlayDetail, Settings, Comment, Search, a modal with
  `flex-wrap gap-2` buttons, and a horizontal ScrollView on the device.
* **`font-variant-numeric`** may be unsupported by EdgeHTML 15 → digits are
  proportional (no crash).
* **`position: sticky`** RNW atomic (Edge 16+ partial) not used on Home.
* **LTR only**: logical properties are converted to physical left/right; RTL
  layouts (not a target locale) would need the mirrored mapping. `.end-safe`
  RTL override dropped.
* **Color formats**: tint parser handles `#rgb/#rgba/#rrggbb/#rrggbbaa`,
  `rgb()/rgba()`, `transparent` (all `src/theme` values today). Other formats
  fall back to the static dark values.
* **`-ms-user-select`**: body gets `none`, `.select-text` gets `text`; the
  unprefixed property is ignored by EdgeHTML but still emitted for Chromium.
* **Other screens' RNW `StyleSheet.create` atomics vs static utilities**:
  see §3; static utilities win ties in EdgeHTML. No mismatch found on the
  measured screens.
* **RNW runtime rules** (audited): `gap`/`column-gap` atomics → handled above;
  `inset` only in `.css-9pa8cd` (hidden image with width/height 100% +
  position:absolute, fine without `inset`); `env(safe-area-inset-*)` padding
  atomics ignored (fine on Windows); `position: sticky` atomic degrades;
  `user-select: none/text` unprefixed may be ignored (body/select-text use the
  -ms- prefix from static CSS); everything else is plain supported CSS.
* **Future Tailwind changes**: the transform is selector/property-driven and
  fails closed (audit + unit tests catch forbidden constructs); new modern CSS
  features may need rules added to `edgehtml-css.mjs`. The Tailwind `@source`
  list in `global.css` must be kept in sync if code moves outside `src/` or
  `windows/web/shims`.
* **Do not ship `windows/web/.artifacts/**`** (test screenshots, baseline
  snapshots, edge-sim stylesheet); only `dist/` is staged into the UWP package.

### Windows 10 Mobile 1709 hardening (1.0.0.15 rebuild)

* `edgehtml-css.mjs` now emits a second copy of the flex-gap fallback rules scoped to
  `html.zygote-edgehtml`, in addition to the original `@supports not (color: color-mix(...))` gate.
  This removes the dependency on EdgeHTML 15 evaluating the gate correctly.
* `polyfills-legacy.ts` adds the `zygote-edgehtml` class only when a real flex-row measurement shows
  that flex `gap` is ignored. (Do not use `CSS.supports('gap', ...)` alone: EdgeHTML reports true
  because grid gap is supported.) Chromium's forced-legacy and edge-sim modes keep native gap /
  parity without doubled margins.
* UWP Mobile forces legacy mode and `__ZYGOTE_LEGACY_MODE__`; the RNW ordered stylesheet bridge
  (`createOrderedCSSStyleSheet.ts`) therefore takes the unlayered branch even if a WebView exposes
  `CSSLayerBlockRule` without usable `@layer` support.
