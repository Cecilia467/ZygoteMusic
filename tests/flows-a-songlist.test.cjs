const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault } = require('./flows-a-helpers.cjs')

const ids = list => Array.from(list, item => item.id)
const mkSongs = (prefix, count, offset = 0) => Array.from({ length: count }, (_, index) => ({
  id: `${prefix}-${index + offset}`,
  songmid: `${prefix}-${index + offset}`,
  name: `song-${index + offset}`,
  singer: 'singer',
  source: 'mg',
  meta: { songId: `${prefix}-${index + offset}` },
}))

function createSonglistEnv({ pages, total, limit = 30 }) {
  const requests = []
  const sdk = {
    mg: {
      songList: {
        getListDetail: async(id, page) => {
          requests.push({ id, page })
          const raw = pages[page]
          if (!raw) throw new Error(`unexpected source page ${page}`)
          return {
            id,
            source: 'mg',
            page,
            total,
            limit,
            list: raw.map(item => ({ ...item })),
            info: {},
          }
        },
      },
    },
  }
  const songlistState = { sortList: {}, tags: {}, listInfo: {}, listDetailInfo: {} }
  const noop = () => {}
  const songlistActions = {
    setTags: noop,
    setListInfo: noop,
    setList: noop,
    clearList: noop,
    setListDetailInfo: noop,
    setListDetail: noop,
    clearListDetail: noop,
  }
  const core = loadTs('src/core/songlist.ts', {
    '@/store/songlist/state': esmDefault(songlistState),
    '@/store/songlist/action': esmDefault(songlistActions),
    '@/utils': {
      deduplicationList: list => {
        const seen = new Set()
        return list.filter(item => {
          if (seen.has(item.id)) return false
          seen.add(item.id)
          return true
        })
      },
      toNewMusicInfo: item => ({ ...item }),
    },
    '@/utils/musicSdk': esmDefault(sdk),
  })
  return { core, requests }
}

test('F-14: 源页不足 30 首时会向后补齐本地页，尾页可达且全量不截断', async() => {
  const env = createSonglistEnv({
    total: 90,
    pages: {
      1: mkSongs('p1', 20),
      2: mkSongs('p2', 30),
      3: mkSongs('p3', 40),
    },
  })
  // 第 1 页：源页 1 只有 20 首，继续取源页 2 的 10 首凑满本地 30 首。
  const page1 = await env.core.getListDetail('list1', 'mg', 1)
  assert.equal(page1.page, 1)
  assert.equal(page1.limit, 30)
  assert.equal(page1.list.length, 30)
  assert.equal(page1.maxPage, 3)
  assert.deepEqual(ids(page1.list), [
    ...mkSongs('p1', 20).map(song => song.id),
    ...mkSongs('p2', 10).map(song => song.id),
  ])
  assert.deepEqual(env.requests.map(req => req.page), [1, 2])

  // 第 2 页：源页 2 剩余 20 首 + 源页 3 前 10 首。
  const page2 = await env.core.getListDetail('list1', 'mg', 2)
  assert.equal(page2.page, 2)
  assert.equal(page2.list.length, 30)
  assert.deepEqual(ids(page2.list), [
    ...mkSongs('p2', 20, 10).map(song => song.id),
    ...mkSongs('p3', 10).map(song => song.id),
  ])
  assert.deepEqual(env.requests.map(req => req.page), [1, 2, 3])

  // 第 3 页直接消费源页 3 剩余的 30 首，不再新增源页请求。
  const page3 = await env.core.getListDetail('list1', 'mg', 3)
  assert.equal(page3.page, 3)
  assert.equal(page3.list.length, 30)
  assert.deepEqual(ids(page3.list), mkSongs('p3', 30, 10).map(song => song.id))
  assert.deepEqual(env.requests.map(req => req.page), [1, 2, 3])

  // 已缓存的页不再触发请求
  const cached1 = await env.core.getListDetail('list1', 'mg', 1)
  assert.equal(cached1.list.length, 30)
  assert.deepEqual(env.requests.map(req => req.page), [1, 2, 3])

  // 取全量：复用缓存，30 + 30 + 30 = 90，不能丢掉最后一页。
  const all = await env.core.getListDetailAll('mg', 'list1')
  assert.equal(all.length, 90)
  assert.deepEqual(env.requests.map(req => req.page), [1, 2, 3])
})

test('F-14: 源页去重后不足 30 首时向后补齐，本地页与全量结果正确', async() => {
  const rawPage1 = [...mkSongs('p1', 28), ...mkSongs('p1', 2)]
  const env = createSonglistEnv({
    total: 80,
    pages: {
      1: rawPage1,
      2: mkSongs('p2', 30),
      3: mkSongs('p3', 20),
    },
  })
  const page1 = await env.core.getListDetail('list1', 'mg', 1)
  // 源页 1 去重后 28 首，补源页 2 前 2 首。
  assert.equal(page1.list.length, 30)
  assert.equal(page1.page, 1)
  assert.deepEqual(ids(page1.list), [
    ...mkSongs('p1', 28).map(song => song.id),
    ...mkSongs('p2', 2).map(song => song.id),
  ])
  assert.deepEqual(env.requests.map(req => req.page), [1, 2])

  const page2 = await env.core.getListDetail('list1', 'mg', 2)
  assert.equal(page2.list.length, 30)
  assert.equal(page2.page, 2)
  assert.deepEqual(ids(page2.list), [
    ...mkSongs('p2', 28, 2).map(song => song.id),
    ...mkSongs('p3', 2).map(song => song.id),
  ])
  assert.deepEqual(env.requests.map(req => req.page), [1, 2, 3])

  const page3 = await env.core.getListDetail('list1', 'mg', 3)
  assert.equal(page3.list.length, 18)
  assert.deepEqual(ids(page3.list), mkSongs('p3', 18, 2).map(song => song.id))

  const all = await env.core.getListDetailAll('mg', 'list1')
  assert.equal(all.length, 78)
  assert.deepEqual(env.requests.map(req => req.page), [1, 2, 3])
})

test('F-14: total/limit 声称两页但首页仅 10 首时，本地第 1 页向后补齐 30 首', async() => {
  const env = createSonglistEnv({
    total: 50,
    pages: {
      1: mkSongs('p1', 10),
      2: mkSongs('p2', 40),
    },
  })
  const page1 = await env.core.getListDetail('list1', 'mg', 1)
  assert.equal(page1.list.length, 30)
  assert.equal(page1.page, 1)
  assert.equal(page1.maxPage, 2)
  assert.deepEqual(ids(page1.list), [
    ...mkSongs('p1', 10).map(song => song.id),
    ...mkSongs('p2', 20).map(song => song.id),
  ])
  assert.deepEqual(env.requests.map(req => req.page), [1, 2])

  const page2 = await env.core.getListDetail('list1', 'mg', 2)
  assert.equal(page2.list.length, 20)
  assert.equal(page2.page, 2)
  assert.deepEqual(ids(page2.list), mkSongs('p2', 20, 20).map(song => song.id))
  assert.deepEqual(env.requests.map(req => req.page), [1, 2])
  const all = await env.core.getListDetailAll('mg', 'list1')
  assert.equal(all.length, 50)
})

test('F-14: 单个源页返回超过 30 首时，余量暂存并与下一源页拼接；temp 缓存记录正确的 sourcePage 不重复请求源页', async() => {
  const env = createSonglistEnv({
    total: 90,
    pages: {
      1: mkSongs('p1', 35),
      2: mkSongs('p2', 30),
      3: mkSongs('p3', 25),
    },
  })
  // 源页 1 返回 35 首：第 1 页取前 30 首，余下 5 首暂存
  const page1 = await env.core.getListDetail('list1', 'mg', 1)
  assert.equal(page1.list.length, 30)
  assert.deepEqual(ids(page1.list).slice(0, 3), ['p1-0', 'p1-1', 'p1-2'])

  // 第 2 页 = 源页 1 余下 5 首 + 源页 2 前 25 首；缓存记录 sourcePage=2
  const page2 = await env.core.getListDetail('list1', 'mg', 2)
  assert.equal(page2.list.length, 30)
  assert.deepEqual(ids(page2.list).slice(0, 5), ['p1-30', 'p1-31', 'p1-32', 'p1-33', 'p1-34'])
  assert.deepEqual(ids(page2.list).slice(5), mkSongs('p2', 25).map(song => song.id))
  assert.deepEqual(env.requests.map(req => req.page), [1, 2])

  // 第 3 页必须请求源页 3（旧实现会把旧 sourcePage 写进 temp 拼接页，导致重复请求源页 2）
  const page3 = await env.core.getListDetail('list1', 'mg', 3)
  assert.equal(page3.list.length, 30)
  assert.deepEqual(ids(page3.list).slice(0, 5), ['p2-25', 'p2-26', 'p2-27', 'p2-28', 'p2-29'])
  assert.deepEqual(ids(page3.list).slice(5), mkSongs('p3', 25).map(song => song.id))
  assert.deepEqual(env.requests.map(req => req.page), [1, 2, 3])

  // 全量：90 首去重后仍为 90 首（无重复页），且不再新增源页请求
  const all = await env.core.getListDetailAll('mg', 'list1')
  assert.equal(all.length, 90)
  assert.deepEqual(env.requests.map(req => req.page), [1, 2, 3])
})

// ------------------------------------------------------------------- F-12

function createCollectEnv() {
  const calls = {
    createList: [],
    confirm: [],
    sync: [],
    toast: [],
    getListDetailAll: [],
  }
  const listState = { userList: [] }
  let confirmResult = false
  const tools = {
    confirmDialog: async options => {
      calls.confirm.push(options)
      return confirmResult
    },
    toMD5: value => 'md5_' + value,
    toast: message => calls.toast.push(message),
  }
  const coreList = {
    createList: async args => { calls.createList.push(args) },
    overwriteListMusics: async() => {},
    setTrialListIsPlaylistClone: () => {},
  }
  const { handleCollect } = loadTs('src/screens/SonglistDetail/listAction.ts', {
    '@/core/list': coreList,
    '@/core/player/player': { playList: async() => {} },
    '@/core/songlist': {
      getListDetail: async() => ({ list: [] }),
      getListDetailAll: async(source, id) => {
        calls.getListDetailAll.push({ source, id })
        return [{ id: 'song-1' }, { id: 'song-2' }]
      },
    },
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default', TEMP: 'temp', LOVE: 'love' } },
    '@/store/list/state': esmDefault(listState),
    '@/core/syncSourceList': esmDefault(async target => { calls.sync.push(target) }),
    '@/utils/listManage': { getListMusicSync: () => [] },
    '@/utils/tools': tools,
  }, { i18n: { t: (key, params) => params ? `${key}:${JSON.stringify(params)}` : key } })
  return {
    handleCollect,
    listState,
    calls,
    setConfirmResult(value) { confirmResult = value },
  }
}

test('F-12: 收藏歌单的重复检测按 source + 裸 sourceListId 命中，二次收藏走同步确认而不是重复创建', async() => {
  const env = createCollectEnv()
  // 写入方（handleCollect → createList）保存的是裸 id，sourceListId 不含 `${source}__` 前缀
  const existing = { id: 'kw_abc', name: '我的收藏歌单', source: 'kw', sourceListId: '12345' }
  env.listState.userList.push(existing)

  // 用户取消同步：不创建列表、不拉取全量、不写歌
  env.setConfirmResult(false)
  await env.handleCollect('12345', 'kw', '歌单名')
  assert.equal(env.calls.confirm.length, 1)
  assert.equal(env.calls.confirm[0].title, 'dialog_title_collect_songlist')
  assert.match(env.calls.confirm[0].message, /^duplicate_list_tip:/)
  assert.match(env.calls.confirm[0].message, /我的收藏歌单/)
  assert.equal(env.calls.createList.length, 0)
  assert.equal(env.calls.sync.length, 0)
  assert.equal(env.calls.getListDetailAll.length, 0)
  assert.equal(env.calls.toast.length, 0)

  // 用户确认同步：调用 syncSourceList(已有列表)，仍不重复 createList
  env.setConfirmResult(true)
  await env.handleCollect('12345', 'kw', '歌单名')
  assert.equal(env.calls.confirm.length, 2)
  assert.equal(env.calls.sync.length, 1)
  assert.equal(env.calls.sync[0], existing)
  assert.equal(env.calls.createList.length, 0)
  assert.equal(env.calls.getListDetailAll.length, 0)
  assert.equal(env.calls.toast.length, 0)
})

test('F-12: 不同源或不同歌单 id 不算重复；首次收藏写入裸 sourceListId，写入后再次收藏可命中查重', async() => {
  const env = createCollectEnv()
  // 同 id 不同源、同源不同 id 都不是重复收藏
  env.listState.userList.push(
    { id: 'kg_same', name: '酷狗同 id', source: 'kg', sourceListId: '12345' },
    { id: 'kw_other', name: '酷我其他歌单', source: 'kw', sourceListId: '99999' },
  )
  env.setConfirmResult(false)

  await env.handleCollect('12345', 'kw', '新歌单')
  assert.equal(env.calls.confirm.length, 0, '不应误判为重复收藏')
  assert.equal(env.calls.getListDetailAll.length, 1)
  assert.deepEqual(env.calls.getListDetailAll[0], { source: 'kw', id: '12345' })
  assert.equal(env.calls.createList.length, 1)
  const created = env.calls.createList[0]
  assert.equal(created.name, '新歌单')
  assert.equal(created.source, 'kw')
  assert.equal(created.sourceListId, '12345', '写入方必须保存裸歌单 id，与查重/同步语义一致')
  assert.equal(created.id, 'kw_md5_kw__12345')
  assert.deepEqual(created.list.map(song => song.id), ['song-1', 'song-2'])
  assert.deepEqual(env.calls.toast, ['collect_success'])

  // 模拟 createList 把新列表写入 userList（与写入方 sourceListId 保持一致）
  env.listState.userList.push({ id: created.id, name: created.name, source: created.source, sourceListId: created.sourceListId })
  env.setConfirmResult(true)
  await env.handleCollect('12345', 'kw', '新歌单')
  assert.equal(env.calls.confirm.length, 1, '写入后再收藏必须命中查重')
  assert.equal(env.calls.createList.length, 1, '重复收藏不得再次 createList/addListMusics')
  assert.equal(env.calls.sync.length, 1)
  assert.equal(env.calls.sync[0].id, created.id)
})
