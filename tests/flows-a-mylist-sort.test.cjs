const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault } = require('./flows-a-helpers.cjs')

const jsxRuntime = {
  jsx: (type, props) => ({ type, props }),
  jsxs: (type, props) => ({ type, props }),
  Fragment: 'Fragment',
}

function findFormRef(node) {
  if (!node || typeof node !== 'object') return null
  const ref = node.props?.ref
  // 只匹配内部函数组件 Form（其 ref 为 formTypeRef，current 初始为 null）；跳过 ConfirmAlert 的 alertRef
  if (typeof node.type === 'function' && ref && typeof ref === 'object' && 'current' in ref && ref.current === null) return ref
  const children = node.props?.children
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findFormRef(child)
      if (found) return found
    }
  } else if (children) {
    return findFormRef(children)
  }
  return null
}

function mountSort({ musics, getImpl, updateImpl, idle } = {}) {
  const calls = { statuses: [], updates: [], errors: [], getCalls: [] }
  let list = musics ?? [
    { id: 'm1', name: 'B Song', singer: 's', interval: '03:00' },
    { id: 'm2', name: 'A Song', singer: 's', interval: '01:00' },
    { id: 'm3', name: 'C Song', singer: 's', interval: '02:00' },
  ]
  let update = updateImpl ?? (async(id, position, ids) => { calls.updates.push({ id, position, ids }) })
  let get = getImpl ?? (async id => { calls.getCalls.push(id); return list })
  const react = {
    forwardRef: fn => fn,
    useRef: initial => ({ current: initial }),
    // 本组件里唯一的 boolean state 是 visible（初始 false）；测试直接按“已显示”渲染出 ConfirmAlert
    useState: initial => [initial === false ? true : initial, () => {}],
    useImperativeHandle: (ref, create) => { ref.current = create() },
  }
  const mod = loadTs('src/screens/Home/Views/Mylist/MyList/ListMusicSort.tsx', {
    react,
    'react/jsx-runtime': jsxRuntime,
    '@/components/common/ConfirmAlert': esmDefault('ConfirmAlert'),
    '@/components/ui/text': { Text: 'Text' },
    'react-native': { View: 'View' },
    '@/utils/tools': { createStyle: styles => styles },
    '@/lang': { useI18n: () => key => key },
    '@/components/ui/checkbox': { CheckBox: 'CheckBox' },
    '@/core/list': {
      getListMusics: id => get(id),
      setFetchingListStatus: (id, status) => calls.statuses.push([id, status]),
      updateListMusicPosition: (id, position, ids) => update(id, position, ids),
    },
    './utils': {
      sortListMusicInfo: (songs, type, name, locale) => {
        const localeId = locale.replace('_', '-')
        if (type === 'random') return songs.reverse()
        return songs.sort((a, b) => type === 'up'
          ? String(a[name]).localeCompare(String(b[name]), localeId)
          : String(b[name]).localeCompare(String(a[name]), localeId))
      },
    },
  }, {
    requestAnimationFrame: fn => fn(),
    // 没有 requestIdleCallback 时组件退回 setTimeout；这里让它同步执行，便于断言
    setTimeout: fn => { fn(); return 1 },
    clearTimeout: () => {},
    i18n: { locale: 'zh_cn', t: key => key },
    console: { error: (...args) => calls.errors.push(args), log() {}, warn() {} },
    ...(idle ? { requestIdleCallback: idle } : {}),
  })
  const ref = { current: null }
  const element = mod.default({}, ref)
  const formRef = findFormRef(element)
  assert.ok(formRef, 'Form ref not found in rendered ListMusicSort tree')
  return {
    ref,
    element,
    calls,
    formRef,
    setForm(name, type) {
      formRef.current = { getForm: () => [name, type], reset() {} }
    },
    select(listInfo) {
      ref.current.show(listInfo)
    },
  }
}

test('F-02: Android/Hermes 无 requestIdleCallback 时歌单排序正常执行并复位 fetching 状态', async() => {
  const env = mountSort()
  assert.equal(typeof globalThis.requestIdleCallback, 'undefined')
  env.select({ id: 'userlist_1', name: '我的歌单' })
  env.setForm('name', 'up')

  // 旧实现：rAF 回调里直接调用 requestIdleCallback -> ReferenceError，排序不执行、fetching 永远为 true
  await env.element.props.onConfirm()

  assert.deepEqual(env.calls.statuses, [['userlist_1', true], ['userlist_1', false]])
  assert.deepEqual(env.calls.errors, [])
  assert.equal(env.calls.updates.length, 1)
  assert.equal(env.calls.updates[0].id, 'userlist_1')
  assert.equal(env.calls.updates[0].position, 0)
  assert.deepEqual(Array.from(env.calls.updates[0].ids), ['m2', 'm1', 'm3'])
})

test('F-02: 排序写入失败/读取失败时 finally 仍复位 fetching，且不产生未捕获异常', async() => {
  // 写入失败
  const writeFail = mountSort({ updateImpl: async() => { throw new Error('write failed') } })
  writeFail.select({ id: 'userlist_2', name: '列表2' })
  writeFail.setForm('singer', 'down')
  await writeFail.element.props.onConfirm()
  assert.deepEqual(writeFail.calls.statuses, [['userlist_2', true], ['userlist_2', false]])
  assert.equal(writeFail.calls.errors.length, 1)
  assert.match(String(writeFail.calls.errors[0][0]), /sort list music failed/)

  // 读取列表失败
  const readFail = mountSort({ getImpl: async() => { throw new Error('read failed') } })
  readFail.select({ id: 'userlist_3', name: '列表3' })
  readFail.setForm('name', 'up')
  await readFail.element.props.onConfirm()
  assert.deepEqual(readFail.calls.statuses, [['userlist_3', true], ['userlist_3', false]])
  assert.equal(readFail.calls.errors.length, 1)
  assert.equal(readFail.calls.updates.length, 0)
})

test('F-02: 环境提供 requestIdleCallback 时仍优先使用它（带 1000ms 超时），并正常复位 fetching', async() => {
  const idleCalls = []
  const env = mountSort({
    idle: (callback, options) => {
      idleCalls.push(options)
      callback({ didTimeout: false, timeRemaining: () => 8 })
      return 1
    },
  })
  env.select({ id: 'userlist_4', name: '列表4' })
  env.setForm('name', 'down')
  await env.element.props.onConfirm()
  assert.equal(idleCalls.length, 1)
  assert.equal(idleCalls[0].timeout, 1000)
  assert.deepEqual(env.calls.statuses, [['userlist_4', true], ['userlist_4', false]])
  assert.deepEqual(Array.from(env.calls.updates[0].ids), ['m3', 'm1', 'm2'])
})

test('F-02: 排序表单未选择字段/类型时直接返回，不进入 fetching 状态', async() => {
  const env = mountSort()
  env.select({ id: 'userlist_5', name: '列表5' })
  env.setForm(undefined, undefined)
  await env.element.props.onConfirm()
  assert.deepEqual(env.calls.statuses, [])
  assert.equal(env.calls.updates.length, 0)
  assert.equal(env.calls.errors.length, 0)
})
