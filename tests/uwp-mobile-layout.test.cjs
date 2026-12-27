const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8')

test('Windows 10 Mobile always uses the compact layout and native window size', () => {
  const wide = read('src/utils/hooks/useWideLayout.ts')
  assert.match(wide, /isUwpMobileHost\(\)/)
  assert.match(wide, /if \(isUwpMobileHost\(\)\) return false/)
  assert.match(wide, /isWideLayout\(windowSize\.width, windowSize\.height\)/)

  const sizeView = read('src/components/SizeView.tsx')
  assert.match(sizeView, /isUwpMobileHost\(\)/)
  assert.match(sizeView, /if \(isUwpMobileHost\(\)\) return/)

  const sizeTools = read('src/utils/windowSizeTools.ts')
  assert.match(sizeTools, /bridge\.window\.getInfo|getWindowSize as getWindowSizeRaw/)
  assert.match(sizeTools, /screen-size-changed/)
  assert.match(sizeTools, /Dimensions\.get\('window'\)\.scale \|\| 1/)
})

test('UWP window size uses native bounds and ignores misleading DOM resize on mobile', () => {
  const utils = read('windows/web/shims/native/utils-module.ts')
  assert.match(utils, /bridge\.window\.getInfo\(\)/)
  assert.match(utils, /return \{ width: Math\.round\(width \* dpr\), height: Math\.round\(height \* dpr\) \}/)
  assert.match(utils, /if \(isUwpMobileHost\(\)\) return/)
  assert.match(utils, /window\.resized/)
})

test('EdgeHTML legacy mode is forced on UWP Mobile and gap fallback does not depend only on @supports', () => {
  const legacy = read('windows/web/legacy/polyfills-legacy.ts')
  assert.match(legacy, /const UWP_MOBILE_HOST = /)
  assert.match(legacy, /UWP_MOBILE_HOST/)
  assert.match(legacy, /classList\.add\('zygote-edgehtml'\)/)
  assert.match(legacy, /__ZYGOTE_LEGACY_MODE__/)

  const sheet = read('windows/web/legacy/createOrderedCSSStyleSheet.ts')
  assert.match(sheet, /__ZYGOTE_LEGACY_MODE__/)
  assert.match(sheet, /__ZYGOTE_UWP__\.isMobile/)

  const css = read('windows/web/legacy/edgehtml-css.mjs')
  assert.match(css, /html\.zygote-edgehtml/)
  assert.match(css, /fallbackRules\.map\(rule => 'html\.zygote-edgehtml ' \+ rule\)/)
})
