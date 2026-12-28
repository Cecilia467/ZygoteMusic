const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const jsxRuntime = require('react/jsx-runtime')

const root = path.resolve(__dirname, '..')

function load(file, imports = {}, extra = {}) {
  const cache = new Map()
  const loadFile = (current) => {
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
    const resolveRelative = (name) => {
      const base = path.posix.join(path.posix.dirname(current), name)
      for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`, `${base}/index.tsx`]) {
        if (fs.existsSync(path.join(root, 'src', candidate))) return loadFile(candidate)
      }
      return null
    }
    vm.runInNewContext(code, {
      exports: module.exports,
      module,
      console,
      global: { state_event: { on() {}, off() {} }, app_event: { on() {}, off() {} } },
      requestAnimationFrame: (callback) => { callback(); return 0 },
      cancelAnimationFrame() {},
      setTimeout,
      clearTimeout,
      ...extra,
      require: (name) => {
        if (Object.hasOwn(imports, name)) return imports[name]
        if (name === 'react-native-paper') return require('./fixtures/paper-theme.cjs')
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

function createReact() {
  const hooks = []
  let cursor = 0
  let pending = []
  const react = {
    forwardRef: render => (props, ref) => render(props, ref),
    memo: fn => fn,
    useRef(initial) {
      const index = cursor++
      if (!(index in hooks)) hooks[index] = { current: initial }
      return hooks[index]
    },
    useState(initial) {
      const index = cursor++
      if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial
      return [hooks[index], (value) => {
        hooks[index] = typeof value === 'function' ? value(hooks[index]) : value
      }]
    },
    useMemo(factory) { return factory() },
    useCallback(fn) { return fn },
    useEffect(fn, deps) {
      const index = cursor++
      const prev = hooks[index]
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length ||
        deps.some((dep, i) => !Object.is(dep, prev.deps[i]))
      if (!changed) return
      if (prev?.cleanup) prev.cleanup()
      hooks[index] = { deps, cleanup: null, fn }
      pending.push(index)
    },
    useImperativeHandle(ref, create) { ref.current = create() },
  }
  return {
    react,
    begin() { cursor = 0; pending = [] },
    runEffects() {
      for (const index of pending) {
        const slot = hooks[index]
        const cleanup = slot.fn()
        slot.cleanup = typeof cleanup === 'function' ? cleanup : null
      }
      pending = []
    },
    unmount() {
      for (const slot of hooks) slot?.cleanup?.()
    },
  }
}

function findAll(node, type, out = []) {
  if (node == null || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, type, out)
    return out
  }
  if (node.type === type) out.push(node)
  if (node.props) findAll(node.props.children, type, out)
  return out
}

const flush = async() => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

test('UI2-10 metadata form uses the current path basename before stat resolves and parsePath tolerates empty/no-extension names', async() => {
  const ParseName = load('components/MetadataEditModal/ParseName.tsx', {
    'react/jsx-runtime': jsxRuntime,
    react: { memo: fn => fn },
    'react-native': { View: 'View' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/text': { Text: 'Text' },
    '@/lang': { useI18n: () => key => key },
  })
  assert.deepEqual([...ParseName.parsePath('A - B.mp3')], ['A', 'B'])
  assert.deepEqual([...ParseName.parsePath('NoExt')], ['NoExt'])
  assert.deepEqual([...ParseName.parsePath('')], [])

  const harness = createReact()
  const MetadataForm = load('components/MetadataEditModal/MetadataForm.tsx', {
    'react/jsx-runtime': jsxRuntime,
    react: harness.react,
    'react-native': {
      View: 'View',
      Keyboard: { addListener: () => ({ remove() {} }) },
    },
    './InputItem': { __esModule: true, default: 'InputItem' },
    './PicItem': { __esModule: true, default: 'PicItem' },
    './ParseName': { __esModule: true, default: 'ParseName' },
    '@/utils/tools': { TEMP_FILE_PATH: '/tmp', createStyle: styles => styles, toast() {} },
    '@/utils/fs': { stat: () => new Promise(() => {}), downloadFile() {}, mkdir() {} },
    '@/lang': { useI18n: () => key => key },
    '@/core/music/local': { getLyricInfo() {}, getPicUrl() {} },
    '@/store/setting/state': {
      __esModule: true,
      default: { setting: { 'player.isShowLyricTranslation': false, 'player.isShowLyricRoma': false } },
    },
    '@/utils/lrcTools': { buildLyrics() {} },
    '@/utils/log': { log: { error() {}, warn() {} } },
    '@/utils/hooks': { useUnmounted: () => ({ current: false }) },
  }).default
  const empty = { name: '', singer: '', albumName: '', pic: '', lyric: '', interval: '' }
  const formRef = { current: null }
  const render = () => {
    harness.begin()
    const tree = MetadataForm({}, formRef)
    harness.runEffects()
    return tree
  }
  const fileName = (tree) => findAll(tree, 'InputItem')
    .find(node => node.props.label === 'metadata_edit_modal_file_name')?.props.value

  render()
  formRef.current.setForm('/music/first.mp3', { ...empty })
  assert.equal(fileName(render()), 'first.mp3', 'filename must not stay empty before stat resolves')

  formRef.current.setForm('/music/second.mp3', { ...empty })
  assert.equal(fileName(render()), 'second.mp3', 'switching files must not keep the previous filename')
  harness.unmount()
})

test('UI2-05/27 comment tabs reset totals on song change and cancellation no longer sticks in loading', async() => {
  const harness = createReact()
  let errorMessage = '取消请求'
  let calls = 0
  const totals = []
  const fakeList = {
    status: 'idle',
    list: [],
    setList(list) { this.list = list },
    getList() { return this.list },
    setStatus(status) { this.status = status },
  }
  const CommentHot = load('screens/Comment/CommentHot.tsx', {
    'react/jsx-runtime': jsxRuntime,
    react: harness.react,
    './components/List': { __esModule: true, default: 'List' },
    './utils': {
      filterList: list => list,
      getHotComment: () => {
        calls++
        if (errorMessage) return Promise.reject(new Error(errorMessage))
        return Promise.resolve({ comments: [], maxPage: 1, total: 0 })
      },
    },
    '@/utils/musicSdk': { __esModule: true, default: { kw: { comment: {} } } },
  }, { console: { log() {}, warn() {}, error() {} } }).default
  const render = (musicInfo) => {
    harness.begin()
    const tree = CommentHot({ musicInfo, onUpdateTotal: value => { totals.push(value) } })
    const list = findAll(tree, 'List')[0]
    list.props.ref.current = fakeList
    harness.runEffects()
    return tree
  }
  const song = (id, source = 'kw') => ({ id, source, name: 'n', singer: 's', meta: { picUrl: '' } })

  render(song('a'))
  await flush()
  assert.equal(fakeList.status, 'idle', 'cancelled request must leave loading state')
  assert.ok(totals.includes(0), 'song load must clear the old comment total')

  errorMessage = 'boom'
  render(song('b'))
  await flush()
  assert.equal(fakeList.status, 'error')
  assert.equal(totals.filter(value => value === 0).length, 2)

  // Unsupported source: still clears old totals and ends the list.
  errorMessage = ''
  render(song('c', 'bd'))
  await flush()
  assert.equal(fakeList.status, 'end')
  assert.equal(totals.filter(value => value === 0).length, 3)
  assert.equal(calls, 2)
  harness.unmount()
})

test('UI2-14 SongRowArtwork schedules a retry after a failed lookup and renders the artwork once it succeeds', async() => {
  let now = 1_000_000
  class FakeDate extends Date {
    static now() { return now }
  }
  const timers = new Map()
  let timerSeed = 0
  const fakeSetTimeout = (fn, ms) => {
    const id = ++timerSeed
    timers.set(id, { fn, ms, at: now + ms })
    return id
  }
  const fakeClearTimeout = (id) => { timers.delete(id) }
  let picUrl = null
  let picCalls = 0
  const harness = createReact()
  const SongRowArtwork = load('components/OnlineList/SongRowArtwork.tsx', {
    'react/jsx-runtime': jsxRuntime,
    react: harness.react,
    'react-native': { View: 'View' },
    'react-native-local-media-metadata': { readPic() {} },
    'react-native-quick-md5': { stringMd5: value => value },
    '@/components/common/Image': { __esModule: true, default: 'Image' },
    '@/core/music/online': { getPicUrl: () => { picCalls++; return Promise.resolve(picUrl) } },
    '@/utils/fs': { temporaryDirectoryPath: '/tmp' },
    '@/utils/pixelRatio': { scaleSizeH: value => value },
    '@/components/ui/icon': { Icon: 'Icon' },
    './ArtworkVisibility': { useCanLoadArtwork: () => true },
    '@/store/theme/hook': { useTheme: () => ({ 'r-artwork': 0, 'c-primary-border': '#fff' }) },
  }, { setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout, Date: FakeDate }).default
  const item = {
    id: 'song-1',
    name: 'song',
    singer: 'singer',
    source: 'kw',
    interval: '03:00',
    meta: { picUrl: '', albumName: '', filePath: '', songId: '', ext: '', _qualitys: {} },
  }
  const render = () => {
    harness.begin()
    const tree = SongRowArtwork({ item, isPlaying: false })
    harness.runEffects()
    return tree
  }
  let tree = render()
  await flush()
  assert.equal(picCalls, 1)
  const retry = [...timers.values()].find(timer => timer.ms === 60_000)
  assert.ok(retry, 'failed artwork lookup must schedule a retry timer')
  assert.equal(findAll(tree, 'Image')[0].props.url, null)

  now += 60_000
  picUrl = 'https://img.example/cover.jpg'
  retry.fn()
  await flush()
  tree = render()
  assert.equal(findAll(tree, 'Image')[0].props.url, 'https://img.example/cover.jpg')
  assert.equal(picCalls, 2)
  harness.unmount()
  timers.clear()
})

test('UI2-19 desktop lyric permission dialog cannot be dismissed with hardware back without cancelling pending retry', async() => {
  const harness = createReact()
  const updates = []
  const DesktopLyricEnable = load('components/DesktopLyricEnable.tsx', {
    'react/jsx-runtime': jsxRuntime,
    react: harness.react,
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    '@/components/common/ConfirmAlert': { __esModule: true, default: 'ConfirmAlert' },
    '@/utils/tools': { toast() {} },
    '@/lang': { useI18n: () => key => key },
    '@/core/desktopLyric': {
      checkDesktopLyricOverlayPermission: () => Promise.reject(new Error('no permission')),
      hideDesktopLyric: () => Promise.resolve(),
      openDesktopLyricOverlayPermissionActivity: () => Promise.resolve(),
      showDesktopLyric: () => Promise.resolve(),
    },
    '@/core/common': { updateSetting: patch => { updates.push(patch) } },
  }, { console: { log() {}, warn() {}, error() {} } }).default
  const ref = { current: null }
  const render = () => {
    harness.begin()
    const tree = DesktopLyricEnable({}, ref)
    harness.runEffects()
    return tree
  }
  render()
  ref.current.setEnabled(true)
  await flush()
  const alert = findAll(render(), 'ConfirmAlert')[0]
  assert.ok(alert)
  assert.equal(alert.props.keyHide, false)
  assert.equal(alert.props.bgHide, false)
  assert.equal(alert.props.closeBtn, false)
  assert.deepEqual(JSON.parse(JSON.stringify(updates)), [{ 'desktopLyric.enable': false }])
  harness.unmount()
})

test('UI2-24/25 menu keeps theme item height and lets the active item press and close', () => {
  const harness = createReact()
  const theme = {
    's-menu-font': 14,
    's-menu-item': 48,
    's-menu-px': 12,
    'b-menu-check': 1,
    'c-menu-active-bg': '#eeeeee',
    'c-menu-active-fg': '#111111',
  }
  const Menu = load('components/common/Menu.tsx', {
    'react/jsx-runtime': jsxRuntime,
    react: harness.react,
    'react-native': { ScrollView: 'ScrollView' },
    './Modal': { __esModule: true, default: 'Modal' },
    '@/utils/hooks': { useWindowSize: () => ({ width: 400, height: 800 }) },
    '@/components/ui/card': { Card: 'Card' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/row': { Row: 'Row' },
    '@/components/ui/icon': { Icon: 'Icon' },
    '@/components/ui/text': { Text: 'Text' },
    '@/store/theme/hook': { useTheme: () => theme },
    '@/utils/tools': { createStyle: styles => styles },
    '@/utils/pixelRatio': { scaleSizeW: value => value, setSpText: value => value },
  }).default
  const pressed = []
  const menuRef = { current: null }
  harness.begin()
  const outer = Menu({
    menus: [{ action: 'a', label: 'A' }, { action: 'b', label: 'B' }],
    onPress: menu => { pressed.push(menu.action) },
    onHide: () => {},
    activeId: 'a',
    buttonPosition: { x: 10, y: 10, w: 40, h: 40 },
    menuSize: { width: 120, height: 32 },
  }, menuRef)
  const modal = findAll(outer, 'Modal')[0]
  const closed = []
  modal.props.ref.current = { setVisible: visible => { closed.push(visible) } }
  const inner = modal.props.children
  const tree = inner.type(inner.props)
  const card = findAll(tree, 'Card')[0]
  assert.equal(card.props.style.height, 2 * 48 + 2, 'menu height must use s-menu-item, not trigger height')
  const rows = findAll(tree, 'Row')
  assert.deepEqual(rows.map(row => row.props.style.height), [48, 48])
  const buttons = findAll(tree, 'Button')
  assert.equal(typeof buttons[0].props.onPress, 'function', 'active item must stay pressable')
  buttons[0].props.onPress()
  assert.deepEqual(pressed, ['a'])
  assert.deepEqual(closed, [false], 'active item must close the menu')
})

test('UI2-31 useWideLayout retries a height-only resize while the IME is visible instead of dropping it', () => {
  let windowSize = { width: 800, height: 1280 }
  let keyboardShown = false
  let keyboardVisible = false
  let now = 0
  const timers = new Map()
  let timerSeed = 0
  const fakeSetTimeout = (callback, delay) => {
    const id = ++timerSeed
    timers.set(id, { callback, at: now + delay })
    return id
  }
  const fakeClearTimeout = (id) => { timers.delete(id) }
  const advance = (ms) => {
    now += ms
    for (const [id, timer] of [...timers]) {
      if (timer.at > now) continue
      timers.delete(id)
      timer.callback()
    }
  }
  const harness = createReact()
  const useWideLayout = load('utils/hooks/useWideLayout.ts', {
    react: harness.react,
    'react-native': { Keyboard: { isVisible: () => keyboardVisible } },
    './useKeyboard': { __esModule: true, default: () => ({ keyboardShown }) },
    './useWindowSize': { __esModule: true, default: () => windowSize },
  }, { setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout }).default
  const render = () => {
    harness.begin()
    // This is a minimal hook harness, not a React component.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const result = useWideLayout()
    harness.runEffects()
    return result
  }
  assert.equal(render(), true)
  windowSize = { width: 800, height: 500 }
  assert.equal(render(), true)
  keyboardVisible = true // IME opens while the settle timer is pending
  advance(400)
  assert.equal(render(), true, 'resize must not be applied while the IME is visible')
  keyboardVisible = false
  advance(400)
  assert.equal(render(), false, 'resize must be applied after the IME closes')
  harness.unmount()
})

test('UI2-32 usePlayerMotion treats an unknown initial AppState as active', async() => {
  const run = async(currentState) => {
    const harness = createReact()
    const usePlayerMotion = load('components/player/usePlayerMotion.ts', {
      react: harness.react,
      'react-native': {
        AppState: { currentState, addEventListener: () => ({ remove() {} }) },
        AccessibilityInfo: {
          isReduceMotionEnabled: () => Promise.resolve(false),
          addEventListener: () => ({ remove() {} }),
        },
      },
    }).default
    const render = () => {
      harness.begin()
      // This is a minimal hook harness, not a React component.
      // eslint-disable-next-line react-hooks/rules-of-hooks
      const result = usePlayerMotion()
      harness.runEffects()
      return result
    }
    render()
    await flush()
    const result = render()
    harness.unmount()
    return result
  }
  assert.equal(await run(null), true, 'null/unknown state must not disable motion')
  assert.equal(await run('active'), true)
  assert.equal(await run('background'), false)
})

test('UI2-34 safe-area and desktop-lyric sliders expose accessibility labels', () => {
  const harness = createReact()
  const SliderSetting = load('screens/Home/Views/Setting/settings/LyricDesktop/SliderSetting.tsx', {
    'react/jsx-runtime': jsxRuntime,
    react: harness.react,
    'react-native': { View: 'View' },
    '@/components/ui/slider': { Slider: 'Slider' },
    '@/components/ui/text': { Text: 'Text' },
    '../../components/SubTitle': { __esModule: true, default: 'SubTitle' },
  }).default
  harness.begin()
  const settingTree = SliderSetting({ title: '歌词字体大小', value: 100, minimumValue: 100, maximumValue: 300, step: 2, onCommit: async() => {} })
  harness.runEffects()
  assert.equal(findAll(settingTree, 'Slider')[0].props.accessibilityLabel, '歌词字体大小')

  const SafeArea = load('screens/Home/Views/Setting/settings/Basic/SafeArea.tsx', {
    'react/jsx-runtime': jsxRuntime,
    react: harness.react,
    'react-native': { View: 'View' },
    '../../components/SubTitle': { __esModule: true, default: 'SubTitle' },
    '@/components/ui/slider': { Slider: 'Slider' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/text': { Text: 'Text' },
    '@/config/defaultSetting': { default: { 'common.safeAreaTop': 0, 'common.safeAreaBottom': 0 } },
    '@/core/common': { updateSetting() {} },
    '@/lang': { useI18n: () => (key, params) => `${key}:${JSON.stringify(params ?? {})}` },
    '@/store/setting/hook': { useSettingValue: () => 0 },
  }).default
  harness.begin()
  const safeAreaTree = SafeArea()
  harness.runEffects()
  const labels = findAll(safeAreaTree, 'Slider').map(slider => slider.props.accessibilityLabel)
  assert.equal(labels.length, 2)
  assert.match(labels[0], /setting_basic_safe_area_top/)
  assert.match(labels[1], /setting_basic_safe_area_bottom/)
})

test('TB2-10/27 SideNav uses navigation surface, indicator radius and selected/unselected tokens', () => {
  const theme = {
    'c-nav-bg': '#101010',
    'c-nav-border': '#202020',
    'b-nav-border': 1,
    'c-nav-selected-bg': '#303030',
    'c-nav-selected-fg': '#ffffff',
    'c-nav-unselected-fg': '#888888',
    'r-nav-indicator': 9999,
    's-nav-icon': 24,
  }
  const SideNav = load('screens/Home/SideNav.tsx', {
    'react/jsx-runtime': jsxRuntime,
    'react-native': { StyleSheet: { create: styles => styles }, View: 'View' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/text': { Text: 'Text' },
    '@/components/ui/icon': { Icon: 'Icon' },
    '@/config/constant': {
      HOME_TABS: [
        { id: 'nav_search', label: 'nav_home' },
        { id: 'nav_top', label: 'nav_charts' },
        { id: 'nav_songlist', label: 'nav_songlist' },
        { id: 'nav_my', label: 'nav_my' },
      ],
    },
    '@/core/common': { setNavActiveId() {} },
    '@/lang': { useI18n: () => key => key },
    '@/store/theme/hook': { useTheme: () => theme },
  }).default
  const tree = SideNav({ activeId: 'nav_top' })
  const rail = findAll(tree, 'View')[0]
  assert.equal(rail.props.style[1].backgroundColor, theme['c-nav-bg'])
  assert.equal(rail.props.style[1].borderRightColor, theme['c-nav-border'])
  assert.equal(rail.props.style[1].borderRightWidth, theme['b-nav-border'])
  const buttons = findAll(tree, 'Button')
  assert.equal(buttons.length, 4)
  const selectedStyle = buttons[1].props.style[1]
  assert.equal(selectedStyle.backgroundColor, theme['c-nav-selected-bg'])
  assert.equal(selectedStyle.borderRadius, theme['r-nav-indicator'])
  const unselectedStyle = buttons[0].props.style[1]
  assert.equal(unselectedStyle.backgroundColor, 'transparent')
  assert.equal(unselectedStyle.borderRadius, theme['r-nav-indicator'])
  assert.equal(findAll(buttons[1], 'Icon')[0].props.color, theme['c-nav-selected-fg'])
  assert.equal(findAll(buttons[1], 'Text')[0].props.color, theme['c-nav-selected-fg'])
  assert.equal(findAll(buttons[0], 'Icon')[0].props.color, theme['c-nav-unselected-fg'])
  assert.equal(findAll(buttons[0], 'Text')[0].props.color, theme['c-nav-unselected-fg'])
})

test('TB2-21 dynamic color is disabled with an explanation on non-Android platforms', () => {
  const render = (os) => {
    const DynamicColor = load('screens/Home/Views/Setting/settings/Basic/DynamicColor.tsx', {
      'react/jsx-runtime': jsxRuntime,
      react: { memo: fn => fn },
      'react-native': { Platform: { OS: os } },
      '@/components/ui/text': { Text: 'Text' },
      '@/core/common': { updateSetting() {} },
      '@/lang': { useI18n: () => (key, params) => `${key}:${JSON.stringify(params ?? {})}` },
      '@/store/setting/hook': {
        useSettingValue: key => key === 'theme.style' ? 'md3' : key === 'theme.dynamicColor' ? true : 'cover',
      },
      '../../components/CheckBoxItem': { __esModule: true, default: 'CheckBoxItem' },
      '../../components/OptionItem': { __esModule: true, default: 'OptionItem' },
      '../../components/SubTitle': { __esModule: true, default: 'SubTitle' },
    }).default
    return DynamicColor()
  }
  const iosTree = render('ios')
  const iosCheckbox = findAll(iosTree, 'CheckBoxItem')[0]
  assert.equal(iosCheckbox.props.disabled, true)
  assert.equal(iosCheckbox.props.check, false)
  assert.match(iosCheckbox.props.helpDesc, /setting_basic_theme_dynamic_color_source_tip/)
  assert.equal(findAll(iosTree, 'OptionItem').length, 0)
  assert.ok(findAll(iosTree, 'Text').length >= 1, 'non-Android shows an explanatory note')

  const androidTree = render('android')
  const androidCheckbox = findAll(androidTree, 'CheckBoxItem')[0]
  assert.equal(androidCheckbox.props.disabled, false)
  assert.equal(androidCheckbox.props.check, true)
  assert.equal(findAll(androidTree, 'OptionItem').length, 2)
  assert.equal(findAll(androidTree, 'Text').length, 1)
})

test('TB2-26 theme style preview follows the dynamic seed when dynamic color is enabled', () => {
  const theme = load('theme/index.ts', {})
  const harness = createReact()
  let dynamic = true
  const seed = '#ff0000'
  const ThemeStyle = load('screens/Home/Views/Setting/settings/Basic/ThemeStyle.tsx', {
    'react/jsx-runtime': jsxRuntime,
    react: { memo: fn => fn },
    'react-native': { View: 'View' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/text': { Text: 'Text' },
    '@/core/common': { updateSetting() {} },
    '@/lang': { useI18n: () => key => key },
    '@/store/common/hook': { useThemeSeed: () => seed },
    '@/store/setting/hook': {
      useSettingValue: key => key === 'theme.style' ? 'md3' : key === 'theme.dynamicColor' ? dynamic : 'cover',
    },
    '@/theme': theme,
    '../../components/SubTitle': { __esModule: true, default: 'SubTitle' },
  }).default
  const render = () => {
    harness.begin()
    const tree = ThemeStyle()
    harness.runEffects()
    return tree
  }
  const swatchBackground = (tree) => {
    const buttons = findAll(tree, 'Button')
    return findAll(buttons[1], 'View')[0].props.style.backgroundColor
  }
  const dynamicPalette = theme.getThemePalette('md3', false, seed, 'cover')
  const staticPalette = theme.getThemePalette('md3', false)
  assert.equal(swatchBackground(render()), dynamicPalette['c-content-background'])
  assert.notEqual(dynamicPalette['c-content-background'], staticPalette['c-content-background'])
  dynamic = false
  assert.equal(swatchBackground(render()), staticPalette['c-content-background'])
})

test('UI2-16/18/33 source guards: sort form reset, pinned drawer reset and invalid URL feedback', () => {
  const sort = fs.readFileSync(path.join(root, 'src/screens/Home/Views/Mylist/MyList/ListMusicSort.tsx'), 'utf8')
  assert.match(sort, /show\(listInfo\) \{[\s\S]{0,240}?formTypeRef\.current\?\.reset\(\)/)
  const drawer = fs.readFileSync(path.join(root, 'src/components/common/DrawerLayoutFixed.tsx'), 'utf8')
  assert.match(drawer, /if \(!pinned\) return\s*\n\s*animatedValue\.stopAnimation\(\)\s*\n\s*animatedValue\.setValue\(0\)\s*\n\s*setIsOpen\(false\)/)
  const online = fs.readFileSync(path.join(root, 'src/screens/Home/Views/Setting/settings/Basic/UserApiEditModal/ScriptImportOnline.tsx'), 'utf8')
  assert.match(online, /if \(!\/\^https\?:\\\/\\\/\/\.test\(url\)\) \{\s*\n\s*toast\(t\('input_error'\), 'long'\)\s*\n\s*return\s*\n\s*\}/)
})
