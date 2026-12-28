const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const paperTheme = require('./fixtures/paper-theme.cjs')

function load(file, imports, events) {
  const cache = new Map()
  const loadFile = current => {
    if (cache.has(current)) return cache.get(current).exports
    const filename = path.join(__dirname, '../src', current)
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: current,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
    }).outputText
    const module = { exports: {} }
    cache.set(current, module)
    const resolveRelative = name => {
      const base = path.posix.join(path.posix.dirname(current), name)
      for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`, `${base}/index.tsx`]) {
        if (fs.existsSync(path.join(__dirname, '../src', candidate))) return loadFile(candidate)
      }
      return null
    }
    vm.runInNewContext(code, {
      exports: module.exports,
      module,
      global: { state_event: events },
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

test('dynamic background defaults off, survives settings updates and follows the current artwork only', async() => {
  const events = new EventEmitter()
  const common = { bgPic: null }
  const player = { musicInfo: { id: 'one', pic: '/one.jpg' } }
  const defaults = load('config/defaultSetting.ts', {}).default
  const store = { setting: defaults }
  const changes = []
  const imports = {
    '@/config/defaultSetting': defaults,
    '@/config/constant': { isMusicToggleMode: () => true },
    '@/store/setting/state': store,
    '@/store/player/state': player,
    '@/store/common/state': common,
    '@/core/common': { setBgPic(pic) { common.bgPic = pic; changes.push(pic) } },
    '@/theme/switch': { resolveThemeStyle: (style, enabled) => enabled ? style : 'translucent' },
  }
  const { updateSetting } = load('config/setting.ts', imports)
  const update = patch => {
    const result = updateSetting(patch)
    store.setting = result.setting
    events.emit('configUpdated', result.updatedSettingKeys)
  }
  await load('core/init/common.ts', imports, events).default(store.setting)
  assert.equal(common.bgPic, null)
  update({ 'theme.dynamicBg': true })
  update({ 'player.volume': 0.5 })
  assert.equal(updateSetting(store.setting, true).setting['theme.dynamicBg'], true)
  assert.equal(common.bgPic, '/one.jpg')
  // 动态封面只允许默认主题；切到实验主题立即撤下，切回默认恢复当前封面。
  update({ 'theme.style': 'md3' })
  assert.equal(common.bgPic, null)
  update({ 'theme.style': 'translucent' })
  assert.equal(common.bgPic, '/one.jpg')
  for (const pic of [null, '   ', 'https://example.org/two.jpg', 'https://example.org/two.jpg']) {
    player.musicInfo = { id: 'two', pic }
    events.emit('playerMusicInfoChanged', player.musicInfo)
  }
  update({ 'theme.dynamicBg': false })
  assert.deepEqual(changes, ['/one.jpg', null, '/one.jpg', null, 'https://example.org/two.jpg', null])
})

test('artwork removes control fills, keeps outline-only panels and dims the artwork behind them', () => {
  const { colors, artworkColors, cssVariables } = load('theme/index.ts', {})
  const css = fs.readFileSync(path.join(__dirname, '../global.css'), 'utf8')
  const roles = new Map(Array.from(css.matchAll(/--color-([\w-]+): var\((--[\w-]+)\)/g), match => [match[1], match[2]]))
  for (const palette of [colors, artworkColors]) {
    const vars = cssVariables(palette)
    for (const [role, name] of roles) assert.ok(vars[name], `missing token for ${role}`)
    const color = role => vars[roles.get(role)]
    assert.equal(color('background'), colors['c-content-background'])
    assert.notEqual(color('background'), 'transparent')
    assert.notEqual(color('primary-foreground'), color('primary'))
    if (palette === colors) {
      assert.notEqual(color('card'), 'transparent')
      assert.equal(color('primary-foreground'), color('background'))
      continue
    }
    // Translucent mode: no fills on panels/cards/inputs/buttons — only outline
    // lines; the blurred artwork is dimmed by the wallpaper shade / overlay scrim.
    // Floating popovers keep a near-opaque backing so menus/dialogs stay readable.
    assert.match(color('popover'), /^rgba\(20, 20, 20, 0\.9\d\)$/)
    for (const role of ['panel', 'card', 'primary', 'secondary', 'input', 'muted', 'selected']) {
      assert.equal(color(role), 'transparent', role)
    }
    // Overlays dim everything behind dialogs/drawers.
    assert.equal(vars['--c-overlay'], 'rgba(0, 0, 0, 0.82)')
    assert.equal(vars['--c-drawer-overlay'], 'rgba(0, 0, 0, 0.82)')
    assert.equal(color('primary-foreground'), color('foreground'))
    for (const role of ['border', 'primary-line', 'secondary-line', 'selected-line']) {
      assert.notEqual(color(role), 'transparent', role)
    }
    assert.notEqual(color('selected-line'), color('border'))
    assert.notEqual(color('primary-line'), color('border'))
  }
})

test('theme provider switches native and Uniwind colors together without remounting children', () => {
  let pic = null
  let style = 'translucent'
  let themeSwitching = true
  let seed = null
  let dynamicColor = false
  let dynamicColorSource = 'cover'
  const palette = load('theme/index.ts', {})
  const { default: Provider } = load('store/Provider/ThemeProvider.tsx', {
    react: { useEffect: () => {} },
    'react/jsx-runtime': require('react/jsx-runtime'),
    uniwind: { ScopedVariables: 'ScopedVariables' },
    '@/theme': palette,
    '../theme/state': { ThemeContext: { Provider: 'ThemeContext' } },
    '../common/hook': { useBgPic: () => pic, useThemeSeed: () => seed },
    '../setting/hook': {
      useSettingValue: key => key === 'theme.style' ? style : key === 'theme.switch' ? themeSwitching : key === 'theme.dynamicColor' ? dynamicColor : dynamicColorSource,
    },
  })
  const children = {}
  const render = () => {
    const paperRoot = Provider({ children })
    assert.equal(paperRoot.type, 'PaperProvider')
    assert.ok(paperRoot.props.theme, 'PaperProvider receives a theme')
    const root = paperRoot.props.children
    const scope = root.props.children
    assert.equal(scope.props.children, children)
    assert.equal(scope.key, null)
    const effectiveStyle = palette.resolveThemeStyle(style, themeSwitching)
    const activeSeed = dynamicColor && (effectiveStyle === 'md3' || effectiveStyle === 'md3e') ? seed : null
    const expected = palette.getThemePalette(effectiveStyle, Boolean(pic), activeSeed, dynamicColorSource)
    assert.equal(root.props.value, expected)
    assert.deepEqual(scope.props.variables, palette.cssVariables(expected))
    return { variables: scope.props.variables, paperTheme: paperRoot.props.theme }
  }
  const fallback = render().variables
  pic = 'one.jpg'
  const artwork = render().variables
  pic = 'two.jpg'
  assert.equal(render().variables, artwork)
  style = 'md3'
  const md3Artwork = render()
  assert.equal(md3Artwork.paperTheme, paperTheme.MD3DarkTheme, 'MD3 uses Paper MD3DarkTheme directly')
  assert.equal(md3Artwork.variables['--c-primary'], palette.getThemePalette('md3', true)['c-primary'])
  // Dynamic color rebuilds the MD3 palette and Paper theme from the seed, while
  // the default theme ignores the seed entirely.
  dynamicColor = true
  seed = '#ff0000'
  const md3Dynamic = render()
  assert.notEqual(md3Dynamic.variables['--c-primary'], md3Artwork.variables['--c-primary'])
  assert.equal(md3Dynamic.variables['--c-primary'], palette.getThemePalette('md3', false, seed, 'cover')['c-primary'])
  assert.notEqual(md3Dynamic.paperTheme, paperTheme.MD3DarkTheme)
  dynamicColorSource = 'system'
  const md3System = render()
  assert.equal(md3System.variables['--c-primary'], palette.getThemePalette('md3', false, seed, 'system')['c-primary'])
  dynamicColorSource = 'cover'
  dynamicColor = false
  seed = null
  style = 'md3e'
  const md3eArtwork = render().variables
  assert.equal(md3eArtwork['--c-primary'], palette.getThemePalette('md3e', true)['c-primary'])
  style = 'miuix'
  const miuixArtwork = render().variables
  assert.equal(miuixArtwork['--c-primary'], '#277AF7')
  style = 'translucent'
  assert.equal(render().variables, artwork)
  // Turning theme switching off falls back to the default palette even while a
  // Material style remains stored; turning it back on restores that style.
  style = 'md3'
  themeSwitching = false
  assert.equal(render().variables, artwork, 'disabling theme switching falls back to the default theme, keeping the default dynamic background')
  themeSwitching = true
  assert.equal(render().variables['--c-primary'], palette.getThemePalette('md3', true)['c-primary'])
  style = 'translucent'
  pic = null
  assert.equal(render().variables, fallback)
})

test('wallpaper pauses on covered pages and open overlays, then resumes the paused phase', () => {
  let pic = '/cover.jpg'
  let foreground = 'page'
  let overlayActive = false
  let themeStyle = 'translucent'
  let effect
  let motion = true
  const state = { ready: false }
  const runs = []
  const phase = {
    value: 0,
    interpolate: config => config,
    setValue(value) { this.value = value },
    stopAnimation(callback) { callback?.(this.value) },
  }
  const { default: Background, BACKGROUND_BLUR } = load('components/DynamicBackground.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'),
    react: {
      memo: fn => fn,
      useMemo: fn => fn(),
      useRef: () => ({ current: phase }),
      useEffect: fn => { effect = fn },
      useState(initial) {
        return [state.ready, value => { state.ready = value }]
      },
    },
    'react-native': {
      Animated: { Image: 'Image', Value: class {}, timing: (_, config) => config, loop: config => ({ start: () => runs.push(config) }) },
      Easing: { linear: x => x },
      Platform: { OS: 'android' },
      View: 'View',
      StyleSheet: { create: styles => styles },
      useWindowDimensions: () => ({ width: 360, height: 780 }),
    },
    '@/utils/motionVisibility': {
      useForegroundScreen: () => foreground,
      useMotionOverlayActive: () => overlayActive,
    },
    '@/store/common/hook': { useBgPic: () => pic },
    '@/store/setting/hook': { useSettingValue: key => key === 'theme.style' ? themeStyle : true },
    '@/theme/switch': { resolveThemeStyle: (style, enabled) => enabled ? style : 'translucent' },
    '@/components/common/Image': { defaultHeaders: {}, getImageHeaders: () => ({}), useImageUri: url => url },
    './player/usePlayerMotion': () => motion,
  })
  const render = () => Background({ componentId: 'page' })
  const layers = element => {
    let current = element
    for (let i = 0; i < 6; i++) {
      const rendered = current.type(current.props)
      if (rendered.type === 'View') return rendered.props.children
      current = rendered
    }
    throw new Error('View layer not found')
  }
  const first = render()
  layers(first)[0].props.onLoad()
  const [firstBase, firstGlow] = layers(render())
  // 背景比最初的 16dp 更模糊；流动高光层使用同一强度，避免两层清晰度不一致。
  assert.ok(BACKGROUND_BLUR.nativeRadius > 16)
  assert.equal(firstBase.props.blurRadius, BACKGROUND_BLUR.nativeRadius)
  assert.equal(firstGlow.props.blurRadius, BACKGROUND_BLUR.nativeRadius)
  // Web 预模糊同步加强：更小采样画布 + 更强的两遍 box blur。
  assert.ok(BACKGROUND_BLUR.webSampleSize < 48)
  assert.ok(BACKGROUND_BLUR.webBoxPasses[0] > 2)
  const pause = effect()
  assert.equal(runs[0].duration, 24000)
  phase.value = 0.375
  // Covered by a pushed screen: keep the static artwork layer but stop animation and glow.
  foreground = 'other'
  pause()
  const covered = render()
  assert.equal(covered.type, first.type)
  assert.equal(covered.key, first.key)
  const [base, glow, shade] = layers(covered)
  assert.equal(base.props.style[1].opacity, 1)
  assert.equal(base.props.fadeDuration, 0)
  assert.equal(base.props.blurRadius, BACKGROUND_BLUR.nativeRadius)
  assert.equal(glow, false)
  assert.ok(shade)
  effect()
  assert.equal(runs.length, 1)
  // Returning to the foreground page resumes from the angle where it stopped.
  foreground = 'page'
  layers(render())
  const stop = effect()
  assert.equal(runs[1].toValue, 1.375)
  stop()
  // A menu/dialog on the active page pauses the wallpaper as well.
  overlayActive = true
  assert.equal(layers(render())[1], false)
  effect()
  assert.equal(runs.length, 2)
  overlayActive = false
  layers(render())
  effect()()
  assert.equal(runs.length, 3)
  motion = false
  assert.equal(layers(render())[1], false)
  effect()
  assert.equal(runs.length, 3)
  // 动态封面只属于默认主题；实验主题直接不渲染壁纸。
  motion = true
  themeStyle = 'md3'
  assert.equal(render(), null)
  themeStyle = 'translucent'
  pic = null
  assert.equal(render(), null)
})

test('buttons resolve variant colours, borders and shapes from the active theme', () => {
  const palette = load('theme/index.ts', {})
  const md3e = palette.getThemePalette('md3e', false)
  const { Button } = load('components/ui/button.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'),
    'class-variance-authority': require('class-variance-authority'),
    'react-native': { Pressable: 'Pressable' },
    './text': { Text: 'Text', TextContext: { Provider: 'Provider' }, TextColorContext: { Provider: 'Provider' } },
    './utils': load('components/ui/utils.ts', { clsx: require('clsx'), 'tailwind-merge': require('tailwind-merge') }),
    '@/store/theme/hook': { useTheme: () => md3e },
  })
  const pressable = (variant, size, props = {}) => Button({ variant, size, ...props }).props.children.props.children.props
  const style = (variant, size, pressed = false, props = {}) => pressable(variant, size, props).style({ pressed })

  const filled = style('default', 'icon')
  assert.equal(filled[0].backgroundColor, md3e['c-button-filled-bg'])
  assert.equal(filled[0].borderWidth, md3e['b-button-border'])
  assert.equal(filled[0].borderRadius, md3e['r-control'])
  assert.equal(pressable('default', 'icon').android_ripple.color, md3e['c-state-press'])

  const tonal = style('secondary', 'default')
  assert.equal(tonal[0].backgroundColor, md3e['c-button-tonal-bg'])
  assert.equal(tonal[0].borderWidth, md3e['b-button-border'])

  const outlined = style('outline', 'icon')
  assert.equal(outlined[0].backgroundColor, md3e['c-button-outlined-bg'])
  assert.equal(outlined[0].borderColor, md3e['c-button-outlined-border'])
  assert.equal(outlined[0].borderWidth, 1)

  const text = style('ghost', 'icon')
  assert.equal(text[0].backgroundColor, 'transparent')
  assert.equal(text[0].borderWidth, 0)
  assert.equal(text[0].borderRadius, md3e['r-control'])

  const plain = style('plain', null)
  assert.equal(plain[0].borderRadius, undefined)
  assert.equal(pressable('plain', null).android_ripple, undefined)

  const disabled = style('default', 'icon', false, { disabled: true })
  assert.equal(disabled[0].backgroundColor, md3e['c-button-filled-disabled-bg'])
})
