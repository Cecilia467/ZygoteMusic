const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadTs } = require('./flows-a-helpers.cjs')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

test('theme switching resolves to the default theme whenever it is disabled', () => {
  const { resolveThemeStyle, DEFAULT_THEME_STYLE } = loadTs('src/theme/switch.ts')
  assert.equal(DEFAULT_THEME_STYLE, 'translucent')
  for (const style of ['translucent', 'md3', 'md3e', 'miuix']) {
    assert.equal(resolveThemeStyle(style, true), style)
    assert.equal(resolveThemeStyle(style, false), 'translucent')
  }
})

test('theme switching is enabled by default and the Lab page is registered', () => {
  const defaults = read('src/config/defaultSetting.ts')
  const types = read('src/types/app_setting.d.ts')
  const constants = read('src/config/constant.ts')
  const main = read('src/screens/Home/Views/Setting/Main.tsx')
  assert.match(defaults, /'theme\.switch': true/)
  assert.match(types, /'theme\.switch': boolean/)
  assert.match(constants, /'setting_lab'/)
  assert.match(main, /import Lab from '\.\/settings\/Lab'/)
  assert.match(main, /setting_lab: Lab/)
})

test('Lab hosts the experimental switches and hides theme controls when theme switching is off', () => {
  const lab = read('src/screens/Home/Views/Setting/settings/Lab/index.tsx')
  assert.match(lab, /useSettingValue\('bili\.enable'\)/)
  assert.match(lab, /updateSetting\(\{ 'bili\.enable': enabled \}\)/)
  assert.match(lab, /useSettingValue\('theme\.switch'\)/)
  assert.match(lab, /updateSetting\(\{ 'theme\.switch': enabled \}\)/)
  assert.match(lab, /\{themeSwitching\s*\?\s*\(/)
  assert.match(lab, /<ThemeStyle \/>/)
  assert.match(lab, /<DynamicColor \/>/)

  const basic = read('src/screens/Home/Views/Setting/settings/Basic/index.tsx')
  assert.doesNotMatch(basic, /<ThemeStyle \/>/)
  assert.doesNotMatch(basic, /<DynamicColor \/>/)
  assert.match(basic, /resolveThemeStyle\(themeStyle, themeSwitching\)/)
})

test('all theme consumers fall back to the default style when theme switching is off', () => {
  const provider = read('src/store/Provider/ThemeProvider.tsx')
  assert.match(provider, /useSettingValue\('theme\.switch'\)/)
  assert.match(provider, /resolveThemeStyle\(style, themeSwitching\)/)
  assert.match(provider, /getThemePalette\(effectiveStyle/)
  assert.match(provider, /getPaperTheme\(effectiveStyle/)

  const navigation = read('src/navigation/navigation.ts')
  assert.match(navigation, /const themeSwitching = setting\['theme\.switch'\] \?\? true/)
  assert.match(navigation, /resolveThemeStyle\(setting\['theme\.style'\], themeSwitching\)/)
  const alert = read('src/utils/alert.ts')
  assert.match(alert, /resolveThemeStyle\(settingState\.setting\['theme\.style'\], settingState\.setting\['theme\.switch'\] \?\? true\)/)
  const dynamicColor = read('src/core/init/dynamicColor.ts')
  assert.match(dynamicColor, /resolveThemeStyle\(style, setting\['theme\.switch'\] \?\? true\)/)
  assert.match(dynamicColor, /keys\.includes\('theme\.switch'\)/)
  const artwork = read('src/core/init/common.ts')
  assert.match(artwork, /resolveThemeStyle\(settingState\.setting\['theme\.style'\], settingState\.setting\['theme\.switch'\] \?\? true\)/)
  assert.match(artwork, /keys\.includes\('theme\.switch'\)/)
  const background = read('src/components/DynamicBackground.tsx')
  assert.match(background, /useSettingValue\('theme\.switch'\)/)
  assert.match(background, /resolveThemeStyle\(themeStyle, themeSwitching\)/)
})

test('Lab and theme-switch labels exist in every supported language', () => {
  const labels = {
    'src/lang/zh-cn.json': ['实验室', '主题切换'],
    'src/lang/zh-tw.json': ['實驗室', '主題切換'],
    'src/lang/en-us.json': ['Lab', 'Theme switching'],
  }
  for (const [file, [labLabel, switchLabel]] of Object.entries(labels)) {
    const source = read(file)
    assert.match(source, new RegExp(`"setting_lab": "${labLabel}"`))
    assert.match(source, new RegExp(`"setting_lab_theme_switch": "${switchLabel}"`))
    assert.match(source, /"setting_lab_theme_switch_tip": "[^"]+"/)
  }
})
