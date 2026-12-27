const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const jsx = require('react/jsx-runtime')

function load(file, imports = {}) {
  const filename = path.join(root, 'src', file)
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, {
    exports,
    global: { state_event: { on() {}, off() {} } },
    require: name => {
      if (Object.hasOwn(imports, name)) return imports[name]
      throw new Error(`unexpected import: ${name}`)
    },
  }, { filename })
  return exports
}

const luminance = hex => {
  const channels = hex.match(/\w\w/g).map(value => parseInt(value, 16) / 255).map(value => {
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}
const contrast = (a, b) => {
  const first = luminance(a)
  const second = luminance(b)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

test('theme style defaults to translucent and survives settings updates', () => {
  const defaults = load('config/defaultSetting.ts').default
  assert.equal(defaults['theme.style'], 'translucent')
  const store = { setting: { ...defaults } }
  const { updateSetting } = load('config/setting.ts', {
    '@/config/constant': { MUSIC_TOGGLE_MODE: { listLoop: 'listLoop' }, isMusicToggleMode: () => true },
    '@/config/defaultSetting': defaults,
    '@/plugins/storage': { getData() {}, removeData() {}, saveData() {} },
    './migrateSetting': () => ({}),
    '@/store/setting/state': store,
    './migrate': { migrateMetaData() {}, migrateListData() {} },
    '@/utils/tools': { exitApp() {}, tipDialog() {} },
  })

  const result = updateSetting({ 'theme.style': 'md3e' })
  assert.equal(result.setting['theme.style'], 'md3e')
  assert.ok(result.updatedSettingKeys.includes('theme.style'))
  // 主题风格与动态封面开关相互独立：实验主题同样可以叠加流动封面。
  store.setting = updateSetting({ 'theme.style': 'miuix', 'theme.dynamicBg': true }).setting
  assert.equal(store.setting['theme.style'], 'miuix')
  assert.equal(store.setting['theme.dynamicBg'], true)
  assert.equal(updateSetting(store.setting, true).setting['theme.style'], 'miuix')
})

test('translucent, MD3E and MIUIx expose distinct readable palettes and shape tokens', () => {
  const theme = load('theme/index.ts')
  assert.deepEqual(Array.from(theme.THEME_STYLES), ['translucent', 'md3e', 'miuix'])
  assert.equal(theme.getThemePalette('translucent', false), theme.colors)
  assert.equal(theme.getThemePalette('translucent', true), theme.artworkColors)
  assert.equal(theme.getThemePalette('unknown', false), theme.colors)

  const translucent = theme.getThemePalette('translucent', false)
  assert.equal(translucent['r-card'], 0)
  assert.equal(translucent['r-control'], 0)
  assert.equal(translucent['r-popover'], 0)

  const md3e = theme.getThemePalette('md3e', false)
  const miuix = theme.getThemePalette('miuix', false)
  assert.notEqual(md3e['c-content-background'], miuix['c-content-background'])
  assert.notEqual(md3e['c-primary'], miuix['c-primary'])
  assert.equal(md3e['r-control'], 999, 'MD3E controls should be pill-shaped')
  assert.ok(md3e['r-card'] > miuix['r-card'] && miuix['r-card'] > 0)
  assert.ok(miuix['r-control'] > 0)
  assert.ok(miuix['r-popover'] > 0)

  for (const style of ['md3e', 'miuix']) {
    const plain = theme.getThemePalette(style, false)
    const artwork = theme.getThemePalette(style, true)
    for (const [name, value] of Object.entries(plain)) {
      if (name.startsWith('c-')) assert.equal(typeof value, 'string', `${style}.${name}`)
      else assert.equal(typeof value, 'number', `${style}.${name}`)
    }
    // 实验主题在普通模式下使用不透明表面，在动态封面开启时改用同色系半透明表面。
    assert.notEqual(plain['c-panel'], 'transparent')
    assert.notEqual(plain['c-surface'], 'transparent')
    assert.equal(artwork['c-content-background'], plain['c-content-background'])
    assert.notEqual(artwork['c-panel'], plain['c-panel'])
    assert.match(artwork['c-panel'], /^rgba\(/)
    assert.match(artwork['c-popover'], /^rgba\(/)
    // 主按钮文字与强调色底保持可读对比度（WCAG AA）。
    assert.ok(contrast(plain['c-primary'], plain['c-primary-foreground']) >= 4.5, `${style} primary contrast`)
    assert.ok(contrast(plain['c-font'], plain['c-surface']) >= 4.5, `${style} body contrast`)
    assert.ok(contrast(plain['c-font-label'], plain['c-panel']) >= 4.5, `${style} label contrast`)
    // 颜色变量交给 Uniwind，圆角数值不进入 CSS 变量。
    const variables = theme.cssVariables(plain)
    assert.equal(variables['--c-primary'], plain['c-primary'])
    assert.equal(variables['--r-card'], undefined)
    assert.equal(theme.getThemePageColor(style), plain['c-content-background'])
  }
  assert.equal(theme.getThemePageColor('translucent'), '#141414')
})

test('theme switcher renders the default 通透 / MD3E / MIUI options and updates the setting', () => {
  const theme = load('theme/index.ts')
  const updates = []
  let activeStyle = 'translucent'
  const { default: ThemeStyle } = load('screens/Home/Views/Setting/settings/Basic/ThemeStyle.tsx', {
    react: { memo: fn => fn },
    'react/jsx-runtime': jsx,
    'react-native': { View: 'View' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/text': { Text: 'Text' },
    '@/core/common': { updateSetting: patch => { updates.push(patch) } },
    '@/lang': { useI18n: () => key => key },
    '@/store/setting/hook': { useSettingValue: () => activeStyle },
    '@/theme': theme,
    '../../components/SubTitle': 'SubTitle',
  })

  const render = () => ThemeStyle()
  let tree = render()
  assert.equal(tree.type, 'SubTitle')
  assert.equal(tree.props.title, 'setting_basic_theme_style')
  const [tip, group] = tree.props.children
  assert.equal(tip.type, 'Text')
  assert.equal(tip.props.children, 'setting_basic_theme_style_tip')
  assert.equal(group.props.accessibilityRole, 'tablist')
  let buttons = Array.from(group.props.children)
  assert.equal(buttons.length, 3)
  assert.deepEqual(
    buttons.map(button => button.props.accessibilityLabel),
    ['setting_basic_theme_style_translucent', 'setting_basic_theme_style_md3e', 'setting_basic_theme_style_miuix'],
  )
  assert.deepEqual(buttons.map(button => button.props.variant), ['default', 'outline', 'outline'])
  assert.equal(buttons[0].props.accessibilityState.selected, true)
  buttons[1].props.onPress()
  buttons[2].props.onPress()
  assert.deepEqual(JSON.parse(JSON.stringify(updates)), [{ 'theme.style': 'md3e' }, { 'theme.style': 'miuix' }])

  activeStyle = 'miuix'
  tree = render()
  buttons = Array.from(tree.props.children[1].props.children)
  assert.deepEqual(buttons.map(button => button.props.variant), ['outline', 'outline', 'default'])
  assert.equal(buttons[2].props.accessibilityState.selected, true)

  const basic = fs.readFileSync(path.join(root, 'src/screens/Home/Views/Setting/settings/Basic/index.tsx'), 'utf8')
  assert.match(basic, /import ThemeStyle from '\.\/ThemeStyle'/)
  assert.match(basic, /<ThemeStyle \/>/)
})

test('theme switcher strings exist in every supported language', () => {
  const keys = [
    'setting_basic_theme_style',
    'setting_basic_theme_style_tip',
    'setting_basic_theme_style_translucent',
    'setting_basic_theme_style_md3e',
    'setting_basic_theme_style_miuix',
  ]
  for (const locale of ['zh-cn', 'zh-tw', 'en-us']) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, `src/lang/${locale}.json`), 'utf8'))
    for (const key of keys) assert.equal(typeof messages[key], 'string', `${locale}: ${key}`)
    assert.equal(messages['setting_basic_theme_style_md3e'], 'MD3E')
    assert.equal(messages['setting_basic_theme_style_miuix'], 'MIUI')
  }
  const zh = JSON.parse(fs.readFileSync(path.join(root, 'src/lang/zh-cn.json'), 'utf8'))
  assert.equal(zh['setting_basic_theme_style_translucent'], '通透')
})

test('cards and popovers consume the active theme radius tokens', () => {
  const theme = load('theme/index.ts')
  const miuix = theme.getThemePalette('miuix', false)
  const { Card } = load('components/ui/card.tsx', {
    'react/jsx-runtime': jsx,
    'react-native': { View: 'View' },
    '@/components/ui/text': { Text: 'Text', TextContext: { Provider: 'Provider' } },
    '@/components/ui/utils': { cn: (...values) => values.filter(Boolean).join(' ') },
    '@/store/theme/hook': { useTheme: () => miuix },
  })
  const card = Card({ children: 'content' }).props.children
  assert.equal(card.type, 'View')
  assert.equal(card.props.style[0].borderRadius, miuix['r-card'])
  const floating = Card({ floating: true, children: 'content' }).props.children
  assert.equal(floating.props.style[0].borderRadius, miuix['r-popover'])
})
