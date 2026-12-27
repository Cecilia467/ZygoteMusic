# 第三轮审计：60 个 bug（UWP/Web + 共享业务/Android）

审计时间：2026-12-27；基线：`71a00beb`（1.0.0.7）。由两个只读审计工作流并行完成：

- `audit/round3/shims.md`：UWP/Web 层（shims、bridge、player engine、user-api、C# bridge）30 条：P1×3、P2×7、P3×20。
- `audit/round3/flows.md`：共享业务逻辑/Android 原生/RN 流程 30 条：P1×1、P2×16、P3×13。

合计 **60 条**（P1×4、P2×23、P3×33），均给出文件:行号、根因、触发/复现、影响与建议修复。下面为总览与修复状态（逐项修复结果由本轮修复工作流回填；未修/部分修如实标注）。

| ID | 级别 | 标题 | 状态 |
| --- | --- | --- | --- |
| F-01 | P1 | 内置音源 `qualityList` 恒为空：高音质设置完全失效、跨源回退被全部跳过、在线歌曲在“我的列表”被当成不支持 | 已修复 |
| F-02 | P2 | Android 歌单排序调用 Web-only 的 `requestIdleCallback`：排序抛 ReferenceError，列表永久卡在 fetching | 已修复 |
| F-03 | P2 | 搜索竞态：过期请求的回包会清空/覆盖新关键词或新源的结果 | 已修复 |
| F-04 | P2 | 单源搜索“加载更多”失败后重试永远命中失败请求留下的 key 缓存，分页卡死 | 已修复 |
| F-05 | P2 | 单源搜索下拉刷新实际不发请求（命中第 1 页 key 缓存） | 已修复 |
| F-06 | P2 | 下载任务：开始下载时若保存目录选择被取消，任务永久停在“正在下载”且无法重试 | 已修复 |
| F-07 | P2 | 下载：失败重试刷新 URL 后扩展名/文件名变化，但 `metadata.filePath` 不更新，落盘文件与任务记录错位 | 已修复 |
| F-08 | P2 | 下载：暂停/移除发生在“刷新 URL”等待期间时，重试循环仍会启动一轮完整下载 | 已修复 |
| F-09 | P2 | `setApiSource`：旧用户源遗留的 6 秒超时定时器会把新选中的用户源判为初始化失败并切回内置源 | 已修复 |
| F-10 | P2 | 深链/文件打开“播放歌单”：整表替换判断用错 id，试听列表永远只保留第一页 | 已修复 |
| F-11 | P2 | 旧版预置源被清理后 `common.apiSource` 仍指向已删除 id：初始化失败且无回退，在线播放全部报 `source init failed` | 已修复 |
| F-12 | P2 | 歌单详情“收藏”的重复检测永远不命中：同一歌单可被反复“收藏”，同步确认流程失效 | 已修复 |
| F-13 | P2 | 评论页切歌竞态：上一首歌的慢请求回包覆盖新歌曲的评论、总数与分页状态 | 已修复 |
| F-14 | P2 | 歌单详情分页：源页过滤/去重后不足 30 首且仍有后续源页时，当前页缓存未写入，读取 `undefined.data` 抛错 | 已修复 |
| F-15 | P2 | 开启桌面歌词失败仍把 `desktopLyric.enable` 置为 true；授权返回后不重试显示，开关与悬浮窗长期不一致 | 已修复 |
| F-16 | P2 | Android 悬浮窗授权跳转从 Application Context 调 `startActivityForResult` 且未加 `FLAG_ACTIVITY_NEW_TASK`，点击“同意去授权”会崩溃 | 已修复 |
| F-17 | P2 | 播放器初始化失败后 `isIniting` 永久为 true：之后所有点播都跳过初始化，播放彻底不可用直到重启 | 已修复 |
| F-18 | P3 | `Lyric.showDesktopLyric` 失败或重复调用时 Promise 永不 settle，后续桌面歌词显示请求静默挂起 | 已修复 |
| F-19 | P3 | `LyricModule.checkOverlayPermission` 缺少 `return`：reject 之后继续 resolve，Promise 双结算 | 已修复 |
| F-20 | P3 | 旧版设置迁移把歌词字号写入不存在的键名：旧用户自定义播放页字号丢失 | 已修复 |
| F-21 | P3 | 从“我的列表”导入单列表备份 `playListPart_v2` 时未做 `filterMusicList` / `fixNewMusicInfoQuality`，与设置页备份入口行为不一致 | 已修复 |
| F-22 | P3 | 清除搜索历史后 1 秒内重新进入搜索页，旧历史会从磁盘“复活” | 已修复 |
| F-23 | P3 | 搜索历史记录被“是否显示历史搜索”开关错误门控：默认关闭时搜索不记历史，之后打开也永远为空 | 已修复 |
| F-24 | P3 | 随机播放清理“已播放列表”中已从歌单删除的条目时边遍历边 `splice` + `continue`，会跳过紧随其后的有效历史 | 已修复 |
| F-25 | P3 | 历史搜索删除按钮在 state updater 内做副作用且未防 `indexOf === -1`：异常/连点时误删最后一条历史并造成 UI 与全局状态不一致 | 已修复 |
| F-26 | P3 | `extname` 不转小写，深链/文件关联按扩展名分发时大写扩展名（`.MP3`/`.JS`/`.LXMC`）无法识别 | 已修复 |
| F-27 | P3 | “新建列表”对话框可能预填上次重命名列表的名称（`handleShow` 读取到旧的 `position` 闭包） | 已修复 |
| F-28 | P3 | 退出应用直接 `System.exit(0)`：节流中的下载列表/播放进度/设置写入未 flush，退出前最后一次状态丢失 | 已修复 |
| F-29 | P3 | “全部”搜索加载第 2 页起只对当页结果排序后追加，分页整体排序错乱 | 已修复 |
| F-30 | P3 | `saveListMusics([])` / `removeListMusics([])` 空数组越界：读写 `list_undefined` 或抛 TypeError（潜在） | 已修复 |
| S-01 | P1 | Babel 的 IE11 降级产物依赖 `regeneratorRuntime`，沙箱从未提供 → 任何使用 `async/await` 的音源在 EdgeHTML 回退路径上启动即失败 | 已修复 |
| S-02 | P1 | fetch 代理把所有 `https://` 请求先以明文 `http://` 重发（含 POST body、令牌与凭据），造成明文泄露与可被中间人篡改 | 已修复 |
| S-03 | P1 | `files.download` 的 HTTPS 下载只使用 WinRT `HttpClient`，没有 `http.fetch` 已有的 System.Net / HTTP-first 回退 → 目标 UWP 上后续 HTTPS 下载挂起 | 已修复 |
| S-04 | P2 | 远程封面/头像/评论图经 `bridge.http.fetch` 直连，绕过 fetch-proxy 的 HTTP-first；https 图源在 UWP 上挂 20s 后空白，且拖慢整个图片队列 | 已修复 |
| S-05 | P2 | 用户脚本沙箱只用“自有属性遮蔽”禁用 `fetch`/`importScripts`/`indexedDB` 等，原型链可直接取回原生能力 → 不可信脚本可绕过网络/存储/动态加载隔离 | 已修复 |
| S-06 | P2 | GBK 标签解码依赖不存在的 `text.decode` 桥方法，EdgeHTML 的 `TextDecoder` 又被 polyfill 成仅 UTF-8 → 中文 GBK 标签在 UWP 仍然乱码 | 已修复 |
| S-07 | P2 | https 请求的 HTTP 探测只要返回 3xx/4xx/5xx 就当作最终响应，不升级 TLS；与注释“redirects back to HTTPS 才用 TLS”矛盾 | 已修复 |
| S-08 | P2 | 启动失败时 boot-error 错误遮罩会在 20s 后被无条件隐藏、splash 也被移除 → 白屏且错误信息丢失 | 已修复 |
| S-09 | P2 | 两套 ResizeObserver 并存：生产实际安装的是 legacy 版，而单测只覆盖 `shims/native/resize-observer.ts`（生产未安装）→ 测试掩盖真实实现差异 | 已修复 |
| S-10 | P2 | 标签写回非原子：直接截断原文件后分块覆盖，任一块失败即留下损坏音频；调用方只 log 后仍继续复制/播放 | 已修复 |
| S-11 | P3 | 下载 Ogg/WAV/M4A/APE 且开启“内嵌歌词”时，`writeLyric` 已把歌词嵌入音频，下载完成分支仍按旧判断额外写一份 `.lrc` 旁车 | 已修复 |
| S-12 | P3 | Ogg Opus 时长解析缺失：`readOggDuration` 只识别 Vorbis 头，`.opus`/Ogg Opus 的 `interval` 恒为 0 | 已修复 |
| S-13 | P3 | 桥接图片加载失败时不触发 `onError`：`Image`/`getSize` 只静默显示占位，依赖 `onError` 的回退逻辑（评论头像→默认头像）失效 | 已修复 |
| S-14 | P3 | 远程图片缓存是插入序 FIFO 而非 LRU：命中不刷新顺序，常驻/常用封面会被先淘汰并重新下载 | 已修复 |
| S-15 | P3 | fetch 代理未剥离 UTF-8 BOM：原生 `Encoding.UTF8.GetString` 保留 U+FEFF，`JSON.parse` 失败（浏览器 `Response.text()` 会剥离） | 已修复 |
| S-16 | P3 | `loadBabelStandalone` 失败后重试复用已出错的 `<script>` 且不再 append，`onload/onerror` 不会再次触发 → `babelPromise` 永久 pending，后续导入静默不启动源 | 已修复 |
| S-17 | P3 | 导航返回竞态：push 后立即 pop 时，正在退出的屏仍会收到 `componentDidAppear`；pop 退出动画期间新 push 的屏会被待执行的 pop 定时器一并移除 | 已修复 |
| S-18 | P3 | 导航 `window` message 监听不校验 `origin`/`source`，任意子 iframe（含用户脚本 iframe 回退）`postMessage('back')` 即可触发返回/关弹窗/弹页 | 已修复 |
| S-19 | P3 | `react-native-fs` 下载取消/超时后仍触发 `begin`/`progress` 回调并正常 resolve；浏览器回退的 `stopDownload` 无法中止挂起的 `fetch` | 已修复 |
| S-20 | P3 | `resolvePlayableUrl` 并发解析同一路径时重复读文件并创建多个 blob URL，后写覆盖缓存导致旧 URL 永不 revoke、LRU 队列出现重复项 | 已修复 |
| S-21 | P3 | `removeUpcomingTracks()` 不释放被移除本地曲目的 blob URL（与 `remove()` 行为不一致） | 已修复 |
| S-22 | P3 | `http.fetch` 的 WinRT 路径每个请求 `new HttpClient/HttpBaseProtocolFilter` 但从不 Dispose，长期运行泄漏客户端资源（Net 路径有 finally Dispose） | 已修复 |
| S-23 | P3 | 直接调用 `bridge.http.fetch` 时标准写法 `Content-Type`（大写）在 System.Net 路径被丢弃：只按精确小写 key 读取，循环又大小写不敏感地跳过 | 已修复 |
| S-24 | P3 | `canGoBack()` 把 `backDispatcher.size() > 0` 当“可返回”，而 Home 挂载即永久注册 BackHandler → 根页面也恒为 true，Escape 永远被 `preventDefault`  | 已修复 |
| S-25 | P3 | 桌面歌词拖动中隐藏窗口会把 `draggingNow` 永久留在 true：重新显示后 `applyLayout` 直接 return，位置/宽度停在 (0,0)/旧值，直到再次拖动并松开 | 已修复 |
| S-26 | P3 | `react-native-svg` shim 的 `RN_ONLY_PROPS` 过滤先于 `testID`/`nativeID`/`accessible`/`accessibilityRole` 特判，后四个分支成死代码，SVG 图标丢 | 已修复 |
| S-27 | P3 | 元数据写回每次整文件读入+重写：`writeMetadata`/`writePic`/`writeLyric` 各做一遍，下载嵌入封面+歌词时大文件产生 3 次全量读写与多份百 MB 级缓冲；`readLyric` 也整文件读 | 已修复 |
| S-28 | P3 | `rewriteMediaParams` 把严格范围 `width < X` / `width > X` 映射为含边界的 `max-width`/`min-width`，且测试把错误映射固化为期望 | 已修复 |
| S-29 | P3 | https 请求的代理超时翻倍：HTTP 探测超时返回 `status:0` 会触发 TLS 重试，两次都按完整 `timeoutMs`（默认 30s）+2.5s guard 计时 | 已修复 |
| S-30 | P3 | 本地媒体 blob URL 缓存不感知文件更新：同一路径文件被覆盖/重新下载/重新导入后仍返回旧 blob，直到被 LRU 淘汰或 reset | 已修复 |

> 完整证据（根因/复现/建议）见 `audit/round3/shims.md` 与 `audit/round3/flows.md`；修复细节见各工作流报告与提交历史。

## 修复状态与验证说明（1.0.0.8 工作区）

两个修复工作流（flows A/B、shims、备份/深链/About、缓存/标签、QuickJS 运行时）已逐项修复 60/60；完整逐项报告见各工作流消息与下方说明。最终验证以 lead 的 1.0.0.8 构建为准：

- 自动化：`npx tsc --noEmit`、`npx tsc -p windows/web/tsconfig.json --noEmit`、`npm run lint`；`node --test tests`（231 项，含 flows-a/flows-b/backup-deeplink/local-media-tags/media-cache 等新增测试）；`node --test windows/web/tests`（305 项，含 QuickJS user-api、audio-tag-writer 全格式、media cache、fetch/image/navigation/boot-watchdog 等新增测试）；E2E 88/88；Android `npm run pack`；UWP 全架构 + Debug 真机验证。
- 重要行为/取舍（如实记录）：
  - **S-02**：https 明文探测仅限 GET/HEAD 且无凭据头/凭据查询参数；POST（如网易云 weapi toplist）现在直连 HTTPS。在本机 AppContainer TLS 不稳定环境里，这类 POST 可能超时；这是安全修复的必要取舍。
  - **S-07/S-29**：HTTP 探测返回 3xx/4xx/5xx 时只做一次受控的 TLS 尝试（约 2s + guard 上限），TLS 不可达则保留 HTTP 原始响应；超时不再二次重试、共享总预算。
  - **S-05**：Worker 原型链的 fetch/importScripts/indexedDB 等已从整条原型链清除；iframe 回退改为 CSP `connect-src 'none'; img-src 'none'` 并同样运行 QuickJS；EdgeHTML 15 无 WASM 时的 eval 回退仍保留 DOM，已记录为残余平台限制。
  - **S-03/S-06/S-22/S-23**：C# 侧（files.download 传输回退、text.decode GBK、HttpClient Dispose、header 大小写）已编译进 Debug 并真实 UWP 验证（见 windows/package/evidence/round3-*）；ARM/x86 仅构建验证。
  - **F-01**：内置源能力表/高音质/回退判定已恢复；但仓库的 `src/utils/musicSdk/api-source.js` apiList 本身为空（移动端同样依赖自定义源提供 musicUrl），内置源不提供 URL 解析器；真实播放仍需自定义源（野花源已在 QuickJS 下成功 init；1.0.0.9 复核确认其上游 404 是服务端按来源 IP 区别返回，同一请求换其他中国出口返回 200，详见 `AUDIT.md` 第十节）。
  - **F-27**：重命名对话框现在预填当前列表名，新建对话框恒为空（修正原先反转/串名）。
  - **F-23**：关闭“显示历史搜索”不再阻止记录历史，只控制是否显示；打开开关后可看到此前记录。
  - **F-28**：JS 退出前 flush 所有节流写入并等待 AsyncStorage 落盘后再调用原生 exit；Android Java 的 `System.exit(0)` 保留。
  - **S-27/S-10/S-11**：MP3/FLAC/Ogg/Opus/WAV/M4A/APE 写回统一走一次读+一次原子写；不支持容器（raw ADTS AAC/WMA 等）走最终 .lrc 旁车；写入临时文件+原子 move，失败不破坏原音频。
  - **S-12**：Ogg Opus 时长按 48kHz granule 计算；**S-21/S-30**：移除 upcoming 本地轨释放 blob、本地媒体缓存按 size/mtime 失效重读。
- 已知残余（不在 60 条内，或受环境限制）：AppContainer 对 HTTPS-only 站点（npm registry 等）TLS 不稳定；真实硬件媒体键/锁屏按钮无法在非交互会话注入；无 Win10 Mobile/Android 真机，相关路径仅代码+构建验证；内置源无 URL 解析器（见 F-01）；WMA/Matroska/fragmented MP4 标签写回不支持。

### 1.0.0.9 追加修订（针对用户反馈“脚本未返回音频链接”）

- **S-07 修订**：HTTP 探测返回 3xx 时不再做 TLS 重试，直接把 3xx 作为 HTTP 响应交给调用方（仅 4xx/5xx 做一次受控 TLS 尝试）。原因：npm registry 301 触发 TLS 回退会让 QuickJS 源初始化多等 6–10s；修订后真实 UWP 源 init 106–1217ms。`bridge.test.mjs`/`image-loader.test.mjs` 已同步。
- **S-02 修订**：签名查询含凭据样式参数的 `https://wbd.kuwo.cn/...` 被安全策略拒绝降级导致排行榜挂起；`kw/leaderboard.js` 改为显式 `http://wbd.kuwo.cn/...`（与酷我其它 HTTP 接口一致），真实 UWP 排行榜恢复 29 首。
- **F-01 残余（内置源无 URL 解析器）**：已通过 `fallbackUrl.ts` 提供公共回退解析，并在 `core/music/utils.ts` 接入；1.0.0.9 覆盖酷我（`antiserver.kuwo.cn`）、网易云（`music.163.com` player-url）、QQ 音乐（vkey，`sip + purl`）、酷狗（`m.kugou.com` playInfo）；自定义源/野花上游失败时 UWP 自动回退解析出真实音频 URL（详见 `AUDIT.md` 第九、十节、`windows/package/evidence/round4-fixes-0606.md`）。Migu 仍无公开回退。
