const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault, deferred, waitFor } = require('./flows-a-helpers.cjs')

const ids = list => Array.from(list, item => item.id)
const dedupe = list => {
  const seen = new Set()
  return list.filter(item => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

// ---------------------------------------------------------------------------
// 分页：榜单/歌单本地页不再按 total/30 反推，而是按源页顺序补齐到 30 首
// ---------------------------------------------------------------------------

test('SD-04: bd 排行榜每源页 20 首时，本地按 30 首/页补齐，全量不截断', async() => {
  const mk = (prefix, count, offset = 0) => Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index + offset}`,
    name: `song-${index + offset}`,
    singer: 's',
    source: 'bd',
    meta: { songId: `${prefix}-${index + offset}` },
  }))
  const sourcePages = { 1: mk('p1', 20), 2: mk('p2', 20), 3: mk('p3', 20), 4: mk('p4', 20), 5: mk('p5', 20) }
  const requests = []
  const sdk = {
    bd: {
      leaderboard: {
        getList: async(id, page) => {
          requests.push(page)
          return { id, source: 'bd', page, total: 100, limit: 20, list: sourcePages[page].map(item => ({ ...item })) }
        },
      },
    },
  }
  const state = { listDetailInfo: { list: [], total: 0, maxPage: 1, page: 1, source: null, limit: 30, key: null, id: '' }, boards: {} }
  const action = loadTs('src/store/leaderboard/action.ts', {
    './state': esmDefault(state),
    '@/utils': { deduplicationList: dedupe },
  }).default
  const core = loadTs('src/core/leaderboard.ts', {
    '@/store/leaderboard/state': esmDefault(state),
    '@/store/leaderboard/action': esmDefault(action),
    '@/utils': { deduplicationList: dedupe, toNewMusicInfo: item => ({ ...item }) },
    '@/utils/musicSdk': esmDefault(sdk),
  })

  const page1 = await core.getListDetail('bd__board', 1)
  const info = action.setListDetail(page1, 'bd__board', 1)
  assert.equal(page1.list.length, 30)
  assert.equal(info.maxPage, 4)
  assert.equal(info.limit, 30)
  assert.deepEqual(requests, [1, 2])

  const all = await core.getListDetailAll('bd__board')
  assert.equal(all.length, 100)
  assert.deepEqual(requests, [1, 2, 3, 4, 5])
  assert.deepEqual(ids(all), [
    ...sourcePages[1], ...sourcePages[2], ...sourcePages[3], ...sourcePages[4], ...sourcePages[5],
  ].map(item => item.id))

  const page4 = await core.getListDetail('bd__board', 4)
  assert.equal(page4.list.length, 10)
  assert.deepEqual(ids(page4.list), sourcePages[5].slice(10).map(item => item.id))
})

test('SD-05: 歌单 20/30/40 源页按 30 首本地页补齐，全量 90 首不丢尾页', async() => {
  const mk = (prefix, count, offset = 0) => Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index + offset}`,
    name: `song-${index + offset}`,
    singer: 's',
    source: 'mg',
    meta: { songId: `${prefix}-${index + offset}` },
  }))
  const pages = { 1: mk('p1', 20), 2: mk('p2', 30), 3: mk('p3', 40) }
  const requests = []
  const sdk = {
    mg: {
      songList: {
        getListDetail: async(id, page) => {
          requests.push(page)
          return { id, source: 'mg', page, total: 90, limit: 30, list: pages[page].map(item => ({ ...item })), info: {} }
        },
      },
    },
  }
  const state = { sortList: {}, tags: {}, listInfo: {}, listDetailInfo: {} }
  const noop = () => {}
  const action = { setTags: noop, setListInfo: noop, setList: noop, clearList: noop, setListDetailInfo: noop, setListDetail: noop, clearListDetail: noop }
  const core = loadTs('src/core/songlist.ts', {
    '@/store/songlist/state': esmDefault(state),
    '@/store/songlist/action': esmDefault(action),
    '@/utils': { deduplicationList: dedupe, toNewMusicInfo: item => ({ ...item }) },
    '@/utils/musicSdk': esmDefault(sdk),
  })

  const page1 = await core.getListDetail('list1', 'mg', 1)
  assert.equal(page1.list.length, 30)
  assert.equal(page1.maxPage, 3)
  const page2 = await core.getListDetail('list1', 'mg', 2)
  assert.equal(page2.list.length, 30)
  const page3 = await core.getListDetail('list1', 'mg', 3)
  assert.equal(page3.list.length, 30)
  const all = await core.getListDetailAll('mg', 'list1')
  assert.equal(all.length, 90)
  assert.deepEqual(requests, [1, 2, 3])
})

test('SD-10: 歌单广场刷新第 1 页时清除同列表的第 2..N 页缓存', async() => {
  const calls = []
  let version = 1
  const sdk = {
    mg: {
      songList: {
        getList: async(sortId, tagId, page) => {
          calls.push(page)
          return { list: [{ id: `v${version}-p${page}`, name: 'x', source: 'mg', author: 'a' }], total: 90, limit: 30, source: 'mg', page }
        },
      },
    },
  }
  const state = { sortList: {}, tags: {}, listInfo: {}, listDetailInfo: {} }
  const noop = () => {}
  const action = { setTags: noop, setListInfo: noop, setList: noop, clearList: noop, setListDetailInfo: noop, setListDetail: noop, clearListDetail: noop }
  const core = loadTs('src/core/songlist.ts', {
    '@/store/songlist/state': esmDefault(state),
    '@/store/songlist/action': esmDefault(action),
    '@/utils': { deduplicationList: dedupe, toNewMusicInfo: item => ({ ...item }) },
    '@/utils/musicSdk': esmDefault(sdk),
  })

  await core.getList('mg', '', 'new', 1)
  const oldPage2 = await core.getList('mg', '', 'new', 2)
  assert.equal(oldPage2.list[0].id, 'v1-p2')
  version = 2
  const refreshed = await core.getList('mg', '', 'new', 1, true)
  assert.equal(refreshed.list[0].id, 'v2-p1')
  const newPage2 = await core.getList('mg', '', 'new', 2)
  assert.equal(newPage2.list[0].id, 'v2-p2')
  assert.deepEqual(calls, [1, 2, 1, 2])
})

// ---------------------------------------------------------------------------
// 搜索歌单 store：去重、清空后 limit/maxPages 复位
// ---------------------------------------------------------------------------

test('SD-24/SD-30: 歌单搜索分页按 id 去重，clearListInfo 恢复 limit=18 并清 maxPages', () => {
  const state = {
    listInfos: {
      kw: { page: 1, limit: 18, total: 0, list: [], key: null, tagId: '', sortId: '' },
    },
    maxPages: { kw: 5 },
  }
  const actions = loadTs('src/store/search/songlist/action.ts', {
    './state': esmDefault(state),
  }).default

  actions.setListInfo({ list: [{ id: 'a' }, { id: 'a' }, { id: 'b' }], limit: 18, total: 50, source: 'kw' }, 1)
  assert.deepEqual(ids(state.listInfos.kw.list), ['a', 'b'])
  actions.setListInfo({ list: [{ id: 'b' }, { id: 'c' }], limit: 18, total: 50, source: 'kw' }, 2)
  assert.deepEqual(ids(state.listInfos.kw.list), ['a', 'b', 'c'])

  actions.clearListInfo('kw')
  assert.equal(state.listInfos.kw.limit, 18)
  assert.equal(state.listInfos.kw.page, 1)
  assert.equal(state.listInfos.kw.list.length, 0)
  assert.equal(state.maxPages.kw, 0)
})

test('SD-05/SD-30: 歌单广场 store 合并去重并使用 core 返回的 maxPage', () => {
  const state = {
    listInfo: { list: [], total: 0, page: 1, limit: 30, maxPage: 1, key: null, source: 'kw', tagId: '', sortId: '' },
    listDetailInfo: { list: [], id: '', total: 0, page: 1, limit: 30, maxPage: 1, key: null, source: 'kw', info: {} },
  }
  const actions = loadTs('src/store/songlist/action.ts', {
    './state': esmDefault(state),
  }).default

  actions.setList({ list: [{ id: 'a' }, { id: 'a' }, { id: 'b' }], total: 60, page: 1, limit: 30, maxPage: 2, key: null, source: 'kw', tagId: '', sortId: '' }, '', 'new', 1)
  assert.deepEqual(ids(state.listInfo.list), ['a', 'b'])
  assert.equal(state.listInfo.maxPage, 2)

  actions.setListDetail({ list: [{ id: 's1' }, { id: 's2' }], total: 100, page: 1, limit: 30, maxPage: 4, key: null, source: 'bd', id: 'bd__1', info: {} }, 'bd__1', 1)
  assert.equal(state.listDetailInfo.maxPage, 4)
})

// ---------------------------------------------------------------------------
// 下载：任务文件归属 / 复制阶段暂停 / Android 侧车 / 覆盖模式保留旧文件
// ---------------------------------------------------------------------------

function createDownloadEnv(config = {}) {
  const savePath = config.savePath ?? 'local:/Music'
  const setting = {
    'download.enable': true,
    'download.savePath': savePath,
    'download.isUseOtherSource': false,
    'download.skipExistFile': config.skipExistFile ?? true,
    'download.isEmbedPic': false,
    'download.isEmbedLyric': config.isEmbedLyric ?? false,
    'download.isEmbedLyricT': false,
    'download.isEmbedLyricR': false,
    'download.isDownloadLrc': config.isDownloadLrc ?? false,
    'download.isDownloadTLrc': false,
    'download.isDownloadRLrc': false,
    'download.lrcFormat': 'utf8',
    'download.fileName': '歌名 - 歌手',
    'download.isSavePathGroupByListName': false,
    'download.maxDownloadNum': 3,
    'list.addMusicLocationType': 'top',
    'player.playQuality': '128k',
  }
  const downloadState = { downloadList: [], isInitedList: true }
  const files = new Map()
  const writes = []
  const downloads = []
  let nextJobId = 1
  let copyGate = null
  let copyStarted = 0
  const dirOf = filePath => filePath.substring(0, filePath.lastIndexOf('/'))
  const baseName = filePath => filePath.substring(filePath.lastIndexOf('/') + 1)
  const dirEntries = dir => {
    if (!files.has(dir)) files.set(dir, [])
    return files.get(dir)
  }

  const downloadFile = (url, path, options) => {
    const d = deferred()
    const call = { jobId: nextJobId++, url, path, options, resolve: d.resolve, reject: d.reject }
    downloads.push(call)
    if (config.onDownload) config.onDownload(call)
    return { jobId: call.jobId, promise: d.promise }
  }
  const fs = {
    temporaryDirectoryPath: 'tmp:',
    privateStorageDirectoryPath: 'private:/',
    downloadFile,
    stopDownload() {},
    copyFile: async(from, to) => {
      copyStarted++
      if (copyGate) await copyGate.promise
      const entry = { name: baseName(to), path: to, isFile: true }
      const list = dirEntries(dirOf(to))
      const old = list.findIndex(file => file.name === entry.name)
      if (old >= 0) list.splice(old, 1)
      list.push(entry)
    },
    mkdir: async path => ({ path }),
    selectManagedFolder: async() => ({ isDirectory: true, path: savePath }),
    stat: async() => ({ isDirectory: true, canRead: true }),
    unlink: async path => {
      for (const list of files.values()) {
        const index = list.findIndex(file => file.path === path)
        if (index >= 0) list.splice(index, 1)
      }
    },
    writeFile: async(path, data, encoding) => { writes.push({ path, data, encoding }) },
  }
  const fsForUtils = {
    extname: name => name.lastIndexOf('.') > 0 ? name.substring(name.lastIndexOf('.') + 1).toLowerCase() : '',
    mkdir: fs.mkdir,
    readDir: async dir => [...(files.get(dir) ?? [])],
    unlink: fs.unlink,
    writeFile: fs.writeFile,
  }
  const lx = { qualityList: { kw: ['128k', '320k', 'flac', 'flac24bit'] } }
  const i18n = { t: (key, params) => params ? `${key}:${JSON.stringify(params)}` : key }
  const downloadUtils = loadTs('src/core/download/utils.ts', {
    'iconv-lite': { encode: () => Buffer.from('') },
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp' } },
    '@/store/list/state': esmDefault({ userList: [] }),
    '@/store/setting/state': esmDefault({ setting }),
    '@/utils/common': { filterFileName: name => name.replace(/[\\/:*?"<>|]/g, '') },
    '@/utils/fs': fsForUtils,
    '@/utils/lrcTools': { buildLyrics: () => '' },
    '@/utils/tools': { formatMusicName: (format, name, singer) => format.replace('歌手', singer).replace('歌名', name) },
  }, { lx, i18n })
  const downloadActions = {
    emitUpdate() {},
    addTasks(tasks) { downloadState.downloadList.push(...tasks) },
    removeTasks(ids) {
      const idSet = new Set(ids)
      downloadState.downloadList = downloadState.downloadList.filter(task => !idSet.has(task.id))
    },
    updateTask() {},
  }
  const online = {
    getMusicUrl: async() => config.getMusicUrl ? config.getMusicUrl() : 'http://cdn.example/song.mp3',
    getLyricInfo: async() => config.lyricInfo ?? null,
    getPicUrl: async() => null,
  }
  const mediaMock = {
    writeMediaTags: async() => config.writeMediaTagsImpl ? config.writeMediaTagsImpl() : true,
    writeMetadata: async() => {},
    writePic: async() => {},
    writeLyric: async() => {},
  }
  const index = loadTs('src/core/download/index.ts', {
    '@/core/music/online': online,
    'react-native': { Platform: { OS: config.platform ?? 'android' } },
    '@/core/music/utils': { getPlayQuality: () => '128k' },
    '@/core/common': { updateSetting() {} },
    '@/store/download/action': downloadActions,
    '@/store/download/state': esmDefault(downloadState),
    '@/store/setting/state': esmDefault({ setting }),
    '@/utils/data': { getDownloadList: async() => [], getSelectedManagedFolder: async() => null, setSelectedManagedFolder: async() => {} },
    '@/utils/fs': fs,
    '@/utils/common': { sizeFormate: bytes => `${bytes}B`, throttle: fn => fn },
    '@/utils/localMediaMetadata': mediaMock,
    '@/utils/musicSdk/bili/headers': { BILI_REQUEST_HEADERS: {} },
    '@/utils/lrcTools': { buildLyrics: () => '[00:00.00]hello' },
    '@/utils/tools': { toast() {} },
    '@/utils/log': { log: { warn() {}, error() {}, info() {} } },
    './utils': downloadUtils,
  }, { i18n, lx, console: { log() {}, warn() {}, error() {} } })

  return {
    index,
    setting,
    downloadState,
    downloads,
    writes,
    dirFiles: dir => [...(files.get(dir) ?? [])],
    setCopyGate(gate) { copyGate = gate },
    get copyStarted() { return copyStarted },
    putFile(dir, name) {
      const list = dirEntries(dir)
      list.push({ name, path: `${dir}/${name}`, isFile: true })
    },
    makeTask(musicInfo, quality = '128k') {
      return index.createDownloadInfo({
        id: 'kw_m1',
        name: '歌名',
        singer: '歌手',
        source: 'kw',
        interval: '03:00',
        meta: { songId: 'm1', albumName: '', picUrl: '', _qualitys: { '128k': { size: '1MB' }, '320k': { size: '2MB' } }, qualitys: [] },
        ...musicInfo,
      }, quality)
    },
  }
}

test('SD-02: 移除因目标文件已存在而失败的任务，不删除用户已有/其他任务的成品', async() => {
  const env = createDownloadEnv()
  const task = env.makeTask({ id: 'kw_a', name: '同名歌曲', singer: '同一歌手' })
  env.downloadState.downloadList.push(task)

  env.index.startDownloadTasks([task])
  await waitFor(() => env.downloads.length === 1, 'download started')
  // 下载进行期间目标路径出现了已有成品（例如另一任务刚完成或用户放入）
  env.putFile('local:/Music', '同名歌曲 - 同一歌手.mp3')
  env.downloads[0].options.progress({ bytesWritten: 2048, contentLength: 2048 })
  env.downloads[0].resolve({ statusCode: 200, bytesWritten: 2048 })
  await waitFor(() => task.status === 'error', 'task failed on second existence check')

  assert.deepEqual(env.dirFiles('local:/Music').map(file => file.name), ['同名歌曲 - 同一歌手.mp3'])
  env.index.removeDownloadTasks([task.id])
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(env.dirFiles('local:/Music').map(file => file.name), ['同名歌曲 - 同一歌手.mp3'], '失败任务不能删除不是自己写出的目标文件')
})

test('SD-06: 同名目标文件的并发任务自动使用不同文件名，两个成品都保留', async() => {
  const env = createDownloadEnv()
  const first = env.makeTask({ id: 'kw_a', name: '同名歌曲', singer: '同一歌手' })
  const second = env.makeTask({ id: 'kw_b', name: '同名歌曲', singer: '同一歌手' })
  env.downloadState.downloadList.push(first, second)

  env.index.startDownloadTasks([first, second])
  await waitFor(() => env.downloads.length === 2, 'both downloads started')
  assert.notEqual(first.metadata.filePath, second.metadata.filePath, '并发同名任务应分配到不同目标路径')

  for (const call of env.downloads) {
    call.options.progress({ bytesWritten: 2048, contentLength: 2048 })
    call.resolve({ statusCode: 200, bytesWritten: 2048 })
  }
  await waitFor(() => first.status === 'completed' && second.status === 'completed', 'both tasks completed')
  assert.deepEqual(env.dirFiles('local:/Music').map(file => file.name).sort(), [
    '同名歌曲 - 同一歌手 (2).mp3',
    '同名歌曲 - 同一歌手.mp3',
  ])
})

test('SD-07: 复制成品期间暂停任务，不应继续变成 completed 或留下成品文件', async() => {
  const env = createDownloadEnv()
  const gate = deferred()
  env.setCopyGate(gate)
  const task = env.makeTask({})
  env.downloadState.downloadList.push(task)

  env.index.startDownloadTasks([task])
  await waitFor(() => env.downloads.length === 1, 'download started')
  env.downloads[0].options.progress({ bytesWritten: 2048, contentLength: 2048 })
  env.downloads[0].resolve({ statusCode: 200, bytesWritten: 2048 })
  await waitFor(() => env.copyStarted === 1, 'copy started')

  env.index.pauseDownloadTasks([task])
  assert.equal(task.status, 'pause')
  gate.resolve()
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(task.status, 'pause')
  assert.equal(task.isComplate, false)
  assert.deepEqual(env.dirFiles('local:/Music'), [], '暂停后不应留下复制了一半/已复制的成品')
})

test('SD-09: Android 非嵌入容器开启嵌入歌词时，补写成品 .lrc 侧车', async() => {
  const env = createDownloadEnv({
    platform: 'android',
    isEmbedLyric: true,
    isDownloadLrc: false,
    lyricInfo: { lyric: 'hello' },
    getMusicUrl: () => 'http://cdn.example/song.aac',
    writeMediaTagsImpl: () => undefined,
  })
  const task = env.makeTask({})
  env.downloadState.downloadList.push(task)
  env.index.startDownloadTasks([task])
  await waitFor(() => env.downloads.length === 1, 'download started')
  env.downloads[0].resolve({ statusCode: 200, bytesWritten: 2048 })
  await waitFor(() => task.status === 'completed', 'task completed')

  const sidecars = env.writes.filter(write => write.path.endsWith('.lrc'))
  assert.deepEqual(sidecars.map(write => write.path), ['local:/Music/歌名 - 歌手.lrc'])
  assert.equal(sidecars[0].data, '[00:00.00]hello')
})

test('SD-07: 复制成品期间移除任务，不应留下孤儿成品文件', async() => {
  const env = createDownloadEnv()
  const gate = deferred()
  env.setCopyGate(gate)
  const task = env.makeTask({})
  env.downloadState.downloadList.push(task)

  env.index.startDownloadTasks([task])
  await waitFor(() => env.downloads.length === 1, 'download started')
  env.downloads[0].options.progress({ bytesWritten: 2048, contentLength: 2048 })
  env.downloads[0].resolve({ statusCode: 200, bytesWritten: 2048 })
  await waitFor(() => env.copyStarted === 1, 'copy started')

  env.index.removeDownloadTasks([task.id])
  gate.resolve()
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(env.downloadState.downloadList.length, 0)
  assert.notEqual(task.status, 'completed')
  assert.deepEqual(env.dirFiles('local:/Music'), [], '移除后 copyFile 刚写出的成品应被清理')
})

test('SD-08: skipExistFile=false 时下载失败应保留原有同名成品', async() => {
  const env = createDownloadEnv({
    skipExistFile: false,
    onDownload: call => call.reject(new Error('network down')),
  })
  env.putFile('local:/Music', '歌名 - 歌手.mp3')
  const task = env.makeTask({})
  env.downloadState.downloadList.push(task)
  env.index.startDownloadTasks([task])
  // 首次失败后会刷新 URL 并重试 2 次，onDownload 已让所有尝试失败
  await waitFor(() => task.status === 'error', 'task failed')
  assert.deepEqual(env.dirFiles('local:/Music').map(file => file.name), ['歌名 - 歌手.mp3'], '下载失败不能提前删除旧文件')
})

test('SD-03: store.addTasks 对同 id 任务去重，避免下载列表出现重复任务', () => {
  const state = { downloadList: [], isInitedList: true }
  const action = loadTs('src/store/download/action.ts', {
    './state': esmDefault(state),
    '@/utils/data': { saveDownloadList() {} },
    '@/utils/common': { arrPush: (list, items) => { list.push(...items) }, arrUnshift: (list, items) => { list.unshift(...items) } },
  }, { app_event: { downloadListUpdate() {} } })
  const task = { id: 't1' }
  action.addTasks([task], 'bottom')
  action.addTasks([{ id: 't1' }, { id: 't2' }], 'top')
  assert.deepEqual(ids(state.downloadList).sort(), ['t1', 't2'])
})
