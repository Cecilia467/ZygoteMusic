const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports, events) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, global: { state_event: events }, require: name => imports[name] })
  return exports
}

test('dynamic background defaults off, survives settings updates and follows the current artwork only', async () => {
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
  for (const pic of [null, '   ', 'https://example.org/two.jpg', 'https://example.org/two.jpg']) {
    player.musicInfo = { id: 'two', pic }
    events.emit('playerMusicInfoChanged', player.musicInfo)
  }
  update({ 'theme.dynamicBg': false })
  assert.deepEqual(changes, ['/one.jpg', null, 'https://example.org/two.jpg', null])
})

test('artwork keeps readable local backings instead of fully transparent panels, and preserves outlines/foreground contrast', () => {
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
    // Translucent mode: dialogs stay almost opaque; headers/cards keep a dark local
    // backing so text is readable over the blurred artwork (no fully transparent fills).
    assert.equal(color('popover'), 'rgba(20, 20, 20, 0.98)')
    assert.equal(color('panel'), 'rgba(20, 20, 20, 0.78)')
    for (const role of ['card', 'secondary', 'input', 'muted']) {
      assert.equal(color(role), 'rgba(28, 28, 28, 0.88)', role)
    }
    assert.equal(color('primary'), 'rgba(244, 244, 244, 0.16)')
    assert.equal(color('selected'), 'rgba(244, 244, 244, 0.14)')
    for (const role of ['panel', 'card', 'primary', 'secondary', 'input', 'muted', 'selected']) {
      assert.notEqual(color(role), 'transparent', role)
    }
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
  const palette = load('theme/index.ts', {})
  const { default: Provider } = load('store/Provider/ThemeProvider.tsx', {
    react: { useEffect: () => {} },
    'react/jsx-runtime': require('react/jsx-runtime'),
    uniwind: { ScopedVariables: 'ScopedVariables' },
    '@/theme': palette,
    '../theme/state': { ThemeContext: { Provider: 'ThemeContext' } },
    '../common/hook': { useBgPic: () => pic },
  })
  const children = {}
  const render = () => {
    const root = Provider({ children })
    const scope = root.props.children
    assert.equal(scope.props.children, children)
    assert.equal(scope.key, null)
    const expected = pic ? palette.artworkColors : palette.colors
    assert.equal(root.props.value, expected)
    assert.deepEqual(scope.props.variables, palette.cssVariables(expected))
    return scope.props.variables
  }
  const fallback = render()
  pic = 'one.jpg'
  const artwork = render()
  pic = 'two.jpg'
  assert.equal(render(), artwork)
  pic = null
  assert.equal(render(), fallback)
})

test('wallpaper pauses on covered pages and open overlays, then resumes the paused phase', () => {
  let pic = '/cover.jpg'
  let foreground = 'page'
  let overlayActive = false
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
  const { default: Background } = load('components/DynamicBackground.tsx', {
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
    '@/components/common/Image': { defaultHeaders: {}, useImageUri: url => url },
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
  layers(render())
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
  pic = null
  assert.equal(render(), null)
})

test('secondary actions are unframed while primary actions, selected tabs and explicit outlines keep borders', () => {
  const { Button } = load('components/ui/button.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'),
    'class-variance-authority': require('class-variance-authority'),
    'react-native': { Pressable: 'Pressable' },
    './text': { TextContext: { Provider: 'Provider' } },
    './utils': load('components/ui/utils.ts', { clsx: require('clsx'), 'tailwind-merge': require('tailwind-merge') }),
  })
  const button = (variant, size) => Button({ variant, size }).props.children.props
  const action = button('ghost', 'icon')
  assert.doesNotMatch(action.className, /\bborder\b|\bbg-/)
  assert.equal(action.style({ pressed: true })[1].opacity, 0.72)
  for (const size of ['sm', 'compact', 'default', null]) {
    assert.doesNotMatch(button('ghost', size).className, /\bborder\b|\bbg-/)
  }
  assert.match(button('secondary', 'default').className, /border-secondary-line/)
  assert.match(button('default', 'icon').className, /border-primary-line/)
  assert.match(button('outline', 'icon').className, /border-border/)
})
