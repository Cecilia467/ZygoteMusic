const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const jsx = require('react/jsx-runtime')
const paperTheme = require('./fixtures/paper-theme.cjs')

function load(file, imports = {}) {
  const cache = new Map()
  const loadFile = current => {
    if (cache.has(current)) return cache.get(current).exports
    const filename = path.join(root, 'src', current)
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText
    const module = { exports: {} }
    cache.set(current, module)
    const resolveRelative = name => {
      const base = path.posix.join(path.posix.dirname(current), name)
      for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`, `${base}/index.tsx`]) {
        if (fs.existsSync(path.join(root, 'src', candidate))) return loadFile(candidate)
      }
      return null
    }
    vm.runInNewContext(code, {
      exports: module.exports,
      module,
      global: { state_event: { on() {}, off() {} } },
      require: name => {
        if (Object.hasOwn(imports, name)) return imports[name]
        if (name === 'react-native-paper') return paperTheme
        if (name.startsWith('@/')) return undefined
        if (name.startsWith('.')) {
          const relative = resolveRelative(name)
          if (relative) return relative
        }
        return require(name)
      },
    }, { filename })
    return module.exports
  }
  return loadFile(file)
}

const parseColor = value => {
  const hex = value.match(/^#([0-9a-f]{6})$/i)
  if (hex) {
    return [
      parseInt(hex[1].slice(0, 2), 16),
      parseInt(hex[1].slice(2, 4), 16),
      parseInt(hex[1].slice(4, 6), 16),
      1,
    ]
  }
  const rgba = value.match(/^rgba?\(([^)]+)\)$/i)
  if (!rgba) throw new Error(`unsupported colour: ${value}`)
  const [red, green, blue, alpha = 1] = rgba[1].split(',').map(Number)
  return [red, green, blue, alpha]
}
const luminance = rgb => {
  const channels = rgb.slice(0, 3).map(value => value / 255).map(value => {
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}
const contrast = (a, b) => {
  const background = parseColor(b)
  const foreground = parseColor(a)
  const alpha = foreground[3]
  // 透明前景（如 MIUIx 的 rgba 文本）先叠到实色背景上再计算对比度。
  const blended = [
    foreground[0] * alpha + background[0] * (1 - alpha),
    foreground[1] * alpha + background[1] * (1 - alpha),
    foreground[2] * alpha + background[2] * (1 - alpha),
  ]
  const first = luminance(blended)
  const second = luminance(background)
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

test('default, Paper MD3, MD3E and MIUIx expose distinct readable palettes and shape tokens', () => {
  const theme = load('theme/index.ts')
  assert.deepEqual(Array.from(theme.THEME_STYLES), ['translucent', 'md3', 'md3e', 'miuix'])
  assert.equal(theme.getThemePalette('translucent', false), theme.colors)
  assert.equal(theme.getThemePalette('translucent', true), theme.artworkColors)
  assert.equal(theme.getThemePalette('unknown', false), theme.colors)

  const translucent = theme.getThemePalette('translucent', false)
  assert.equal(translucent['r-card'], 0)
  assert.equal(translucent['r-control'], 0)
  assert.equal(translucent['r-input'], 0)
  assert.equal(translucent['r-popover'], 0)

  const paperSource = load('theme/paper.ts')
  const paperColors = paperSource.MD3DarkTheme.colors
  const md3 = theme.getThemePalette('md3', false)
  const md3e = theme.getThemePalette('md3e', false)
  const miuix = theme.getThemePalette('miuix', false)
  const md3eSource = load('theme/md3e.ts')
  // MD3 的颜色、elevation 与圆角倍率都来自 react-native-paper 的 MD3DarkTheme。
  assert.equal(md3['c-primary'], paperColors.primary)
  assert.equal(md3['c-primary-foreground'], paperColors.onPrimary)
  assert.equal(md3['c-content-background'], paperColors.background)
  assert.equal(md3['c-font'], paperColors.onSurface)
  assert.equal(md3['c-panel'], paperColors.elevation.level1)
  assert.equal(md3['c-surface'], paperColors.elevation.level2)
  assert.equal(md3['c-popover'], paperColors.elevation.level3)
  assert.equal(md3['r-card'], paperSource.PAPER_SHAPE.card)
  assert.equal(md3['r-control'], paperSource.PAPER_SHAPE.control)
  assert.equal(md3['r-input'], paperSource.PAPER_SHAPE.input)
  assert.equal(md3['r-popover'], paperSource.PAPER_SHAPE.popover)
  assert.equal(md3['r-card'], 12)
  assert.equal(md3['r-control'], 20)
  assert.equal(md3['r-input'], 4)
  assert.equal(md3['r-popover'], 28)
  assert.equal(md3eSource.MD3E_SEED, '#6750A4')
  assert.equal(md3e['c-primary'], md3eSource.MD3E_ROLES.primary)
  assert.equal(md3e['c-font'], md3eSource.MD3E_ROLES.onSurface)
  assert.equal(md3e['c-content-background'], md3eSource.MD3E_ROLES.background)
  assert.equal(md3e['r-control'], md3eSource.MD3E_SHAPE.control)
  // MIUIx 直接使用 react-native-hyper-ui 移植自 Miuix 的令牌。
  assert.equal(miuix['c-primary'], '#277AF7')
  assert.equal(miuix['c-content-background'], '#000000')
  assert.equal(miuix['r-card'], 16)
  assert.equal(miuix['r-control'], 16)
  assert.equal(miuix['r-popover'], 28)
  assert.equal(miuix['r-dialog'], 32)
  assert.equal(miuix['r-menu'], 16)
  assert.notEqual(md3e['c-content-background'], miuix['c-content-background'])
  assert.notEqual(md3e['c-primary'], miuix['c-primary'])
  assert.notEqual(md3['c-primary'], md3e['c-primary'])
  assert.notEqual(md3['c-primary'], miuix['c-primary'])
  assert.equal(md3e['r-control'], 9999, 'MD3E controls should be pill-shaped')
  assert.equal(md3e['r-card'], 12)
  assert.equal(md3e['r-menu'], 4)
  assert.equal(md3e['r-dialog'], 28)
  assert.equal(md3e['r-popover'], 28)
  assert.equal(md3['r-card'], 12)
  assert.equal(md3['r-menu'], 4)
  assert.equal(md3['r-dialog'], 28)
  assert.equal(md3['r-artwork'], 8)
  assert.equal(miuix['r-artwork'], 16)
  assert.equal(miuix['r-checkbox'], 9999)
  assert.equal(md3e['r-checkbox'], 2)
  assert.ok(miuix['r-control'] > 0)
  assert.ok(miuix['r-popover'] > 0)

  for (const style of ['md3', 'md3e', 'miuix']) {
    const plain = theme.getThemePalette(style, false)
    const artwork = theme.getThemePalette(style, true)
    for (const [name, value] of Object.entries(plain)) {
      if (name.startsWith('c-')) assert.equal(typeof value, 'string', `${style}.${name}`)
      else if (name.startsWith('f-') || name.startsWith('a-')) assert.equal(typeof value, 'string', `${style}.${name}`)
      else assert.equal(typeof value, 'number', `${style}.${name}`)
    }
    // 动态封面只属于默认主题：实验主题即使 artwork=true 也必须返回普通调色板。
    assert.notEqual(plain['c-panel'], 'transparent')
    assert.notEqual(plain['c-surface'], 'transparent')
    assert.equal(artwork, plain)
    // MD3 / MD3E 满足 WCAG AA；MIUIx 保留上游白字 + HyperOS 蓝的原始配对（约 4.0:1）。
    assert.ok(contrast(plain['c-primary'], plain['c-primary-foreground']) >= (style === 'miuix' ? 3.0 : 4.5), `${style} primary contrast`)
    assert.ok(contrast(plain['c-font'], plain['c-surface']) >= 4.5, `${style} body contrast`)
    assert.ok(contrast(plain['c-font-label'], plain['c-panel']) >= 4.5, `${style} label contrast`)
    // 颜色变量交给 Uniwind，圆角数值不进入 CSS 变量。
    const variables = theme.cssVariables(plain)
    assert.equal(variables['--c-primary'], plain['c-primary'])
    assert.equal(variables['--r-card'], undefined)
    assert.equal(variables['--f-body'], undefined)
    assert.equal(theme.getThemePageColor(style), plain['c-content-background'])
  }
  assert.equal(theme.getThemePageColor('translucent'), '#141414')
  assert.equal(theme.getThemePageColor('md3'), paperColors.background)
  assert.equal(theme.getThemePageColor('md3e'), md3eSource.MD3E_ROLES.background)
  assert.equal(theme.getThemePageColor('miuix'), '#000000')
})

test('third-party theme sources and licenses stay recorded', () => {
  const notice = fs.readFileSync(path.join(root, 'NOTICE'), 'utf8')
  assert.match(notice, /material-color-utilities/)
  assert.match(notice, /react-native-hyper-ui/)
  assert.match(notice, /compose-miuix-ui\/miuix/)
  assert.match(notice, /react-native-paper/)
  const vendor = path.join(root, 'src/theme/vendor/miuix')
  assert.match(fs.readFileSync(path.join(vendor, 'LICENSE'), 'utf8'), /MIT License/)
  assert.match(fs.readFileSync(path.join(vendor, 'NOTICE.md'), 'utf8'), /HyperOS/)
  assert.match(fs.readFileSync(path.join(vendor, 'SOURCE.md'), 'utf8'), /c4748146a4c32251b34d16564147165eab2e0a10/)
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.match(pkg.dependencies['@material/material-color-utilities'], /^\^?0\.3\.0$/)
  assert.match(pkg.dependencies['react-native-paper'], /^\^?5\.15\.5$/)
  assert.match(pkg.dependencies['react-native-safe-area-context'], /^\^?5\.11\.1$/)
})

test('component tokens follow Paper MD3, MD3E and MIUIx component specs', () => {
  const theme = load('theme/index.ts')
  const paperSource = load('theme/paper.ts')
  const paper = paperSource.MD3DarkTheme.colors
  const md3Source = load('theme/md3e.ts')
  const md3e = theme.getThemePalette('md3e', false)
  const md3 = theme.getThemePalette('md3', false)
  const miuix = theme.getThemePalette('miuix', false)

  // Paper MD3: elevated card/menu/dialog use Paper elevation levels; buttons use Paper modes.
  assert.equal(md3['c-card'], paper.elevation.level1)
  assert.equal(md3['c-menu'], paper.elevation.level2)
  assert.equal(md3['c-dialog'], paper.elevation.level3)
  assert.equal(md3['c-button-filled-bg'], paper.primary)
  assert.equal(md3['c-button-tonal-bg'], paper.secondaryContainer)
  assert.equal(md3['c-button-outlined-bg'], 'transparent')
  assert.equal(md3['c-button-outlined-fg'], paper.primary)
  assert.equal(md3['c-button-text-fg'], paper.primary)
  assert.equal(md3['b-card-border'], 0)
  assert.equal(md3['e-card'], 1)
  assert.equal(md3['r-menu'], 4)
  assert.equal(md3['r-dialog'], 28)
  assert.equal(md3['s-dialog-title'], 24)
  assert.equal(md3['s-nav'], 80)
  assert.equal(md3['h-header'], 64)

  // MD3E: SchemeExpressive surfaces + Expressive shape scale (card 12, menu 4, dialog 28, button full).
  const roles = md3Source.MD3E_ROLES
  assert.equal(md3e['c-card'], roles.surfaceContainerLow)
  assert.equal(md3e['c-menu'], roles.surfaceContainer)
  assert.equal(md3e['c-dialog'], roles.surfaceContainerHigh)
  assert.equal(md3e['c-sheet'], roles.surfaceContainerLow)
  assert.equal(md3e['c-selected'], roles.secondaryContainer)
  assert.equal(md3e['c-button-tonal-bg'], roles.secondaryContainer)
  assert.equal(md3e['c-button-tonal-fg'], roles.onSecondaryContainer)
  assert.equal(md3e['c-play-bg'], roles.primaryContainer)
  assert.equal(md3e['r-card'], 12)
  assert.equal(md3e['r-control'], 9999)
  assert.equal(md3e['r-menu'], 4)
  assert.equal(md3e['r-dialog'], 28)
  assert.equal(md3e['r-checkbox'], 2)
  assert.equal(md3e['s-dialog-title'], 24)
  assert.equal(md3e['s-nav'], 80)
  assert.equal(md3e['h-header'], 64)
  assert.equal(md3e['b-row-divider'], 0)
  assert.equal(md3e['c-overlay'], 'rgba(0, 0, 0, 0.32)')

  // MIUIx: HyperOS solid surfaces, dialog 32, menu 16, sheet 28, circle checkbox, 28dp slider track.
  assert.equal(miuix['c-card'], '#242424')
  assert.equal(miuix['c-menu'], '#242424')
  assert.equal(miuix['c-dialog'], '#242424')
  assert.equal(miuix['c-button-filled-bg'], '#277AF7')
  assert.equal(miuix['c-button-tonal-bg'], '#434343')
  assert.equal(miuix['c-button-outlined-bg'], '#434343')
  assert.equal(miuix['c-input-bg'], '#434343')
  assert.equal(miuix['c-checkbox-bg'], '#505050')
  assert.equal(miuix['c-checkbox-checked-bg'], '#277AF7')
  assert.equal(miuix['c-slider-active'], '#277AF7')
  assert.equal(miuix['c-slider-thumb'], '#FFFFFF')
  assert.equal(miuix['c-slider-inactive'], 'rgba(255,255,255,0.15)')
  assert.equal(miuix['r-dialog'], 32)
  assert.equal(miuix['r-menu'], 16)
  assert.equal(miuix['r-sheet'], 28)
  assert.equal(miuix['r-checkbox'], 9999)
  assert.equal(miuix['s-button'], 17)
  assert.equal(miuix['w-button'], 400)
  assert.equal(miuix['s-dialog-title'], 18)
  assert.equal(miuix['s-nav'], 64)
  assert.equal(miuix['s-nav-label'], 0)
  assert.equal(miuix['c-nav-selected-bg'], 'transparent')
  assert.equal(miuix['c-nav-border'], '#393939')
  assert.equal(miuix['b-nav-border'], 1)
  assert.equal(miuix['h-header'], 52)
  assert.equal(miuix['s-input'], 52)
  assert.equal(miuix['s-slider-track'], 28)
  assert.equal(miuix['s-slider-thumb-w'], 20)
  assert.equal(miuix['e-menu'], 8)
})

test('theme switcher renders the default 默认 / MD3 / MD3E / MIUI options and updates the setting', () => {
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
    '@/store/common/hook': { useThemeSeed: () => null },
    '@/store/setting/hook': {
      useSettingValue: key => key === 'theme.style' ? activeStyle : key === 'theme.dynamicColor' ? false : 'cover',
    },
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
  assert.equal(buttons.length, 4)
  assert.deepEqual(
    buttons.map(button => button.props.accessibilityLabel),
    [
      'setting_basic_theme_style_default',
      'setting_basic_theme_style_md3',
      'setting_basic_theme_style_md3e',
      'setting_basic_theme_style_miuix',
    ],
  )
  assert.deepEqual(buttons.map(button => button.props.variant), ['default', 'outline', 'outline', 'outline'])
  assert.equal(buttons[0].props.accessibilityState.selected, true)
  buttons[1].props.onPress()
  buttons[2].props.onPress()
  buttons[3].props.onPress()
  assert.deepEqual(JSON.parse(JSON.stringify(updates)), [
    { 'theme.style': 'md3', 'theme.dynamicBg': false },
    { 'theme.style': 'md3e', 'theme.dynamicBg': false },
    { 'theme.style': 'miuix', 'theme.dynamicBg': false },
  ])

  activeStyle = 'md3'
  tree = render()
  buttons = Array.from(tree.props.children[1].props.children)
  assert.deepEqual(buttons.map(button => button.props.variant), ['outline', 'default', 'outline', 'outline'])
  assert.equal(buttons[1].props.accessibilityState.selected, true)

  activeStyle = 'miuix'
  tree = render()
  buttons = Array.from(tree.props.children[1].props.children)
  assert.deepEqual(buttons.map(button => button.props.variant), ['outline', 'outline', 'outline', 'default'])
  assert.equal(buttons[3].props.accessibilityState.selected, true)

  const lab = fs.readFileSync(path.join(root, 'src/screens/Home/Views/Setting/settings/Lab/index.tsx'), 'utf8')
  assert.match(lab, /import ThemeStyle from '\.\.\/Basic\/ThemeStyle'/)
  assert.match(lab, /<ThemeStyle \/>/)
})

test('theme switcher strings exist in every supported language', () => {
  const keys = [
    'setting_basic_theme_style',
    'setting_basic_theme_style_tip',
    'setting_basic_theme_style_default',
    'setting_basic_theme_style_md3',
    'setting_basic_theme_style_md3e',
    'setting_basic_theme_style_miuix',
  ]
  for (const locale of ['zh-cn', 'zh-tw', 'en-us']) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, `src/lang/${locale}.json`), 'utf8'))
    for (const key of keys) assert.equal(typeof messages[key], 'string', `${locale}: ${key}`)
    assert.equal(messages['setting_basic_theme_style_md3'], 'MD3')
    assert.equal(messages['setting_basic_theme_style_md3e'], 'MD3E')
    assert.equal(messages['setting_basic_theme_style_miuix'], 'MIUI')
    assert.equal(messages['setting_basic_theme_style_translucent'], undefined, '通透 label was renamed')
  }
  const zh = JSON.parse(fs.readFileSync(path.join(root, 'src/lang/zh-cn.json'), 'utf8'))
  assert.equal(zh['setting_basic_theme_style_default'], '默认')
  const en = JSON.parse(fs.readFileSync(path.join(root, 'src/lang/en-us.json'), 'utf8'))
  assert.equal(en['setting_basic_theme_style_default'], 'Default')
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
  assert.equal(floating.props.style[0].borderRadius, miuix['r-dialog'])
  const menu = Card({ floating: true, variant: 'menu', children: 'content' }).props.children
  assert.equal(menu.props.style[0].borderRadius, miuix['r-menu'])
  const sheet = Card({ floating: true, variant: 'sheet', children: 'content' }).props.children
  assert.equal(sheet.props.style[0].borderRadius, miuix['r-sheet'])
})
