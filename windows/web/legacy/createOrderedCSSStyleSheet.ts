// EdgeHTML-safe replacement for uniwind's web `createOrderedCSSStyleSheet`.
//
// react-native-web injects its atomic style rules into a <style> element
// through createOrderedCSSStyleSheet. uniwind's wrapper wraps those rules in a
// CSS cascade layer (`@layer rnw`) so that Tailwind utilities (in
// `@layer utilities`) win over RNW's base rules. That requires CSS cascade
// layers + CSSStyleSheet.insertRule("@layer rnw {}", 0) returning a layer rule
// with its own insertRule/cssRules — EdgeHTML 15/18 has neither.
//
// This module is a copy of native's shims/native/createOrderedCSSStyleSheet.ts
// with one addition for the legacy (EdgeHTML) branch:
//
//   RNW's atomic `gap` / `row-gap` / `column-gap` rules (generated from RN
//   `style={{ gap: 8 }}` props, e.g. the licence-dialog footer buttons) are
//   IGNORED by EdgeHTML (no flex gap). When the legacy branch sees such an
//   atomic rule it records `{ gap | row | col: value }` in
//   `window.__ZYGOTE_RNW_GAPS__[<class>]`. polyfills-legacy.ts reads that map,
//   tags the element (`zygote-rnw-gap-row` / `-col`, by computed
//   flex-direction) and sets `--zygote-parent-gap` on its children; the legacy
//   stylesheet's `@supports not (color-mix)` block turns those into child
//   margins (EdgeHTML ignores the gap declaration and takes that branch).
//   The declaration is kept in the rule (harmless in EdgeHTML; lets Chromium's
//   forced-legacy mode show the native gap for parity comparison) and is only
//   stripped when `window.__ZYGOTE_EDGE_SIM__ === true` (edge-sim test mode),
//   where the gate is unwrapped so Chromium must compute the same margin
//   fallback as EdgeHTML instead of doubling gap + margins.
//
// Modern browsers (CSSLayerBlockRule available) keep uniwind's layered
// behaviour unchanged — `__ZYGOTE_RNW_GAPS__` is not populated there and the
// legacy stylesheet's RNW-gap rules never match (no `.zygote-rnw-gap-*` tags).
//
// Wired in windows/web/vite.config.ts: rnwOrderedStyleSheetPatch resolves
// RNW's `./createOrderedCSSStyleSheet.js` import to this file.

import originalCreateOrderedCSSStyleSheet from 'react-native-web/dist/exports/StyleSheet/dom/createOrderedCSSStyleSheet.js'

function hasCascadeLayers(): boolean {
  const g = globalThis as any
  if (g.__ZYGOTE_LEGACY_MODE__ === true) return false
  if (g.__ZYGOTE_UWP__ && g.__ZYGOTE_UWP__.isMobile) return false
  return typeof g.CSSLayerBlockRule !== 'undefined'
}

interface RnwGapInfo {
  gap?: string
  row?: string
  col?: string
}

const GAP_DECL = /(^|[{;])\s*(gap|row-gap|column-gap)\s*:\s*([^;}]+);?/g

/**
 * EdgeHTML branch: RNW's plain unlayered ordered sheet (all in the first
 * <style> in <head>, before the bundled stylesheet link) + gap-atom interception.
 */
function createLegacyOrderedSheet(sheet: any): any {
  const gapMap: Record<string, RnwGapInfo> = {}
  ;(globalThis as any).__ZYGOTE_RNW_GAPS__ = gapMap
  const original = originalCreateOrderedCSSStyleSheet(sheet)
  return {
    getTextContent: () => original.getTextContent(),
    insert(cssText: string, groupValue: number) {
      // EdgeHTML 15/18 does not understand the CSS logical values `start` / `end`
      // for text-align. react-native-web's Text base style sets `text-align: start`,
      // so the declaration is dropped and the text inherits `center` from any
      // centred parent (selector labels, player-bar placeholders, list captions…).
      // Rewrite them to the physical LTR equivalents; the app is LTR-only here.
      if (typeof cssText === 'string' && /text-align\s*:\s*(?:start|end)\b/i.test(cssText)) {
        cssText = cssText
          .replace(/text-align\s*:\s*start\b/gi, 'text-align:left')
          .replace(/text-align\s*:\s*end\b/gi, 'text-align:right')
      }
      if (groupValue > 1 && typeof cssText === 'string' && /(?:^|[{;])\s*(?:gap|row-gap|column-gap)\s*:/.test(cssText)) {
        const selector = /^\.([A-Za-z0-9_-]+)\s*\{/.exec(cssText)
        if (selector) {
          const info: RnwGapInfo = {}
          GAP_DECL.lastIndex = 0
          let m: RegExpExecArray | null
          while ((m = GAP_DECL.exec(cssText))) {
            const prop = m[2]
            const value = m[3].trim()
            if (prop === 'gap') info.gap = value
            else if (prop === 'row-gap') info.row = value
            else if (prop === 'column-gap') info.col = value
          }
          if (info.gap || info.row || info.col) {
            gapMap[selector[1]] = info
            // EdgeHTML ignores the gap declaration anyway (kept as-is: harmless
            // there, and lets Chromium's forced-legacy mode still show the
            // native gap so it can be compared with the modern path). Only the
            // edge-sim test mode (window.__ZYGOTE_EDGE_SIM__ = true, where the
            // gap fallback @supports gate is unwrapped) needs the declaration
            // removed so Chromium computes the same margin fallback as
            // EdgeHTML instead of doubling gap + margins.
            if ((globalThis as any).__ZYGOTE_EDGE_SIM__ === true) {
              const stripped = cssText.replace(GAP_DECL, '$1').replace(/\{\s*\}/, '{}')
              const body = /\{([^}]*)\}/.exec(stripped)
              if (body && body[1].trim() === '') return
              cssText = stripped
            }
          }
        }
      }
      original.insert(cssText, groupValue)
    },
  }
}

export default function createOrderedCSSStyleSheet(sheet: any): any {
  if (!hasCascadeLayers()) {
    // EdgeHTML: no cascade layers, no layer rule object; use RNW's original
    // ordered sheet, plus flex-gap atom interception.
    return createLegacyOrderedSheet(sheet)
  }
  let layerRule: any = null
  let fakeSheet: any = null
  if (sheet !== null) {
    if (typeof (globalThis as any).CSSLayerBlockRule !== 'undefined' && sheet.cssRules[0] instanceof (globalThis as any).CSSLayerBlockRule) {
      layerRule = sheet.cssRules[0]
    } else {
      const layerIndex = sheet.insertRule('@layer rnw {}', 0)
      layerRule = sheet.cssRules[layerIndex]
    }
    fakeSheet = {
      // Increment index by 1 to skip the layer rule
      insertRule: (text: string, index?: number) => sheet.insertRule(text, index === undefined ? 1 : index + 1),
      get cssRules() {
        return Array.from(sheet.cssRules).slice(1)
      },
    }
  }
  const originalLayered = originalCreateOrderedCSSStyleSheet(layerRule)
  const original = originalCreateOrderedCSSStyleSheet(fakeSheet)
  return {
    getTextContent: () => {
      return `@layer rnw { ${originalLayered.getTextContent()} }\n${original.getTextContent()}`
    },
    insert: (cssText: string, groupValue: number) => {
      // Groups 0 and 1 are RNW's reset/base rules: put them in the low-priority
      // `rnw` layer so Tailwind utilities can override them. Everything else
      // (component styles, inline `style` props) stays unlayered / wins.
      if (groupValue <= 1) {
        originalLayered.insert(cssText, groupValue)
        return
      }
      original.insert(cssText, groupValue)
    },
  }
}
