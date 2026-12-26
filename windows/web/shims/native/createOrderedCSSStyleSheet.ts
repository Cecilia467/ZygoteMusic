// EdgeHTML-safe replacement for uniwind's web `createOrderedCSSStyleSheet`.
//
// react-native-web injects its atomic style rules into a <style> element
// through createOrderedCSSStyleSheet. uniwind's wrapper wraps those rules in a
// CSS cascade layer (`@layer rnw`) so that Tailwind utilities (in
// `@layer utilities`) win over RNW's base rules. That requires:
//   - CSSLayerBlockRule / @layer support (Chrome 99+, Edge 99+); and
//   - CSSStyleSheet.insertRule("@layer rnw {}", 0) returning a layer rule with
//     its own insertRule/cssRules.
// EdgeHTML 15/18 (UWP WebView on Windows 10 / Windows 10 Mobile 1703) has
// neither: `sheet.cssRules[0]` is an unknown rule without insertRule/cssRules,
// so uniwind's wrapper throws during the first style insertion.
//
// This module keeps uniwind's layered behaviour in modern browsers (dev +
// Playwright smoke) and falls back to RNW's plain ordered style sheet on
// EdgeHTML. The static stylesheet is flattened separately by edgehtml-css.ts,
// so in EdgeHTML the RNW rules are injected into the first <style> in <head>
// (before the bundled style.css link) and Tailwind utilities still win by
// source order.
//
// Wired in windows/web/vite.config.ts: rnwOrderedStyleSheetPatch resolves
// RNW's `./createOrderedCSSStyleSheet.js` import to this file.

import originalCreateOrderedCSSStyleSheet from 'react-native-web/dist/exports/StyleSheet/dom/createOrderedCSSStyleSheet.js'

function hasCascadeLayers(): boolean {
  return typeof (globalThis as any).CSSLayerBlockRule !== 'undefined'
}

export default function createOrderedCSSStyleSheet(sheet: any): any {
  if (!hasCascadeLayers()) {
    // EdgeHTML: no cascade layers, no layer rule object; use RNW's original.
    return originalCreateOrderedCSSStyleSheet(sheet)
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
      if (groupValue <= 1) {
        originalLayered.insert(cssText, groupValue)
        return
      }
      original.insert(cssText, groupValue)
    },
  }
}
