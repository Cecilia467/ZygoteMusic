const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const src = path.resolve(__dirname, '../src')

function transpile(file, jsx = ts.JsxEmit.Preserve) {
  const filename = path.join(src, file)
  return ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx },
  }).outputText
}

function loadPixelRatio({ width = 360, height = 800, density = 3, fontScale = 1.3, appFontSize = 1 } = {}) {
  const state = {
    width,
    height,
    density,
    fontScale,
    fallback: { width: 360, height: 800 },
    screen: { width: 360, height: 800 },
  }
  const keyboardListeners = {}
  const reactNative = {
    Dimensions: { get: type => type === 'screen' ? state.screen : state.fallback },
    Keyboard: {
      addListener(event, listener) {
        keyboardListeners[event] = listener
        return { remove() {} }
      },
    },
    PixelRatio: {
      getFontScale: () => state.fontScale,
      get: () => state.density,
      getPixelSizeForLayoutSize: value => Math.round(value * state.density),
    },
  }
  const context = {
    exports: {},
    global: { lx: { fontSize: appFontSize } },
    require: name => {
      if (name == 'react-native') return reactNative
      assert.equal(name, './windowSizeTools')
      return { windowSizeTools: { getSize: () => ({ width: state.width, height: state.height }) } }
    },
  }
  vm.runInNewContext(transpile('utils/pixelRatio.ts'), context, { filename: 'pixelRatio.ts' })
  return {
    api: context.exports,
    state,
    context,
    keyboard: {
      show: event => keyboardListeners.keyboardDidShow?.(event),
      hide: () => keyboardListeners.keyboardDidHide?.(),
    },
  }
}

function loadText() {
  const context = {
    exports: {},
    require: name => {
      switch (name) {
        case 'react':
          return {
            createContext: value => ({ value }),
            useContext: context => context?.value ?? null,
          }
        case 'react/jsx-runtime':
          return require('react/jsx-runtime')
        case 'react-native':
          return {
            Animated: { createAnimatedComponent: component => component },
            Platform: { OS: 'android', select: options => options.android ?? options.web },
            Text: 'RNText',
          }
        case 'class-variance-authority':
          return { cva: () => () => '' }
        case '@rn-primitives/slot':
          return { Slot: 'Slot' }
        case '@/components/ui/utils':
          return { cn: (...values) => values.filter(Boolean).join(' ') }
        case '@/theme/fontFamily':
          return { useFontFamily: () => 'sans-serif' }
        case '@/store/theme/hook':
          return { useTheme: () => ({ 'w-button': 500 }) }
        case '@/utils/pixelRatio':
          return { setSpText: size => size * 2 }
        default:
          throw new Error(`unexpected import: ${name}`)
      }
    },
  }
  vm.runInNewContext(transpile('components/ui/text.tsx', ts.JsxEmit.ReactJSX), context, { filename: 'text.tsx' })
  return context.exports
}

function loadInput() {
  const context = {
    exports: {},
    require: name => {
      switch (name) {
        case 'react':
          return { useCallback: fn => fn, useImperativeHandle() {}, useRef: () => ({ current: null }), useState: initial => [initial, () => {}] }
        case 'react/jsx-runtime':
          return require('react/jsx-runtime')
        case 'react-native':
          return { TextInput: 'TextInput', View: 'View' }
        case '@/store/theme/hook':
          return { useTheme: () => ({ 'c-font-label': '#aaaaaa', 'c-track': '#ffffff', 'r-input': 4 }) }
        case '@/theme/fontFamily':
          return { useFontFamily: () => 'sans-serif' }
        case '@/utils/pixelRatio':
          return { setSpText: size => size * 2 }
        case './button':
          return { Button: 'Button' }
        case './icon':
          return { Icon: 'Icon' }
        case './utils':
          return { cn: (...values) => values.filter(Boolean).join(' ') }
        default:
          throw new Error(`unexpected import: ${name}`)
      }
    },
  }
  vm.runInNewContext(transpile('components/ui/input.tsx', ts.JsxEmit.ReactJSX), context, { filename: 'input.tsx' })
  return context.exports
}

test('page text size is owned by the app and does not drift when system font scale changes', () => {
  const { api, state } = loadPixelRatio({ fontScale: 1.3 })
  assert.equal(api.getTextSize(14), 13)
  assert.equal(api.setSpText(14), 13)

  // The old implementation cached fontScale at module load, so reducing the system
  // font size made already-rendered text shrink to roughly half its normal size.
  for (const fontScale of [1, 0.85, 1.3, 2]) {
    state.fontScale = fontScale
    assert.equal(api.getTextSize(14), 13, `fontScale=${fontScale}`)
    assert.equal(api.setSpText(14), 13, `fontScale=${fontScale}`)
  }
})

test('window metrics are read live and uninitialized windows cannot collapse text', () => {
  const { api, state, context } = loadPixelRatio({ width: 320, height: 640 })
  assert.equal(api.getTextSize(14), 11)

  state.width = 400
  state.height = 800
  assert.equal(api.getTextSize(14), 14)
  assert.equal(api.scaleSizeW(100), 103)
  assert.equal(api.scaleSizeH(44), 45)

  state.width = 0
  state.height = 0
  assert.equal(api.getTextSize(14), 13)
  assert.ok(api.scaleSizeW(100) > 0)

  state.fallback = { width: 0, height: 0 }
  assert.equal(api.getTextSize(14), 14)
  assert.ok(api.scaleSizeH(44) > 0)

  context.global.lx.fontSize = 0.8
  assert.ok(Math.abs(api.setSpText(14) - 11.2) < 1e-9)
  assert.ok(Math.abs(api.scaleSizeH(44) - 35.2) < 1e-9)
})

test('opening the keyboard does not shrink typography or layout metrics', () => {
  const { api, state, keyboard } = loadPixelRatio({ width: 400, height: 800 })
  const textSize = api.getTextSize(14)
  const width = api.scaleSizeW(100)
  const height = api.scaleSizeH(44)
  assert.equal(textSize, 14)
  // Android adjustResize reports a shorter window while the IME is visible.
  keyboard.show()
  state.height = 480
  assert.equal(api.getTextSize(14), textSize, 'keyboard must not change text size')
  assert.equal(api.scaleSizeW(100), width, 'keyboard must not change horizontal metrics')
  assert.equal(api.scaleSizeH(44), height, 'keyboard must not change vertical metrics')
  // A real orientation/window change still updates the metrics.
  state.width = 320
  state.height = 640
  keyboard.hide()
  assert.equal(api.getTextSize(14), 11)
})

test('split-screen and small windows keep their own metrics instead of the full display height', () => {
  const { api, state } = loadPixelRatio({ width: 400, height: 400 })
  assert.equal(api.getTextSize(14), 8)
  assert.equal(api.scaleSizeW(100), 59)
  assert.equal(api.scaleSizeH(44), 26)
  // A split-screen window may later grow; metrics follow the real window.
  state.height = 800
  assert.equal(api.getTextSize(14), 14)
})

test('opening the keyboard in a split-screen window restores only the IME height, not the full display', () => {
  const { api, state, keyboard } = loadPixelRatio({ width: 360, height: 400 })
  state.screen = { width: 360, height: 800 }
  const textSize = api.getTextSize(14)
  const width = api.scaleSizeW(100)
  const height = api.scaleSizeH(44)

  // Android adjustResize reports the split window minus the IME.
  keyboard.show({ endCoordinates: { height: 200 } })
  state.height = 200
  assert.equal(api.getTextSize(14), textSize, 'split-screen typography must stay stable when the IME opens')
  assert.equal(api.scaleSizeW(100), width)
  assert.equal(api.scaleSizeH(44), height)

  // Older/odd events without endCoordinates still restore the pre-IME window.
  keyboard.hide()
  state.height = 400
  assert.equal(api.getTextSize(14), textSize)
  keyboard.show()
  state.height = 200
  assert.equal(api.getTextSize(14), textSize)
})

test('Text and Input opt out of native font scaling while explicit sizes still honor the app factor', () => {
  const { Text } = loadText()
  const sized = Text({ size: 14, children: 'sized' })
  assert.equal(sized.props.allowFontScaling, false)
  assert.equal(sized.props.style[0].fontSize, 28)

  const classNameOnly = Text({ className: 'text-sm', children: 'class' })
  assert.equal(classNameOnly.props.allowFontScaling, false)
  assert.equal(classNameOnly.props.style[0].fontSize, undefined)

  const override = Text({ allowFontScaling: true, children: 'override' })
  assert.equal(override.props.allowFontScaling, true)

  const { Input } = loadInput()
  const input = Input({ size: 14 })
  assert.equal(input.type, 'TextInput')
  assert.equal(input.props.allowFontScaling, false)
  assert.equal(input.props.style[0].fontSize, 28)

  const defaultInput = Input({ placeholder: 'search' })
  assert.equal(defaultInput.props.allowFontScaling, false)
  assert.equal(defaultInput.props.style[0].borderRadius, 4, 'inputs use the r-input theme token')
  assert.equal(Input({ allowFontScaling: true }).props.allowFontScaling, true)
})
