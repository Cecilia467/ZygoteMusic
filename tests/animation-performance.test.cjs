const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const src = path.resolve(__dirname, '../src')
const jsx = require('react/jsx-runtime')

function transpile(file) {
  const filename = path.join(src, file)
  return ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}

test('all JS animations are driven by the native thread', () => {
  const offenders = []
  for (const file of walk(src)) {
    if (!/\.[jt]sx?$/.test(file)) continue
    const text = fs.readFileSync(file, 'utf8')
    if (/useNativeDriver\s*:\s*false/.test(text)) offenders.push(`${path.relative(src, file)}: useNativeDriver:false`)
    if (/useAnimateOnec?Number\([^)]*,\s*false\s*\)/.test(text)) offenders.push(`${path.relative(src, file)}: numeric animation uses JS driver`)
  }
  assert.deepEqual(offenders, [])
  const drawer = fs.readFileSync(path.join(src, 'components/common/DrawerLayoutFixed.tsx'), 'utf8')
  assert.equal((drawer.match(/useNativeDriver:\s*true/g) || []).length, 2)
  const header = fs.readFileSync(path.join(src, 'screens/SonglistDetail/Header.tsx'), 'utf8')
  assert.doesNotMatch(header, /useAnimateOnecNumber\([^)]*,\s*false\s*\)/)
})

test('foreground screen and overlay tracking pauses only when covered', () => {
  const context = {
    exports: {},
    require: name => {
      if (name == 'react') return { useEffect() {}, useState: value => [typeof value == 'function' ? value() : value, () => {}] }
      throw new Error(`unexpected import: ${name}`)
    },
  }
  vm.runInNewContext(transpile('utils/motionVisibility.ts'), context, { filename: 'motionVisibility.ts' })
  const api = context.exports
  assert.equal(api.getForegroundScreen(), null)
  assert.equal(api.isMotionOverlayActive(), false)
  let foregroundEvents = 0
  let overlayEvents = 0
  const stopForeground = api.subscribeForegroundScreen(() => { foregroundEvents++ })
  const stopOverlay = api.subscribeMotionOverlay(() => { overlayEvents++ })
  api.setForegroundScreen('home')
  api.setForegroundScreen('home')
  assert.equal(foregroundEvents, 1)
  assert.equal(api.getForegroundScreen(), 'home')

  const releaseMenu = api.addMotionOverlay()
  const releaseDrawer = api.addMotionOverlay()
  assert.equal(api.getMotionOverlayCount(), 2)
  assert.equal(api.isMotionOverlayActive(), true)
  assert.equal(overlayEvents, 1)
  releaseMenu()
  releaseMenu()
  assert.equal(api.getMotionOverlayCount(), 1)
  assert.equal(overlayEvents, 1)
  releaseDrawer()
  assert.equal(api.getMotionOverlayCount(), 0)
  assert.equal(api.isMotionOverlayActive(), false)
  assert.equal(overlayEvents, 2)
  stopForeground()
  stopOverlay()
  api.setForegroundScreen('player')
  api.addMotionOverlay()()
  assert.equal(foregroundEvents, 1)
  assert.equal(overlayEvents, 2)
})

function loadModal() {
  const timings = []
  let overlayActive = 0
  let layers = 0
  let hideCount = 0
  let state = []
  let refs = []
  let cursor = 0
  let refCursor = 0
  let effect

  class AnimatedValue {
    constructor(value) { this.value = value }
    setValue(value) { this.value = value }
    stopAnimation(callback) { callback?.(this.value) }
    interpolate(config) { return { config } }
  }
  const react = {
    forwardRef: render => (props, ref) => render(props, ref),
    useState(initial) {
      const index = cursor++
      if (!(index in state)) state[index] = typeof initial == 'function' ? initial() : initial
      return [state[index], value => { state[index] = typeof value == 'function' ? value(state[index]) : value }]
    },
    useRef(initial) {
      const index = refCursor++
      if (!(index in refs)) refs[index] = { current: initial }
      return refs[index]
    },
    useMemo(factory) { return factory() },
    useEffect(fn) { effect = fn },
    useImperativeHandle(ref, create) { ref.current = create() },
  }
  const reactNative = {
    Modal: 'RNModal',
    TouchableWithoutFeedback: 'TouchableWithoutFeedback',
    View: 'View',
    Animated: {
      Value: AnimatedValue,
      timing(value, config) {
        const entry = { value, config, started: false, callback: null }
        timings.push(entry)
        return {
          start(callback) {
            entry.started = true
            entry.callback = callback ?? null
          },
        }
      },
    },
    Easing: { out: fn => fn, in: fn => fn, cubic: value => value },
    StyleSheet: { absoluteFill: {}, create: styles => styles },
    useWindowDimensions: () => ({ width: 360, height: 640 }),
  }
  const context = {
    exports: {},
    require: name => {
      switch (name) {
        case 'react': return react
        case 'react/jsx-runtime': return jsx
        case 'react-native': return reactNative
        case '@/utils/pressPoint': return { getLastPressPoint: () => null, setLastPressPoint() {} }
        case '@/utils/modalLayer': return {
          addModalLayer: () => `layer_${++layers}`,
          removeModalLayer() {},
        }
        case '@/utils/motionVisibility': return {
          addMotionOverlay: () => {
            overlayActive++
            let active = true
            return () => {
              if (!active) return
              active = false
              overlayActive--
            }
          },
        }
        case '@/utils/alert': return { closeAlertForLayer: () => false, hasAlertForLayer: () => false }
        case './ModalAlertHost': return { default: 'ModalAlertHost' }
        case '@/components/ui/backdrop': return { Backdrop: 'Backdrop' }
        default: throw new Error(`unexpected import: ${name}`)
      }
    },
  }
  vm.runInNewContext(transpile('components/common/Modal.tsx'), context, { filename: 'Modal.tsx' })
  const Modal = context.exports.default
  const modalRef = { current: null }
  const render = (props = {}) => {
    cursor = 0
    refCursor = 0
    return Modal({
      alertHost: false,
      onHide: () => { hideCount++ },
      animationType: 'scale',
      children: 'content',
      ...props,
    }, modalRef)
  }
  const find = (node, predicate) => {
    if (node == null || typeof node != 'object') return null
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = find(child, predicate)
        if (found) return found
      }
      return null
    }
    if (predicate(node)) return node
    return node.props?.children == null ? null : find(node.props.children, predicate)
  }
  const finish = (entry, finished = true) => { entry.callback?.({ finished }) }
  return {
    render,
    modalRef,
    timings,
    find,
    finish,
    getOverlayActive: () => overlayActive,
    getLayers: () => layers,
    getHideCount: () => hideCount,
    cleanup: () => {
      const cleanup = effect?.()
      if (typeof cleanup == 'function') cleanup()
    },
  }
}

test('modal animations start after layout, pause wallpaper, and survive a reopen during close', () => {
  const app = loadModal()
  const initial = app.render()
  assert.equal(initial.props.visible, false)
  assert.equal(app.timings.length, 0)

  app.modalRef.current.setVisible(true, { x: 40, y: 80 })
  let tree = app.render()
  assert.equal(tree.props.visible, true)
  assert.equal(app.timings.length, 0, 'timing must wait until the dialog content is laid out')
  assert.equal(app.getOverlayActive(), 1)
  const content = app.find(tree, node => typeof node.props?.onLayout == 'function')
  assert.ok(content)
  content.props.onLayout()
  content.props.onLayout()
  assert.equal(app.timings.length, 1)
  assert.equal(app.timings[0].config.toValue, 1)
  assert.equal(app.timings[0].config.useNativeDriver, true)
  assert.equal(app.timings[0].started, true)
  assert.equal(app.getOverlayActive(), 1)

  app.modalRef.current.setVisible(false)
  assert.equal(app.timings.length, 2)
  const closeTiming = app.timings[1]
  assert.equal(closeTiming.config.toValue, 0)
  assert.equal(app.getOverlayActive(), 1, 'wallpaper stays paused while the dialog is still closing')

  // Reopen before the close animation finishes: the new open request must win.
  app.modalRef.current.setVisible(true, { x: 10, y: 20 })
  assert.equal(app.timings.length, 3)
  assert.equal(app.timings[2].config.toValue, 1)
  assert.equal(app.timings[2].started, true)
  app.finish(closeTiming, false)
  assert.equal(app.getOverlayActive(), 1)
  assert.equal(app.getHideCount(), 0)
  tree = app.render()
  assert.equal(tree.props.visible, true)

  app.modalRef.current.setVisible(false)
  const finalClose = app.timings.at(-1)
  app.finish(finalClose, true)
  assert.equal(app.getOverlayActive(), 0)
  assert.equal(app.getHideCount(), 1)
  tree = app.render()
  assert.equal(tree.props.visible, false)
})

test('unmounting an open modal releases its wallpaper pause', () => {
  const app = loadModal()
  app.render()
  app.modalRef.current.setVisible(true)
  app.render()
  assert.equal(app.getOverlayActive(), 1)
  app.cleanup()
  assert.equal(app.getOverlayActive(), 0)
})
