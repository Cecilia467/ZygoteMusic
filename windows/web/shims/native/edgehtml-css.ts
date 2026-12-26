// EdgeHTML 15/18 CSS compatibility for the UWP WebView.
//
// Tailwind CSS v4 + uniwind emit CSS cascade layers:
//   @layer theme { :root, :host { --c-font: ... } }
//   @layer utilities { .flex { display: flex } ... }
// EdgeHTML has no `@layer` support: every layered block is ignored, which
// drops ALL Tailwind utilities and theme variables in the UWP WebView (both
// Windows 10 Mobile 1703 and desktop Windows 10's EdgeHTML WebView). It also
// does not understand `:host`, which would invalidate `:root, :host { ... }`
// and take the theme variables with it.
//
// flattenCascadeLayers() unwraps `@layer name { ... }` blocks in source order
// and rewrites `:host` to `:root`; `@layer a, b;` statements are dropped. The
// result is valid CSS for EdgeHTML and semantically equivalent for the
// ordering Tailwind emits (theme -> base -> components -> utilities).
//
// The Vite plugin `edgeHtmlCss()` runs at generateBundle and rewrites every
// emitted .css asset. It is imported by windows/web/vite.config.ts; this file
// is NOT part of the browser bundle, so it may use Node/Vite types.

import type { Plugin } from 'vite'

/** Find the index of the '}' matching the '{' at `openIndex`. Strings/comments are skipped. */
function findMatchingBrace(css: string, openIndex: number): number {
  let depth = 0
  let i = openIndex
  while (i < css.length) {
    const ch = css[i]
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end < 0 ? css.length : end + 2
      continue
    }
    if (ch === '"' || ch === "'") {
      i = skipString(css, i)
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return i
    }
    i++
  }
  return css.length
}

/** Return the index just past the closing quote of the string starting at `start`. */
function skipString(css: string, start: number): number {
  const quote = css[start]
  let i = start + 1
  while (i < css.length) {
    const ch = css[i]
    if (ch === '\\') { i += 2; continue }
    if (ch === quote) return i + 1
    i++
  }
  return css.length
}

/**
 * Remove CSS cascade layers for EdgeHTML:
 *  - `@layer a, b;` statements are dropped;
 *  - `@layer name { ... }` blocks are replaced by their contents (recursively,
 *    preserving source order);
 *  - `:host` is rewritten to `:root` so `:root, :host` selectors stay valid.
 */
export function flattenCascadeLayers(css: string): string {
  if (!css) return css
  const input = String(css)
  let out = ''
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (ch === '/' && input[i + 1] === '*') {
      const end = input.indexOf('*/', i + 2)
      const stop = end < 0 ? input.length : end + 2
      out += input.slice(i, stop)
      i = stop
      continue
    }
    if (ch === '"' || ch === "'") {
      const stop = skipString(input, i)
      out += input.slice(i, stop)
      i = stop
      continue
    }
    if (ch === '@' && /^@layer(?=[\s;{])/i.test(input.slice(i, i + 7))) {
      // Find the end of the prelude (either ';' statement or '{' block).
      let k = i + 6
      let paren = 0
      while (k < input.length) {
        const c = input[k]
        if (c === '/' && input[k + 1] === '*') {
          const end = input.indexOf('*/', k + 2)
          k = end < 0 ? input.length : end + 2
          continue
        }
        if (c === '"' || c === "'") { k = skipString(input, k); continue }
        if (c === '(') paren++
        else if (c === ')') paren--
        else if (paren <= 0 && (c === '{' || c === ';')) break
        k++
      }
      if (k >= input.length) break
      if (input[k] === ';') {
        // @layer a, b, c; -> drop the whole statement (keep trailing newline if any).
        i = k + 1
        continue
      }
      // Block: flatten its contents in place.
      const close = findMatchingBrace(input, k)
      out += flattenCascadeLayers(input.slice(k + 1, close))
      i = close + 1
      continue
    }
    out += ch
    i++
  }
  // `:host` is not understood by EdgeHTML; map it to `:root` (Tailwind emits
  // `:root, :host { ... }` for theme variables and `html, :host { ... }` in
  // preflight). Safe outside strings as well for this stylesheet.
  return out.replace(/:host\b/g, ':root')
}

/** Quick structural check used by tests: every '{' has a matching '}'. */
export function hasBalancedBraces(css: string): boolean {
  let depth = 0
  let i = 0
  while (i < css.length) {
    const ch = css[i]
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end < 0 ? css.length : end + 2
      continue
    }
    if (ch === '"' || ch === "'") { i = skipString(css, i); continue }
    if (ch === '{') depth++
    else if (ch === '}') { depth--; if (depth < 0) return false }
    i++
  }
  return depth === 0
}

/**
 * Vite plugin: flatten cascade layers in every emitted CSS asset so the same
 * bundle works in EdgeHTML WebViews (UWP) and modern browsers.
 */
export function edgeHtmlCss(): Plugin {
  return {
    name: 'zygote-edgehtml-css',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const fileName of Object.keys(bundle)) {
        if (!/\.css$/i.test(fileName)) continue
        const item: any = (bundle as any)[fileName]
        if (!item || item.type !== 'asset' || item.source == null) continue
        const original = typeof item.source === 'string' ? item.source : Buffer.from(item.source).toString('utf8')
        const flattened = flattenCascadeLayers(original)
        item.source = flattened
        if (process.env.ZYGOTE_CSS_DEBUG) {
          console.log('[edgehtml-css] flattened ' + fileName + ': ' + original.length + ' -> ' + flattened.length + ' chars, @layer left: ' + (flattened.match(/@layer/g) || []).length)
        }
      }
    },
  }
}
