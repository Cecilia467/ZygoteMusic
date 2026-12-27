const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

test('secondary page headers no longer render a visible back indicator', () => {
  const files = [
    'src/screens/Home/Header.tsx',
    'src/screens/Comment/components/Header.tsx',
    'src/screens/PlayDetail/Vertical/components/Header.tsx',
    'src/screens/PlayDetail/Horizontal/components/Header.tsx',
    'src/screens/SonglistDetail/ActionBar.tsx',
  ]
  for (const file of files) {
    const source = read(file)
    assert.doesNotMatch(source, /chevron-left/, `${file} must not render a back chevron`)
    assert.doesNotMatch(source, /t\('back'\)/, `${file} must not render a back label`)
  }
})

test('home child pages swipe right to their parent and keep system back support', () => {
  const source = read('src/screens/Home/index.tsx')
  assert.match(source, /const parent = getParentPage\(activeId\)/)
  assert.match(source, /useBackHandler\(handleBack\)/)
  assert.match(source, /<SwipeGestureView[\s\S]*direction="right"[\s\S]*enabled=\{parent != null\}/)
  assert.match(source, /if \(parent\) setNavActiveId\(parent\)/)
})

test('stack pages swipe right to pop and the player swipes down to pop', () => {
  for (const file of ['src/screens/Comment/index.tsx', 'src/screens/SonglistDetail/index.tsx']) {
    const source = read(file)
    assert.match(source, /<SwipeGestureView direction="right" onSwipe=\{\(\) => \{ void pop\(componentId\) \}\}>/)
  }
  const player = read('src/screens/PlayDetail/index.tsx')
  assert.match(player, /<SwipeGestureView direction="down" follow onSwipe=\{\(\) => \{ void pop\(componentId\) \}\}>/)
})

test('swipe detection waits for movement and only claims the configured direction', () => {
  const source = read('src/components/common/SwipeGestureView.tsx')
  assert.match(source, /onStartShouldSetPanResponder: \(\) => false/)
  assert.match(source, /isSwipeStart\(direction, gesture\.dx, gesture\.dy\)/)
  assert.match(source, /isSwipeTriggered\(direction, gesture\.dx, gesture\.dy, gesture\.vx, gesture\.vy\)/)
})

test('swipe thresholds reject short, wrong-direction and diagonal drags', () => {
  const filename = path.join(root, 'src/utils/swipeGesture.ts')
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const context = { exports: {} }
  vm.runInNewContext(code, context, { filename: 'swipeGesture.ts' })
  const { isSwipeStart, isSwipeTriggered, getSwipeFollowOffset } = context.exports

  assert.equal(isSwipeStart('right', 20, 5), true)
  assert.equal(isSwipeStart('right', 20, 30), false)
  assert.equal(isSwipeStart('right', -20, 0), false)
  assert.equal(isSwipeStart('down', 5, 20), true)
  assert.equal(isSwipeStart('down', 30, 20), false)

  assert.equal(isSwipeTriggered('right', 80, 10, 0, 0), true)
  assert.equal(isSwipeTriggered('right', 30, 10, 0.6, 0), true)
  assert.equal(isSwipeTriggered('right', 30, 10, 0.2, 0), false)
  assert.equal(isSwipeTriggered('right', 80, 100, 1, 0), false)
  assert.equal(isSwipeTriggered('down', 5, 80, 0, 0), true)
  assert.equal(isSwipeTriggered('down', 5, 30, 0, 0.6), true)
  assert.equal(isSwipeTriggered('down', 5, 30, 0, 0.2), false)

  // 跟手位移只跟随主方向的正向距离，并且可以被屏幕高度限制。
  assert.equal(getSwipeFollowOffset('down', 5, 20), 20)
  assert.equal(getSwipeFollowOffset('down', 5, -20), 0)
  assert.equal(getSwipeFollowOffset('down', 5, 120, 100), 100)
  assert.equal(getSwipeFollowOffset('right', 30, 100), 30)
  assert.equal(getSwipeFollowOffset('right', -30, 0), 0)
})

function loadSwipeGestureView() {
  const filename = path.join(root, 'src/components/common/SwipeGestureView.tsx')
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
  const springs = []
  let refs = []
  let refCursor = 0
  let effect
  class AnimatedValue {
    constructor(value) { this.value = value }
    setValue(value) { this.value = value }
  }
  const react = {
    useRef(initial) {
      const index = refCursor++
      if (!(index in refs)) refs[index] = { current: initial }
      return refs[index]
    },
    useMemo(factory) { return factory() },
    useEffect(fn) { effect = fn },
  }
  const reactNative = {
    Animated: {
      Value: AnimatedValue,
      View: 'AnimatedView',
      spring(value, config) {
        const entry = { value, config, stopped: false }
        springs.push(entry)
        return {
          start(callback) {
            value.setValue(config.toValue)
            callback?.({ finished: true })
          },
          stop() { entry.stopped = true },
        }
      },
    },
    PanResponder: { create: handlers => ({ panHandlers: handlers }) },
    View: 'View',
  }
  const context = {
    exports: {},
    require: name => {
      switch (name) {
        case 'react': return react
        case 'react/jsx-runtime': return require('react/jsx-runtime')
        case 'react-native': return reactNative
        case '@/utils/swipeGesture': return {
          getSwipeFollowOffset: (direction, dx, dy, limit = Infinity) => {
            const offset = direction === 'right' ? dx : dy
            return offset > 0 ? Math.min(offset, limit) : 0
          },
          isSwipeStart: (direction, dx, dy) => direction === 'right'
            ? dx > 12 && Math.abs(dx) > Math.abs(dy) * 1.2
            : dy > 12 && Math.abs(dy) > Math.abs(dx) * 1.2,
          isSwipeTriggered: (direction, dx, dy, vx, vy) => direction === 'right'
            ? dx > 12 && Math.abs(dx) > Math.abs(dy) * 1.2 && (dx >= 72 || vx >= 0.5)
            : dy > 12 && Math.abs(dy) > Math.abs(dx) * 1.2 && (dy >= 72 || vy >= 0.5),
        }
        default: throw new Error(`unexpected import: ${name}`)
      }
    },
  }
  vm.runInNewContext(code, context, { filename })
  const SwipeGestureView = context.exports.default
  const render = (props = {}) => {
    refCursor = 0
    return SwipeGestureView({
      direction: 'down',
      onSwipe: props.onSwipe ?? (() => {}),
      follow: true,
      children: 'content',
      ...props,
    })
  }
  return {
    render,
    springs,
    getTranslate: () => refs[1]?.current?.value,
    cleanup: () => effect?.(),
  }
}

test('following swipe moves the page with the finger, hands off at release, and springs back on cancel', () => {
  const app = loadSwipeGestureView()
  let swipes = 0
  const element = app.render({ onSwipe: () => { swipes++ } })
  assert.equal(element.type, 'AnimatedView')
  const { transform } = element.props.style[2]
  assert.equal(transform[0].translateY.value, 0)
  const handlers = element.props

  assert.equal(handlers.onStartShouldSetPanResponder(), false)
  assert.equal(handlers.onMoveShouldSetPanResponder({}, { dx: 4, dy: 20 }), true)
  handlers.onPanResponderGrant({}, { dx: 4, dy: 20 })
  assert.equal(app.getTranslate(), 20)
  handlers.onPanResponderMove({}, { dx: 6, dy: 64 })
  assert.equal(app.getTranslate(), 64, '页面顶部应与手指位移保持 1:1')
  handlers.onPanResponderMove({}, { dx: 6, dy: -12 })
  assert.equal(app.getTranslate(), 0, '反向拖动不能把页面拉出顶部')

  // 达到阈值松手：保留手指位置交给原生 pop 继续离场，不先回弹。
  handlers.onPanResponderMove({}, { dx: 6, dy: 80 })
  handlers.onPanResponderRelease({}, { dx: 6, dy: 80, vx: 0, vy: 0 })
  assert.equal(swipes, 1)
  assert.equal(app.getTranslate(), 80)
  assert.equal(app.springs.length, 0)

  // 未达阈值松手：用原生驱动回弹到顶部。
  handlers.onPanResponderMove({}, { dx: 6, dy: 40 })
  handlers.onPanResponderRelease({}, { dx: 6, dy: 40, vx: 0, vy: 0 })
  assert.equal(swipes, 1)
  assert.equal(app.springs.length, 1)
  assert.equal(app.springs[0].config.toValue, 0)
  assert.equal(app.springs[0].config.useNativeDriver, true)
  assert.equal(app.getTranslate(), 0)

  // 手势被系统/子视图打断时也要回弹。
  handlers.onPanResponderMove({}, { dx: 6, dy: 50 })
  handlers.onPanResponderTerminate()
  assert.equal(app.springs.length, 2)
  assert.equal(app.getTranslate(), 0)
  app.cleanup()
})

test('swipe view without follow keeps its original static wrapper behavior', () => {
  const app = loadSwipeGestureView()
  let swipes = 0
  const element = app.render({ follow: false, onSwipe: () => { swipes++ } })
  assert.equal(element.type, 'AnimatedView')
  assert.equal(element.props.style[2], undefined)
  const handlers = element.props
  handlers.onPanResponderMove({}, { dx: 0, dy: 40 })
  assert.equal(app.getTranslate(), 0)
  handlers.onPanResponderRelease({}, { dx: 0, dy: 80, vx: 0, vy: 0 })
  assert.equal(swipes, 1)
  assert.equal(app.springs.length, 0)
})

test('player reveal keeps the real previous screen under the transparent stack root', () => {
  const navigation = read('src/navigation/navigation.ts')
  assert.match(navigation, /componentBackgroundColor: 'transparent'/)
  const patch = read('patch-rnn-android.js')
  assert.match(patch, /viewcontrollers\/stack\/StackController\.java/)
  assert.match(patch, /Keep the previous screen attached beneath/)
  const stackController = read('node_modules/react-native-navigation/android/src/main/java/com/reactnativenavigation/viewcontrollers/stack/StackController.java')
  assert.match(stackController, /Keep the previous screen attached beneath/)
  assert.doesNotMatch(stackController, /if \(!peek\(\)\.equals\(toRemove\)\) getView\(\)\.removeView/)
  // Re-running postinstall must not add another closing parenthesis to the image animator patch.
  const imageAnimator = read('node_modules/react-native-navigation/android/src/main/java/com/reactnativenavigation/views/element/animators/ReactImageMatrixAnimator.kt')
  assert.match(imageAnimator, /setActualImageScaleType\(InterpolatingScaleType\(/)
  assert.doesNotMatch(imageAnimator, /\)\)\)/)
})
