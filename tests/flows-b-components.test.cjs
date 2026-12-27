/**
 * F-25: HistorySearch 删除按钮——state updater 保持纯函数、快速连点不误删、indexOf -1 无副作用。
 * F-27: ListNameEdit 新建列表不再预填上次重命名的列表名（旧 position 闭包）；重命名预填当前名称。
 *
 * 用最小 hooks 运行时直接渲染真实 TSX 源码（不依赖 React Native / react-test-renderer）。
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')
const tick = async() => {
  for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve))
}

function sameDeps(a, b) {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

let typeSeq = 0
function createMiniReact() {
  const instances = new Map()
  const rafQueue = []
  const timeouts = []
  let current = null

  const react = {
    forwardRef(render) {
      return { __forwardRef: render, __id: ++typeSeq }
    },
    useState(initial) {
      const inst = current
      const i = inst.cursor++
      if (!(i in inst.hooks)) inst.hooks[i] = { value: typeof initial === 'function' ? initial() : initial }
      const hook = inst.hooks[i]
      return [hook.value, value => { hook.value = typeof value === 'function' ? value(hook.value) : value }]
    },
    useRef(initial) {
      const inst = current
      const i = inst.cursor++
      if (!(i in inst.hooks)) inst.hooks[i] = { current: initial }
      return inst.hooks[i]
    },
    useCallback(fn, deps) {
      const inst = current
      const i = inst.cursor++
      const hook = inst.hooks[i]
      if (hook && sameDeps(hook.deps, deps)) return hook.fn
      inst.hooks[i] = { fn, deps }
      return fn
    },
    useEffect(fn, deps) {
      const inst = current
      const i = inst.cursor++
      const hook = inst.hooks[i]
      if (hook && sameDeps(hook.deps, deps)) return
      if (hook && hook.cleanup) hook.cleanup()
      const cleanup = fn()
      inst.hooks[i] = { deps, cleanup }
    },
    useImperativeHandle(ref, create) {
      const inst = current
      const i = inst.cursor++
      if (ref) ref.current = create()
    },
  }

  const renderComponent = (type, props, key) => {
    const instKey = `${type.__id}:${key ?? ''}`
    let inst = instances.get(instKey)
    if (!inst) {
      inst = { hooks: [], cursor: 0 }
      instances.set(instKey, inst)
    }
    const prev = current
    current = inst
    inst.cursor = 0
    try {
      return type.__forwardRef(props, props ? props.ref : undefined)
    } finally {
      current = prev
    }
  }

  const jsx = (type, props, key) => {
    if (type && type.__forwardRef) return renderComponent(type, props, key)
    return { type, props: props ?? {}, key }
  }

  return {
    react,
    jsxRuntime: { jsx, jsxs: jsx, Fragment: 'Fragment' },
    renderRoot(component, props = {}, ref = { current: null }) {
      return renderComponent(component, { ...props, ref }, undefined)
    },
    flushRaf() {
      let guard = 0
      while (rafQueue.length && guard++ < 50) rafQueue.shift()()
    },
    timeouts,
    requestAnimationFrame: cb => { rafQueue.push(cb) },
    setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length },
    clearTimeout: () => {},
  }
}

function loadComponent(file, mocks, globals, runtime) {
  const filename = path.join(ROOT, file)
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  vm.runInNewContext(compiled, {
    module,
    exports: module.exports,
    require(name) {
      if (name === 'react') return runtime.react
      if (name === 'react/jsx-runtime') return runtime.jsxRuntime
      if (name in mocks) return mocks[name]
      throw new Error(`unexpected import: ${name} (from ${file})`)
    },
    console,
    requestAnimationFrame: runtime.requestAnimationFrame,
    setTimeout: runtime.setTimeout,
    clearTimeout: runtime.clearTimeout,
    ...globals,
  }, { filename })
  return module.exports
}

function collect(node, predicate, out = []) {
  if (node == null || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) collect(child, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  if (node.props) collect(node.props.children, predicate, out)
  return out
}

// ---------- F-25 HistorySearch ----------
function setupHistorySearch(initialHistory) {
  const runtime = createMiniReact()
  const history = [...initialHistory]
  const removed = []
  const contentStates = []
  let cleared = 0
  const exports = loadComponent('src/screens/Home/Views/Search/BlankView/HistorySearch.tsx', {
    'react-native': { View: 'View' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/card': { Card: 'Card', CardContent: 'CardContent', CardHeader: 'CardHeader' },
    '@/components/ui/text': { Text: 'Text' },
    '@/components/ui/icon': { Icon: 'Icon' },
    '@/lang': { useI18n: () => key => key },
    '@/core/search/search': {
      getSearchHistory: async() => [...history],
      clearHistoryList: () => { history.length = 0; cleared++ },
      removeHistoryWord: index => { removed.push(index); history.splice(index, 1) },
    },
    './KeywordButton': { __esModule: true, default: 'KeywordButton' },
  }, { global: { i18n: { locale: 'zh_cn' } } }, runtime)
  const ref = { current: null }
  const render = () => runtime.renderRoot(exports.default, { onSearch: () => {}, onContentChange: has => contentStates.push(has) }, ref)
  return { ref, render, history, removed, contentStates, get cleared() { return cleared } }
}

test('F-25: rapid double remove deletes only once and never removes the last unrelated item', async() => {
  const h = setupHistorySearch(['a', 'b', 'c'])
  assert.equal(h.render(), null)
  h.ref.current.show()
  await tick()
  let tree = h.render()
  const keywords = () => collect(tree, node => node.type === 'KeywordButton').map(node => node.props.keyword)
  assert.deepEqual(keywords(), ['a', 'b', 'c'])

  const bButton = collect(tree, node => node.type === 'KeywordButton').find(node => node.props.keyword === 'b')
  // 模拟快速连点两次：第二次处理时全局列表已不含 b
  bButton.props.onRemove('b')
  bButton.props.onRemove('b')
  assert.deepEqual(h.removed, [1], '同一条目连点只应调用一次 removeHistoryWord')
  assert.deepEqual(h.history, ['a', 'c'], '不得误删最后一条 c')
  assert.deepEqual(Array.from(h.history), ['a', 'c'])

  tree = h.render()
  assert.deepEqual(keywords(), ['a', 'c'])

  // 删除一个已不在列表里的关键词：不产生任何副作用
  bButton.props.onRemove('zzz')
  assert.deepEqual(h.removed, [1])
  assert.deepEqual(Array.from(h.history), ['a', 'c'])
})

test('F-25: removing the last remaining history item empties the list cleanly', async() => {
  const h = setupHistorySearch(['only'])
  h.render()
  h.ref.current.show()
  await tick()
  const tree = h.render()
  const onlyButton = collect(tree, node => node.type === 'KeywordButton')[0]
  onlyButton.props.onRemove('only')
  assert.deepEqual(h.removed, [0])
  assert.deepEqual(h.history, [])
  assert.equal(h.render(), null)
  assert.ok(h.contentStates.includes(true) && h.contentStates.at(-1) === false, '内容变化回调应反映列表清空')
})

test('F-25: clear button empties local list and global history once', async() => {
  const h = setupHistorySearch(['x', 'y'])
  h.render()
  h.ref.current.show()
  await tick()
  const tree = h.render()
  const clearButton = collect(tree, node => node.type === 'Button' && node.props.accessibilityLabel === '清除搜索历史')[0]
  assert.ok(clearButton, 'clear button not found')
  clearButton.props.onPress()
  assert.equal(h.cleared, 1)
  assert.deepEqual(h.history, [])
  assert.equal(h.render(), null)
})

// ---------- F-27 ListNameEdit ----------
function setupListNameEdit() {
  const runtime = createMiniReact()
  const listCalls = []
  const confirmCalls = []
  const exports = loadComponent('src/screens/Home/Views/Mylist/MyList/ListNameEdit.tsx', {
    'react-native': { View: 'View' },
    '@/components/common/ConfirmAlert': { __esModule: true, default: 'ConfirmAlert' },
    '@/components/ui/input': { Input: 'Input' },
    '@/core/list': {
      createUserList: async(...args) => { listCalls.push(['create', ...args]) },
      updateUserList: async(...args) => { listCalls.push(['update', ...args]) },
    },
    '@/utils/tools': {
      confirmDialog: async(options) => { confirmCalls.push(options); return true },
      createStyle: styles => styles,
    },
    '@/store/list/state': { __esModule: true, default: { userList: [] } },
  }, { global: { i18n: { t: key => key } } }, runtime)
  const ref = { current: null }
  const render = () => runtime.renderRoot(exports.default, {}, ref)
  const input = () => {
    const tree = render()
    const el = collect(tree, node => node.type === 'Input')[0]
    return el
  }
  const alert = () => collect(render(), node => node.type === 'ConfirmAlert')[0]
  return { ref, render, input, alert, listCalls, confirmCalls, flushRaf: runtime.flushRaf }
}

test('F-27: create dialog is never prefilled with the previously renamed list name', async() => {
  const h = setupListNameEdit()
  assert.equal(h.render(), null)

  // 先重命名列表 AAA：输入框应预填当前名称
  h.ref.current.show({ id: 'userlist_1', name: 'AAA' })
  h.render()
  h.flushRaf()
  assert.equal(h.input().props.value, 'AAA', '重命名对话框应预填当前列表名')

  // 第一次新建列表（重命名后 position 闭包仍为 -1）：应为空
  h.ref.current.showCreate(0)
  h.flushRaf()
  assert.equal(h.input().props.value, '', '新建列表不应预填重命名过的列表名')
  assert.equal(h.alert().props.title, 'list_create')

  // 再次新建（旧 position 闭包此时已是 >=0）：仍应为空，不能预填 AAA
  h.ref.current.showCreate(1)
  h.flushRaf()
  assert.equal(h.input().props.value, '', '第二次新建列表也不能预填上次重命名的列表名 AAA')
  assert.equal(h.alert().props.title, 'list_create')

  // 再次重命名另一个列表：应预填它自己的名称
  h.ref.current.show({ id: 'userlist_2', name: 'BBB' })
  h.flushRaf()
  assert.equal(h.input().props.value, 'BBB')
})

test('F-27: confirming create uses the requested position and typed name', async() => {
  const h = setupListNameEdit()
  h.render()
  h.ref.current.showCreate(2)
  h.render()
  h.flushRaf()
  h.input().props.onChangeText('NewList')
  h.render()
  h.alert().props.onConfirm()
  await tick()
  assert.equal(h.listCalls.length, 1)
  assert.equal(h.listCalls[0][0], 'create')
  assert.equal(h.listCalls[0][1], 2, '应使用最近一次 showCreate 传入的 position')
  assert.equal(h.listCalls[0][2][0].name, 'NewList')
})

test('F-27: confirming rename updates the selected list with the typed name', async() => {
  const h = setupListNameEdit()
  h.render()
  h.ref.current.show({ id: 'userlist_9', name: 'Old' })
  h.render()
  h.flushRaf()
  h.input().props.onChangeText('Renamed')
  h.render()
  h.alert().props.onConfirm()
  await tick()
  assert.equal(h.listCalls.length, 1)
  assert.equal(h.listCalls[0][0], 'update')
  const updated = JSON.parse(JSON.stringify(h.listCalls[0][1]))
  assert.deepEqual(updated, [{ id: 'userlist_9', name: 'Renamed' }])
})
