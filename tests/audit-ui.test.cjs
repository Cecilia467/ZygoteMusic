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
      global: { state_event: { on() {}, off() {} } },
      requestAnimationFrame: (callback) => { callback(); return 0 },
      cancelAnimationFrame() {},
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

const palette = load('theme/index.ts', {})

test('plain disabled buttons stay visibly disabled in Material themes', () => {
  for (const style of ['md3', 'md3e', 'miuix']) {
    const theme = palette.getThemePalette(style, false)
    const { Button } = load('components/ui/button.tsx', {
      'react/jsx-runtime': jsxRuntime,
      'class-variance-authority': require('class-variance-authority'),
      'react-native': { Pressable: 'Pressable' },
      './text': { Text: 'Text', TextContext: { Provider: 'Provider' }, TextColorContext: { Provider: 'Provider' } },
      './utils': load('components/ui/utils.ts', { clsx: require('clsx'), 'tailwind-merge': require('tailwind-merge') }),
      '@/store/theme/hook': { useTheme: () => theme },
    })
    const pressable = (variant, props = {}) => Button({ variant, size: null, children: 'label', ...props }).props.children.props.children.props
    const disabledPlain = pressable('plain', { disabled: true }).style({ pressed: false })
    const opacity = disabledPlain.find(item => item && typeof item === 'object' && 'opacity' in item)?.opacity
    assert.equal(opacity, 0.45, `${style}: disabled plain button must not stay at opacity 1`)

    const disabledFilled = pressable('default', { disabled: true }).style({ pressed: false })
    assert.equal(
      disabledFilled.find(item => item && typeof item === 'object' && 'opacity' in item),
      undefined,
      `${style}: filled disabled buttons keep their dedicated disabled colours`,
    )
  }
})

test('slider accessibility actions run the full start/change/complete lifecycle', () => {
  const theme = {
    's-slider-track': 4,
    's-slider-thumb-w': 20,
    's-slider-thumb-h': 20,
    's-slider-height': 44,
    'c-slider-inactive': '#222222',
    'c-slider-active': '#ffffff',
    'c-slider-thumb': '#ffffff',
    'r-slider-thumb': 10,
  }
  const { Slider } = load('components/ui/slider.tsx', {
    react: {
      memo: fn => fn,
      useMemo: factory => factory(),
      useRef: value => ({ current: value }),
      useState: value => [value, () => {}],
    },
    'react-native': {
      PanResponder: { create: () => ({ panHandlers: {} }) },
      View: 'View',
    },
    '@/store/theme/hook': { useTheme: () => theme },
  })
  const calls = []
  const element = Slider({
    value: 50,
    minimumValue: 0,
    maximumValue: 100,
    step: 10,
    onSlidingStart: value => { calls.push(['start', value]) },
    onValueChange: value => { calls.push(['change', value]) },
    onSlidingComplete: value => { calls.push(['complete', value]) },
  })
  const onAction = element.props.onAccessibilityAction
  assert.equal(typeof onAction, 'function')
  onAction({ nativeEvent: { actionName: 'increment' } })
  assert.deepEqual(calls, [['start', 50], ['change', 60], ['complete', 60]])
  calls.length = 0
  onAction({ nativeEvent: { actionName: 'decrement' } })
  assert.deepEqual(calls, [['start', 50], ['change', 40], ['complete', 40]])
})

test('comment images keep aspect ratio when fitted by height or width', () => {
  const { getCommentImageSize } = load('screens/Comment/components/CommentImage.tsx', {
    'react/jsx-runtime': jsxRuntime,
    react: { useEffect() {}, useState: value => [value, () => {}] },
    '@/components/common/Image': { default: 'Image', getSize() {} },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/text': { Text: 'Text' },
    '@/utils/pixelRatio': { scaleSizeH: value => value },
    '@/store/theme/hook': { useTheme: () => ({ 'r-artwork': 0 }) },
  })
  // Tall image narrower than the column: old code produced 200x260.
  assert.deepEqual({ ...getCommentImageSize(200, 800, 300, 260) }, { width: 65, height: 260 })
  // Wide image: cap by width first, then keep ratio.
  assert.deepEqual({ ...getCommentImageSize(400, 200, 300, 260) }, { width: 300, height: 150 })
  // Small image is not upscaled.
  assert.deepEqual({ ...getCommentImageSize(100, 100, 300, 260) }, { width: 100, height: 100 })
  // Very tall wide image is capped by height after width clamp.
  assert.deepEqual({ ...getCommentImageSize(1000, 2000, 300, 260) }, { width: 130, height: 260 })
  assert.deepEqual({ ...getCommentImageSize(0, 200, 300, 260) }, { width: 0, height: 0 })
})

test('comment floor wraps multi-image rows and resets avatar error per URL', () => {
  const source = fs.readFileSync(path.join(root, 'src/screens/Comment/components/CommentFloor.tsx'), 'utf8')
  assert.match(source, /flexWrap:\s*'wrap'/, 'multi-image row must wrap instead of overflowing horizontally')
  assert.match(source, /key=\{`\$\{index\}_\$\{url\}`\}/, 'image state must reset when the URL changes')
  assert.match(source, /useEffect\(\(\) => \{\s*setIsAvatarError\(false\)\s*\}, \[avatar\]\)/, 'avatar error state must reset when avatar URL changes')
})

test('songlist detail ignores stale requests, reuses cache and leaves empty state to the footer', async() => {
  const state = {
    listDetailInfo: { id: '', source: 'kw', list: [], info: {}, maxPage: 1, page: 1, total: 0, limit: 30 },
  }
  const clearListDetail = () => {
    state.listDetailInfo.list = []
    state.listDetailInfo.id = ''
    state.listDetailInfo.source = 'kw'
    state.listDetailInfo.info = {}
    state.listDetailInfo.maxPage = 1
    state.listDetailInfo.page = 1
  }
  const setListDetailInfo = (source, id) => {
    clearListDetail()
    state.listDetailInfo.source = source
    state.listDetailInfo.id = id
  }
  const setListDetail = (result, id, page) => {
    const detail = state.listDetailInfo
    detail.list = page === 1 ? [...result.list] : [...detail.list, ...result.list]
    detail.id = id
    detail.source = result.source
    detail.page = page
    detail.maxPage = result.maxPage ?? 1
    detail.info = { ...result.info }
    return detail
  }
  const pending = []
  const getListDetail = (...args) => new Promise((resolve, reject) => {
    pending.push({ args, resolve, reject })
  })
  const flush = async() => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  }
  const info = { id: 'list1', source: 'kw', name: 'List', author: '', desc: '', img: '', play_count: '' }
  const fakeList = {
    list: [],
    status: 'idle',
    setList(list, append = false) {
      this.list = append ? [...this.list, ...list] : [...list]
    },
    setStatus(status) { this.status = status },
  }
  let onlineProps = null
  const jsx = (type, props) => {
    if (type === 'OnlineList') {
      onlineProps = props
      if (props.ref) props.ref.current = fakeList
    }
    return { type, props }
  }
  const MusicList = load('screens/SonglistDetail/MusicList.tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react: {
      forwardRef: render => (props, ref) => render(props, ref),
      useImperativeHandle(ref, create) { ref.current = create() },
      useRef: value => ({ current: value }),
      useMemo: factory => factory(),
      useEffect() {},
    },
    '@/components/OnlineList': { __esModule: true, default: 'OnlineList' },
    '@/core/songlist': { clearListDetail, getListDetail, setListDetail, setListDetailInfo },
    '@/store/songlist/state': { __esModule: true, default: state },
    './Header': { __esModule: true, default: 'Header' },
    './state': { useListInfo: () => info },
  }).default

  const ref = { current: null }
  MusicList({ componentId: 'songlist' }, ref)
  assert.ok(ref.current)
  assert.equal(onlineProps.ListEmptyComponent, undefined, 'empty/loading/error states are owned by the footer')

  ref.current.loadList('kw', 'list1')
  assert.equal(pending.length, 1, 'initial load starts one request')
  assert.equal(fakeList.status, 'loading')

  // Refresh while the initial request is still in flight.
  onlineProps.onRefresh()
  assert.equal(pending.length, 2, 'refresh starts a newer request')
  pending[1].resolve({
    list: [{ id: 'new-song' }],
    source: 'kw',
    maxPage: 2,
    total: 2,
    limit: 30,
    info: { name: 'List', desc: 'fresh', play_count: '1', img: 'cover' },
  })
  await flush()
  assert.equal(fakeList.status, 'idle')
  assert.deepEqual(fakeList.list.map(item => item.id), ['new-song'])

  // The old initial request resolves with `undefined` (core cache was reset by
  // refresh). It must be ignored instead of throwing and marking the list error.
  pending[0].resolve(undefined)
  await flush()
  assert.equal(fakeList.status, 'idle')
  assert.deepEqual(fakeList.list.map(item => item.id), ['new-song'])

  // Reopening the same list now hits the cache before clearing it.
  const requestCount = pending.length
  await ref.current.loadList('kw', 'list1')
  assert.equal(pending.length, requestCount, 'cache hit must not issue another request')
  assert.deepEqual(fakeList.list.map(item => item.id), ['new-song'])
  assert.equal(fakeList.status, 'idle')
})

test('wide layout ignores IME height shrink but accepts real split-screen resizes', () => {
  let windowSize = { width: 800, height: 1280 }
  let keyboardShown = false
  let keyboardVisible = false
  let now = 0
  let timerSeed = 0
  const timers = new Map()
  let states = []
  let refs = []
  let effects = []
  let cursor = 0
  let refCursor = 0
  let effectCursor = 0
  const depsEqual = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
  const react = {
    useState(initial) {
      const index = cursor++
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
      return [states[index], (value) => { states[index] = typeof value === 'function' ? value(states[index]) : value }]
    },
    useRef(initial) {
      const index = refCursor++
      if (!(index in refs)) refs[index] = { current: initial }
      return refs[index]
    },
    useEffect(fn, deps) {
      const index = effectCursor++
      effects[index] = { fn, deps, cleanup: null, hasRun: false, lastDeps: undefined }
    },
  }
  const { default: useWideLayout } = load('utils/hooks/useWideLayout.ts', {
    react,
    'react-native': { Keyboard: { isVisible: () => keyboardVisible } },
    './useKeyboard': { __esModule: true, default: () => ({ keyboardShown }) },
    './useWindowSize': { __esModule: true, default: () => windowSize },
  }, {
    setTimeout(callback, delay) {
      const id = ++timerSeed
      timers.set(id, { callback, at: now + delay })
      return id
    },
    clearTimeout(id) { timers.delete(id) },
  })
  const render = () => {
    cursor = 0
    refCursor = 0
    effectCursor = 0
    // This is a minimal hook harness, not a React component.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const result = useWideLayout()
    for (let i = 0; i < effectCursor; i++) {
      const effect = effects[i]
      const changed = !effect.hasRun || !depsEqual(effect.deps, effect.lastDeps)
      if (!changed) continue
      if (typeof effect.cleanup === 'function') effect.cleanup()
      effect.cleanup = effect.fn() ?? null
      effect.hasRun = true
      effect.lastDeps = effect.deps
    }
    return result
  }
  const advance = (ms) => {
    now += ms
    for (const [id, timer] of [...timers]) {
      if (timer.at > now) continue
      timers.delete(id)
      timer.callback()
    }
  }

  assert.equal(render(), true, 'portrait tablet starts wide')

  // IME opens: window height shrinks first, keyboardDidShow arrives later.
  windowSize = { width: 800, height: 880 }
  assert.equal(render(), true, 'a height-only shrink must not immediately flip the layout')
  keyboardShown = true
  keyboardVisible = true
  assert.equal(render(), true, 'keyboardDidShow keeps the stable layout height')
  advance(600)
  assert.equal(render(), true, 'pending shrink timer must not flip while the IME is visible')

  // Keyboard closes: height grows back and the layout stays wide.
  windowSize = { width: 800, height: 1280 }
  keyboardShown = true
  assert.equal(render(), true)
  keyboardShown = false
  keyboardVisible = false
  assert.equal(render(), true)
  advance(500)
  assert.equal(render(), true)

  // Real split-screen resize: same width, smaller height, no IME. After the
  // settle delay it must become compact.
  windowSize = { width: 800, height: 500 }
  assert.equal(render(), true, 'height-only resize waits for the IME check window')
  advance(400)
  assert.equal(render(), false, 'split-screen height must be accepted once no keyboard is visible')
})

test('error boundary pops stack pages and only switches settings from Home', async() => {
  const popCalls = []
  const navCalls = []
  class FakeComponent {
    constructor(props) { this.props = props; this.state = {} }
    setState(patch) { this.state = { ...this.state, ...patch } }
  }
  const { default: ErrorBoundary } = load('components/common/ErrorBoundary.tsx', {
    'react/jsx-runtime': jsxRuntime,
    react: { Component: FakeComponent },
    'react-native': { ScrollView: 'ScrollView', View: 'View' },
    'react-native-navigation': {
      Navigation: { pop: id => { popCalls.push(id); return Promise.resolve() } },
    },
    '@/components/ui/text': { Text: 'Text' },
    '@/components/ui/button': { Button: 'Button' },
    '@/utils/log': { log: { error() {} } },
    '@/core/common': { setNavActiveId: id => { navCalls.push(id) } },
  })
  const collectButtons = (node, out = []) => {
    if (node == null || typeof node !== 'object') return out
    if (Array.isArray(node)) {
      for (const child of node) collectButtons(child, out)
      return out
    }
    if (node.type === 'Button') out.push(node.props.children)
    collectButtons(node.props?.children, out)
    return out
  }

  const stack = new ErrorBoundary({ children: 'child', componentId: 'stack1', canPop: true })
  stack.state = { error: new Error('boom') }
  stack.handleGoBack()
  await Promise.resolve()
  assert.deepEqual(popCalls, ['stack1'])
  assert.ok(stack.state.error, 'stack page keeps the error UI mounted until native pop completes')
  assert.deepEqual(collectButtons(stack.render()), ['重试', '返回上一页'])

  const home = new ErrorBoundary({ children: 'child', isHome: true })
  home.state = { error: new Error('boom') }
  assert.deepEqual(collectButtons(home.render()), ['重试', '打开菜单'])
  home.handleOpenSettings()
  assert.deepEqual(navCalls, ['nav_setting'])
  assert.equal(home.state.error, null)

  const overlay = new ErrorBoundary({ children: 'child' })
  overlay.state = { error: new Error('boom') }
  assert.deepEqual(collectButtons(overlay.render()), ['重试'])
})

test('theme hook subscribes to app font size so scaled tokens re-render', () => {
  let fontSubscriptions = 0
  const theme = palette.getThemePalette('md3', false)
  const { useTheme } = load('store/theme/hook.ts', {
    react: { useContext: context => context.value },
    '@/store/common/hook': {
      useFontSize() {
        fontSubscriptions++
        return 1
      },
    },
    './state': { ThemeContext: { value: theme } },
  })
  assert.equal(useTheme(), theme)
  assert.equal(fontSubscriptions, 1)
})

test('drawer edge zones are measured from the safe-area-inset container origin', () => {
  const { isDrawerEdgeStart } = load('components/common/DrawerLayoutFixed.tsx', {
    react: {
      forwardRef: render => render,
      useCallback: fn => fn,
      useEffect() {},
      useImperativeHandle() {},
      useMemo: factory => factory(),
      useRef: value => ({ current: value }),
      useState: value => [value, () => {}],
    },
    'react-native': {
      Animated: { Value: class {} },
      BackHandler: { addEventListener: () => ({ remove() {} }) },
      Dimensions: { get: () => ({ width: 400, height: 800 }) },
      Easing: { in: fn => fn, out: fn => fn, cubic: value => value },
      Keyboard: { dismiss() {} },
      PanResponder: { create: () => ({ panHandlers: {} }) },
      StyleSheet: { create: styles => styles, absoluteFill: {} },
      View: 'View',
    },
    '@/store/theme/hook': { useTheme: () => palette.colors },
    '@/components/ui/backdrop': { Backdrop: 'Backdrop' },
    '@/utils/motionVisibility': { addMotionOverlay: () => () => {} },
  })
  // Container starts at x=20 because of a left cutout inset.
  assert.equal(isDrawerEdgeStart('left', 30, 20, 380), true)
  assert.equal(isDrawerEdgeStart('left', 45, 20, 380), false)
  assert.equal(isDrawerEdgeStart('right', 360, 20, 380), false, 'old screen-relative threshold incorrectly accepted 360')
  assert.equal(isDrawerEdgeStart('right', 390, 20, 380), true)
})
