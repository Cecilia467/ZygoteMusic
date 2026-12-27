# 共享业务流 / Android / RN 应用层 只读审计（auditor-flows）

- 基线：`HEAD = 71a00beb02e9025c0f2b2892336fe400e28e5b31`（`git show HEAD:<path>` 核对行号；审计期间工作区仅 `src/screens/Home/Header.tsx` 有他人改动，本文未引用该文件）
- 范围：`src/core/**`、`src/screens/**`、`src/plugins/player/**`、`src/components/**`、`src/utils/**`、`src/store/**`、`src/navigation/**`、`src/config/**`、`src/event/**`、`src/lang/*.json`、`android/app/src/main/java/**`、`AndroidManifest.xml`、`android/app/build.gradle`、`android/app/src/main/res/xml/network_security_config.xml`
- 方法：只读静态审计（未改代码、未构建、未运行测试）；逐条沿真实调用链核对。**与 `AUDIT.md` 已列 P1-1~P1-6 / P2-1~P2-21 / U-* 不重复**。
- 置信度：高 = 代码路径确定；中 = 代码路径确定但触发依赖特定数据/时序/系统行为，建议真机复核。
- 状态：全部 `待修复`（本审计不做任何修复）。

---

## 一、高优先级（P1/P2）

### F-01 [P1] 内置音源 `qualityList` 恒为空：高音质设置完全失效、跨源回退被全部跳过、在线歌曲在“我的列表”被当成不支持
- 位置: `src/utils/musicSdk/api-source-info.ts:3-10`、`src/utils/musicSdk/api-source.js:36-42`、`src/core/apiSource.ts:45`、`src/core/music/utils.ts:195-207`、`src/core/music/utils.ts:229`、`src/utils/tools.ts:99-101`、`src/store/common/hook.ts:65-81`
- 根因: `supportQuality` 只由 `apiSourceInfo` 循环生成，而 `apiSourceInfo` 现为空数组（预置源已清空）；内置源分支 `setApiSource` 执行 `global.lx.qualityList = musicSdk.supportQuality[apiId] ?? {}`，结果恒为 `{}`。`getPlayQuality()` 依赖 `global.lx.qualityList[musicInfo.source]?.includes(q)`，`list` 为 `undefined` 时永远选不到高音质；`assertApiSupport()` 以 `qualityList[source] != null` 判定，内置 `kw/kg/tx/wy/mg` 全部为 false；`useAssertApiSupport` 同理恒 false。
- 触发/复现: 1) 设置 → 播放 → 播放音质选 `flac`/`320k`；2) 播放任意内置源歌曲，`getMusicUrl()` 走 `handleGetOnlineMusicUrl`，`targetQuality = quality ?? getPlayQuality(...)` 返回 `128k`；3) 选一首主源取 URL 失败的歌（如 VIP/版权歌），`handleGetOnlineMusicUrl` 进入 `getOtherSource()` 回退，`getOnlineOtherSourceMusicUrl()` 对每个候选执行 `if (!assertApiSupport(musicInfo.source)) continue`，全部跳过，最终 `throw toggle_source_failed`；4) 打开“我的列表”，在线歌曲 `ListItem` 得到 `isSupported=false`，整行 `opacity:0.5` 灰显。
- 影响: 高音质播放设置形同虚设（始终 128k）；主源失败时的“切换其他源”必然失败并跳到下一首；本地歌曲的无内嵌封面/歌词在线补全同样因 `assertApiSupport` 走不通；列表 UI 误导用户歌曲不可用。仅当用户选中了自定义源且脚本声明了 `sources` 时 `qualityList` 才非空，默认内置源场景必现。
- 建议修复: 内置源不再从空的 `apiSourceInfo` 派生能力表：为 `kw/kg/tx/wy/mg` 显式提供 `supportQuality`（或直接由 `musicSdk[source].musicSearch` 能力生成映射）；`getPlayQuality` 在 `qualityList[source]` 缺失时退化为仅按 `musicInfo.meta._qualitys` 选择；`assertApiSupport` 对内置源应检查 `musicSdk[source]?.getMusicUrl` 存在。
- 置信度: 高
- 状态: 待修复

### F-02 [P2] Android 歌单排序调用 Web-only 的 `requestIdleCallback`：排序抛 ReferenceError，列表永久卡在 fetching
- 位置: `src/screens/Home/Views/Mylist/MyList/ListMusicSort.tsx:117-133`（`requestIdleCallback` 在 125 行）、`src/screens/Home/Views/Mylist/MyList/ListMenu.tsx:77-78`、`src/screens/Home/Views/Mylist/MyList/ListMenu.tsx:97-98`
- 根因: `handleSort()` 先 `setFetchingListStatus(id, true)`，再在 `requestAnimationFrame` 回调里调用 `requestIdleCallback(...)`。`requestIdleCallback` 是浏览器 API，仅 UWP 侧 polyfill；Android RN（Hermes）没有该全局函数，回调直接抛 `ReferenceError: Property 'requestIdleCallback' doesn't exist`，排序与 `setFetchingListStatus(id, false)` 都不会执行。
- 触发/复现: Android 端 我的 → 列表菜单 → 排序 → 选择字段与升/降序 → 确认。rAF 触发后抛错（Dev 为红屏/LogBox，Release 为未捕获 JS 异常）；列表顺序不变，且该列表的 `fetchingListStatus[id]` 永远为 true：列表项一直显示 `Loading`，菜单里“选择本地文件/同步/清空”因 `local_file = !fetchingListStatus[id]`、`clear = !fetchingListStatus[id]` 永久禁用，直到杀进程重启。
- 影响: Android 上歌单排序功能完全不可用，且把该列表的导入/同步/清空入口锁死。
- 建议修复: 共享代码不要直接用 `requestIdleCallback`：封装 `const idle = globalThis.requestIdleCallback ?? ((cb) => setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 8 }), 0))`；并用 `try/finally` 保证 `setFetchingListStatus(id, false)` 必定复位。
- 置信度: 高
- 状态: 待修复

### F-03 [P2] 搜索竞态：过期请求的回包会清空/覆盖新关键词或新源的结果
- 位置: `src/screens/Home/Views/Search/MusicList.tsx:42-48`、`src/screens/Home/Views/Search/MusicList.tsx:64-88`、`src/screens/Home/Views/Search/SonglistList.tsx:36-45`、`src/screens/Home/Views/Search/SonglistList.tsx:58-82`、`src/core/search/music.ts:54-59`、`src/core/search/music.ts:63-65`、`src/core/search/songlist.ts:40-45`、`src/core/search/songlist.ts:49-51`
- 根因: `core/search/*.search()` 对过期请求返回 `[]`（`key != listInfo.key` 时），但组件的 `.then(list => { listRef.setList(list, ...) })` 只判断 `isUnmountedRef`，没有校验本次请求是否仍是 `searchInfoRef.current` 的最新请求。`loadList` 的 `.then`、`handleRefresh`、`handleLoadMore` 三处都无条件写入列表。
- 触发/复现: 搜索 A（慢源/弱网）回车后立刻把输入改成 B 再回车；B 先返回并渲染结果；随后 A 的 promise 以 `[]` 结束，`MusicList.loadList` 的 `.then` 执行 `setList([], false, source == 'all')`，B 的结果被清空（状态却按当前 `maxPage` 显示为 idle/end）。同样：在 A 加载中点“全部”切到其他源；或先点“刷新/加载更多”再切源/改词，旧源的结果会直接追加进新列表（`handleLoadMore` 还使用闭包里旧源的 `info.maxPage` 判断 end）。歌单搜索 `SonglistList` 完全同构。
- 影响: 用户看到空结果/错源结果/分页错乱，需再次搜索才能恢复。
- 建议修复: 为每个列表组件维护 `requestSeqRef`（或比较 `searchInfoRef.current` 与请求参数），在 `.then/.catch` 和 partial 回调中统一丢弃过期回包；`handleRefresh/handleLoadMore` 同样以“请求发起时的 text/source”做校验。
- 置信度: 高
- 状态: 待修复

### F-04 [P2] 单源搜索“加载更多”失败后重试永远命中失败请求留下的 key 缓存，分页卡死
- 位置: `src/core/search/music.ts:61-69`、`src/core/search/songlist.ts:47-55`
- 根因: 单源分支在发请求前就写入 `listInfo.key = key`（`${page}__${text}`）；请求失败时 catch 只在 `page == 1` 时清列表，不会回滚 `key`。下次 `handleLoadMore` 重新计算 `page = info.page + 1`（`info.page` 仍是旧页），`search()` 第一行 `if (listInfo?.key == key && listInfo?.list.length) return listInfo?.list` 直接返回旧缓存，不发网络请求。歌单搜索 `search()` 第 47 行同样先命中缓存。
- 触发/复现: 单源（非“全部”）搜索 → 上拉加载第 2 页时断网/超时 → 底部显示“加载失败，点击重试” → 恢复网络后点击重试。`page` 仍为 2，`key='2__词'` 与失败时写入的 `key` 相同且 `list.length>0`，直接返回第 1 页缓存；组件把同一批数据再 append 并去重，状态按 `maxPage` 显示 idle，无任何新数据。之后每次上拉/重试都重复此路径，除非重新搜索或切源。
- 影响: 搜索/歌单搜索分页在一次网络抖动后永久失效，且无错误提示。
- 建议修复: 缓存命中判断改为 `listInfo.key == key && listInfo.page == page && listInfo.list.length`，或失败时回滚 `listInfo.key`（恢复到上一页 key）；更稳妥是只在 `setListInfo` 成功时更新 `key`。
- 置信度: 高
- 状态: 待修复

### F-05 [P2] 单源搜索下拉刷新实际不发请求（命中第 1 页 key 缓存）
- 位置: `src/screens/Home/Views/Search/MusicList.tsx:64-71`、`src/core/search/music.ts:61`、`src/screens/Home/Views/Search/SonglistList.tsx:58-66`、`src/core/search/songlist.ts:47`
- 根因: `handleRefresh` 调用 `search(text, 1, source)`，单源分支没有 `isRefresh` 参数；初次搜索成功后 `listInfo.key === '1__' + text`，刷新时同一 key 且 `list.length > 0`，直接返回内存缓存。只有已经加载到第 2 页（key 变成 `2__text`）时刷新才会真正重发第 1 页请求。“全部”源分支没有该缓存判断，所以刷新正常——行为不一致。
- 触发/复现: 单源（如 kw）搜索任意关键词，结果出来后下拉刷新；无任何网络请求，列表不变（可抓包/看日志确认无请求）。歌单搜索同理。
- 影响: 单源结果无法通过下拉刷新获取更新（榜单式搜索结果变化、数据补全均拿不到）。
- 建议修复: 给 `search()` 增加 `isRefresh`（或 `force`）参数，刷新路径跳过 key 缓存并清空旧 key；或在 `handleRefresh` 里先 `clearListInfo(source)` 再请求。
- 置信度: 高
- 状态: 待修复

### F-06 [P2] 下载任务：开始下载时若保存目录选择被取消，任务永久停在“正在下载”且无法重试
- 位置: `src/core/download/index.ts:403`、`src/core/download/index.ts:156-159`、`src/core/download/index.ts:477-479`、`src/core/download/index.ts:495`
- 根因: `startTask()` 先把状态置为 `RUN`（495）并调用 `handleStartTask`；`handleStartTask` 内部 `getDownloadFolder()` 在无有效 `download.savePath` 时会弹系统目录选择，用户取消则抛 `DOWNLOAD_CANCELED`。catch 中 `isCanceledError(err)` 直接 `return`，既不 `handleError` 也不把状态改回 PAUSE/ERROR；`finally` 已把任务从 `runningTasks` 删除并 `checkStartTask()`。此时任务状态仍是 `run`，但没有任何运行中的 job。
- 触发/复现: 在下载设置里清空/使保存路径失效（或首次使用且未选目录）→ 下载页对某条 `pause/error` 任务点“继续/重试”（或“全部开始”）→ 弹出目录选择后点取消。任务仍显示“正在下载 0%”，`runningTasks` 为空；`startDownloadTasks` 只处理 `pause/error`，对 `run` 不再启动；`retryDownloadTasks` 也只处理 `error`。只能手动先暂停再开始。
- 影响: 下载任务假“运行”占位，用户无法通过继续/重试恢复，也没有失败提示；批量开始时其余任务仍会继续，状态不一致。
- 建议修复: `handleStartTask` 的 catch 中区分取消：把任务置为 `PAUSE`（或新增 `canceled` 状态）并提示“已取消选择下载目录”；或在 `startTask` 前先 `getDownloadFolder()`，失败时不进入 `RUN`。
- 置信度: 高
- 状态: 待修复

### F-07 [P2] 下载：失败重试刷新 URL 后扩展名/文件名变化，但 `metadata.filePath` 不更新，落盘文件与任务记录错位
- 位置: `src/core/download/index.ts:213-218`、`src/core/download/index.ts:374-379`、`src/core/download/index.ts:401-406`、`src/core/download/index.ts:441-446`、`src/core/download/index.ts:179-184`
- 根因: `handleStartTask` 在首次拿到 URL 后于 401 行调用 `updateFileInfoByUrl()`（同步更新 `metadata.ext`、`metadata.fileName`），406 行再按当时文件名拼出 `metadata.filePath = savePath/fileName`。`downloadToTemp` 重试时（374-379）刷新到新 URL 后再次调用 `updateFileInfoByUrl()`，会改写 `metadata.ext` 与 `metadata.fileName`，但**不会**同步 `metadata.filePath`；随后 `copyFile(tempFilePath, task.metadata.filePath)` 仍写入旧文件名/旧扩展名，而任务记录、列表显示、`getDownloadFilePath()` 都使用新文件名。
- 触发/复现: 某歌下载首次解析出的 URL 扩展名与刷新后的 URL 不同（如初始 URL 无扩展名按音质回退 `mp3`，重试刷新得到 `.flac`；或初始 URL 带 `.mp3`、刷新后带 `.m4a`/`.flac`）。下载完成后 `metadata.fileName='歌名 - 歌手.flac'`，磁盘上实际是 `歌名 - 歌手.mp3`。`getDownloadFilePath()` 用 `getFileDir(filePath)` + 新 `fileName` 在目录里查不到文件 → 返回 null。
- 影响: 完成的任务在应用内点播/取封面/取歌词时找不到本地文件（`getDownloadMusicUrl(isRefresh=false)` 回退到在线重新解析，离线不可播）；文件管理器里扩展名与实际内容/记录不一致；`checkExistFile` 第二次检查用新名、`copyFile` 写旧名，跳过已存在文件的设置也会失效。
- 建议修复: `updateFileInfoByUrl()` 同时重算 `metadata.filePath`（若已知 savePath，可在重试处保存 `savePath` 并在文件名变化后更新 `filePath`）；或刷新 URL 后若文件名变化，在 `copyFile` 前重新 `checkExistFile` 并使用最新的 `savePath + fileName`。`updateFileInfoByUrl` 返回是否改名，调用方据此更新 `filePath`。
- 置信度: 高
- 状态: 待修复

### F-08 [P2] 下载：暂停/移除发生在“刷新 URL”等待期间时，重试循环仍会启动一轮完整下载
- 位置: `src/core/download/index.ts:361-381`、`src/core/download/index.ts:608-614`、`src/core/download/index.ts:638-644`
- 根因: `downloadToTemp` 的 catch 在 `await getTaskUrl(task, true)` 返回后没有再次检查 `job.stopped`，直接 `task.metadata.url = url` 并进入下一轮 `startDownload()`。而 `pauseDownloadTasks`/`removeDownloadTasks` 只对 `runningTasks` 里记录的 `job.jobId` 调 `stopDownload()`；此时上一轮下载已结束，`job.jobId` 指向的是已完成的旧 job，新的 `downloadFile` 拿到新 jobId 后无人再调用 `stopDownload`。`startDownload` 的 progress 回调虽因 `job.stopped` 提前 return，但 `result.promise` 要等整首下完才 resolve，随后因 `job.stopped` 被 reject，`finally` 再删除 temp。
- 触发/复现: 下载失败进入“正在刷新链接”阶段（`setStatusText(download_status_error_refresh_url)`，`getTaskUrl` 可能耗时数秒到十几秒）→ 此时点暂停或移除任务 → 刷新返回后仍完整下载整首到临时文件，进度不更新、状态不变，下载完成后静默删除临时文件。弱网/大文件时浪费流量与时间，暂停/移除看起来“没生效”。
- 影响: 暂停/移除无法及时中止网络传输；临时目录产生完整大小的临时文件；移动网络下额外消耗流量。
- 建议修复: `downloadToTemp` 在 `getTaskUrl` 之后、赋值与下一轮 `startDownload` 之前检查 `if (job.stopped) throw createDownloadError('DOWNLOAD_STOPPED','download stopped')`；`startDownload` 在 `job.stopped` 已为 true 时不要发起 `downloadFile`；暂停后给新 jobId 也绑定停止逻辑（如 `job.onJobId` 回调）。
- 置信度: 中高
- 状态: 待修复

### F-09 [P2] `setApiSource`：旧用户源遗留的 6 秒超时定时器会把新选中的用户源判为初始化失败并切回内置源
- 位置: `src/core/apiSource.ts:10-42`（超时回调 24-32 行）
- 根因: 每次选中 `user_api*` 都新建一个 6s `setTimeout`，回调只检查全局 `apiInitPromise[1]` 是否为 true，不校验“当前请求的 apiId 是否仍是本次的 apiId”，且切换到另一个用户源时不会清除旧定时器。`setApiSource(B)` 在 `apiInitPromise[1] === false` 时不会重建 promise，仍复用 A 创建的那个 pending promise 与 resolve 回调。
- 触发/复现: 选择用户源 A（脚本初始化较慢或卡住，6s 内未完成）→ 6s 内改选用户源 B（B 也未在 A 的定时器到期前完成初始化）→ A 的定时器到期：`apiInitPromise[1]` 仍为 false → `apiInitPromise[2](false)` 把 B 的初始化 Promise 直接 resolve 成 false，并执行 `fallbackId = Object.keys(musicSdk.supportQuality)[0] ?? 'kw'`，因 `fallbackId !== setting['common.apiSource']`（当前是 B）而调用 `setApiSource('kw')`，把用户刚选的 B 强制切走。随后 B 的 init 事件因 `info.id !== setting['common.apiSource']` 被丢弃。
- 影响: 快速切换自定义源时新源被旧定时器误杀，设置被改成内置源，B 的初始化结果被丢弃。
- 建议修复: 定时器闭包捕获本次 `apiId`/请求序号，到期时校验 `settingState.setting['common.apiSource'] === apiId` 且序号仍是最新，否则直接 return；切换源时保存并 `clearTimeout` 上一次的定时器。
- 置信度: 高
- 状态: 待修复

### F-10 [P2] 深链/文件打开“播放歌单”：整表替换判断用错 id，试听列表永远只保留第一页
- 位置: `src/core/init/deeplink/playSonglist.ts:21-34`、`src/core/list.ts:169-172`、`src/store/list/action.ts:16-17`
- 根因: `setTempList(playListId, list)` 把 `tempListMeta.id` 设为 `playListId`（`${source}__${id}`），但 `playSonglist` 第 31 行判断 `listState.tempListMeta.id == id`，`id` 是 `decodeURIComponent(link)`（裸歌单 id，不含 `source__` 前缀），恒为 false。于是 `getListDetailAll()` 拉回整表后不会再次 `setTempList`，试听列表保持第一页（`getListDetail(id, source, 1)` 返回的 30 首）。
- 触发/复现: 通过 `lxmusic://songlist/play/kw/<歌单id>`（或 `xyplayer://...`）播放一个歌曲数 > 30 的歌单。`playSongListDetail` 首次 `setTempList(playListId, page1List)` → `playList` → `getListDetailAll` 取全量 → 第 31 行比较 `kw__<id>` 与 `<id>` 不相等 → 跳过 `setTempList`。试听列表（LIST_IDS.TEMP）仍只有第一页；`playList` 之后按该列表播放/下一首只在前 30 首内循环。
- 影响: 深链/文件关联打开大型歌单只能播放/看到前 30 首；`getListDetailAll` 的网络请求白做。
- 建议修复: 统一 `tempListMeta.id` 的语义：要么 `setTempList` 存裸 `id`，要么这里比较 `playListId`（与 `setTempList` 的入参一致）。建议改为 `if (listState.tempListMeta.id == playListId)`，并加断言测试。
- 置信度: 高
- 状态: 待修复

### F-11 [P2] 旧版预置源被清理后 `common.apiSource` 仍指向已删除 id：初始化失败且无回退，在线播放全部报 `source init failed`
- 位置: `src/utils/data.ts:449-459`、`src/core/apiSource.ts:33-42`、`src/core/userApi.ts:11-12`、`src/core/init/userApi/index.ts:272-275`、`src/core/music/utils.ts:275`
- 根因: `getUserApiList()` 升级时删除 `isPreset === true` 的旧预置源，但没有同步清空/迁移 `common.apiSource`；`initUserApi` 只在 `apiSource` 为空时自动选第一个源。若旧设置指向被删的 preset id，`setApiSource(id)` → `setUserApi(id)` 在 `state.list.find(...)` 找不到目标，`throw new Error('api not found')`；`setApiSource` 的 catch 里 `apiSourceInfo.find(api => !api.disabled)` 因 `apiSourceInfo` 为空返回 undefined 后直接 `return`，不切回任何内置源，同时 `apiInitPromise[2](false)` 已把初始化 Promise 置为 false。之后 `handleGetOnlineMusicUrl` 第一行 `if (!await global.lx.apiInitPromise[0]) throw new Error('source init failed')` 恒成立。
- 触发/复现: 旧版本使用过远端预置源并选中它 → 升级到当前版本启动。`getUserApiList` 清掉 preset 源；`initUserApi` 不覆盖非空的 `common.apiSource`；`setApiSource(<旧id>)` 走上述 catch 分支，无对话框、无回退。此后任何在线歌曲播放/下载/本地补全均失败，状态栏提示 `source init failed`，设置页“音源”里也看不到该源（`Source.tsx` 只列现存自定义源），只能手动选其他源或删除设置。
- 影响: 升级用户在线播放整体不可用，且没有可理解的错误提示。
- 建议修复: `getUserApiList()` 删除 preset 源后，若 `setting['common.apiSource']` 不在剩余列表且不是内置源则重置为 `''` 并持久化；`setApiSource` 的 catch 分支回退到 `'kw'`（或 `''` 走内置逻辑），不要依赖空的 `apiSourceInfo`；`setUserApi` 抛错时给出可见错误并清理 `apiInitPromise`。
- 置信度: 中高
- 状态: 待修复

### F-12 [P2] 歌单详情“收藏”的重复检测永远不命中：同一歌单可被反复“收藏”，同步确认流程失效
- 位置: `src/screens/SonglistDetail/listAction.ts:11`、`src/screens/SonglistDetail/listAction.ts:36-59`、`src/core/syncSourceList.ts:11-15`
- 根因: `handleCollect` 里 `listId = getListId(id, source)` 即 `${source}__${id}`，再用 `listState.userList.find(l => l.sourceListId == listId)` 查重；但真正创建收藏列表时第 58 行写入的是裸 `sourceListId: id`（`syncSourceList` 也按裸 id 调 `getListDetailAll(source, sourceListId, true)`）。两边格式不一致，查重恒不命中。
- 触发/复现: 打开任一在线歌单 → 点“收藏歌单” → 生成用户列表（`sourceListId=<id>`）；返回/再次进入同一歌单 → 再点“收藏歌单”。预期弹出 `duplicate_list_tip` 询问是否同步更新；实际直接重新拉取全量歌曲并调用 `createList`：`userListCreate` 因同 id 已存在而 return（不新增列表），但随后 `addListMusics(id, list)` 仍会执行，把歌曲重新写入已有列表（去重后可能补回被用户删掉的歌），最后仍 toast “收藏成功”。
- 影响: 重复收藏提示与“同步更新”入口永远不可达；用户对已收藏歌单的本地删改被静默覆盖/补回；重复网络请求。
- 建议修复: 统一 `sourceListId` 语义（当前写入/同步均用裸 id）：查重改为 `listState.userList.find(l => l.source == source && l.sourceListId == id)`，或把 `getListId` 改回裸 id 并同步修改 `createList`/`syncSourceList` 的读取。
- 置信度: 高
- 状态: 待修复

### F-13 [P2] 评论页切歌竞态：上一首歌的慢请求回包覆盖新歌曲的评论、总数与分页状态
- 位置: `src/screens/Comment/CommentHot.tsx:14-33`、`src/screens/Comment/CommentHot.tsx:68-94`、`src/screens/Comment/CommentNew.tsx:14-33`、`src/screens/Comment/CommentNew.tsx:69-95`
- 根因: `useEffect(..., [musicInfo.id])` 触发 `handleShowComment(newMusic)` 重置 `listInfo` 并发起第 1 页请求，但没有请求序号、AbortController 或“回包时校验 musicInfo.id 仍是当前歌曲”的保护；`handleGetComment` 的 `.then` 无条件写 `listInfo.current.page`、`.total/.maxPage`、调用 `onUpdateTotal(total)`，`handleShowComment` 还在 300ms `setTimeout` 后无条件 `setList(filterList(comments))`（定时器也不清理）。
- 触发/复现: 打开评论页，当前歌曲 A 的评论请求较慢（弱网/热门歌）→ 在播放器切到歌曲 B（评论页 `musicInfo` 随之更新，`useEffect` 重新加载 B）→ B 的评论先返回并显示 → A 的旧回包到达：把 `total/maxPage` 改成 A 的值、`onUpdateTotal` 把 Tab 计数改成 A 的总数，300ms 后 `setList(A 的评论)` 覆盖 B 的列表；之后加载更多按被污染的 `page/maxPage` 计算。
- 影响: 评论内容与当前歌曲不匹配、总数错误、分页错乱；快速切歌时必现。
- 建议修复: 为每次 `handleShowComment` 生成递增 `requestId`（或捕获 `musicInfo.id`），所有 `.then` 与 `setTimeout` 回调先校验 `requestId` 仍是最新且歌曲未变；组件卸载/切歌时清理定时器。
- 置信度: 高
- 状态: 待修复

### F-14 [P2] 歌单详情分页：源页过滤/去重后不足 30 首且仍有后续源页时，当前页缓存未写入，读取 `undefined.data` 抛错
- 位置: `src/core/songlist.ts:109-145`（重点 112-144 行）、对照已修复的 `src/core/leaderboard.ts:66-121`
- 根因: `getListDetailLimit` 的 do-while 中，`if (result.list.length < LIST_LOAD_LIMIT && sourcePage < ceil(total/limit))` 成立时直接 `listCache.set(tempListKey, result.list.splice(0, 30)); break`，**没有**像 `leaderboard.ts:88-104` 那样在 `p == page` 时把余量写入当前页缓存，也没有兜底返回；随后第 144 行 `(listCache.get(pageKey) as DetailPageCache).data` 在 `pageKey` 未命中时抛 `Cannot read properties of undefined (reading 'data')`。另外 tempList 分支（114-126）在 `sourcePage++`（127）之前就把旧 `sourcePage` 写进缓存，即使不崩溃，下一页也会重复请求同一个源页。
- 触发/复现: 某源一页返回量可能小于 30 且 `total/limit` 声称还有后续页：如 mg 源 `limit_song=30`，`filterMusicInfoListV5` 过滤不可播/无效条目，或去重后首页不足 30 首而 `totalCount > 30`（如 50 首歌单含重复/下架曲目）；此时请求第 1 页即进入 temp 分支，`pageKey` 未写 → `.data` 抛错，`SonglistDetail/MusicList.loadList` 的 catch 把状态置 `error`，列表空白/只显示前面几页。`getListDetailAll` 在加载后续页时同样可能触发。
- 影响: 歌单详情页加载失败/空白；深链播放歌单与“收藏歌单/同步歌单”取全量失败。
- 建议修复: 直接采用 `leaderboard.ts` 已验证的实现（先 `sourcePage++`，短页时若 `p == page` 写当前页缓存、否则写 temp；结尾无缓存时返回 `{ ...result, list: [], page, limit }` 兜底），并为两处共享同一套分页工具，补 mg/重复曲目用例。
- 置信度: 中
- 状态: 待修复

### F-15 [P2] 开启桌面歌词失败仍把 `desktopLyric.enable` 置为 true；授权返回后不重试显示，开关与悬浮窗长期不一致
- 位置: `src/components/DesktopLyricEnable.tsx:36-49`、`src/components/DesktopLyricEnable.tsx:55-58`、`src/core/init/player/lyric.ts:33-37`
- 根因: `handleChangeEnableDesktopLyric(true)` 中 `checkDesktopLyricOverlayPermission()` 拒绝（无悬浮窗权限）或 `showDesktopLyric()` 抛错时进入 catch 只弹提示框，随后第 48 行仍无条件 `updateSetting({ 'desktopLyric.enable': isEnable })`（`isEnable` 仍为 true）。`handleTipsConfirm` 只调用 `openDesktopLyricOverlayPermissionActivity()`，授权返回后不会重新 `showDesktopLyric()`。
- 触发/复现: Android 首次使用（未授予“显示在其他应用上层”）→ 播放页长按/设置里勾选“桌面歌词” → 权限检查失败 → 弹授权提示，但设置已被写成 `enable=true`（设置页复选框保持勾选、播放页按钮高亮）；点“同意去授权”到系统页授予权限并返回 App，悬浮窗不出现、也没有二次提示；直到下次冷启动 `init/player/lyric.ts` 才再次尝试 `showDesktopLyric()`。
- 影响: 桌面歌词开关显示已开启但实际不显示；用户以为授权后即生效，实际需手动关开一次或重启；若用户取消授权，状态仍为 true 直到下次启动被静默改回 false。
- 建议修复: 只有 `checkOverlayPermission` 与 `showDesktopLyric` 都成功后才 `updateSetting({ enable: true })`；失败时保持/恢复 false。授权页返回（AppState active）后重新检查权限并在已请求开启的情况下调用 `showDesktopLyric()`。
- 置信度: 高
- 状态: 待修复

### F-16 [P2] Android 悬浮窗授权跳转从 Application Context 调 `startActivityForResult` 且未加 `FLAG_ACTIVITY_NEW_TASK`，点击“同意去授权”会崩溃
- 位置: `android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricModule.java:199-206`、`src/components/DesktopLyricEnable.tsx:55-58`
- 根因: `openOverlayPermissionActivity` 在 `@ReactMethod`（原生模块线程）里直接 `reactContext.startActivityForResult(intent, 1, null)`。`reactContext` 是 `ReactApplicationContext`（Application Context），非 Activity；`intent` 也没有 `FLAG_ACTIVITY_NEW_TASK`。Android 对非 Activity Context 发起无 NEW_TASK 的启动会抛 `AndroidRuntimeException: Calling startActivity() from outside of an Activity context requires the FLAG_ACTIVITY_NEW_TASK flag`；该异常未被 try/catch，落在 mqt_native_modules 线程导致进程崩溃。对比 `openNotificationPermissionActivity`（`NotificationPermissionUtil.java:69`）和 `requestIgnoreBatteryOptimization`（`BatteryOptimizationUtil.java:46`）都正确加了 NEW_TASK。
- 触发/复现: Android 未授予悬浮窗权限时开启桌面歌词 → 在提示框点“同意去授权” → `handleTipsConfirm` → `openDesktopLyricOverlayPermissionActivity()` → 原生方法抛异常崩溃（或至少无法打开授权页）。建议真机复核具体堆栈。
- 影响: 桌面歌词首次授权路径崩溃，用户无法通过应用内引导开启悬浮窗歌词。
- 建议修复: 改用 `Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + ...))` 并 `addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)`，通过 `reactContext.startActivity(intent)` 启动（或从 `getCurrentActivity()` 启动并 try/catch reject promise）；同时把 `promise.resolve(null)` 放在启动成功之后。
- 置信度: 中高
- 状态: 待修复

### F-17 [P2] 播放器初始化失败后 `isIniting` 永久为 true：之后所有点播都跳过初始化，播放彻底不可用直到重启
- 位置: `src/plugins/player/index.ts:26-39`、`src/core/player/player.ts:260-286`、`src/core/player/player.ts:300`
- 根因: `initial()` 先 `global.lx.playerStatus.isIniting = true`，随后 `await migratePlayerCache(); await TrackPlayer.setupPlayer(...)`；没有任何 `try/finally`。一旦 `setupPlayer`（或 `migratePlayerCache`）reject，`isInitialized` 仍为 false、`isIniting` 永远为 true。`handlePlay` 的 catch 只提示错误并安排 5s 后 `playNext(true)`；后续每次 `handlePlay` 调 `playerInitial()` 都在第 26 行 `if (isIniting || isInitialized) return` 直接返回（resolve），于是继续执行 `setStop()`/`debouncePlay()`/`setResource()`，对未初始化的 TrackPlayer 调用必然失败，形成循环报错。
- 触发/复现: 冷启动后首次播放时 `TrackPlayer.setupPlayer` 失败（例如 `audioOffload`/`audioFocus` 配置在该机型不支持、原生初始化异常、缓存迁移失败）→ 首次报错；此后点任何歌曲：`playerInitial` 立即返回，`setStop`/`handlePlayMusic` 在未 setup 的播放器上调用失败，无法恢复播放，只能杀进程重启。
- 影响: 一次初始化失败即导致本次会话播放功能完全不可用，无自愈路径。
- 建议修复: `initial()` 用 `try/catch/finally` 保证失败时复位 `isIniting = false`（并记录错误）；初始化进行中时让后来调用等待同一个 in-flight Promise（`initPromise`），而不是直接 return；`handlePlay` 在 `isInitialized()` 仍为 false 时不要继续 `setStop/setResource`。
- 置信度: 高
- 状态: 待修复

---

## 二、中低优先级（P3）

### F-18 [P3] `Lyric.showDesktopLyric` 失败或重复调用时 Promise 永不 settle，后续桌面歌词显示请求静默挂起
- 位置: `android/app/src/main/java/cn/yamakiri/zygote/lyric/Lyric.java:165-179`、`android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricModule.java:68-72`、`src/core/desktopLyric.ts:41-72`
- 根因: `showDesktopLyric` 在调用 `lyricView.showLyricView(options)` 之前就把 `isShowLyricView = true`；若 `addView` 抛异常（无权限/WindowManager 异常），catch 里只 `promise.reject` 后 `return`，未回滚 `isShowLyricView`。之后再调用 `showDesktopLyric` 命中第一行 `if (isShowLyricView) return;`，既不 resolve 也不 reject，JS 侧 `await showDesktopLyricView(...)` 永久挂起。即使首次成功，重复调用同样不 settle。
- 触发/复现: 设置已启用桌面歌词但悬浮窗权限被撤销/未授予时启动应用：`init/player/lyric.ts` 调 `showDesktopLyric()` → 首次失败 reject（随后把 `enable` 改 false），但原生 `isShowLyricView` 残留 true；用户再到设置里勾选开启 → `showDesktopLyricView` 的 Promise 永不返回 → `DesktopLyricEnable` 中 `await showDesktopLyric()` 之后的逻辑（提示框/状态更新）都不执行，悬浮窗也不会出现，直到重启进程。
- 影响: 首次显示失败后，本次进程内再也无法显示桌面歌词，且调用方 Promise 悬挂。
- 建议修复: `Lyric.showDesktopLyric` 在已显示时 `promise.resolve(null)` 后 return；`showLyricView` 失败时回滚 `isShowLyricView = false`（并在 catch 中清理 lyricView）；`LyricModule.showDesktopLyric` 用 try/catch 兜底 reject。
- 置信度: 高
- 状态: 待修复

### F-19 [P3] `LyricModule.checkOverlayPermission` 缺少 `return`：reject 之后继续 resolve，Promise 双结算
- 位置: `android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricModule.java:191-197`
- 根因: 无权限分支 `promise.reject(new Exception("Permission denied"));` 后没有 `return;`，继续执行 `promise.resolve(null);`。同一原生 Promise 被 settle 两次；JS 端虽然通常由第一次 reject 生效，但桥层会收到互相矛盾的两次回调（RN 可能记录 "Illegal callback invocation"/警告，且行为依赖版本）。
- 触发/复现: Android 6.0+ 未授予 `SYSTEM_ALERT_WINDOW` 时调用 `checkDesktopLyricOverlayPermission()`（开启桌面歌词、或任何直接调用该 API 的路径）。
- 影响: 桥层重复回调，行为不确定；错误日志噪音；属于确定的原生缺陷。
- 建议修复: reject 后立即 `return`；成功路径再 `promise.resolve(null)`。
- 置信度: 高
- 状态: 待修复

### F-20 [P3] 旧版设置迁移把歌词字号写入不存在的键名：旧用户自定义播放页字号丢失
- 位置: `src/config/migrateSetting.ts:7-20`、`src/config/defaultSetting.ts:40-41`、`src/screens/PlayDetail/Vertical/Lyric.tsx:68`、`src/screens/PlayDetail/Horizontal/Lyric.tsx:29`、`src/screens/PlayDetail/components/SettingPopup/settings/SettingLrcFontSize.tsx:15`
- 根因: 迁移代码写 `setting['playDetail.portrait.style.lrcFontSize'] = setting.player?.portrait?.style?.lrcFontSize` 与 `playDetail.landscape.style.lrcFontSize`，而当前实际读取/写入的键是 `playDetail.vertical.style.lrcFontSize` 与 `playDetail.horizontal.style.lrcFontSize`（默认 210/220）。迁移出的两个键不在 `defaultSetting` 中，`mergeSetting` 会保留但无人读取；真正的 vertical/horizontal 键因旧数据没有而落回默认值。
- 触发/复现: 从 v1/2.0 之前版本（设置里存在 `player.portrait.style.lrcFontSize` / `player.landscape.style.lrcFontSize`）升级到当前版本：`migrateSetting` 生成 `portrait/landscape` 键；播放页歌词字号回到默认，用户原来的调整丢失。
- 影响: 旧用户播放页歌词字号设置迁移丢失（仅影响旧版升级用户，非数据损坏）。
- 建议修复: 将迁移目标键改为 `playDetail.vertical.style.lrcFontSize` 与 `playDetail.horizontal.style.lrcFontSize`；同时可清理历史遗留的 `common.themeId` 等无效写入。
- 置信度: 高
- 状态: 待修复

### F-21 [P3] 从“我的列表”导入单列表备份 `playListPart_v2` 时未做 `filterMusicList` / `fixNewMusicInfoQuality`，与设置页备份入口行为不一致
- 位置: `src/screens/Home/Views/Mylist/MyList/listAction.ts:37-59`（51-53 行）、对照 `src/screens/Home/Views/Setting/settings/Backup/actions.ts:162-171`、`src/utils/index.ts:129-158`、`src/core/download/utils.ts:11`
- 根因: 设置页 `importPlayList` 对 `playListPart_v2` 执行 `filterMusicList(list).map(fixNewMusicInfoQuality)`；而“我的列表 → 列表菜单 → 导入”的 `readListData` 对 `playListPart_v2` 直接返回原始 `configData.data`，`handleImportListPart` 也不再做过滤/音质修复（`createList` → `addListMusics` 只按 id 去重）。
- 触发/复现: 用“我的列表 → 导入”导入旧版导出的单列表备份（含 `flac32bit` 音质的歌曲或空名/无效条目）。`meta._qualitys.flac32bit` 不会被迁移为 `flac24bit`：`qualityOrder` 不含 `flac32bit`，`getAvailableQualitys` 过滤掉该音质，`getPlayQuality('flac24bit')` 因 `_qualitys.flac24bit` 不存在而降级到 128k/低音质；空名条目也不会被剔除。
- 影响: 同一备份文件从两个入口导入结果不同；旧备份中的 flac32bit 歌曲降质播放或取 URL 失败。
- 建议修复: 将 `readListData` 的 `playListPart_v2` 分支与 Backup 入口统一为 `filterMusicList(listData.list).map(fixNewMusicInfoQuality)`，或把规范化下沉到 `handleImportListPart` 内部。
- 置信度: 中高
- 状态: 待修复

### F-22 [P3] 清除搜索历史后 1 秒内重新进入搜索页，旧历史会从磁盘“复活”
- 位置: `src/core/search/search.ts:20-23`、`src/core/search/search.ts:35-38`、`src/utils/data.ts:203-212`、`src/store/search/action.ts:61-64`
- 根因: `getSearchHistory()` 用 `searchState.historyList.length` 作为“是否已从存储加载”的标志：空数组会被当成未加载而重新 `getSearchHistoryFromStore()` 读磁盘。`saveSearchHistory` 是 1000ms 节流保存（`utils/common.ts:94-105` 的 `throttle` 延迟 1s 才写）。`clearHistoryList()` 把内存清空并排队延迟写。
- 触发/复现: 搜索页 → 清空搜索历史（或逐条删到空）→ 1 秒内切到其他 Tab 再回到搜索页 / 重新触发 `HistorySearch.show()` → `getSearchHistory()` 发现 `historyList.length == 0` → 读取尚未被节流写入覆盖的旧磁盘值 → `setHistoryWord(旧列表)`，已清除的历史重新出现；此时若再搜索新增词，`addHistoryWord` 会基于旧列表持久化，旧历史被永久带回。
- 影响: 清除历史在快速返回时失效；属时序型数据回滚。
- 建议修复: 用独立的 `isHistoryLoaded` 标志（或模块级缓存 `searchHistoryList`）判断是否加载；`clearHistoryList` 直接更新模块缓存并尽快持久化；`getSearchHistory` 优先返回内存缓存。
- 置信度: 中
- 状态: 待修复

### F-23 [P3] 搜索历史记录被“是否显示历史搜索”开关错误门控：默认关闭时搜索不记历史，之后打开也永远为空
- 位置: `src/core/search/search.ts:24-30`、`src/config/defaultSetting.ts:60-61`
- 根因: `addHistoryWord` 第一行 `if (!settingState.setting['search.isShowHistorySearch'] || !word) return`，把“是否持久化搜索历史”和“搜索页是否展示历史区域”绑在同一个设置上。默认 `search.isShowHistorySearch = false`，因此默认配置下每次 `handleSearch` 调 `addHistoryWord` 都直接 return，不写入 `searchHistoryList`。
- 触发/复现: 保持默认设置（搜索设置里“显示搜索历史”未开启）→ 搜索若干关键词 → 到设置里打开“显示搜索历史” → 返回搜索页，历史为空；此前所有搜索均未记录。
- 影响: 历史搜索功能对默认用户等同于不存在；打开开关后也无历史可用。
- 建议修复: 记录历史不应依赖展示开关（只受 `word` 非空限制）；若产品希望关闭时完全不记录，应在设置项文案/行为上明确，并在关闭时说明开启后只记录后续搜索。
- 置信度: 高
- 状态: 待修复

### F-24 [P3] 随机播放清理“已播放列表”中已从歌单删除的条目时边遍历边 `splice` + `continue`，会跳过紧随其后的有效历史
- 位置: `src/core/player/player.ts:598-611`、`src/core/player/player.ts:492-502`、`src/store/player/action.ts:73-77`
- 根因: `removePlayedList(index)` 直接对 `playerState.playedList` 做 `splice(index, 1)`；循环体随后 `continue`，`for` 的 `index++` 会跳过刚移到 `index` 位置的下一条目。`playNext`/`playPrev`/`getNextPlayMusicInfo` 中都有该模式（`playPrev` 倒序不受影响，正向受影响）。
- 触发/复现: 随机模式下已播放历史为 `[A(当前), B(已从歌单删除), C(有效), D(有效)]`，按“下一首”：`findIndex(A)+1 = 1`，B 命中删除条件被移除，数组变 `[A, C, D]`，`continue` 后 `index=2` 指向 D，C 被跳过，直接播放 D（若 C 之后还有失效项，甚至可能整段被跳过）。`getNextPlayMusicInfo`（预加载下一首）同理会给出跳项结果。
- 影响: 随机播放的“下一首/预加载”跳过部分历史歌曲，播放顺序与用户预期不符。
- 建议修复: 删除后不递增索引（用 `while` 或删除后 `index--`），或先收集要保留的条目再一次性重建数组；三处逻辑抽成公共函数。
- 置信度: 高
- 状态: 待修复

### F-25 [P3] 历史搜索删除按钮在 state updater 内做副作用且未防 `indexOf === -1`：异常/连点时误删最后一条历史并造成 UI 与全局状态不一致
- 位置: `src/screens/Home/Views/Search/BlankView/HistorySearch.tsx:52-60`、`src/store/search/action.ts:57-60`
- 根因: `handleRemove` 在 `setList(list => { ...; removeHistoryWord(index); return list })` 的 updater 中调用全局 `removeHistoryWord`（改 `searchState.historyList` 并持久化），updater 应为纯函数；且 `index = list.indexOf(keyword)` 为 -1 时 `list.splice(-1, 1)` 与 `removeHistoryWord(-1)` 都会删掉最后一项。
- 触发/复现: 快速连续点击某条历史的删除按钮两次（或在 React 并发/StrictMode 下 updater 重放）：第二次 updater 收到的列表中已无该 `keyword`，`indexOf` 返回 -1 → 目标项已删，又误删列表最后一条历史；UI 与 `searchState.historyList` 也可能不同步。
- 影响: 误删其他搜索历史；删除逻辑脆弱。
- 建议修复: updater 保持纯函数（仅返回新数组），在事件处理器中计算 `index` 后再分别调用 `removeHistoryWord(index)`；`index < 0` 时直接返回。
- 置信度: 中
- 状态: 待修复

### F-26 [P3] `extname` 不转小写，深链/文件关联按扩展名分发时大写扩展名（`.MP3`/`.JS`/`.LXMC`）无法识别
- 位置: `src/utils/fs.ts:17`、`src/core/init/deeplink/index.ts:44-65`
- 根因: `extname` 返回最后一个 `.` 之后原样大小写子串（未 `toLowerCase()`），而 `handleFileAction` 的 `switch (extname(file.name))` 只匹配小写 `'json'|'lxmc'|'js'|'ogg'|'flac'|'wav'|'mp3'`。
- 触发/复现: 通过文件关联/深链打开 `SONG.MP3`、`SCRIPT.JS`、`LIST.LXMC`、`DATA.JSON` 等大写扩展名文件：`extname` 返回 `'MP3'` 等，不命中任何 case；仅当 `file.mimeType?.startsWith('audio/')` 时音频才能兜底走 `handleFileMusicAction`。`.JS/.JSON/.LXMC` 的 `mimeType` 通常为 `application/octet-stream` 或空 → 抛 `Unknown file type`，弹错误对话框，导入失败。
- 影响: 大写扩展名的脚本/歌单备份/音频文件无法通过系统“打开方式”导入或播放。
- 建议修复: `extname` 统一 `toLowerCase()`（同时检查其它调用方是否需要保留原大小写）；或 `handleFileAction` 用 `extname(file.name).toLowerCase()` 分发。
- 置信度: 高
- 状态: 待修复

### F-27 [P3] “新建列表”对话框可能预填上次重命名列表的名称（`handleShow` 读取到旧的 `position` 闭包）
- 位置: `src/screens/Home/Views/Mylist/MyList/ListNameEdit.tsx:58-67`、`src/screens/Home/Views/Mylist/MyList/ListNameEdit.tsx:69-90`
- 根因: `showCreate(position)` 先 `setPosition(position)`，随后因组件级 `visible` 一直为 true（关闭只调用 `alertRef.setVisible(false)`，未把 `visible` 置 false）而同步调用 `handleShow()`；`handleShow` 是当前渲染闭包，读到的还是旧 `position`。`handleShow` 用 `position == -1 ? '' : selectedListInfo.current.name` 决定初始名称：连续第二次“新建列表”时旧 `position >= 0`，于是把 `selectedListInfo.current.name`（上次重命名/操作的列表名）填进新建输入框。
- 触发/复现: 先重命名任一列表为 “AAA” → 菜单“新建列表”创建一次并关闭（此时 `position` 变为非 -1）→ 再次菜单“新建列表”：输入框被预填为 “AAA”，用户不修改直接确认会走重名确认或创建出非预期名称。
- 影响: 新建列表默认名称错误，易误建重名列表。
- 建议修复: 用 ref 保存 `mode`/`position`（或在 `showCreate` 时同步更新 ref 后再调用 `handleShow`）；`handleShow` 依据显式传入的 mode 取初始名称，不依赖异步 state 闭包。
- 置信度: 中高
- 状态: 待修复

### F-28 [P3] 退出应用直接 `System.exit(0)`：节流中的下载列表/播放进度/设置写入未 flush，退出前最后一次状态丢失
- 位置: `src/core/common.ts:52-64`、`android/app/src/main/java/cn/yamakiri/zygote/utils/UtilsModule.java:214-229`、`src/utils/data.ts:412-427`、`src/core/init/player/playProgress.ts:47-49`、`src/utils/data.ts:40-54`
- 根因: `exitApp()` 只等待隐藏歌词/销毁播放器后调用原生 `exitApp()`；原生侧 `finishAndRemoveTask(); System.exit(0);` 立即杀进程。而下载列表 `saveDownloadList` 为 1000ms 节流保存、播放进度 `delaySavePlayInfo` 2000ms 节流、列表滚动/搜索/榜单设置 1000ms 节流、`saveDownloadList` 也是延迟写。退出流程没有等待任何待写数据落盘。
- 触发/复现: 下载任务刚完成/暂停（`setStatus` → `emitUpdate` → 节流 1s 后才写盘）或刚拖动播放进度（2s 后保存）后 1 秒内点退出/触发定时退出：`System.exit(0)` 直接结束进程，下次启动下载状态回退（完成的任务显示为暂停/运行中→暂停，进度/已下载大小丢失）、播放进度回到旧值。
- 影响: 退出前最后一次状态修改丢失（下载任务状态/进度、播放位置、部分列表设置）。
- 建议修复: 退出前 flush 关键持久化（提供 `flushDownloadList`/`saveDownloadListImmediate`、立即 `persistPlayInfo`、flush 设置节流），等待完成后再调原生退出；或原生侧不 `System.exit`，让系统正常回收。
- 置信度: 中
- 状态: 待修复

### F-29 [P3] “全部”搜索加载第 2 页起只对当页结果排序后追加，分页整体排序错乱
- 位置: `src/store/search/music/action.ts:34-59`（47-55 行）、`src/store/search/songlist/action.ts:36-57`（53-54 行）
- 根因: `setLists` 每页把当页 `list` 用 `handleSortList(list, text)` 按相似度排序，然后 `deduplicationList([...listInfo.list, ...list])` 追加到已有列表；第 1 页与第 2 页各自排序，不是对合并后的全集排序，也没有按源分页游标保序。
- 触发/复现: “全部”源搜索关键词 → 第 1 页按相似度排序展示 → 上拉加载第 2 页：新页中相似度更高的条目仍排在所有第 1 页条目之后，出现“第 2 页比第 1 页更相关”的倒挂；不同源同页混排后追加顺序也取决于各源响应/分页。
- 影响: 全部源搜索的分页结果不是全局相关度顺序，用户可能错过更相关的结果。
- 建议修复: 明确分页语义：要么仅按源/原始顺序稳定追加（不做跨页重排），要么对 `listInfo.list` 全集重新排序（保留去重）；歌单搜索同理。
- 置信度: 高
- 状态: 待修复

### F-30 [P3] `saveListMusics([])` / `removeListMusics([])` 空数组越界：读写 `list_undefined` 或抛 TypeError（潜在）
- 位置: `src/utils/data.ts:273-295`、`src/event/listEvent.ts:117-125`
- 根因: `saveListMusics(listData)` 在 `listData.length <= 1` 分支直接取 `listData[0].id`，空数组时 `listData[0]` 为 undefined 抛 `TypeError: Cannot read properties of undefined (reading 'id')`；`removeListMusics(ids)` 在 `ids.length <= 1` 分支直接 `removeData(listPrefix + ids[0])`，空数组时删除 `list_undefined`。`list_remove([])` 会走 `removeListMusics([])`。
- 触发/复现: 任何以空数组调用这两个公共存储函数的路径：如 `list_event.list_remove([])`（当前 UI 未直接触发，属潜在缺陷）；`checkUpdateList` 对空 changedIds 已有提前 return，故未在常规流程暴露。
- 影响: 潜在异常/写入垃圾 key；公共 API 不健壮，后续调用方容易踩中。
- 建议修复: 两个函数开头 `if (!listData.length) return` / `if (!ids.length) return`，并对 `list_` 前缀写入做空 id 校验。
- 置信度: 高（代码缺陷确定，当前触发面窄）
- 状态: 待修复

---

## 三、数量统计

| 级别 | 数量 | 编号 |
| --- | --- | --- |
| P1 | 1 | F-01 |
| P2 | 16 | F-02 ~ F-17 |
| P3 | 13 | F-18 ~ F-30 |
| 合计 | 30 | — |

补充说明：
- 本文件仅记录**共享业务逻辑 / Android 原生 / RN 应用流**的问题；UWP shims/bridge 侧问题由 `auditor-shims.md` 负责，未在此重复。
- 与 `AUDIT.md` 的边界：P1-2（桌面歌词 seek）已在 HEAD 修复，未列入；P2-4/P2-5（缓冲/加载看门狗）经核对 HEAD 已修复，未列入；P2-8/P2-16/P2-18/P2-19 等已修项未列入。F-01 与 P1-6（Android-only 开关在 UWP 无效）根因不同：F-01 是内置源能力表恒空导致高音质/跨源回退在**所有平台**失效。
- 全部条目为只读审计结论，未修改任何代码/配置/文档，未构建；`F-14`、`F-16`、`F-28`、`F-11` 建议在真机/真实旧数据上复核后修复。
