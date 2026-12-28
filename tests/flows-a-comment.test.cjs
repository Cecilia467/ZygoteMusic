const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault, deferred, flush, createFakeTimers } = require('./flows-a-helpers.cjs')

const jsxRuntime = {
  jsx: (type, props) => ({ type, props }),
  jsxs: (type, props) => ({ type, props }),
  Fragment: 'Fragment',
}

function createCommentList() {
  const fake = {
    listCalls: [],
    statusCalls: [],
    ids: [],
    status: 'idle',
    setList(list) {
      fake.ids = Array.from(list, comment => comment.id)
      fake.listCalls.push(fake.ids)
    },
    getList() {
      return fake.ids.map(id => ({ id }))
    },
    setStatus(status) {
      fake.status = status
      fake.statusCalls.push(status)
    },
  }
  return fake
}

function mountComment(file, getCommentName) {
  const fakeList = createCommentList()
  const calls = []
  const getComment = (musicInfo, page, limit) => {
    const d = deferred()
    calls.push({ musicInfo, page, limit, resolve: value => d.resolve(value), reject: d.reject })
    return d.promise
  }
  const refs = []
  const effects = []
  let refIndex = 0
  let effectIndex = 0
  let pendingEffects = []
  const react = {
    useRef(initial) {
      const i = refIndex++
      if (!(i in refs)) refs[i] = i === 0 ? { current: fakeList } : { current: initial }
      return refs[i]
    },
    useEffect(fn, deps) {
      const i = effectIndex++
      const prev = effects[i]
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((dep, j) => dep !== prev.deps[j])
      if (changed) pendingEffects.push({ i, fn, deps })
    },
  }
  const timers = createFakeTimers()
  const mod = loadTs(file, {
    react,
    'react/jsx-runtime': jsxRuntime,
    './utils': { filterList: list => list, [getCommentName]: getComment },
    '@/utils/musicSdk': esmDefault({ kw: { comment: { getHotComment: async() => ({}), getNewComment: async() => ({}) } } }),
    './components/List': esmDefault('List'),
  }, {
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    console: { log() {}, warn() {}, error() {} },
  })
  const Component = mod.default
  return {
    calls,
    fakeList,
    timers,
    render(props) {
      refIndex = 0
      effectIndex = 0
      pendingEffects = []
      const element = Component(props)
      for (const { i, fn, deps } of pendingEffects) {
        const prev = effects[i]
        if (prev?.cleanup) prev.cleanup()
        const cleanup = fn()
        effects[i] = { deps, cleanup: typeof cleanup == 'function' ? cleanup : null }
      }
      return element
    },
    unmount() {
      for (const effect of effects) effect?.cleanup?.()
    },
  }
}

const musicA = { id: 'a', source: 'kw', name: 'Song A' }
const musicB = { id: 'b', source: 'kw', name: 'Song B' }
const musicUnsupported = { id: 'c', source: 'tx', name: 'Song C' }

for (const [label, file, getCommentName] of [
  ['CommentHot', 'src/screens/Comment/CommentHot.tsx', 'getHotComment'],
  ['CommentNew', 'src/screens/Comment/CommentNew.tsx', 'getNewComment'],
]) {
  test(`F-13 (${label}): 切歌后上一首歌的慢请求回包不会覆盖新歌曲的评论、总数与分页`, async() => {
    const env = mountComment(file, getCommentName)
    const totals = []
    const onUpdateTotal = total => totals.push(total)

    // 歌曲 A：第 1 页请求挂起
    const elementA = env.render({ musicInfo: musicA, onUpdateTotal })
    assert.equal(env.calls.length, 1)
    assert.equal(env.calls[0].musicInfo.id, 'a')
    assert.equal(env.calls[0].page, 1)
    assert.equal(env.fakeList.status, 'loading')

    // 切到歌曲 B：B 的请求发出，状态重置
    const elementB = env.render({ musicInfo: musicB, onUpdateTotal })
    assert.equal(env.calls.length, 2)
    assert.equal(env.calls[1].musicInfo.id, 'b')
    assert.equal(env.calls[1].page, 1)
    assert.deepEqual(env.fakeList.ids, [])
    assert.equal(env.fakeList.status, 'loading')
    void elementA

    // B 先返回并渲染（300ms 后写入列表，再 300ms 后更新状态）
    env.calls[1].resolve({ comments: [{ id: 'b-1' }], maxPage: 2, total: 20 })
    await flush()
    env.timers.advance(300)
    assert.deepEqual(env.fakeList.ids, ['b-1'])
    env.timers.advance(300)
    assert.equal(env.fakeList.status, 'idle')
    assert.deepEqual(totals, [0, 0, 20])

    // A 的旧回包迟到：不得覆盖 B 的列表/总数/maxPage/page，也不得触发 onUpdateTotal
    env.calls[0].resolve({ comments: [{ id: 'a-1' }], maxPage: 5, total: 99 })
    await flush()
    env.timers.advance(2000)
    assert.deepEqual(env.fakeList.ids, ['b-1'])
    assert.equal(env.fakeList.status, 'idle')
    assert.deepEqual(totals, [0, 0, 20])

    // 分页仍按 B 的 page/maxPage 计算：加载更多请求 B 的第 2 页，并因 2 >= maxPage(2) 判为 end
    elementB.props.onLoadMore()
    assert.equal(env.calls.length, 3)
    assert.equal(env.calls[2].musicInfo.id, 'b')
    assert.equal(env.calls[2].page, 2)
    env.calls[2].resolve({ comments: [{ id: 'b-2' }], maxPage: 2, total: 20 })
    await flush()
    env.timers.advance(1000)
    assert.deepEqual(env.fakeList.ids, ['b-1', 'b-2'])
    assert.equal(env.fakeList.status, 'end')
    assert.deepEqual(totals, [0, 0, 20])
  })

  test(`F-13 (${label}): 切歌/卸载时清理上一首歌的 300ms 定时器，旧评论不会延迟写入`, async() => {
    const env = mountComment(file, getCommentName)
    const totals = []
    const onUpdateTotal = total => totals.push(total)

    // 歌曲 A 正常返回：已调度 300ms 后写入列表
    env.render({ musicInfo: musicA, onUpdateTotal })
    env.calls[0].resolve({ comments: [{ id: 'a-1' }], maxPage: 1, total: 9 })
    await flush()
    assert.deepEqual(totals, [0, 9])
    assert.deepEqual(env.fakeList.ids, [])

    // 在 A 的定时器触发前切到 B：A 的定时器必须被清理
    env.render({ musicInfo: musicB, onUpdateTotal })
    assert.equal(env.calls.length, 2)
    env.timers.advance(2000)
    assert.deepEqual(env.fakeList.ids, [])
    assert.equal(env.fakeList.status, 'loading')

    // B 返回后正常展示
    env.calls[1].resolve({ comments: [{ id: 'b-1' }], maxPage: 1, total: 3 })
    await flush()
    env.timers.advance(300)
    assert.deepEqual(env.fakeList.ids, ['b-1'])
    env.timers.advance(300)
    assert.equal(env.fakeList.status, 'end')
    assert.deepEqual(totals, [0, 9, 0, 3])

    // 卸载：未返回的请求与定时器全部失效
    env.render({ musicInfo: musicA, onUpdateTotal })
    assert.equal(env.calls.length, 3)
    assert.deepEqual(env.fakeList.ids, [], '切回歌曲 A 时先清空列表')
    env.unmount()
    env.calls[2].resolve({ comments: [{ id: 'late-a' }], maxPage: 1, total: 50 })
    await flush()
    env.timers.advance(2000)
    assert.deepEqual(env.fakeList.ids, [], '卸载后迟到的回包/定时器不得写入')
    assert.deepEqual(totals, [0, 9, 0, 3, 0])
  })

  test(`F-13 (${label}): 加载更多/刷新被更新的请求取代后回包不写入；刷新结果替换列表`, async() => {
    const env = mountComment(file, getCommentName)
    const totals = []
    const onUpdateTotal = total => totals.push(total)

    const element = env.render({ musicInfo: musicA, onUpdateTotal })
    env.calls[0].resolve({ comments: [{ id: 'a-1' }], maxPage: 3, total: 30 })
    await flush()
    env.timers.advance(300)
    env.timers.advance(300)
    assert.deepEqual(env.fakeList.ids, ['a-1'])
    assert.equal(env.fakeList.status, 'idle')

    // 加载第 2 页（挂起）后立即下拉刷新：旧的分页回包必须被丢弃
    element.props.onLoadMore()
    assert.equal(env.calls.length, 2)
    assert.equal(env.calls[1].page, 2)
    element.props.onRefresh()
    assert.equal(env.calls.length, 3)
    assert.equal(env.calls[2].page, 1)
    assert.equal(env.fakeList.status, 'refreshing')

    env.calls[1].resolve({ comments: [{ id: 'a-2-stale' }], maxPage: 3, total: 30 })
    await flush()
    env.timers.advance(1000)
    assert.deepEqual(env.fakeList.ids, ['a-1'])
    assert.equal(env.fakeList.status, 'refreshing')

    // 刷新返回：替换列表并按新的 maxPage 判定 end
    env.calls[2].resolve({ comments: [{ id: 'a-refreshed' }], maxPage: 1, total: 5 })
    await flush()
    assert.deepEqual(env.fakeList.ids, ['a-refreshed'])
    assert.equal(env.fakeList.status, 'end')
    assert.deepEqual(totals, [0, 30, 5])
  })

  test(`F-13 (${label}): 切到不支持评论的源时清空上一首歌的评论`, async() => {
    const env = mountComment(file, getCommentName)
    const totals = []
    const element = env.render({ musicInfo: musicA, onUpdateTotal: total => totals.push(total) })
    env.calls[0].resolve({ comments: [{ id: 'a-1' }], maxPage: 1, total: 1 })
    await flush()
    env.timers.advance(600)
    assert.deepEqual(env.fakeList.ids, ['a-1'])
    void element

    env.render({ musicInfo: musicUnsupported, onUpdateTotal: total => totals.push(total) })
    assert.equal(env.calls.length, 1, 'unsupported source must not issue a request')
    assert.deepEqual(env.fakeList.ids, [])
    assert.equal(env.fakeList.status, 'end')
  })
}
