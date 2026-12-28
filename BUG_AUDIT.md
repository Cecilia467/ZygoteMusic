# Bug 审计与修复报告

审计基线：`b04204fa` 之后的工作区；本轮同时包含 B 站搜索排序修复。
六个并行审计组共提交 **187 条原始候选**；去重后本轮新修复 **166 个 bug**，另有 **2 项部分修复**、**3 项未修复/受限**，1 条候选经实网验证撤回（MS-17，`FeedRsp.FromLimit` 实际是总数）。
`ROOT-03/04` 是上一轮已推送的 B 站 CDN 403 与 412 风控修复，列在下方用于说明 B 站链路，不计入本轮 166 项。

编号规则：

- `CU-*`：核心工具、配置、备份、存储、日志（32 项，含 SD-11）
- `MS-*`：音源 SDK、播放地址、歌词、deeplink、用户源（28 项完整修复 + MS-04 部分）
- `NAT-*`：Android 原生、QuickJS、文件/媒体元数据、构建脚本（34 项完整修复 + NAT-20 部分）
- `SD-*`：搜索、下载、列表、歌单、榜单（25 项）
- `UI-*`：主题、组件、评论、歌单详情、我的列表 UI（19 项，跨组去重后计入 13 项独立修复）
- `PL-*`：播放器、队列、歌词同步、通知/桌面歌词（25 项 + UI-26）
- `ROOT-*`：跨模块/根级修复（B 站 UP 排序、下载 audio-only 标记）

## 验证

- `npx tsc --noEmit`：通过
- `npm run lint`：0 error
- `node --test tests`：**352/352 通过**
- `npm run pack`：**BUILD SUCCESSFUL**
- 新增回归测试：`tests/audit-core-utils.test.cjs`、`tests/audit-music-sdk.test.cjs`、`tests/audit-native` 相关 JS 校验、`tests/audit-search-download.test.cjs`、`tests/audit-ui.test.cjs`、`tests/audit-player.test.cjs`、`tests/bili.test.cjs`、`tests/font-scaling.test.cjs`
- Android 原生 Java 仅能通过 Gradle 编译验证；无设备/模拟器本轮未做真机视觉/交互验收

## 核心工具与配置（CU）

| 编号 | 修复 |
|---|---|
| CU-01 | 旧数据迁移中断后重试幂等，不再因数组/对象混用崩溃 |
| CU-02 | 运行时修改字号同步 `global.lx.fontSize` 并触发主题消费者重渲染 |
| CU-03 | 设置迁移失败只弹一次错误框，不再被第二次自动取消提前退出 |
| CU-04 | 新设置先持久化成功再删除旧 setting，避免丢全部设置 |
| CU-05 | 清理歌词缓存不再删除 `_edited` 用户编辑歌词 |
| CU-06 | All data 备份校验本地歌曲必须带合法 `meta` |
| CU-07 | 单列表导入失败不再静默提示成功 |
| CU-08 | 单列表分片导入改为等待完成，恢复文件队列串行化 |
| CU-09 | `formatMusicName` 用函数 replacer，修复 `$&`/`$'`/`$$` 与二次替换 |
| CU-10 | LRC 支持 `[mm:ss]` 无毫秒行，翻译/罗马音不再丢失 |
| CU-11 | 存储写入先写新值后清旧分片，写失败保留旧数据 |
| CU-12 | 持久化缓存 `??= await` 竞态修复，保存优先于旧读取 |
| CU-13 | 列表首次加载按 listId 共享 Promise，避免并发丢歌 |
| CU-14 | 键盘弹出不再缩小字体/布局，同时分屏/小窗仍按窗口高度计算 |
| CU-15 | LRC `.5` 与 `.50` 等毫秒位数归一化匹配 |
| CU-16 | 不喜欢规则转义 `@`，名称/歌手含 `@` 可正确命中 |
| CU-17 | `.JSON` 大写扩展名按 JSON 读取，不再误走 gzip |
| CU-18 | `clearLogs` 等待在途写入，清空后旧日志不复活 |
| CU-19 | 事件监听器逐个 try/catch，单监听器抛错不影响后续 |
| CU-20 | 延迟滚动取消按 timer id 精确匹配，不误清新定时器 |
| CU-21 | `sizeFormate` 处理非有限/≤0，扩展 PiB/EiB 并 clamp 单位 |
| CU-22 | `dateFormat` 支持重复 `YYYY/MM/DD` 等占位符 |
| CU-23 | `formatPlayTime`/`formatPlayTime2` 处理 NaN/负数 |
| CU-24 | `compareVer` 忽略 `+build` 与可选 `v` 前缀 |
| CU-25 | 设备语言为 null 时不再在恢复默认设置中抛错 |
| CU-26 | 繁体中文（香港/澳门/繁体）正确回退 `zh_tw` |
| CU-27 | `xm` 等无详情 URL 的源不再调用不存在的 `getMusicDetailPageUrl` |
| CU-28 | `getLogs` 等待在途写入后再读文件 |
| CU-29 | `dateFormat2` 未来时间不输出负数“秒前” |
| CU-30 | 本地歌曲 `toNewMusicInfo` id 使用文件路径，去重/缓存 key 一致 |
| CU-31 | 搜索/歌单/榜单设置与默认值合并，缺字段不再 `undefined` |
| SD-11 | URL 缓存质量列表补齐 192k/ape/wav，检测/清理完整 |

## 音源 SDK（MS）

| 编号 | 修复 |
|---|---|
| MS-01 | 网易评论/热评迁移到公开 `/api/v1/resource/comments` 端点 |
| MS-02 | 下载遇到 audio-only HLS 直接拒绝，不把 m3u8 当音频文件 |
| MS-03 | B 站已有 cid/aid 时跳过 view；view 失败仅在缺 cid 时阻断 |
| MS-04 | 读取并暴露 B 站 backupUrl；baseUrl 为空时使用镜像（播放级多 URL 重试为部分修复） |
| MS-05 | 网易 YRC 分支以解析后的主歌词对齐翻译/罗马音 |
| MS-06 | QQ 歌词翻译/罗马音改为游标扫描，不再吞掉后续歌词行 |
| MS-07 | 网易搜索第 2 页起复用首屏 total/allPage，不再低估 |
| MS-08 | deeplink query 仅按首个 `=` 分割，值内 `=` 保留 |
| MS-09 | deeplink 播放 kg 歌曲重建 `_types` 时保留 hash |
| MS-10 | kg 歌词 `timelength` 改为毫秒 |
| MS-11 | kg 32 位 songmid 无 `audioId` 时回退 songmid，不再 split 崩溃 |
| MS-12 | 跨源版本过滤按词边界匹配，Alive/Demons 不再误判 Live/Demo |
| MS-13 | 网易歌单详情等长分支按 page 切片 |
| MS-14 | 网易联想迁移公开 suggest 端点；各源补齐 tipSearch；搜索切源同步 `temp_source` |
| MS-15 | 用户源初始化成功不再重复触发 `apiSourceUpdated` |
| MS-16 | 核心对空/非法封面 URL 走跨源回退；各源无有效封面时 reject |
| MS-18 | 咪咕评论 `replyComments` 空值保护 |
| MS-19 | 酷我 fallback 普通 flac 不再伪报 flac24bit |
| MS-20 | B 站 HLS audio-only 结果补 `type:'128k'` |
| MS-21 | m3u8 `resolveUrl` 正确处理 host-only base |
| MS-22 | m3u8 选流按 variant 的 AUDIO 分组匹配音轨 |
| MS-23 | B 站 view 缓存过期且刷新失败时回退 stale cache |
| MS-24 | buvid 空结果不再永久缓存 |
| MS-25 | 本地歌词旧标签正则加 `g`，多条旧标签全部清理 |
| MS-26 | 用户源 `cancelRequest` 按调用方 message 返回，不再变成 Aborted |
| MS-27 | 非当前源迟到的 init 不再覆盖当前状态文案 |
| MS-28 | deeplink required 字符串增加非空校验 |
| MS-29 | 网易 `getIntv` 分钟系数修正为 60000 |
| MS-30 | 酷我歌词首行重复时间戳保留翻译 |

## Android 原生与文件（NAT）

| 编号 | 修复 |
|---|---|
| NAT-01 | 桌面歌词亮屏回调不再在未 attach 的 Activity 上操作 view，统一回到窗口线程 |
| NAT-02 | `LyricPlayer.padEnd` 移除 API 33 `String.repeat`，兼容 minSdk 24 |
| NAT-03 | 原生 LRC 解析支持无毫秒 `[mm:ss]` |
| NAT-04 | 用户源二进制 base64 改为纯字节路径，修复 UTF-8 往返破坏 |
| NAT-05 | 单行桌面歌词窗口高度按 1 行计算 |
| NAT-06 | 旋转后的延迟定位回调在 destroy 时移除，隐藏歌词不再 NPE |
| NAT-07 | 用户源 DESTROY 改用 `quitSafely`，QuickJS 上下文可释放 |
| NAT-08 | `UserApiModule` 实现 `invalidate()`，ReactContext 销毁后清理线程/QuickJS |
| NAT-09 | init/update 事件携带脚本 id，旧脚本事件不再覆盖当前源 |
| NAT-11 | 未捕获异常处理器捕获局部线程，destroy 后不再 NPE，并发送 INIT_FAILED |
| NAT-12 | QuickJS preload 循环读到 EOF，避免截断 |
| NAT-13 | loadScript/createJSEnv 异常捕获并发送 INIT_FAILED |
| NAT-14 | AES/RSA 失败抛错/拒绝，不再静默返回空串 |
| NAT-15 | 缓存清理异常时 Promise reject，UI 不再永久 cleaning |
| NAT-16 | 屏幕广播接收器在 invalidate/release 时注销 |
| NAT-17 | 封面缓存首次清理共享 Promise，避免并发删掉刚写出的封面 |
| NAT-18 | 封面缓存按源文件路径 hash 分目录，同名歌曲不互相覆盖 |
| NAT-20 | 用户源 binary 响应在 preload 还原 Uint8Array（JSON 体积膨胀为部分修复） |
| NAT-21 | 用户源 randomBytes 改用 native SecureRandom |
| NAT-22 | 系统栏 insets 监听按显式开关管理，不再全局计数门控 |
| NAT-23 | `onWindowSizeChange` 改用 Dimensions，不再调用不存在的 native 方法 |
| NAT-24 | 原生实现 `setPosition`，`lyricDesktop.setPosition` 不再 TypeError |
| NAT-25 | 桌面歌词显示失败回滚时保留蓝牙歌词运行状态 |
| NAT-26 | 暂停时切换翻译/罗马音或 seek 不再清空当前桌面歌词行 |
| NAT-27 | 原生 LRC 毫秒按小数位归一化，翻译时间戳匹配修复 |
| NAT-28 | 原生 LRC 剥离 UTF-8 BOM，首行不丢 |
| NAT-29 | 原生 LRC 空文本时间戳行保留，间奏可清空上一句 |
| NAT-30 | 桌面歌词触摸位置百分比/fraction 单位统一 |
| NAT-31 | ColorModule 对含 `#`/`?` 的 file URI 正确解码 |
| NAT-32 | RSA 生成 KeyPair 失败时 reject，不再 NPE |
| NAT-33 | 分享文本在无 Activity 时使用 NEW_TASK 或返回错误 |
| NAT-34 | 缓存目录大小不再计入目录 length；空目录可正确清理 |
| NAT-35 | Debug 打包 inputs 增加 shim.js/global.css/shims，避免复用旧 bundle |
| NAT-38 | `bufToString('binary')` 返回 latin1 字符串 |
| NAT-39 | 用户源 updateUrl 校验改为 `!valid || tooLong` |

## 搜索、下载、列表、歌单、榜单（SD + UI 列表）

| 编号 | 修复 |
|---|---|
| SD-02 | 失败/暂停任务移除时只清理本任务实际写出的文件，不删他人成品 |
| SD-03 | 下载任务二次去重，修复重复任务 id 与 checkStartTask 死循环 |
| SD-04 | 榜单本地分页不足 30 首继续取源页，maxPage 使用 core 返回值 |
| SD-05 | 歌单详情按 30 首本地页补齐，getListDetailAll 按实际 maxPage 循环 |
| SD-06 | 同名并发下载自动加 ` (2)` 后缀，两个成品都保留 |
| SD-07 | 复制/写侧车后检查 job.stopped，暂停/移除不再变 completed 或留孤儿文件 |
| SD-08 | 覆盖模式下载失败不再提前删除旧文件 |
| SD-09 | Android 非嵌入容器/嵌入失败也补写 `.lrc` 侧车 |
| SD-10 | 歌单广场刷新清除该列表全部页缓存，加载更多不再返回旧页 |
| SD-12 | 标签加载失败显示错误/重试，不再永久“加载中” |
| SD-13 | 标签切源增加请求序号，旧来源迟到响应丢弃 |
| SD-14 | 榜单切源增加请求序号，成功前不更新 boundInfo.source |
| SD-15 | 榜单 getBoardsList 失败捕获并回滚来源选择 |
| SD-16 | 收藏榜单失败捕获并 toast，不再未处理拒绝 |
| SD-17 | 同步歌单/榜单等待写入完成并校验目标列表仍存在 |
| SD-19 | 当前用户歌单重命名后 ActiveList 头部即时刷新 |
| SD-20 | 搜索页维护同步 queryTextRef，切源/切类型不再读防抖后的旧词 |
| SD-21 | 搜索提交统一 trim，历史/缓存 key 一致 |
| SD-22 | 提示背景关闭后迟到请求不再重新展开提示层 |
| SD-23 | 热搜切源增加请求序号，旧来源结果不覆盖新来源 |
| SD-24 | 歌单搜索 clearListInfo 恢复 limit=18 并清 maxPages |
| SD-28 | 榜单/我的列表/搜索初始异步读取增加用户交互/请求序号保护 |
| SD-29 | 我的列表 updateList 内层 rAF 再校验当前列表 id |
| SD-30 | 歌单搜索与歌单广场分页按 id 去重 |
| SD-31 | 切换来源确认后按 id 重新定位，删除/新增/移动改为 await + 错误提示 |
| UI-02 | 重复歌曲清理持久化全部被移除 id，不再删一对只落盘一首 |
| UI-03 | 我的列表搜索模式下长按进入多选，选择工具栏正常显示 |
| UI-12 | 列表内搜索清空关键词后旧防抖结果不再弹出 |
| UI-14 | 搜索栏收起/打开动画回调正确解构 `{finished}`，搜索栏不再消失 |
| UI-24 | 我的列表搜索清除按钮补充无障碍标签 |
| UI-29 | 我的列表导入歌单插入位置扣除 default/love 两个内置列表 |

## UI 组件与详情页（UI）

| 编号 | 修复 |
|---|---|
| UI-01 | `useTheme` 订阅字号变化，主题消费者随字号重渲染 |
| UI-04 | 宽屏布局忽略 IME 高度收缩，平板打开键盘不再塌缩为窄屏 |
| UI-05 | Material/MIUIx 下 plain 禁用按钮使用可见降透明度 |
| UI-06 | Slider 无障碍加减走完整 onSlidingStart/onValueChange/onSlidingComplete |
| UI-07 | 评论图片高度受限分支按 realHeight 反算宽度，保持宽高比 |
| UI-08 | 评论多图容器支持换行，不再横向溢出 |
| UI-09 | 歌单详情加载/刷新/加载更多增加请求序号，丢弃过期回包 |
| UI-16 | 搜索结果/我的列表列数、行宽随窗口尺寸更新（旋转/分屏） |
| UI-22 | 评论图片尺寸获取支持取消/失败占位，旧回调不覆盖新图 |
| UI-23 | 评论头像 URL 变化时重置加载失败状态 |
| UI-25 | 歌单详情加载/失败时不再同时显示“没有内容” |
| UI-27 | 栈内页面错误边界提供“返回上一页”，不再只切底层 Home 标签 |
| UI-28 | 歌单详情先读缓存再清理，缓存恢复分支真正可用 |
| UI-30 | 抽屉边缘手势按容器 pageX 计算，兼容刘海/安全区 |

## 播放器与歌词（PL）

| 编号 | 修复 |
|---|---|
| PL-01 | URL 加载成功/恢复播放后清除 5s 自动切歌定时器 |
| PL-02 | 播放错误重试耗尽后的 5s 切歌定时器在恢复播放后清除 |
| PL-03 | 空播放器启动“稍后播放”后，最后一首临时歌播完不再清空选择 |
| PL-04 | 自动清理+单曲循环下删除当前歌不再重复播放已删除歌曲 |
| PL-05 | 非自动清理单曲循环删除当前歌后跳到下一首而非上一首 |
| PL-06 | 暂停中删除当前歌不再自动起播，改为推进选择并保持暂停 |
| PL-07 | 临时播放锚点按歌曲 id 重新定位，锚点列表增删不再错位 |
| PL-08 | seek 递增 playRequest，作废迟到的 getPosition 结果 |
| PL-09 | 歌词行数组变化时保留当前行，不再滚回第一行 |
| PL-10 | scrollToIndex 失败先近似滚动并限制重试次数，打破无限重试 |
| PL-11 | “播完退出”仅自然 Stopped 退出，Buffering/Paused 不提前退出 |
| PL-12 | 切到无封面歌曲时清空通知栏旧封面 |
| PL-13 | 空歌词行按无歌词处理，蓝牙通知不写空标题 |
| PL-14 | 播放状态元数据去重改用同步事件状态，快速暂停/播放不漏更新 |
| PL-15 | 暂停中切歌强制刷新通知元数据 |
| PL-16 | 播放器缓存迁移失败仅告警并继续 setupPlayer，不再阻断播放 |
| PL-18 | 成功播放后重置缓冲超时记录，同一首歌再次缓冲仍可刷新 URL |
| PL-19 | 成功播放后重置错误重试计数 |
| PL-20 | 取消路径也释放 gettingUrlId，避免播放器永久失聪 |
| PL-21 | 当前歌不在历史时不再误选最旧已播歌曲 |
| PL-22 | getMaxTime 写回 interval，避免每次 play 重复更新列表 |
| PL-23 | 歌词 600ms 定时器先清旧定时器并检查拖动暂停状态 |
| PL-24 | useBufferProgress 增加 generation，丢弃切歌前旧缓冲采样 |
| PL-25 | 进度条手势被终止时复位拖动状态且不 seek |
| PL-26 | 横屏播放页按是否有歌/评论页/前后台管理屏幕常亮 |
| UI-26 | 非 Home 页面长按播放栏标题不再切换底层 Home 标签 |

## 根级/跨模块（ROOT）

| 编号 | 修复 |
|---|---|
| ROOT-01 | B 站搜索排序优先 UP 主精确/前缀/包含匹配，再按标题/简介，原 API 顺序作为 tie-breaker |
| ROOT-02 | 下载路径透传 `forDownload`，B 站下载拒绝含视频的 MP4/HLS 混合流 |
| ROOT-03 | B 站 CDN 403：播放/下载/封面统一桌面 UA + bilibili Referer；之前 403 的视频可播放 |
| ROOT-04 | B 站搜索/播放 412 风控：buvid 刷新、搜索/详情/playurl 重试、详情补全并发降低 |

## 未修复/受限

- **NAT-10**：用户脚本死循环无法被 QuickJS wrapper 2.4.0 中断；无 interrupt/timeout API，未强行 `Thread.stop()`。
- **SD-26**：备份未禁止保留列表 ID（`temp`/`download`）作为用户歌单。
- **SD-27**：备份数值设置仅校验类型，未按业务范围 clamp；下载并发启动已单独 clamp。
- **MS-04（部分）**：B 站 backupUrl 已读取并暴露，播放层尚未按 backup 列表逐个重试。
- **NAT-20（部分）**：用户源 binary 响应已还原为 Uint8Array，但 JSON 传输体积仍偏大。
- **SD-28（边界）**：搜索页在初始设置返回前直接提交关键词的极窄窗口仍可能按已保存来源重载。
- **CU-02/PL-10 残余**：运行时字号对少数模块加载时静态生成的 StyleSheet 仍需 remount；超长歌词首次跳转先近似定位再校正。

## 说明

- 审计是静态阅读 + 单元/内联 harness 复现；没有 Android 设备/模拟器参与本轮原生视觉与交互验收。
- 本轮未运行 Gradle 之外的设备构建；Release APK 由根代理统一构建。
