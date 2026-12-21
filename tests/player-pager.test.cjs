const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const filename = path.resolve(__dirname, '../src/screens/PlayDetail/Vertical/index.tsx')
const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  fileName: filename,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: false },
}).outputText

// Exercise the real callbacks separately from the platform's asynchronous page selection.
function setup() {
  const calls = []
  const track = { id: 'one' }
  const pager = { current: {
    setPage: index => calls.push(['animated', index]),
    setPageWithoutAnimation: index => calls.push(['instant', index]),
  } }
  const state = []
  let cursor = 0
  let motion = true
  let effect
  const imports = {
    react: {
      memo: fn => fn,
      useRef: () => pager,
      useState(initial) {
        const key = cursor++
        return [state[key] ?? initial, value => { state[key] = value }]
      },
      useEffect: fn => { effect = fn },
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View: 'View', AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    '@/components/ui/button': { Button: 'Button' },
    'react-native-pager-view': { default: 'PagerView' },
    '@/utils/nativeModules/utils': { screenkeepAwake: () => calls.push('awake'), screenUnkeepAwake: () => calls.push('release') },
    '@/store/common/state': { default: { componentIds: {} } },
    '@/components/player/usePlayerMotion': { default: () => motion },
    '@/store/setting/hook': { useSettingValue: () => 'zh_cn' },
    '@/store/player/hook': { usePlayerMusicInfo: () => track },
  }
  const api = {}
  vm.runInNewContext(code, {
    exports: api, global: { state_event: { on() {}, off() {} } },
    require: name => imports[name] ?? { default: name },
  }, { filename })
  const content = () => api.default({ componentId: 'player' }).props.children[1]
  const render = () => {
    cursor = 0
    const page = content()
    const [pagerView, tabs] = page.type(page.props).props.children
    assert.equal(pagerView.type, 'PagerView')
    return { pager: pagerView.props, pages: pagerView.props.children, tabs: tabs.props.children, effect }
  }
  return { calls, track, content, render, reduceMotion: () => { motion = false } }
}

test('native horizontal paging keeps lyrics lazy, does not bounce, and commits only selected pages', () => {
  const app = setup()
  const { pager, pages, tabs } = app.render()
  assert.equal(pager.orientation, 'horizontal')
  assert.equal(pager.overScrollMode, 'never')
  assert.equal(pager.overdrag, false)
  assert.equal(pages[1].props.children, false)
  assert.deepEqual(Array.from(tabs, tab => tab.props.accessibilityLabel), ['封面', '歌词'])
  pager.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } })
  assert.equal(app.render().pages[1].props.children.type, './Lyric')
  assert.equal(app.render().tabs[0].props.accessibilityState.selected, true)
  pager.onPageSelected({ nativeEvent: { position: 1 } })
  app.track.id = 'two'
  const lyrics = app.render()
  assert.equal(lyrics.tabs[1].props.accessibilityState.selected, true)
  assert.equal(lyrics.pages[0].props.importantForAccessibility, 'no-hide-descendants')
  const unmount = lyrics.effect()
  app.track.id = ''
  assert.equal(app.content().type, '../components/EmptyPlayer')
  unmount()
  assert.deepEqual(app.calls, ['awake', 'release'])
})

test('short lines are actionable tabs and honor reduced motion in both directions', () => {
  const app = setup()
  const { pager, tabs } = app.render()
  tabs[1].props.onPress()
  assert.equal(app.render().tabs[0].props.accessibilityState.selected, true)
  pager.onPageSelected({ nativeEvent: { position: 1 } })
  app.reduceMotion()
  app.render().tabs[0].props.onPress()
  pager.onPageSelected({ nativeEvent: { position: 0 } })
  assert.equal(app.render().tabs[0].props.accessibilityState.selected, true)
  assert.deepEqual(app.calls, [['animated', 1], ['instant', 0]])
})
