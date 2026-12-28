const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault, deferred, flush, waitFor } = require('./flows-a-helpers.cjs')

const SAVE_PATH = 'local:/Music'

function createDownloadEnv(config = {}) {
  const savePath = config.savePath ?? SAVE_PATH
  const settingState = {
    setting: {
      'common.apiSource': 'kw',
      'download.enable': true,
      'download.savePath': savePath,
      'download.isUseOtherSource': false,
      'download.skipExistFile': false,
      'download.isEmbedPic': config.isEmbedPic ?? false,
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
    },
  }
  const downloadState = { downloadList: [], isInitedList: true }
  const files = new Map() // dir -> [{ name, path, isFile }]
  const dirs = new Set([savePath].filter(Boolean))
  const dirEntries = dir => {
    if (!files.has(dir)) files.set(dir, [])
    return files.get(dir)
  }
  const dirOf = filePath => {
    const index = filePath.lastIndexOf('/')
    return index < 0 ? '' : filePath.substring(0, index)
  }
  const baseName = filePath => filePath.substring(filePath.lastIndexOf('/') + 1)

  const downloads = []
  const copies = []
  const unlinked = []
  const writes = []
  const mkdirs = []
  const toasts = []
  const logs = []
  const stoppedJobs = []
  const mediaCalls = []
  const getMusicUrlCalls = []
  let nextJobId = 1

  const downloadFile = (url, path, options) => {
    const jobId = nextJobId++
    const d = deferred()
    const call = { jobId, url, path, options, resolve: res => d.resolve(res), reject: err => d.reject(err) }
    downloads.push(call)
    if (config.onDownload) config.onDownload(call)
    return { jobId, promise: d.promise }
  }

  const fsMock = {
    temporaryDirectoryPath: 'tmp:',
    privateStorageDirectoryPath: 'private:/',
    copyFile: async(from, to) => {
      copies.push({ from, to })
      const dir = dirOf(to)
      const entry = { name: baseName(to), path: to, isFile: true }
      const list = dirEntries(dir)
      const old = list.findIndex(file => file.name === entry.name)
      if (old >= 0) list.splice(old, 1)
      list.push(entry)
    },
    downloadFile,
    mkdir: async path => {
      mkdirs.push(path)
      dirs.add(path)
      return { path }
    },
    selectManagedFolder: async() => {
      if (config.selectFolder) return config.selectFolder()
      return { isDirectory: true, path: savePath }
    },
    stat: async path => {
      if (!dirs.has(path)) throw new Error('ENOENT ' + path)
      return { isDirectory: true, canRead: true }
    },
    stopDownload: jobId => {
      stoppedJobs.push(jobId)
    },
    unlink: async path => {
      unlinked.push(path)
    },
    writeFile: async(path, data, encoding) => {
      writes.push({ path, data, encoding })
    },
  }

  const fsForUtils = {
    extname: name => name.lastIndexOf('.') > 0 ? name.substring(name.lastIndexOf('.') + 1).toLowerCase() : '',
    mkdir: fsMock.mkdir,
    readDir: async dir => [...(files.get(dir) ?? [])],
    unlink: fsMock.unlink,
    writeFile: fsMock.writeFile,
  }

  const lx = { qualityList: { kw: ['128k', '320k', 'flac', 'flac24bit'] } }
  const i18n = { t: (key, params) => params ? `${key}:${JSON.stringify(params)}` : key }
  const downloadUtils = loadTs('src/core/download/utils.ts', {
    'iconv-lite': { encode: () => Buffer.from('') },
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp' } },
    '@/store/list/state': esmDefault({ userList: [] }),
    '@/store/setting/state': esmDefault(settingState),
    '@/utils/common': { filterFileName: name => name.replace(/[\\/:*?"<>|]/g, '') },
    '@/utils/fs': fsForUtils,
    '@/utils/lrcTools': { buildLyrics: () => '' },
    '@/utils/tools': { formatMusicName: (format, name, singer) => format.replace('歌手', singer).replace('歌名', name) },
  }, { lx, i18n })

  assert.equal(downloadUtils.getFileExt('https://cdn.example/audio.m4s?deadline=1', '128k'), 'm4a', 'DASH audio m4s downloads use the m4a extension')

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
    getMusicUrl: async params => {
      getMusicUrlCalls.push(params)
      return config.getMusicUrl ? config.getMusicUrl(params) : 'http://cdn.example/song.mp3'
    },
    getLyricInfo: async() => config.lyricInfo ?? null,
    getPicUrl: async() => 'http://cdn.example/pic.jpg',
  }

  const mediaMock = {
    writeMediaTags: async(filePath, patch) => {
      mediaCalls.push({ filePath, patch })
      if (config.writeMediaTagsImpl) return config.writeMediaTagsImpl(filePath, patch)
      return true
    },
    writeMetadata: async(...args) => { mediaCalls.push({ fn: 'writeMetadata', args }) },
    writePic: async(...args) => { mediaCalls.push({ fn: 'writePic', args }) },
    writeLyric: async(...args) => { mediaCalls.push({ fn: 'writeLyric', args }) },
  }

  const index = loadTs('src/core/download/index.ts', {
    '@/core/music/online': online,
    'react-native': { Platform: { OS: config.platform ?? 'android' } },
    '@/core/music/utils': { getPlayQuality: () => '128k' },
    '@/core/common': { updateSetting(patch) { Object.assign(settingState.setting, patch) } },
    '@/store/download/action': downloadActions,
    '@/store/download/state': esmDefault(downloadState),
    '@/store/setting/state': esmDefault(settingState),
    '@/utils/data': { getDownloadList: async() => [], getSelectedManagedFolder: async() => null, setSelectedManagedFolder: async() => {} },
    '@/utils/fs': fsMock,
    '@/utils/common': { sizeFormate: bytes => `${bytes}B`, throttle: fn => fn },
    '@/utils/localMediaMetadata': mediaMock,
    '@/utils/musicSdk/bili/headers': { BILI_REQUEST_HEADERS: { 'User-Agent': 'test', Referer: 'https://www.bilibili.com/' } },
    '@/utils/lrcTools': { buildLyrics: (info, t, r) => info?.lyric ? `[00:00.00]${info.lyric}` : '' },
    '@/utils/tools': { toast: (...args) => toasts.push(args) },
    '@/utils/log': { log: { warn: (...args) => logs.push(args.join(' ')), error: (...args) => logs.push(args.join(' ')), info() {} } },
    './utils': downloadUtils,
  }, {
    i18n,
    lx,
    console: { log() {}, warn() {}, error() {} },
  })

  const makeMusicInfo = (overrides = {}) => ({
    id: 'kw_m1',
    name: '歌名',
    singer: '歌手',
    source: 'kw',
    interval: '03:00',
    meta: {
      songId: 'm1',
      albumName: '专辑',
      picUrl: '',
      _qualitys: { '128k': { size: '1MB' }, '320k': { size: '2MB' }, flac: { size: '3MB' } },
      qualitys: [],
    },
    ...overrides,
  })

  return {
    index,
    settingState,
    downloadState,
    dirs,
    dirFiles: dir => [...(files.get(dir) ?? [])],
    downloads,
    copies,
    unlinked,
    writes,
    mkdirs,
    toasts,
    logs,
    stoppedJobs,
    mediaCalls,
    getMusicUrlCalls,
    makeMusicInfo,
    createTask(quality = '128k', overrides) {
      return index.createDownloadInfo(makeMusicInfo(overrides), quality)
    },
    async waitFor(predicate, label = 'download state') {
      await waitFor(predicate, { label })
    },
  }
}

test('F-06: 开始下载时取消保存目录选择 -> 任务恢复暂停并提示，可再次继续/重试', async() => {
  let selected = null
  const env = createDownloadEnv({
    savePath: '',
    selectFolder: async() => selected,
    onDownload: call => call.resolve({ statusCode: 200, bytesWritten: 1024 }),
  })
  const task = env.createTask()
  assert.equal(task.status, 'waiting')
  env.downloadState.downloadList.push(task)
  env.index.startDownloadTasks([task])
  await flush(20)

  // 旧行为：任务停在 run 且 runningTasks 已清空，继续/重试均不再处理
  assert.equal(task.status, 'pause')
  assert.equal(task.statusText, 'download_task_status_paused')
  assert.equal(env.downloads.length, 0)
  assert.equal(env.toasts.length, 1)
  assert.equal(env.toasts[0][0], 'download_select_folder_canceled')
  assert.equal(env.settingState.setting['download.savePath'], '')

  // 用户重新选择目录后，“继续/重试”可以正常启动并完成
  selected = { isDirectory: true, path: SAVE_PATH }
  env.dirs.add(SAVE_PATH)
  env.index.startDownloadTasks([task])
  await env.waitFor(() => task.status === 'completed', 'retry completes')
  assert.equal(task.status, 'completed')
  assert.equal(env.settingState.setting['download.savePath'], SAVE_PATH)
  assert.equal(env.downloads.length, 1)
  assert.deepEqual(env.copies.map(copy => copy.to), [`${SAVE_PATH}/歌名 - 歌手.mp3`])
})

test('F-06: 错误状态任务重试时取消目录选择 -> 回到暂停而不是假运行', async() => {
  const env = createDownloadEnv({
    savePath: '',
    selectFolder: async() => null,
  })
  const task = env.createTask()
  task.status = 'error'
  task.statusText = 'download_task_status_error'
  env.downloadState.downloadList.push(task)
  env.index.retryDownloadTasks([task])
  // retry 先把任务置为 waiting 再由 checkStartTask 启动
  await flush(20)
  assert.equal(task.status, 'pause')
  assert.equal(env.downloads.length, 0)
  assert.equal(env.toasts.length, 1)
  assert.equal(env.toasts[0][0], 'download_select_folder_canceled')
})

test('F-07: 失败重试刷新 URL 后扩展名/文件名变化，filePath 同步更新，落盘文件与任务记录一致', async() => {
  const env = createDownloadEnv({
    savePath: SAVE_PATH,
    getMusicUrl: async({ isRefresh }) => {
      // 首次 URL 无扩展名 -> 按音质回退 mp3；刷新后的 URL 为 .flac
      return isRefresh ? 'http://cdn.example/b.flac' : 'http://cdn.example/a'
    },
    onDownload: call => {
      if (env.downloads.length === 1) call.reject(new Error('connection reset'))
      else call.resolve({ statusCode: 200, bytesWritten: 2048 })
    },
  })
  const task = env.createTask('128k')
  assert.equal(task.metadata.ext, 'mp3')
  assert.equal(task.metadata.fileName, '歌名 - 歌手.mp3')
  env.downloadState.downloadList.push(task)
  env.index.startDownloadTasks([task])
  await env.waitFor(() => task.status === 'completed' || task.status === 'error', 'download finishes')

  assert.equal(task.status, 'completed')
  assert.equal(task.metadata.ext, 'flac')
  assert.equal(task.metadata.fileName, '歌名 - 歌手.flac')
  assert.equal(task.metadata.filePath, `${SAVE_PATH}/歌名 - 歌手.flac`)
  assert.equal(env.downloads.length, 2)
  assert.ok(env.getMusicUrlCalls.every(call => call.forDownload === true), 'download tasks must request audio-only URLs')
  assert.equal(env.downloads[0].url, 'http://cdn.example/a')
  assert.match(env.downloads[0].path, /\.mp3$/)
  assert.equal(env.downloads[1].url, 'http://cdn.example/b.flac')
  // 重试使用新扩展名的临时文件
  assert.match(env.downloads[1].path, /\.flac$/)
  // copyFile 写入新的 filePath（.flac），旧文件名不会落盘
  assert.deepEqual(env.copies, [{ from: env.downloads[1].path, to: `${SAVE_PATH}/歌名 - 歌手.flac` }])
  assert.deepEqual(env.dirFiles(SAVE_PATH).map(file => file.name), ['歌名 - 歌手.flac'])
  // getDownloadFilePath 用 getFileDir(filePath) + 最新 fileName 能命中文件
  assert.equal(await env.index.getDownloadFilePath(task), `${SAVE_PATH}/歌名 - 歌手.flac`)
  // 标签批量写入只调用一次，且使用刷新后的 .flac 临时文件
  assert.equal(env.mediaCalls.length, 1)
  assert.equal(env.mediaCalls[0].filePath, env.downloads[1].path)
  assert.equal(env.mediaCalls[0].patch.metadata.name, '歌名')
  assert.equal(env.mediaCalls[0].patch.metadata.singer, '歌手')
  assert.equal(env.mediaCalls[0].patch.metadata.albumName, '专辑')
})

test('F-08: 刷新链接等待期间暂停任务，返回后不会启动新一轮完整下载；恢复后可正常完成', async() => {
  const refresh = deferred()
  const env = createDownloadEnv({
    savePath: SAVE_PATH,
    getMusicUrl: async({ isRefresh }) => {
      if (!isRefresh) return 'http://cdn.example/a.mp3'
      return refresh.promise
    },
    onDownload: call => {
      if (env.downloads.length === 1) call.reject(new Error('url expired'))
      else call.resolve({ statusCode: 200, bytesWritten: 4096 })
    },
  })
  const task = env.createTask()
  env.downloadState.downloadList.push(task)
  env.index.startDownloadTasks([task])
  await env.waitFor(() => env.getMusicUrlCalls.length === 2 && task.statusText === 'download_status_error_refresh_url', 'refresh url pending')
  assert.equal(task.status, 'run')
  assert.equal(env.downloads.length, 1)

  // 刷新链接尚未返回时暂停
  env.index.pauseDownloadTasks([task])
  assert.equal(task.status, 'pause')
  assert.equal(task.statusText, 'download_task_status_paused')
  assert.equal(env.stoppedJobs.length, 1)

  // 刷新链接迟到返回：不得再发起 downloadFile（旧 jobId 已结束，stopDownload 拦不住新 job）
  refresh.resolve('http://cdn.example/c.mp3')
  await flush(30)
  assert.equal(env.downloads.length, 1)
  assert.equal(task.status, 'pause')
  assert.ok(!env.copies.some(copy => copy.to.includes('c.mp3')))

  // runningTasks 已释放：再次“继续”可正常启动并完成
  env.index.startDownloadTasks([task])
  await env.waitFor(() => task.status === 'completed', 'resume completes')
  assert.equal(task.status, 'completed')
  assert.equal(env.downloads.length, 2)
})

test('F-08: 刷新链接等待期间移除任务，返回后不会继续下载', async() => {
  const refresh = deferred()
  const env = createDownloadEnv({
    savePath: SAVE_PATH,
    getMusicUrl: async({ isRefresh }) => {
      if (!isRefresh) return 'http://cdn.example/a.mp3'
      return refresh.promise
    },
    onDownload: call => call.reject(new Error('url expired')),
  })
  const task = env.createTask()
  env.downloadState.downloadList.push(task)
  env.index.startDownloadTasks([task])
  await env.waitFor(() => env.getMusicUrlCalls.length === 2, 'refresh url pending')

  env.index.removeDownloadTasks([task.id])
  assert.equal(env.downloadState.downloadList.length, 0)
  refresh.resolve('http://cdn.example/c.mp3')
  await flush(30)
  assert.equal(env.downloads.length, 1)
  assert.notEqual(task.status, 'completed')
  assert.equal(env.copies.length, 0)
})

test('U-7/S-27: embedMeta 单次调用 writeMediaTags（含 APE），web 仅在不支持嵌入时补写成品 .lrc 侧车', async() => {
  // 1) web + 不支持嵌入（writeMediaTags 返回 false）：批量写入一次，并在成品旁补写 .lrc
  const web = createDownloadEnv({
    platform: 'web',
    savePath: SAVE_PATH,
    isEmbedLyric: true,
    lyricInfo: { lyric: 'hello lyric' },
    getMusicUrl: async() => 'http://cdn.example/song.aac',
    writeMediaTagsImpl: async() => false,
    onDownload: call => call.resolve({ statusCode: 200, bytesWritten: 512 }),
  })
  const task = web.createTask('128k')
  web.downloadState.downloadList.push(task)
  web.index.startDownloadTasks([task])
  await web.waitFor(() => task.status === 'completed' || task.status === 'error', 'web download finishes')
  assert.equal(task.status, 'completed')
  assert.equal(task.metadata.filePath, `${SAVE_PATH}/歌名 - 歌手.aac`)
  assert.equal(web.mediaCalls.length, 1)
  assert.equal(web.mediaCalls[0].filePath, web.downloads[0].path)
  assert.equal(web.mediaCalls[0].patch.lyric, '[00:00.00]hello lyric')
  // 成品 .lrc 侧车写一次，内容为构建后的歌词
  const sidecars = web.writes.filter(write => write.path.endsWith('.lrc'))
  assert.deepEqual(sidecars.map(write => write.path), [`${SAVE_PATH}/歌名 - 歌手.lrc`])
  assert.equal(sidecars[0].data, '[00:00.00]hello lyric')
  // 临时文件及其临时 .lrc 被清理
  assert.ok(web.unlinked.some(path => path === web.downloads[0].path))
  assert.ok(web.unlinked.some(path => /tmp:\/download\/.*\.lrc$/.test(path)))

  // 2) web + 支持嵌入（writeMediaTags 返回 true）：不再写成品 .lrc 侧车
  const embedded = createDownloadEnv({
    platform: 'web',
    savePath: SAVE_PATH,
    isEmbedLyric: true,
    lyricInfo: { lyric: 'hello lyric' },
    getMusicUrl: async() => 'http://cdn.example/song.flac',
    writeMediaTagsImpl: async() => true,
    onDownload: call => call.resolve({ statusCode: 200, bytesWritten: 512 }),
  })
  const flacTask = embedded.createTask('128k')
  embedded.downloadState.downloadList.push(flacTask)
  embedded.index.startDownloadTasks([flacTask])
  await embedded.waitFor(() => flacTask.status === 'completed' || flacTask.status === 'error', 'embedded download finishes')
  assert.equal(flacTask.status, 'completed')
  assert.equal(embedded.mediaCalls.length, 1)
  assert.equal(embedded.mediaCalls[0].patch.lyric, '[00:00.00]hello lyric')
  assert.equal(embedded.writes.filter(write => write.path.endsWith('.lrc')).length, 0)

  // 3) APE 任务不再跳过标签写入
  const ape = createDownloadEnv({
    platform: 'web',
    savePath: SAVE_PATH,
    getMusicUrl: async() => 'http://cdn.example/song.ape',
    onDownload: call => call.resolve({ statusCode: 200, bytesWritten: 512 }),
  })
  const apeTask = ape.index.createDownloadInfo(ape.makeMusicInfo({ meta: { songId: 'm1', albumName: '专辑', picUrl: '', _qualitys: { '128k': { size: '1MB' }, ape: { size: '9MB' } }, qualitys: [] } }), 'ape')
  assert.equal(apeTask.metadata.quality, 'ape')
  ape.downloadState.downloadList.push(apeTask)
  ape.index.startDownloadTasks([apeTask])
  await ape.waitFor(() => apeTask.status === 'completed' || apeTask.status === 'error', 'ape download finishes')
  assert.equal(apeTask.status, 'completed')
  assert.equal(apeTask.metadata.filePath, `${SAVE_PATH}/歌名 - 歌手.ape`)
  assert.equal(ape.mediaCalls.length, 1)
  assert.equal(ape.mediaCalls[0].filePath, ape.downloads[0].path)
})
