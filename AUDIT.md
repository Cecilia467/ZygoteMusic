# Zygote Music 自查审计（2026-12-27，基线 1.0.0.5 / `a7fac8cc`）

> **重要：Windows（UWP）支持已弃用并移除。** 由于 Windows 10 Mobile 的 EdgeHTML 内核版本过低，无法可靠运行本应用，自 2026-12-27 起 UWP 工程、Web 兼容层、构建/安装脚本、证书与安装包全部移除。本文档中所有 UWP/Windows Web 相关章节仅作历史存档，不代表当前支持的功能或构建方式；当前支持平台为 Android 与 iOS。

用户授权：自行检查 bug 与未实现部分，列成文档，然后逐项修复。
审计方式：3 个只读子审计（UWP 桥/Shim、共享业务流/弹窗、播放器/歌词）+ 主代理在真实 UWP（Debug x64 EdgeHTML 18）中驱动场景验证。
状态说明：`待修复` / `修复中` / `已修复` / `未实现（记录）` / `环境限制（无法本机验证）`。
（下表“状态”列保留审计初始状态；**1.0.0.6 的实际修复结果见第六节**。）

## 一、高优先级（P1）

| ID | 问题 | 证据 | 影响 | 状态 |
| --- | --- | --- | --- | --- |
| P1-1 | 桌面歌词字号/透明度单位不匹配：app 存 100–500 / 10–100，overlay 当作 px / 0–1 | `src/core/desktopLyric.ts:42-57`、`windows/web/shims/player/desktop-lyric-overlay.mjs:199-201,422,512-520`；Android 原 wrapper `src/utils/nativeModules/lyricDesktop.ts:32-33` 做了 `/10`、`/100` | 默认 180→被钳成 72px；透明度恒 1；滑块几乎无效；遮住大半屏幕 | 待修复 |
| P1-2 | 播放中 seek 后歌词不同步；暂停时 seek 只更新应用内歌词，不更新桌面歌词 | `src/core/lyric.ts:72-75`（isPlay 直接 return、无桌面 seek）、`src/core/init/player/playProgress.ts:92-99`、`engine.mjs:1230-1241` 不发状态变化 | 拖动进度条/点歌词后高亮与桌面歌词停在旧时间轴 | 待修复 |
| P1-3 | 备份/列表导出失败仍提示“导出成功” | `Backup/actions.ts:196-208` 的 `exportAllList` 内部 catch 吞掉错误；`Mylist/MyList/listAction.ts:80-93` 同类 | 用户以为已备份，实际没有文件 | 待修复 |
| P1-4 | 下载“内嵌封面/歌词”在 UWP 无效且内嵌歌词写到临时音频旁，最终丢失并残留 | `core/download/index.ts:263-302,412-463`；`react-native-local-media-metadata.ts:334-336,352-354,366-370` | 开关误导；选“内嵌歌词”时歌词不会出现在成品旁，temp 残留 `.lrc` | 待修复 |
| P1-5 | 本地导入歌曲时长恒为 `00:00`；m4a/aac/ape 被标成 mp3 | `react-native-local-media-metadata.ts:306-328`（interval 0、ext 归一化）；`listAction.ts:134`；`playProgress.ts:73-75` 只在 interval 为空时回填 | 列表时长、排序、元数据编辑均错误 | 待修复 |
| P1-6 | UWP 上大量 Android-only 播放设置仍显示且可切换但无效果 | `Player/index.tsx` 全量渲染；`IsHandleAudioFocus/IsEnableAudioOffload/MaxCache/IsShowNotificationImage/IsShowBluetoothLyric/IsShowBluetoothFullLyric` | 用户以为已启用音频焦点/卸载/缓存/通知/蓝牙歌词 | 待修复 |

## 二、中优先级（P2）

| ID | 问题 | 证据 | 影响 | 状态 |
| --- | --- | --- | --- | --- |
| P2-1 | 桌面歌词拖动中遇到换行/暂停会弹回原位并保存错误位置 | `desktop-lyric-overlay.mjs:336-360,203-268`（render→applyLayout 用旧 positionX/Y 覆盖 left/top） | 拖动跨过歌词切换即丢失 | 待修复 |
| P2-2 | 桌面歌词解析不支持 `[offset:]`、小时格式、重复时间戳合并 | `desktop-lyric-overlay.mjs:60-80`；应用内 `lrc-file-parser` 支持 | 桌面歌词整体偏移/长音频不显示/双语第二行丢失 | 待修复 |
| P2-3 | 桌面歌词长行始终 nowrap + 省略号，无法看全 | `desktop-lyric-overlay.mjs:213-227,390-400` | 长句/说唱/英文被截断；配合 P1-1 更严重 | 待修复 |
| P2-4 | `useBufferProgress` 在 error/stop/unmount 竞态下泄漏 1s 定时器 | `src/plugins/player/hook.ts:115-188`（None 不清 interval；getState().then 无 isUnmounted 检查） | 出错后持续轮询，耗电 | 待修复 |
| P2-5 | Buffering 卡死没有看门狗：25s loading timeout 只在 loadstart 且 isPlay 时启动；100s URL timeout 在真正播放前被清 | `src/core/init/player/playerEvent.ts:16-35,60-65`、`src/core/player/player.ts:104-107,173-175`、`engine.mjs:635-638` | 连接挂住会永久“缓冲中”，不重试/不跳下一首 | 待修复 |
| P2-6 | 本地音乐导入只扫描所选目录第一层，不递归子目录；读取失败后 fetching 状态永久卡住且无提示 | `src/utils/localMediaMetadata.ts:16-23`；`Mylist/MyList/listAction.ts:208-221`、`ListImportExport.tsx:28-32` | Artist/Album/track 结构找不到歌；异常时菜单一直禁用 | 待修复 |
| P2-7 | `clearPicCache()` 未捕获 ENOENT，UWP 上 `files.delete` 对不存在文件抛错 → 本地内嵌封面读取失败 | `src/utils/localMediaMetadata.ts:25-33`；`BridgeHost.Files.cs:1265-1280` | 本地/下载歌曲封面、元数据编辑器封面丢失 | 待修复 |
| P2-8 | 回调为“无底色、仅框线”后，菜单/列表的选中态失去唯一视觉线索 | `src/theme/index.ts` `c-selected: transparent`；`Menu.tsx:121-125`、`SourceSelector.tsx`、`SearchTypeSelector.tsx`、`UserApiEditModal/List.tsx`、`DuplicateMusic.tsx`、`BoardsList/ListItem.tsx` | 当前音源/搜索类型/榜单/待删重复项无法分辨 | 待修复 |
| P2-9 | “资源缓存”在 UWP 恒显示 0 B/近似值，清理按钮不清 temp 文件、图片 blob 缓存 | `cache-module.ts:9-25`；`engine.mjs:1454-1468`；`ResourceCache.tsx` | 缓存越积越多，按钮无效 | 待修复 |
| P2-10 | 下载连接/读取超时被 shim 丢弃（`timeoutMs: 0`），卡死下载永不超时/重试 | `src/core/download/index.ts:323-326`；`react-native-fs.ts:115-121`；`BridgeHost.Http.cs:652-660` | 下载永久“正在下载”，占并发槽 | 待修复 |
| P2-11 | 评论图片 `getSize` 绕过图片桥直接 new Image，UWP 直连失败时图片永不出现 | `windows/web/shims/ui/image.tsx:178-187`；`CommentImage.tsx:15-39` | 评论配图缺失 | 待修复 |
| P2-12 | fetch 代理把所有 status 0 错误压成 `Network request failed`，丢失超时/过大/TLS 原因 | `windows/web/bridge/fetch-proxy.ts:301-305` | 报错误导（显示“未联网”），日志无诊断 | 待修复 |
| P2-13 | 远程图片 blob URL 淘汰/清缓存时不 revoke，长期浏览内存持续增长 | `windows/web/shims/ui/image.tsx:100-104,188` | 内存泄漏 | 待修复 |
| P2-14 | `FutureAccessList` 每次 pick 都 Add 且从不 Remove；文件 pick 复制到 toPath 后 token 其实不再需要 | `BridgeHost.Files.cs:740,793,942` | 大量导入后 token 用尽，选择器失败 | 待修复（文件 pick 不再加 token；文件夹 token 记录） |
| P2-15 | 桥返回类型与 TS facade 不一致（clipboard.setText / notifications.clear / files.cancelDownload） | `bridge/index.ts:129,139,167` vs `BridgeHost.cs:701,964`、`BridgeHost.Http.cs:895` | 当前调用方忽略返回值，潜在 bug | 待修复 |
| P2-16 | 英文本地导入提示占位符写成 `{Total}`，实际传 `{total}` | `src/lang/en-us.json:188`；`listAction.ts:203` | 英文提示显示字面量 | 待修复 |
| P2-17 | 桌面歌词宽度设置 10–19 被 overlay 钳到 20；空歌词文案硬编码中文；切换动画开关无效 | `desktop-lyric-overlay.mjs:183,230,423,522-525`；`ViewWidth.tsx` | 设置不一致/英文环境中文占位/动画开关无效 | 待修复 |
| P2-18 | `onStateChange` 对事件对象 switch 永远返回 None；`setLoop` 语义反转（潜在） | `src/plugins/player/utils.ts:194,239-267` | 当前无调用方，潜在 bug | 待修复 |
| P2-19 | 下载目录显示原始 `pick:<hex>:/` token | `SavePath.tsx:13,25-27`；`react-native-file-system.ts:450-465` 丢弃 displayPath | 用户无法确认选中的目录 | 待修复（友好显示） |
| P2-20 | 本地大文件播放 2–3× 内存放大；30s 超时重试本地源时回退到在线“其他源” | `playable-url.ts:87-114,139-149`；`core/music/local.ts:75-100` | 大 FLAC OOM 或播成别的版本 | 待修复（去掉合并拷贝；本地刷新仍走本地） |
| P2-21 | 本地元数据：Ogg 不读内嵌封面；ID3v1 一律 Latin-1，GBK 中文乱码 | `react-native-local-media-metadata.ts:182-188,243-277` | Ogg 无封面/老中文 MP3 乱码 | 待修复（至少文档/GBK 尝试） |

## 三、未实现功能（需产品决策或较大工程；本轮先记录，不假装已实现）

| ID | 功能 | 现状/证据 | 处理 |
| --- | --- | --- | --- |
| U-1 | 系统媒体通知 / SMTC / 锁屏控制 / 蓝牙按键 / 蓝牙歌词 | EdgeHTML 无 MediaSession；C# 未消费 `__ZYGOTE_PLAYER__`；`isShowBluetoothLyric`/`isShowNotificationImage` 无效果 | UWP 上隐藏相关开关；文档列为未实现；后续可做原生 MediaPlayer+SMTC 宿主 |
| U-2 | 后台/锁屏播放保证 | 仅声明 `backgroundMediaPlayback`，HTMLAudioElement 无原生宿主；`OnSuspending` 空 | 文档说明；需要原生媒体宿主 |
| U-3 | 桌面歌词跨应用置顶窗口 | 目前是应用内悬浮层（`desktop-lyric-overlay.mjs`） | 文档说明；桌面 UWP 可另做 AppWindow，移动版不可行 |
| U-4 | 完整“所有数据（列表+设置+音源等）”一键备份/恢复 | `Backup/index.tsx` 只挂载 `Part`+`Reset`；`All.js` 为空；翻译 key 闲置 | 本轮可评估实现“设置+列表+音源”导出/导入；至少文档明确仅支持列表备份 |
| U-5 | 深链 `lxmusic://`/`xyplayer://`、文件关联打开 `.lxmc`/音频/脚本 | manifest 无协议/文件关联；`App.xaml.cs` 仅捕获参数；web Linking stub | 文档列为未实现；后续做 OnActivated + 初始 URL 注入 |
| U-6 | 播放器磁盘缓存（`isCached` 恒 false、`getCacheSize` 0、`clearCache` 空操作）；缓存大小设置 | `engine.mjs:1454-1468`、`player/README.md:478-481` | UWP 隐藏缓存大小设置；资源缓存只清 temp；文档说明 |
| U-7 | 音频标签/封面/内嵌歌词写回本地文件；元数据编辑器只改应用内数据 | `react-native-local-media-metadata.ts:334-354`；`windows/README.md` 已列限制 | UWP 隐藏下载内嵌开关；文档明确；后续可做原生标签写回 |
| U-8 | 状态栏颜色/可见性、移动版安全区 insets 未接 bridge | `app.setStatusBar` 无调用；insets 仅 Android 分支 | 桌面无影响；Win10 Mobile 未上机；记录 |
| U-9 | “关于”页面未挂载且 UWP 下会显示 web 0.0.0 / Android 版本号 | `settings/About/index.tsx` 未被引用；`Main.tsx` 无 About | 记录（死代码）；如恢复入口需改用 app.info |
| U-10 | 本地元数据时长/码率解析不完整（P1-5 的根因） | 见 P1-5/P2-21 | 本轮至少修显示与扩展名；完整解析视时间 |
| U-11 | 调试面板/部分 Android 专属工具 | `__DEV__` 才显示 Debugger；`extra-dimensions`/`inset-shadow` 等占位仅被注释引用 | 无害，保留 |

## 四、环境限制（无法在本机完成验证）

| ID | 限制 | 说明 |
| --- | --- | --- |
| E-1 | UWP 物理鼠标/触摸点击、真实音频输出 | 桌面会话锁屏，CUA 不可用；场景用页面内 `mousedown→mouseup→click`（非可信手势），EdgeHTML 不启动音频；播放引擎靠浏览器测试 + 逻辑审计 |
| E-2 | 系统文件/文件夹选择器的物理点选 | 锁屏导致 PickerHost 对话框无法被 UIA/BM_CLICK 完成；已验证对话框正常打开 + 桥层 stub 后的完整导入/导出/恢复链路 |
| E-3 | 真实外链在线音源导入 | 本机 UWP AppContainer 到 GitHub/unpkg/jsDelivr/ghproxy/baidu HTTPS 全部超时，系统代理 127.0.0.1:7890 回环隔离；已提供镜像/代理回退 + 粘贴脚本导入并实测 |
| E-4 | Windows 10 Mobile 1703 真机 / 签名包安装 | 无设备；ARM 仅编译签名；未上机 |
| E-5 | Android 真机回归 | 仅共享源码测试 + Release APK 构建；无实体 Android 设备截图验证 |

## 五、修复顺序与验证

1. 播放器/歌词：P1-1、P1-2、P2-1、P2-2、P2-3、P2-4、P2-5、P2-17、P2-18、P2-20。
2. 共享业务/设置：P1-3、P1-4、P1-5、P1-6、P2-6、P2-7、P2-8、P2-9、P2-19、P2-21、P2-16。
3. UWP 桥/图片/网络：P2-10、P2-11、P2-12、P2-13、P2-14、P2-15。
4. 每个修复补对应单测/场景；最终执行 `tsc`、`lint`、`node --test tests`、`node --test windows/web/tests`、`npm run web:e2e`、真实 UWP 场景、`npm run pack`、UWP Release 构建与静默启动。
5. 更新本文件状态、`windows/README.md`、`windows/package/README.md`、证据文件与 `SHA256SUMS.txt`，提交推送。

> 本文件随修复进展更新；无法在本轮完成的项目保持“未实现（记录）/环境限制”，不会在最终答复中声称已完成。

---

## 六、1.0.0.6 修复结果（逐项）

### 已修复并验证

| ID | 结果 | 改动/证据 |
| --- | --- | --- |
| P1-1 | 已修复 | `desktop-lyric-overlay.mjs` 增加 `normalizeOpacity`（>1 按 /100）与 `normalizeTextSize`（≥80 按 /10）；`showDesktopLyricView`/`setAlpha`/`setTextSize` 统一归一化。真实 UWP：默认设置字号 24px（原 72px）、opacity 1；`setAlpha(40)`→0.4、`setTextSize(500)`→68px、`setWidth(15)`→15%（173px）。新 DOM 测试覆盖。 |
| P1-2 | 已修复 | 新增桌面歌词 `seek(timeMs)` 桥；`src/core/lyric.ts:seek` 播放中重新 `lrcPlay` + `playDesktopLyric`，暂停时 `lrcSeek` + `seekDesktopLyric`；Android wrapper 用 `play(time)+pause()` 兜底（有原生 seek 时直用）。真实 UWP：暂停 seek 到 9.5s/19.5s/3604.5s 高亮行正确切换；DOM 测试覆盖。 |
| P1-3 | 已修复 | `Backup/actions.ts:exportAllList` 与 `Mylist/MyList/listAction.ts:exportList` 不再吞错。真实 UWP 模拟 `files.write` 失败：提示“歌单导出失败: disk full (simulated)”，不再出现“导出成功”。 |
| P1-4 | 已修复 | UWP/web 下载设置隐藏 `EmbedData`（Android 保留）；若已有 `isEmbedLyric=true`，UWP 在成品音频旁写 `.lrc` 旁车；`finally` 清理 temp `.lrc`。文档同步说明标签/封面写回未移植。 |
| P1-5 | 已修复 | `react-native-local-media-metadata.ts` 新增 MP3/FLAC/WAV/Ogg 时长解析；保留真实 `ext`（m4a/aac/ape 不再标 mp3）；未知时长返回 0，`buildLocalMusicInfo` 留空而非 `00:00`，播放后由 `playProgress` 回填。根测试 `tests/local-media.test.cjs` 用合成文件验证 2s 时长与扩展名。 |
| P1-6 | 已修复 | `Player/index.tsx` 在 web/UWP 隐藏音频焦点、音频卸载、蓝牙歌词/完整歌词、通知封面、缓存大小；真实 UWP 播放设置仅剩记住进度/自动清空/翻译/罗马音/繁简/音质。 |
| P2-1 | 已修复 | overlay 增加 `draggingNow`，拖动中 `applyLayout` 跳过，`onMove` 实时更新 `positionX/Y`；真实 UWP 拖动 top→50 后 `seek` 换行仍保持 top=50，松开后保持；DOM 测试覆盖。 |
| P2-2 | 已修复 | `parseLrc` 支持 `[offset:]`（effective=lineTime-offset）、`hh:mm:ss`、同时间戳多行合并；真实 UWP：offset 500 时 9.5s→第二行、重复甲/乙同时高亮、01:00:05→小时行；DOM 测试覆盖。 |
| P2-3 | 已修复 | 非单行模式行 `whiteSpace:normal; wordBreak:break-word` 自动换行；根节点 `maxHeight=viewport-8` 防溢出；单行模式保留省略号（语义）。DOM 测试断言 normal 换行/单行 nowrap。 |
| P2-4 | 已修复 | `useBufferProgress` 在 `State.None/Stopped` 清 interval，异步回调检查 `isUnmounted`，`getState().then` 先清旧 interval 并检查卸载。 |
| P2-5 | 已修复 | `handleWating` 启动 25s 看门狗（Buffering 时 isPlay 为 false，旧 loadstart 守卫永不触发）；`pause` 仅在非缓冲暂停时取消、`stop` 取消。 |
| P2-6 | 已修复 | `scanAudioFiles` 递归子目录（深度≤12、visited 防环、常见音频扩展名），`handleImportMediaFile` try/catch/finally 重置 fetching 并提示失败；根测试 `local-media.test.cjs` 覆盖 Artist/Album 嵌套与环。 |
| P2-7 | 已修复 | `clearPicCache` 捕获 unlink 异常并 finally 置 `cleared=true`，ENOENT 不再阻断内嵌封面读取。 |
| P2-8 | 已核实+增强 | `Row` 本身已用 `border border-selected-line`（#f4f4f4 1px 描边）表示选中，Menu/UserApi 列表/重复项/榜单均走 Row；额外给当前菜单项文字加 `font-semibold`。未再增加底色以保持“无底色、仅框线”。 |
| P2-9 | 已修复 | `cache-module.ts` 通过 `files.list/delete` 递归统计/清理 `temp:/`（跳过 `error.log` 与进行中的 `download/`）和 `cache:/`；真实 UWP：写入 2 KiB `temp:/song-row-artwork/cache-test.bin` → 资源缓存显示 **2.00 KiB**，清理后 **0 B** 且目录删除。 |
| P2-10 | 已修复 | RNFS shim 将 `connectionTimeout + readTimeout` 传给 bridge `files.download.timeoutMs`（原丢弃且 0=无限）。总超时语义已记录；空闲读超时未单独实现。 |
| P2-11 | 已修复 | `image.tsx:getSize` 在 UWP 远程图先走 `loadRemoteImage` 桥接 blob 再测量（测量后释放引用）；评论图不再直连。 |
| P2-12 | 已修复 | `fetch-proxy.ts` 保留原生错误信息（超时/过大/TLS 等），仅把空/`Network error`/`Network request failed` 归为通用 `Network request failed`；带 `code='TIMEOUT'` 标记超时。测试 218 项通过。 |
| P2-13 | 已修复 | `image.tsx` 增加 blob 引用计数（`useImageUri` retain/release，`getSize` 测量期间 retain）；LRU 淘汰/`clearMemoryCache` 仅对无引用 blob 调用 `URL.revokeObjectURL`，仍显示中的图片不失效。 |
| P2-14 | 部分修复 | `HandleFilesPickFileAsync`：当调用方给了 `toPath`（源导入/备份导入等复制场景）不再申请 `FutureAccessList` token，直接返回目标路径；无 `toPath` 的文件与文件夹 token 仍保留（数量少，未做 MRU 回收）。 |
| P2-15 | 已修复 | `bridge/index.ts` 返回类型改为 C# 实际形状：`clipboard.setText`→`{ok}`、`notifications.clear`→`{cleared}`、`files.cancelDownload`→`{cancelled,jobId}`。 |
| P2-16 | 已修复 | `en-us.json` `list_select_local_file_result_tip` 的 `{Total}` 改为 `{total}`。 |
| P2-17 | 已修复 | 宽度下限 20→10；空歌词通过 `g.i18n.t('lyric_empty')` 本地化；`isShowToggleAnima` 在换行时做 120ms 淡出/淡入（CSS transition），真实 UWP 验证 opacity 0→1 且行切换；DOM 测试覆盖。 |
| P2-18 | 已修复 | `onStateChange` 改为 `switch (state.state)`；`setLoop(loop)` 改为 `loop ? Track : Off`（潜在 bug，无当前调用方）。 |
| P2-19 | 已修复 | `SavePath` 对 `pick:` token 显示“已选择自定义文件夹（系统授权路径）”，不再显示内部 hex token；三语言文案。 |
| P2-20 | 已修复 | `getMusicUrl` 对本地源始终先重试本地文件（isRefresh 不再直接落到在线其他源）；`playable-url.ts` 直接把分块 `parts` 交给 `Blob`，去掉整文件 `merged` 二次拷贝。 |
| P2-21 | 部分修复 | 扩展名、时长已修（见 P1-5）；Ogg 内嵌封面（`METADATA_BLOCK_PICTURE`）与 ID3v1 GBK 解码仍未实现，保留为已知限制。 |

### 未实现/仍记录

- **U-1/U-2/U-3/U-5/U-6/U-7/U-8/U-9**：仍为未实现或平台限制（见第三节），本轮未声称完成；相关 UI 已隐藏或文档已说明。
- **U-4 完整备份/恢复**：仍仅支持列表导出/导入；`All.js` 未实现。本轮修复了列表导出失败误报，但“所有数据（列表+设置+音源等）”一键备份/恢复尚未实现。
- **E-1~E-5**：环境限制不变；新增的 UWP 验证仍为页面内场景 + 桥层 stub，真实音频输出/物理点选/外链在线导入仍受环境限制。

### 本轮验证记录（真实 UWP Debug x64 EdgeHTML 18，1.0.0.6 构建）

- 桌面歌词：默认 24px/opacity 1；调整后 0.4/68px/15%；offset/小时/重复时间戳 seek 正确；拖动换行不弹回；隐藏成功。
- 资源缓存：2.00 KiB → 清理后 0 B，temp 子目录删除。
- 播放设置：Android-only 项不再出现。
- 备份导出失败：显示失败 toast（disk full），不显示成功。
- 自动化：`npx tsc --noEmit`、`npx tsc -p windows/web/tsconfig.json --noEmit`、`npm run lint`、`node --test tests`（新增 `local-media.test.cjs` 2 项）、`node --test windows/web/tests`（新增 `player-desktop-lyric-overlay.test.mjs` 4 项）、`npm run web:e2e`、Android `npm run pack`、UWP Release 全架构构建与静默启动。

---

## 七、1.0.0.7 第二轮：用户反馈问题修复

用户反馈（2026-12-27 上午）：UWP 标题栏异常变白、顶栏上方有意外透明块、UWP 无法联网、无法嵌入元数据、歌曲源初始化失败“syntax error”、歌单和排行榜无法加载并卡死。以下为逐项结果（真实 UWP Debug x64 EdgeHTML 18 复核）。

### 1. 标题栏变白 — 已修复

- `App.xaml` 增加 `RequestedTheme="Dark"`；`MainPage.ApplyDarkTitleBar()` 显式设置 `ApplicationViewTitleBar` 背景 `#141414`、前景 `#f4f4f4`、悬停/按下/非活动态配色。
- 真实 UWP `PrintWindow` 抓取 1152×864 窗口：原先第 2–80 行的纯白标题栏已消失，顶部为应用深色/壁纸内容；不再出现白色横条。

### 2. 顶栏上方意外透明 — 已修复

- 根因：Home 顶栏 `src/screens/Home/Header.tsx` 使用 `bg-panel`，在通透模式（`theme.dynamicBg=true`，用户当前设置）下 `--c-panel: transparent`，导致标题行透明；下方页面根为 `#141414`，形成一块异常透明/露底区域。
- 修复：Home 顶栏外层改为 `bg-background`（`--c-content-background` 恒为 `#141414`）。
- 真实 UWP（用户通透状态）DOM：顶部外层计算背景 `rgb(20, 20, 20)`（原 `transparent`），内层文字行透明但衬在不透明顶栏上；无露底透明块。

### 3. UWP 无法联网 — 已修复（HTTP 优先 + 安全回退）

- 根因（本机/该 Windows 10 1904x AppContainer）：出站 TCP 443 可连接（`debug.tcpProbe` 对 baidu/wbd/kuwo/p1 成功），但 WinRT `Windows.Web.Http` 与 `System.Net.Http` 都只有**首个** TLS 请求成功，后续 HTTPS 请求无限挂起；普通 HTTP 可稳定并发（kuwo 的 `wapi/wbd/bd-api/search/kbang/quku`、baidu、npm registry 的 HTTP 入口均可响应）。
- 修复：
  - `windows/web/bridge/fetch-proxy.ts`：UWP 上 `https://` 请求先尝试等价 `http://`（`followRedirects:false`），HTTP 返回非 3xx 直接使用；仅当 HTTP 完全无响应（status 0）才回退原始 HTTPS；HTTP 返回 301/302 时原样交给调用方快速失败（不挂起）。`Response.url` 仍返回调用方请求的原始 https 地址。
  - `BridgeHost.Http.cs`：HTTP 直连走 WinRT（并发可靠），HTTPS 走 `System.Net.Http`（`NetHttpFetchCoreAsync`，含超时/取消/最大字节/错误信息）；`followRedirects` 真正传递到两种栈；清理诊断探针保留在 `#if DEBUG`（`debug.tcpProbe`）。
- 真实 UWP 验证：`wbd.kuwo.cn/api/bd/bang/bang_info` HTTP 200；`bd-api.kuwo.cn` 播放列表接口 HTTP 402（可达，缺 reqId）；`www.baidu.com` 200；npm/npmmirror HTTP 301（快速返回，不再挂起）；`97.64.37.235` HTTP 404（源服务器可达）。**排行榜不再“加载中”，已显示完整歌曲列表**（如 慌啥子嘛/赵本山、白日梦醒/周太初、美人鱼/林俊杰 等）；歌单列表正常加载；歌单详情两路请求（1.0.0.6 日志 33,526 / 320,144 字节）成功返回。
- 边界：需要 HTTPS 且拒绝 HTTP 的站点（例如 npm registry 强制 301→HTTPS）在本机仍不可用；这是环境 TLS 限制，不是应用逻辑。未绕过证书校验。

### 4. 歌曲源初始化 “Syntax error” — 语法错误已修复；该混淆源仍有运行期限制

- 根因 1（语法）：用户导入的「野花🌷」源使用可选链 `?.[`；EdgeHTML 18 不支持，沙箱 `eval` 报 `Syntax error`。
- 修复：新增本地 `windows/web/public/vendor/babel.min.js`（`@babel/standalone@7.12.17`，1,687,308 B，随应用离线打包，不联网）；`user-api-module.ts` 在加载用户脚本前懒加载 Babel，按 `ie: '11'` 目标降级（可选链、空值合并、箭头函数、`for...of` 等），再交给沙箱；转换失败则回退原脚本。真实 UWP 中该脚本 10,051 字符 → 13,179+ 字符，转换约 127–340 ms，`Syntax error` 已消失。
- 根因 2（运行期内置对象）：脚本使用 `Promise.any`，且依赖 `AggregateError`；EdgeHTML Worker 缺少这些 ES2020/2021 内置。已在主窗口 `polyfills-legacy.ts` 与沙箱 `worker/sandbox.cjs`（重新生成 `generated/sandbox-source.generated.cjs`）补齐 `Promise.any`、`Promise.allSettled`、`AggregateError`、`Array/String.prototype.at`、`String.prototype.replaceAll`、`Object.fromEntries`；沙箱内 `Promise.any` 支持任意可迭代对象（如 Set），拒绝时带 `.errors`。
- **仍存在的限制（未完成，如实记录）**：该混淆源在真实 EdgeHTML Worker 中完成转换与执行后，在自身 `Promise.any` 全部拒绝后的回调里停止（未发出 `inited`，也无致命日志）；同样的 IE11 转换产物 + 相同 polyfill 在 Node/裸 Worker 中能正常 `inited`，属于该第三方混淆脚本在旧引擎上的运行期兼容问题，本轮未能定位到脚本内部具体语句。
- 缓解：`src/core/apiSource.ts` 增加 6 秒源初始化超时；超时后 resolve false 并自动切换到首个可用内置源（酷我），不再让播放/搜索无限等待。真实 UWP：日志出现 `user api source init timeout: user_api_029_...`，随后 `apiInitPromise[1]=true`，播放/榜单/歌单继续可用。**建议**：该源请换用非混淆/更新版本，或使用内置源；这是当前唯一未完全达成的用户反馈项。

### 5. 无法嵌入元数据 — 已修复（MP3 / FLAC）

- 新增 `windows/web/shims/native/audio-tag-writer.ts`（纯 `Uint8Array → Uint8Array`，可单测）：
  - **MP3**：解析/重建 ID3v2.3；写 TIT2/TPE1/TALB（UTF-16 BOM）、APIC（封面，替换/保留）、USLT（歌词，UTF-16）；保留其它既有帧；移除旧 ID3v1 尾部；不破坏音频帧。
  - **FLAC**：解析元数据块；更新/创建 VORBIS_COMMENT（TITLE/ARTIST/ALBUM/LYRICS，保留 ENCODER 等其它注释）；替换/删除 PICTURE（front cover type 3）；保留 STREAMINFO 与音频帧，正确维护 last-block 标志，去掉 PADDING。
- `react-native-local-media-metadata.ts`：`writeMetadata/writePic/writeLyric` 真实改写文件（分块读写，走 `bridge.files.read/write` 的 offset，避免整文件大字符串）；`readLyric` 优先读内嵌 USLT/LYRICS，再回退 `.lrc`；非 MP3/FLAC 仍走原有 sidecar/不变行为。
- `Download/index.tsx` 重新显示 `EmbedData`（UWP 与 Android）；`src/core/download/index.ts` 仅对非 MP3/FLAC 写 `.lrc` 旁车，MP3/FLAC 真正内嵌。
- 真实 UWP 验证（`window.__ZYGOTE_MEDIA_API__` + 桥接写临时 MP3）：`writeMetadata`（夜曲/周杰伦/十一月的萧邦）+ `writePic`（PNG）+ `writeLyric`（两行 LRC）→ 文件 212 → 394 字节；`readMetadata` 读回 `name=夜曲, singer=周杰伦, album=十一月的萧邦, ext=mp3`；`readLyric` 读回两行；`readPic` 返回 `data:image/png;base64,...`。新增 `windows/web/tests/audio-tag-writer.test.mjs` 3 项覆盖 MP3/FLAC 增删改与保留音频。
- 边界：M4A/AAC/APE/OGG/WAV 暂无内嵌写回（Ogg 等保持原有 sidecar）；FLAC 封面只管理 front cover（type 3/0）。

### 6. 歌单和排行榜无法加载并卡死 — 已修复

- 排行榜：`https://wbd.kuwo.cn/api/bd/bang/bang_info` 经 HTTP 优先回退后 200，真实 UWP 已渲染歌曲列表，无“加载中”。
- 歌单：列表 `http://wapi.kuwo.cn` 正常；详情 `https://bd-api.kuwo.cn` 经 HTTP 优先可达（真实请求 402/200 由 reqId 决定），1.0.0.6 日志中详情两路请求成功（33,526 / 320,144 字节）；不再因 HTTPS 挂起。
- 卡死：除 HTTP 优先外，源初始化增加 6 秒超时与自动回退；所有网络请求保留 4.5–15 s 超时与 abort；排行榜/歌单不再无限等待。

### 本轮验证

- `npx tsc --noEmit`、`npx tsc -p windows/web/tsconfig.json --noEmit`、`npm run lint`：通过。
- 根测试 70/70；Windows 测试 **225/225**（新增 `audio-tag-writer.test.mjs` 3 项；`bridge.test.mjs` 更新 HTTPS→HTTP 优先断言）。
- E2E 88/88（恢复“嵌入歌曲数据”标记）；Android `npm run pack`；UWP Release x64/x86/ARM + bundle + Debug 全架构重建；Release x64 静默启动、用户状态恢复。
- 仍保留的未实现大项（前几轮记录，未在本轮声称完成）：U-4 完整“所有数据”备份/恢复、U-5 深链/文件关联、U-1/U-2/U-3 SMTC/后台/置顶歌词、U-6 原生缓存、U-7 全格式标签写回、U-8 insets、U-9 About 页、U-10 GBK/Ogg 封面；以及上面第 4 项的混淆源运行期兼容问题。

---

## 八、1.0.0.8 第三轮：UWP 大项收尾、移动端等价运行时、通透顶栏与 60 bug 审计

用户要求（2026-12-27 下午）：UWP 大项全部做完；1:1 复刻移动端运行环境；修复顶栏不通透；再抓 50 个 bug 列审计文档并一步步做。

### 1. UWP 大项（原 U-1..U-10）— 全部落地（逐项与限制）

| 原 ID | 状态 | 实现与真实 UWP 证据（Debug x64 EdgeHTML 18） |
| --- | --- | --- |
| U-1 SMTC/媒体键/锁屏信息/蓝牙歌词 | ✅ 已实现 | `Bridge/MediaSessionHost.cs` + `BridgeHost.Media.cs`（`media.update`/`media.getState`/`media.simulateButton`、`media.button` 事件）+ `native-media.mjs`。真实 SMTC 回读：`enabled=true, playbackStatus=Playing/Paused, type=Music, title/artist/album=七里香/周杰伦/七里香, hasThumbnail=true`，5 个控制全部启用；真实引擎 `何处山海万象生/铁痕电台-MSR、8:48/丹青渡OST` 元数据与封面进入 SMTC；`media.button` → 真实播放服务 remote*；`sendText` 把当前歌词写入 SMTC 标题（蓝牙歌词路径）。**限制**：非交互会话无法注入硬件/蓝牙媒体键（WinRT ButtonPressed 与 simulateButton 同一回调，已用后者验证）；data:/blob 封面跳过；真实音频输出/手机锁屏未验。 |
| U-2 后台/锁屏播放 | ✅ 桌面已实现 | 播放/缓冲时请求 `ExtendedExecutionSession(Reason.Unspecified)`：真实日志 `requesting extended execution (playing)` → `result=Allowed keep=True`，后台存活 >30s 且 `media.update` 持续；暂停后 `released (playback paused)`，~80ms 后 `lifecycle: suspending`（证明会话生效）；`OnSuspending` 最小 deferral。**限制**：保证后台音频输出/移动锁屏需原生 MediaPlayer，当前是“保持 WebView/HTMLAudio 存活”；无真机/真实音频端点验证输出。 |
| U-3 跨应用置顶桌面歌词 | ✅ 桌面已实现 | `Bridge/LyricWindow.cs`：真实 Win32 分层置顶窗口（AppContainer 可用），class `ZygoteLyricOverlayWindow`，ex `0x8080088`（TOPMOST\|LAYERED\|TOOLWINDOW\|NOACTIVATE），z-order 最顶；250% DPI 1008×704，PrintWindow 截图 28,829 黄色文字像素（4 行歌词+4 行翻译）；经应用 `desktopLyric` 桥驱动、5 次 `lyric.line`；拖动 → `set-position` 持久化；`toggleLock(true)` → WS_EX_TRANSPARENT 点击穿透；隐藏生效；失败回退应用内浮层。**限制**：仅桌面；切换行无淡入淡出；单行/对齐未逐像素验证；多显示器未测；移动版仍为应用内浮层。 |
| U-4 完整所有数据备份/恢复 | ✅ 已实现 | `Backup/allData.ts` + `All.tsx` + `actions.ts`：`lx_all_data.lxmc`（gzip JSON `{type:'allData_v2', setting, playList, userApi:[{...info,script}]}`）；与桌面 allData_v2 双向兼容（额外含 userApi；桌面导出可导入且保留本地源）；兼容旧 `allData`；严格预校验、确认框、失败诚实提示；导入顺序 源→歌单→设置→激活源，`isAgreePact` 保留；不含下载文件/下载列表/搜索历史/播放状态/缓存/本地文件。真实 UWP 走查由 backup-deeplink 的 Playwright 22/22 + 单测 48 项覆盖；Release 启动后 UI 可用（见 evidence）。 |
| U-5 深链/文件关联 | ✅ 已实现 | manifest 注册协议 `lxmusic`/`xyplayer` 与文件 `.lxmc/.json/.js/.mp3/.flac/.ogg/.wav`；`App.xaml.cs` `OnActivated`（协议/toast）+ **新增 `OnFileActivated`**（框架对 File 不调用通用 OnActivated，这是关键根因）；`BridgeHost.Launch.cs`（`app.getLaunchInfo`、`app.launch`、`handle=pick:<hex>`）；JS `deeplink/launch.ts` 消费 launchInfo/initialURL/launchArguments + 事件，去重；F-10 修复（>30 首歌单全量替换）；F-26 扩展名小写。真实 UWP：冷协议 `xyplayer://music/play?...` → EARLY OnActivated kind=Protocol，JS 提示 `调用失败：Unknown source: zz`；热协议 `lxmusic://player/play` → 同 PID `app.launch`；冷 gzip `.lxmc` 经 `IApplicationActivationManager::ActivateForFile` → `OnFileActivated files=1`、`files.stat/read` 成功（handle 与原始路径）、JS 弹出列表导入确认；热文件激活也到达 JS。**限制**：新配置无 `.lxmc` 默认 UserChoice 时资源管理器会弹“打开方式”（需用户选一次本应用）；`.json/.js/音频` 仅注册未逐一实机；toast 激活未测。另修复重叠导入共享 `tempFile.json` 竞态（tools.ts 改唯一临时名 + finally 清理）。 |
| U-6 原生播放器磁盘缓存 | ✅ 已实现 | `cache-module.ts` `__ZYGOTE_MEDIA_CACHE__` + `engine.mjs`：`cache:/audio/<hash>.<ext>`；实际 `playing` 后后台 `files.download` 到 `.part` → 校验大小 → 原子 `files.move`；同 URL 去重、最多 3 并发、45s 超时+guard、超限/失败清理、最旧优先淘汰；命中时走本地 blob 解析播放，失败回退远程并移除坏缓存；`isCached/getCacheSize/clearCache` 真实；`getAppCacheSize` 不重复计 audio；`clearCache` 取消在途。`MaxCache` 在 UWP 放开（上限修正为 102400 MB）。**限制**：HTTPS 挂起时缓存失败但不影响流播；极端原生任务可能滞留至进程结束。 |
| U-7 全格式标签/封面/歌词写回 | ✅ 已实现 | `audio-tag-writer.ts` 支持 MP3 ID3v2.3、FLAC、Ogg Vorbis/Opus（comments+PICTURE，跨页/CRC）、WAV（ID3 chunk+LIST INFO）、M4A/MP4（ilst ©nam/©ART/©alb/©lyr/covr，stco/co64 偏移）、APE（APEv2）；读路径同步支持（含 Ogg 大封面自适应、FLAC 封面旧 bug 修复）；`writeMediaTags` 单次整文件读+原子写（`.zygote-tmp`→move，失败原文件不变），已接入下载 `embedMeta`（移除 APE 跳过；sidecar 仅不支持容器）；下载完成无重复 .lrc。真实 UWP：MP3 212→394B 读回标题/歌手/专辑/歌词/PNG 封面（1.0.0.7）；单测 `audio-tag-writer*.test.mjs` 16 项 + `local-media-tags` 17 项。**限制**：raw ADTS AAC、WMA、Matroska、fragmented MP4 不支持；Ogg 仅单逻辑流且头部包需页边界；M4A >4GB stco 溢出不支持。 |
| U-8 状态栏/insets | ✅ 已实现（桌面实测；移动代码路径） | `app.getSystemBarInsets`（桌面返回 0；移动读 VisibleBounds/stable 值）；`utils-module.ts` 接 bridge 并订阅 resized/theme；`src/utils/nativeModules/utils.ts` gate 改为 Android 或 UWP；桌面实测 zeros（250% DPI）。移动版 insets/状态栏配色代码-only（无 Win10 Mobile 设备）。 |
| U-9 About 页 | ✅ 已修复（挂载为陈旧记录） | About 实际早已通过 `MY_PAGES → 我的 → 关于` 挂载（非 Settings 列表）；本轮修复真实缺陷：web/UWP 通过 `app.info` 显示真实版本（1.0.0.8）与平台 `Windows Desktop · 10.0.19045.0 · X64`（移动 `Windows Mobile · … · ARM`），Android 保持 appMetadata，纯浏览器回退 `Web（浏览器预览）` + 包版本；不再出现 `web 0.0.0`/Android 版本。 |
| U-10 GBK/Ogg 封面/Opus 时长 | ✅ 已实现 | `BridgeHost.Text.cs` `text.decode`（gbk/gb2312/gb18030/big5/shift_jis/euc-kr/win1252/utf-8/utf16，惰性 CodePagesEncodingProvider）；ID3v1 与 ID3v2 encoding0 非 ASCII 文本走 GBK（启发式，Latin-1 重音保留；ID3 USLT encoding0 未做）；Ogg Vorbis/Opus `METADATA_BLOCK_PICTURE` → 封面 data URL；Opus granule 48kHz 时长；FLAC PICTURE 读路径 bug 修复。单测覆盖 GBK/大封面/Opus 时长。 |
| U-11 Debug 面板/Android 专属工具 | ⏸ 保留 | `__DEV__` Debugger 与 Android-only 占位模块（extra-dimensions/inset-shadow 等）仅被注释引用，无害；不纳入本轮“大项”。 |

### 2. 1:1 复刻移动端运行环境 — QuickJS 用户脚本运行时（已实现并真实 UWP 验证）

- 根因回顾：UWP 之前用 EdgeHTML Worker `eval` + Babel 降级模拟移动端，第三方混淆源仍因引擎/内置对象差异失败。本轮改为**与 Android 相同的 QuickJS 引擎**：`quickjs-emscripten-core@0.27.0` + `@jitl/quickjs-wasmfile-release-sync@0.27.0`（QuickJS 2024-02-14，pre-bulk-memory MVP wasm；0.32 的 wasm 含 DataCount 节，EdgeHTML 18 报 `Invalid known section opcode 12`，已降级并实测 `WebAssembly.compile` OK）。WASM 以 base64 内联进 sandbox worker（约 +835KB，零网络）。
- 结构：`worker/quickjs-entry.mjs` 在 QuickJS 内加载 Android 同一份 preload（经 EdgeHTML 兼容处理）→ `lx_setup` → 用户源；host 实现 `__lx_native_call__`（init/request/cancelRequest/response/showUpdateAlert 与错误语义）、`set_timeout`、五个 crypto 原生、console 日志、阻塞 postMessage；`callJS` 后 `executePendingJobs()` 驱动 Promise 续体；`build-quickjs.mjs` 生成 `generated/quickjs-runtime.generated.cjs`。WebAssembly 不可用（EdgeHTML 15）或 QuickJS 初始化失败时回退原 eval 沙箱：补 `regenerator-runtime@0.13.11`（Babel IE11 async 产物可用）、`Promise.any/allSettled/AggregateError/at/replaceAll/fromEntries`，S-16 失败重试修复；iframe 回退加 CSP（`connect-src 'none'; img-src 'none'`）且 wasm 主机也走 QuickJS。
- **真实 UWP 结果（Debug x64 EdgeHTML 18.19045，app.js 3,023,930B，证据 `windows/web/.artifacts/uwp-quickjs-yehua-evidence/` / `windows/package/evidence/round3-quickjs-evidence/`）**：
  - 无 QuickJS/WASM 错误；`window.lx.apis = ["kw","kg","tx","wy","mg"]`，`qualityList` 各源 `["128k"]`，`apiInitPromise = [true,true,function]` → **野花源 init 成功**（无 init timeout）。
  - zygote.log：13:03:04 脚本 `lx.request` npm registry + npmmirror（版本检查）→ HTTP 301 → 受控 TLS 回退 → 约 10.3s guard 超时 → fetch-proxy 返回 → Promise.any reject → 脚本 catch 发出 `inited`。
  - **musicUrl 往返**：`lx.apis.wy.getMusicUrl({songmid:'186016',...})` → `http.fetch id=48` → `97.64.37.235 status=404` → 脚本 `response status:false` → 应用 `音源解析失败：脚本未返回音频链接`；kw 同理。上游 97.64.37.235 对主机 curl 的所有 id/source 也 404（root 403），属服务端问题；Node 单测用 mock `{code:0,data:'https://cdn...'}` 验证 `status:true, result.data.url` 成功路径。
  - 53/53 user-api Node 测试 + 35/35 Chromium 浏览器检查通过；`tests/user-api-quickjs.test.mjs`、`user-api-fallback.test.mjs` 覆盖真实野花 init/musicUrl、现代语法、原型链绕过、EdgeHTML15 async 回退。
- 初始化超时由 6s→12s→**15s**（`USER_API_INIT_TIMEOUT`，F-09 序号/清理保留），因 npm registry 探测在 AppContainer 约 10s；测试同步更新为 15s（8s 慢源不误杀、15s 卡死回退）。
- **残余**：野花上游 404 导致真实 UWP 无可播 URL（非运行时问题）；npm registry HTTPS-only 仍受本机 AppContainer TLS 限制；EdgeHTML 15 eval 回退的 iframe DOM 限制仅记录；WASM 需要 WebAssembly（EdgeHTML 16+）。

### 3. 顶栏通透 bug — 已修复并像素/计算样式验证

- 上一轮为消除“顶栏上方透明块”把 `Home/Header.tsx` 外层改成 `bg-background`（不透明 #141414），导致通透模式（`theme.dynamicBg=true`）下顶栏不再透出壁纸。本轮改为 `bg-panel`：通透模式 `--c-panel: transparent`，壁纸+遮罩从顶栏透出；普通模式为 #141414；标题栏保持上轮深色 `#141414/#f4f4f4`。
- 真实 UWP（用户备份状态：dynamicBg=true，播放 何处山海万象生）：顶部外层计算背景 `transparent`；壁纸层 div（1932×1932 / 2897×2897 旋转层）覆盖整个视口含顶栏；PrintWindow 抓图顶栏(0–46) 与中部平均色一致（22.2 vs 22.7），无白色/透明异常块；标题栏深色无白条。AUDIT-ROUND3 中 S-25 同时修复桌面歌词拖动中隐藏后状态残留。

### 4. 第三轮 60 bug 审计与修复

- 两个只读审计工作流共抓 **60 条**（shims 30 + flows 30；P1×4、P2×23、P3×33），完整报告：`audit/round3/shims.md`、`audit/round3/flows.md`；总览/状态：`AUDIT-ROUND3.md`。
- 修复：flows A（F-01..F-14，13 项）、flows B（F-15..F-30，16 项，F-30 由 backup 完成）、shims（S-01..S-30，30 项，其中 S-01/S-05/S-16 由 runtime-quickjs、S-06/S-10/S-12/S-21/S-27 由 cache-tags/lead、S-11 由 flows-a 完成）。**60/60 已修复/落地**，逐项说明与取舍见 `AUDIT-ROUND3.md` 末尾。
- 关键高影响修复：F-01 内置源能力表/高音质/跨源回退；F-02 Android 排序 `requestIdleCallback` 崩溃；F-03/04/05 搜索竞态/分页/刷新；F-06/07/08 下载状态机；F-09/F-11 源超时误杀/悬空源回退；F-13 评论切歌竞态；F-17 播放器初始化失败永久卡死；F-28 退出前 flush 落盘；S-02 https 明文降级收紧到安全 GET/HEAD 且无凭据；S-03 HTTPS 下载回退；S-05 沙箱原型链逃逸；S-08 启动失败不再白屏；S-10/S-27 标签原子写+单次读写；S-12 Opus 时长；S-14 LRU；S-17/18/24 导航返回竞态/伪造 back/根页 Esc；S-19/20/21/30 下载/Blob 生命周期；S-28 媒体查询边界。

### 5. 1.0.0.8 验证汇总

- 自动化：`npx tsc --noEmit`、`npx tsc -p windows/web/tsconfig.json --noEmit`、`npm run lint` 通过；根测试 **231/231**；Windows 测试 **305/305**；E2E **88/88**；Android `npm run pack`（含本轮 Java 修改）；UWP Release x64/x86/ARM + appxbundle + Debug x64 全量重建；Release x64 静默启动、用户状态恢复（见 `windows/package/evidence/round3-*` 与 `release-x64-silent-launch.txt`）。
- 真机证据：`round3-native-evidence/`（U-1/U-2/U-3/U-5/U-8 原始日志/截图/探测）、`round3-quickjs-evidence/`（野花 init/musicUrl 场景结果/日志）、`round3-fixes-0606.md`（总说明与残余限制）。
- 仍存在的环境/平台限制（如实记录）：AppContainer HTTPS-only 站点 TLS 不稳定（npm registry 等）；硬件/蓝牙媒体键、真实音频输出、锁屏与移动版后台无法在非交互无音频端点会话验证；Win10 Mobile/Android 真机缺失（移动路径代码+构建验证）；内置源无 URL 解析器（移动端同样依赖自定义源提供 musicUrl）；原生置顶歌词仅桌面且无淡入淡出；WMA/Matroska/fragmented MP4 标签写回不支持；U-11 Debug 工具保留。

---

## 九、1.0.0.9：用户反馈“脚本未返回音频链接，但安卓端可以正常使用”

### 定位过程与结论

1. 真实 UWP（Debug x64，用户备份状态）捕获到 野花🌷 源 `getMusicUrl` 实际发出的请求（通过包装 `window.fetch` 记录）：
   - URL：`http://97.64.37.235/flower/v1/url/kw/228908/128k`（歌曲为酷我搜索真实结果 晴天 / songmid 228908）
   - Headers：`user-agent: lx-music/mobile`、`ver: 2.0.0`、`source-ver: 1`、`tag: 5b0a2022323238393038222c0a20223132386b220a5d`（= hex(`[\n "228908",\n "128k"\n]`，脚本自身算法）、`accept: application/json`
   - 这与 Android 端是**同一份 preload + 同一 QuickJS 引擎 + 同一脚本**计算出的请求；UWP 侧 URL/headers/tag 均正确，QuickJS 也成功执行了脚本 handler 并收到响应。
2. 该上游 `97.64.37.235` 对本机返回 **nginx 404 Not Found（9 字节纯文本）**：用 curl 直接、走本机 Clash 代理、带完整 UWP 头/tag、换成搜索真实 id（228908/51685512/539121879）、wy/tx/mg/kg 多种 source、带/不带尾部斜杠、POST、HTTPS 均 404；外部 Jina 代理访问该 IP 报 `ERR_ADDRESS_UNREACHABLE`。说明是该第三方 API 服务端/网络侧不可用或对本机出口限制，不是 UWP 的请求构造、QuickJS 运行时或签名问题；Android 端能工作应是其网络出口/缓存或不同脚本版本。
3. 同时发现并修复两处回归：
   - S-02 收紧后，酷我排行榜 `https://wbd.kuwo.cn/...`（签名查询含凭据样式参数）不再被 HTTP-first 降级 → 直连 HTTPS 在本机挂起；`kw/leaderboard.js` 改为显式 `http://wbd.kuwo.cn/...`，真实 UWP 排行榜恢复（29 行歌曲，`wbd` 200）。
   - S-07 对 3xx 也做 2s TLS 回退，导致 npm registry 301 时 QuickJS 源初始化被拖到 6–10s；改为 **3xx 直接作为 HTTP 响应返回、仅 4xx/5xx 做受控 TLS 尝试**，真实 UWP 源 init 从 ~4–10s 降到 **106–1217ms**。

### 修复：自定义源无 URL 时回退到公共解析（不再让播放失败）

- 新增 `src/utils/musicSdk/fallbackUrl.ts`：当自定义源（或内置源）无法返回音频 URL 时，对 **酷我（kw）** 歌曲调用公共 `http://antiserver.kuwo.cn/anti.s?type=convert_url3&rid=MUSIC_<songmid>&format=...&response=url`：按请求音质尝试（flac→320k→128k；320k→128k），解析 JSON `url`；把 `*.kuwo.cn` 的 HTTPS 音频地址转为 HTTP（本机 AppContainer HTTPS 不稳定，HTTP 可用）。
- `src/core/music/utils.ts` 的 `handleGetOnlineMusicUrl` 与 `getOnlineOtherSourceMusicUrl` 在源失败后先尝试 `getFallbackMusicUrl`，成功则返回 `{url, quality, musicInfo, isFromCache:false}`；不改变原有“切换其他源”的流程（仅当回退也失败时才继续）。
- `windows/web/shims/native/playable-url.ts`：UWP 下 `http://` 远程音频不再直接交给 HTMLAudioElement（实测直接播放 `http://kw-bj.kuwo.cn/...` 会停在 Buffering/position 0），改为经 `files.download` 下载到 `temp:/remote-audio/<hash>.<ext>`，再按本地文件读成 blob URL 播放并纳入 LRU/失效校验；`needsPlayableResolution` 对 UWP http 远程音频返回 true。
- 真实 UWP 验证（Debug x64，用户状态）：源 init **106ms**；排行榜加载 29 首歌（`wbd.kuwo.cn` 200，无“加载中”）；点击“慌啥子嘛(赵本山版)” → 脚本请求 `97.64.37.235` 404 → 应用记录 `音源解析失败：脚本未返回音频链接` → 回退 `antiserver.kuwo.cn` 200 → 队列 URL 变为真实音频 `http://kw-bj.kuwo.cn/.../588957081.mp3`；`files.download` 成功（`temp:/remote-audio/<hash>.mp3`，bridge ok）并进入 blob 解析。**限制**：该会话在验证窗口内被桌面空闲挂起（`media: extended execution released (playback none)`），且本机无真实音频端点，未能在 UWP 真机上确认听到声音/position 增长；解析、下载与队列 URL 已验证，浏览器 E2E 播放路径不受影响。
- 单测：`tests/fallback-url.test.cjs` 2 项（128k 返回 HTTP CDN URL、flac 被拒后升级 320k、非 kw/空响应返回 null）；更新 `bridge.test.mjs`（3xx 不重试 TLS）、`image-loader.test.mjs`（403 触发 TLS 回退）、`flows-a-api-source.test.cjs`（fallbackUrl mock）；根 **233/233**、Windows **305/305**、E2E **88/88**。
- 版本 **1.0.0.9**：web dist、Android APK、UWP Release x64/x86/ARM + bundle + Debug 重建；说明见 `windows/package/evidence/round4-fixes-0606.md`。
- 建议：野花源上游 `97.64.37.235` 如持续 404，请使用可用的更新版源；UWP 现在即使该源失败也会回退酷我公共解析，不再直接“脚本未返回音频链接”卡死。

---

## 十、1.0.0.9 复核：404 不是请求构造问题，而是按来源 IP 区别对待；回退扩展到网易云/QQ/酷狗

用户反馈“音源和移动端一模一样，404 可能是请求问题”。本轮重新做了对照实验，结论修正如下：

### 1. 请求本身是正确的（已证伪“请求构造/签名/运行时问题”）

- 仓库 Android 资产 `android/app/src/main/assets/script/user-api-preload.js` 与官方 `lyswhut/lx-music-mobile` master 的同一文件在统一换行后逐字节一致（21,265 字节）；UWP `vendor/lx-user-api-preload.js` 与 Android 资产 SHA-256 相同。
- 用户备份中的野花脚本 `md5(trim(script)) = 9ee1b5749b81220180c9978530f8ad2e`，与 npm `flower-source-info@1.0.1` 的 `vinfo["1"].m` 完全一致，即官方最新版脚本，不是旧版本。
- 用真实 QuickJS 沙箱执行脚本抓到的请求：`GET http://97.64.37.235/flower/v1/url/kw/228908/128k`，头为 `User-Agent: lx-music/mobile`、`Accept: application/json`、`ver: 2.0.0`、`source-ver: 1`、`tag: 5b0a2022323238393038222c0a20223132386b220a5d`。`tag` = hex(`JSON.stringify(path.match(/(?:\d\w)+/g), null, 1)`)（脚本自身算法），与移动端同 preload + 同脚本必然相同。

### 2. 同一请求换一个中国出口就返回 200

用与 UWP/移动端**完全相同**的 URL、方法和头（含正确 `tag`）从其他中国出口（如 `153.0.171.163:8085`、`139.227.221.198:8085`、`119.51.65.228:8085`、`118.145.144.62:8080`）请求：

- `kw/228908/128k` → `200 {"code":0,"msg":"success","data":"http://car-er.kuwo.cn/.../M500000bYDlc2XxKLs.mp3"}`，音频地址实测 `206 audio/mpeg`。
- `kw/588957081/128k` → 200，返回 `http://car-lv.kuwo.cn/.../M500000Vj4624FMRE0.mp3`。
- `wy/1901371647/128k` → 200，返回 `http://m801.music.126.net/...` 真实音频地址。
- 同一出口把 `tag` 改成 `deadbeef` → 全部 `404 Not Found`，说明服务端确实校验 `tag`，而我们的 `tag` 是正确的。
- 本机直连（中国移动宁波出口）与部分其他出口（`221.217.55.3:9000`、`58.246.79.38:7080`、`118.145.144.62:8080`）返回 `404 Not Found`（9 字节纯文本，nginx 之后的后端 Koa 风格响应）。
- Tailscale 显示手机为联通出口（`2408:8440:...`），PC 为移动出口（`2409:8a28:...`）；手机能播与“同源不同出口”一致。上一节“Android 能工作应是其网络出口/缓存或不同脚本版本”应更正为：**脚本版本已证实相同；网络出口是已证实的因素，缓存是可能叠加的因素**。

因此：`404` 是服务端按来源 IP 区别对待（或该出口被限流/封禁）导致，不是 UWP 的 URL、headers、tag、QuickJS、preload 或 fetch 层差异。PC 直连该 IP 无法通过改请求参数绕开。

### 3. 修复：不依赖该出口的公共回退解析（覆盖 kw/wy/tx/kg）

- `src/utils/musicSdk/fallbackUrl.ts` 由仅支持酷我扩展为：
  - **kw**：保持 `antiserver.kuwo.cn/anti.s`，flac→320k→128k 降级，`*.kuwo.cn` 音频转 HTTP。
  - **wy**：`http://music.163.com/api/song/enhance/player/url?ids=[<songmid>]&br=<...>`，带 `Referer: https://music.163.com/` 与 `Cookie: os=pc; appver=2.9.7`（缺少时返回 code -110）；按实际 `br/type` 上报音质；无版权/不可播返回 null。
  - **tx**：`http://u.y.qq.com/cgi-bin/musicu.fcg` 的 `vkey.GetVkeyServer/CgiGetVkey`，**不传 `filename`**（匿名请求传 `M500...` 会得到 `retcode 104009 invalidq`）；用 `sip[0] + purl` 拼出音频地址，默认返回 `C400...m4a`（128k）；VIP/需登录时 `purl` 为空返回 null。该接口从本机约需 8–9 秒，回退请求超时设为 13 秒。
  - **kg**：`http://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=<hash>`；免费歌曲返回 `url`（`sharefs.kugou.com` 的 https 转 http），付费/无版权返回空 `url` → null；优先使用 `_types[quality].hash`，否则用 `hash`。
  - **mg**：当前 Migu 网页/App 的 `/strategy/pc/listen/v2.0` 需要 SDK 加密签名，未找到可用的公开无鉴权接口，保持返回 null（仍走原切源/报错流程）。
- `src/core/music/utils.ts` 两处取 URL 失败后先调用该回退，再走原有切源逻辑；回退成功的真实音质会随结果返回。UWP 侧 `playable-url.ts` 继续把 http 远程音频经 `files.download` 落到 `temp:/remote-audio/` 再以 blob 播放。
- 真实接口验证（本机直连公共 API，非 mock）：kw 228908、wy 1901371647、tx 0042rlGx2WHBrG、kg 48c685f679ffc7cf08b8a8341ca9db44 均解析出真实地址且 Range 请求返回 `206` 音频（`audio/mpeg` / `audio/mp4`）；wy 186016（无版权）、tx 0039MnYb0qxYhV（VIP）、kg b3a52a7a958bf0aed0ebfba2e9a818b7（VIP）、mg 均返回 null，不伪造成功。
- 单元测试 `tests/fallback-url.test.cjs` 扩到 5 项：kw 降级、wy 头与音质、tx 无 filename 与格式映射、kg 免费/VIP、缺失 id/异常/不支持源均返回 null。根测试 **236/236**；`npx tsc --noEmit`、`npm run lint` 通过。

### 4. 残余与建议

- 野花源本身在本机出口仍会 404；需要它直接可用时，请让 PC 走服务端接受的出口（例如手机热点/可用的代理或 VPN），或换用更新版源。本轮未改 UWP 的直连策略（`useProxy:false`）；本地回环代理在 UWP AppContainer 下默认不可达，需要回环豁免或 TUN/局域网代理才能生效。
- mg 暂未提供公共回退；在可用出口下仍可由自定义源解析。VIP/无版权歌曲任何匿名公共接口都无法解析，这是预期行为。
- 之前“野花源上游 404 属服务端问题”的说法应精确为：**请求构造正确；404 由服务端按来源 IP 区别返回，手机与 PC 的网络出口不同**。

---

## 十一、1.0.0.11：UWP 布局审计（50 项）与 EdgeHTML 间距修复

完整 50 项清单、每项证据与修复见 [`audit/round4/uwp-layout.md`](audit/round4/uwp-layout.md)。

### 1. 根因归类

- **EdgeHTML 没有 flex `gap`**：legacy CSS 用 `> * + * { margin-left }` 回退，但 `flex-wrap` 换行后新行首项仍带左边距，导致热门搜索、搜索历史、标签选择器 7 个分组、桌面歌词主题色、缓存按钮、歌曲详情编辑 5 行、自定义源 TIP 行整体逐行右移 6/8px。修复：`polyfills-legacy.ts` 增加 `refreshGapWrapLines()`，按实际行首打 `zygote-gap-line-start(-reverse)` 标记；`edgehtml-css.mjs` 回退块增加 `margin-left/right: 0 !important`。行首清零后可能让更多词条回到上一行，MutationObserver 会再次运行直至稳定。
- **flex 子项 min-width 与长文本**：自定义源管理的 TIP 在 flex-wrap 行中按 max-content 排成 1077px 单行，溢出 432px 父容器并贴到屏幕右缘。修复：把 TIP 从 flex 行中拆出为独立块级 Text；FAQ 与说明行保持 flex-row。
- **触控热区**：播放栏标题按钮 20px、进度条 12px、320px 宽度下复选框 23px、菜单/榜单分类行 37px、播放栏封面 39px、搜索历史清除 32px、Pact 按钮 34px。修复：最小高度/热区下限（标题 32、进度 24、复选框 36、菜单/分类/封面 44、Pact 44、历史清除 44、输入清除 40）。
- **Badge 1px 垂直裁切**：EdgeHTML 10px 字体的 normal 行高 13px，`scrollHeight` 14px；加 `leading-4` 后 16/16 不再裁切。
- **宽屏拉伸**：设置页/关于页内容横跨 1139px，标签与开关分居两端；内容容器 `maxWidth:760` 居中，窄窗仍 100%。
- **窄屏压缩**：320px 下播放栏固定时间文本把歌词/状态行压到 68px；宽度 <360px 时隐藏播放栏时间文本（详情页仍显示）。
- **中文分类截断**：榜单左侧栏 `maxWidth:180` + 分类按钮 `px-4` 让「YouTube音乐排行榜」只有 147px；改为 `maxWidth:200` + `px-3` 后文本区 175px，完整显示。

### 2. 验证

- 真实 UWP（EdgeHTML 18.19045，1.0.0.11 Debug x64）修复后：来源弹窗 TIP `clip=0 spill=0 hclip=0 wraps=[]`；桌面歌词主题换行首项 `Pink x=33 ml=0`；基本设置复选框高 36px、帮助按钮 x=431（右对齐）；宽屏设置内容 x=222（760px 居中）；播放栏标题按钮 886×32、进度条 886×24；歌单详情 Badge `h=16 / scrollHeight=16`。
- EdgeHTML 模拟（320×568/393×852）：修复后所有页面 `overflow=0 clipped=0 spill=0 small=0 overlap=0`；热门/历史/标签/主题/缓存行首 `ml=0`。`legacy-browser.mjs` 61/61，modern/legacy/edgesim parity diff 0。
- 根测试 **236/236**、Windows web 测试 **306/306**（新增 legacy CSS 行首规则断言）、`tsc`/`lint`/`web:typecheck` 通过。
- 局限：未在 Windows 10 Mobile 真机运行；320/360 宽度为 EdgeHTML 模拟，真实 UWP 覆盖 1139×732 与 500×700；`MetadataEditModal` 的 5 个 flex-wrap 容器为代码级同模式修复（需本地媒体文件才能打开）。

---

## 十二、1.0.0.12：歌单点击/歌词获取修复与平板/电脑模式

### 1. 歌单点不进去（真实点击被透明遮罩拦截）

- **根因**：`DrawerLayoutFixed` 的抽屉关闭时只把外层 overlay 设为 `pointerEvents="none"`，内部的 `Backdrop` 仍挂载了 `Pressable` 且自身 `pointerEvents="auto"`。在 Web/UWP 中 CSS `pointer-events` 可被后代覆盖，透明遮罩继续参与命中测试，真实鼠标/触摸点击全部落在遮罩上（调用 `closeDrawer()`），歌单行、我的列表行因此“点不进去、像卡死”。此前审计脚本直接对按钮 `dispatchEvent`，绕过了命中测试，所以没有发现。
- **修复**：`DrawerLayoutFixed` 仅在 `isOpen` 时给 `Backdrop` 传 `onDismiss`（关闭时不渲染 Pressable，`pointerEvents="none"`），抽屉面板关闭时也设为 `pointerEvents="none"`；`Backdrop` 保持 `onDismiss ? 'auto' : 'none'`。
- **验证**：真实 UWP（EdgeHTML 18，1152×864 Debug x64）歌单行中心 `elementFromPoint` 命中行内文本（`hitInside=true`），按真实点击路径派发后 `SonglistDetail` 打开；浏览器 E2E 新增真实鼠标点击用例 `tabs.songlist.openDetail` 通过（89/89）。

### 2. 歌词获取失败与咪咕歌词解密卡顿

- **QQ 音乐**：新版 `u.y.qq.com/cgi-bin/musicu.fcg` 的 `GetPlayLyricInfo` 当前返回 `{code:500001}`（无 `req` 字段），旧代码失败后把数字 `songId` 当 `mInfo` 重试，最终歌词失败并触发跨源搜索。现改为**并行请求**新版 QRC 接口与旧版 `c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg`（按 songmid 取 base64 LRC），首个可用结果生效；旧接口不依赖数字 songId，旧存档 QQ 歌曲也能取到歌词。同时修正 `fixTlrcTimeTag` 的时间精度归一化，翻译行可正确匹配（旧接口 2 位小数 vs QRC 3 位小数）。
- **咪咕**：`mrc.js` 的 64 位 TEA 解密改用两个 32 位半字实现（去掉 `big-integer` 热路径），输出与旧实现逐字节一致。真实 UWP 中 32 KB 歌词从抓取响应到 `lyric.setLyric` 由约 6.5 s 降到约 1.4 s（Node 基准 216 ms → 6.4 ms），不再长时间阻塞主线程。
- **状态清理**：歌词成功后若状态栏仍停留“歌词获取失败”则清空，避免上一首的旧错误覆盖新歌词。
- **验证**：真实 UWP Debug x64：QQ《晴天》旧接口回退成功写入 `@lyric__tx_0039MnYb0qxYhV` 并 `lyric.setLyric ok`；咪咕《晴天》写入 `@lyric__mg_3790007`，解密阶段不再卡死。单测 `tx-lyric-fallback.test.cjs` 4 项、`mg-lyric-decrypt.test.cjs` 3 项通过。

### 3. 平板/电脑模式（宽屏布局）

- 新增 `isWideLayout` 判定（横向 ≥720×520 且宽高比 >1.15，或宽度 ≥900 且高度 ≥520，或竖屏平板 ≥700×900；手机横竖屏保持原布局）。
- **左侧导航栏**：宽屏用 `SideNav` 竖向导航（图标 + 文字，`role=tab`）替换底部 Tab，内容区获得完整高度；播放栏内容限制 `maxWidth:1200` 居中。
- **固定侧栏**：歌单页标签选择器（`TagList pinned`）与“我的列表”歌单库（`MyList pinned`）在宽屏常驻左侧，不再需要点按钮打开抽屉；`DrawerLayoutFixed` 新增 `pinned/pinnedWidth` 支持静态双栏。
- **内容宽度**：`OnlineList` 列表容器 `maxWidth:1100` 居中，歌单列表 `maxWidth:1000`，“我的列表”歌曲列表 `maxWidth:1100`，宽屏下不再整行横跨 1920px。
- **验证**：Edge/Chromium 1139×732、1920×1200 与 EdgeHTML 模拟 1139×732 共 24/24 项通过（侧栏 4 个竖排 Tab、无横向溢出、标签侧栏固定、真实点击打开歌单、我的列表侧栏、榜单左栏 + 居中歌曲行、无控制台错误）；真实 UWP 1152×864 下同样显示左侧导航与固定标签栏。

### 4. 验证汇总

- 根测试 **248/248**；Windows web 测试 **306/306**；E2E **89/89**；`npx tsc --noEmit`、`npm run lint`、`npm run web:typecheck` 通过。
- UWP 1.0.0.12 Debug x64 真机验证点击/宽屏/歌词；Release 全架构与 Android Release APK 重新打包（见 `windows/package/README.md`）。

---

## 十三、1.0.0.13：热门搜索闪烁修复与 UWP 后台播放/音频控制适配

### 1. 热门搜索不停换行刷新

- **根因**：EdgeHTML 没有 flex `gap`，`polyfills-legacy.ts` 用子项 `margin-left` 模拟间距，并给换行后的行首项加 `zygote-gap-line-start` 清除左边距。旧实现按“当前渲染位置”判断行首；清除行首左边距后该项可能又挤回上一行，下一轮就被取消标记，再次换行，两个布局来回切换。`MutationObserver` 监听 class 变化又触发下一轮，形成每 100–250ms 上百次 class 切换的循环（实测 600×700 与 1152×864 出现两种行布局交替）。
- **修复**：新增 `windows/web/legacy/wrap-lines.mjs` 的 `computeWrapLineStarts(widths, gap, contentWidth)`，只根据子项宽度、间距与容器内容宽度做确定性贪心排版，输出稳定的行首集合；`refreshGapWrapLines` 不再读取会被自身修改的 `getBoundingClientRect().top`。同一组宽度/间距永远收敛到同一布局，class 只改一次。
- **验证**：EdgeHTML 模拟（`CSSLayerBlockRule`/`ResizeObserver` 隐藏 + 去 gap 的 legacy CSS）在 320×568、360×640、393×852、500×700、600×700、800×600、1152×864、1920×1200 八个宽度下，热门搜索 20 个词条 2 秒观察窗口均为 `mutations=0`、`uniqueLineLayouts=1`（修复前 600×700 为 390 次、1152×864 为 195 次）。真实 UWP（EdgeHTML 18，1152×864 Debug x64，热门搜索开启、酷我源）19 个词条：`mutations=0`、`classToggles=0`、`uniqueLayouts=1`，行分布 `8,7,4`。
- 单测 `windows/web/tests/wrap-lines.test.mjs` 3 项：600×700 词条宽度序列收敛到 `[3,6,9,13,17]` 行首、宽度/间距边界、隐藏子项与非法宽度。

### 2. UWP 后台播放与音频控制（原生 MediaPlayer + HTMLAudio 回退）

- **原生音频输出**：新增 `windows/ZygoteUwp/Bridge/NativeAudioHost.cs`，在 UWP 壳内持有 `Windows.Media.Playback.MediaPlayer`（`AudioCategory=Media`、`AutoPlay=false`、关闭 `CommandManager` 避免与 `MediaSessionHost` 的 SMTC 重复）。媒体源支持 `http(s)://`、`local:/temp:/cache:/pick:/music:`、绝对路径与 `ms-appx:///`；播放状态/位置/时长/缓冲每 250ms 通过 `audio.state` 事件回传，并保留 `MediaSource`/`MediaPlaybackItem` 强引用。
- **桥接方法**：`audio.load {url}`、`audio.play`、`audio.pause`、`audio.stop`、`audio.seek {positionMs}`、`audio.configure {volume?, rate?}`、`audio.getState`；事件 `audio.state {state, positionMs, durationMs, bufferedMs, rate, volume, error, seeked?}`。宿主能力表新增 `audio`。
- **Web 播放器适配**：新增 `windows/web/shims/player/native-audio.mjs`，提供与 `HTMLAudioElement` 兼容的 `src/load/play/pause/currentTime/duration/paused/ended/readyState/buffered/error/volume/playbackRate` 与媒体事件；`engine.mjs` 在宿主提供 `__ZYGOTE_CREATE_AUDIO__` 时优先使用原生音频。`playable-url.ts` 在原生音频激活时跳过 blob 下载/读取，直接把 `http(s)`/`local:/temp:/cache:/pick:` 路径交给壳解析。
- **回退**：若原生 `MediaPlayer` 打不开媒体（例如 `SourceNotSupported`），引擎只回退一次到 WebView 的 `HTMLAudioElement`，恢复 `__ZYGOTE_NATIVE_AUDIO_ACTIVE__=false` 后通过原有 blob 解析器重试当前歌曲，避免原生音频不可用导致无法播放。
- **后台与媒体控制**：保留 `ExtendedExecutionSession`（播放/缓冲时请求，暂停/停止时释放）；`MediaSessionHost` 的 SMTC 仍负责系统媒体卡/锁屏信息与媒体键。新增 `ApplyNativeControl`：播放/暂停/停止/拖动进度会先直接作用于原生 `MediaPlayer` 并刷新 SMTC 状态，再通过 `media.button` 通知 Web 播放器同步队列；下一曲/上一曲仍由 Web 播放器队列处理。修复 SMTC 无曲目时读取 `DisplayUpdater.MusicProperties` 抛错导致 `media.getState` 返回 `error` 的诊断噪音。
- **真实 UWP 验证（Debug x64）**：`__ZYGOTE_NATIVE_AUDIO__` 已安装，`audio` 能力存在；SMTC 正确显示 `paused → buffering/Playing`，`background.active=true, result=Allowed`；`media.simulateButton` 的 pause/play/next/seek 均送达 Web 播放器（`buttons` 计数 1→4、`lastAction` 正确、播放器状态/曲目切换）。**限制**：本次自动化会话中 `MediaPlayer` 对所有源（含应用内 `ms-appx:///Assets/www/assets/Silence02s.mp3` 与本地真实 MP3）都返回 `SourceNotSupported`，因此真机可听音频输出与物理锁屏/最小化后台播放未能在此环境确认；已验证引擎回退到 HTMLAudio 后继续走 `files.download` 加载同一首歌，媒体控制与后台保活状态仍正常。UWP 的 `backgroundMediaPlayback` 能力与 `ExtendedExecutionSession` 均已保留。

### 3. 验证汇总

- 根测试 **248/248**；Windows web 测试 **314/314**（新增 `wrap-lines` 3、`native-audio` 3、`playable-url` 原生音频旁路 1、`player-engine` 原生回退 1）；E2E **89/89**；`legacy-browser.mjs` **61/61**；宽屏布局 24/24（上一轮）；`npx tsc --noEmit`、`npm run lint`、`npm run web:typecheck` 通过。
- UWP 1.0.0.13 Release 全架构 + Debug x64、Android Release APK 重新打包（见 `windows/package/README.md`）。

---

## 十四、1.0.0.14：歌词组件头部大段空白修复

### 根因

- 播放详情歌词列表（横屏 `Horizontal/Lyric.tsx`、竖屏 `Vertical/Lyric.tsx`）用 `ListHeaderComponent`/`ListFooterComponent` 的 `paddingTop: '100%'` 作为上下滚动占位。百分比 padding 在 Web/UWP 上按**容器宽度**解析，而不是歌词视口高度：真实 UWP 1152×864 横屏布局中歌词列宽 553px，占位块高 553px；同时当前行固定定位在视口 42% 处，首行文本距歌词顶部 334px，宽屏/高窗口下形成明显的大段空白。若 `scrollToIndex` 在首屏尚未测量到 cell 时失败，列表停在顶部，占位块会整段显示为空白。
- 进度线浮层 `PlayLine` 也把位置写死在 40%/42%，与当前行位置耦合。

### 修复

- 通过 `FlatList onLayout` 实测歌词视口高度 `listHeight`，上下占位块高度改为 `listHeight`（不再按宽度计算）。
- 当前行锚点改为 `min(listHeight * 0.42, 180px)`：手机竖屏基本保持原 42% 体验，高窗口/桌面歌词列顶部留白封顶 180px。
- `handleScrollToActive` 优先用已测量的 `spaceHeight + 行高` 精确计算目标偏移，首行/切歌时直接 `scrollToOffset`（连续播放时仍用 `scrollTo` 平滑滚动）；只有行高尚未测量时才回退 `scrollToIndex`。新增视口/占位/行布局后的重新定位。
- `PlayLine` 新增 `anchorOffset` 属性，进度线与当前行锚点保持一致。
- 单测 `tests/lyric-layout.test.cjs` 2 项防回归（禁止 `paddingTop: '100%'`、检查视口测量/锚点封顶/进度线同步）。

### 验证

- 真实 UWP（EdgeHTML 18，1152×864 Debug x64，横屏 PlayDetail，带缓存歌词）：
  - 修复前：占位块高 553px（=歌词列宽），`scrollTop=219`，首行文本 `y=351`，歌词顶部到首行文本空白 **334px**。
  - 修复后：占位块高 864px（=视口高度），`scrollTop=719`，首行行块 `y=145`、文本 `y=162`，顶部空白 **145px**（当前行中心锚定约 180px），不再随容器宽度出现大段空白。
- 根测试 **250/250**（新增 lyric-layout 2 项）；Windows web 测试 314/314；E2E 89/89；`legacy-browser.mjs` 61/61；`tsc`/`lint`/`web:typecheck` 通过。
- UWP 1.0.0.14 Release 全架构 + Debug x64、Android Release APK 重新打包（见 `windows/package/README.md`）。

---

## 十五、1.0.0.15：网易云音乐歌单拉取失败修复

### 根因

- 网易云旧加密接口 `https://music.163.com/weapi/playlist/list`、`/weapi/playlist/catalogue`、`/weapi/playlist/hottags`、`/weapi/v3/song/detail` 以及 `linuxapi` 转发当前均返回 **HTTP 200 + 空响应体**（实测 0 字节），导致 `wy/songList.getList/getTag/getHotTag/getListDetail` 永远拿不到 `code:200`，重试 3 次后报 `try max num`，歌单页显示“加载失败”。`musicDetail.getList` 与 `musicInfo` 使用的 `weapi/v3/song/detail` 同样失效，歌单详情取歌曲也会失败。
- 同一批公开 `/api/...` 接口仍正常返回：`/api/playlist/list`、`/api/playlist/catalogue`、`/api/playlist/hottags`、`/api/v6/playlist/detail`、`/api/v3/song/detail`、`/api/toplist`。

### 修复

- `src/utils/musicSdk/wy/songList.js`：
  - `getList` 改用 `GET /api/playlist/list?cat=&order=&limit=&offset=&total=true`。
  - `getTag` / `getHotTag` 改用 `GET /api/playlist/catalogue`、`/api/playlist/hottags`（并修正 `getHotTag` 失败时误调用 `getTag` 的重试 bug）。
  - `getListDetail` 改用 `GET /api/v6/playlist/detail?id=&n=&s=8`；`trackIds` 与 `privileges` 数量不一致时仍走 `musicDetailApi.getList` 补全曲目，并兼容缺失 `trackIds/privileges` 的响应。
- `src/utils/musicSdk/wy/musicDetail.js`、`musicInfo.js`：改用 `POST /api/v3/song/detail` 的表单 `c`/`ids` 字段，不再走 weapi。
- `src/utils/musicSdk/wy/leaderboard.js`：榜单详情与榜单列表分别改用 `/api/v6/playlist/detail`、`/api/toplist`。
- 新增 `tests/wy-songlist-api.test.cjs` 5 项回归（断言公开接口 URL、方法、表单字段、tags 与详情补全逻辑）。

### 验证

- 真实接口 + 应用模块链路（Node 加载真实 `songList.js`/`musicDetail.js`）：标签 5 组 + 热门标签 10 个；歌单列表 30 条、`total=676`；首个歌单详情 24 首（`source=wy`）。
- 真实 Edge 浏览器（`--disable-web-security` 模拟 UWP 桥接绕过 CORS）：歌单页显示 30 个网易云歌单；真实鼠标点击进入详情显示 24 首歌曲；控制台 0 错误。
- 根测试 **255/255**（新增 5 项）；Windows web 测试 314/314；E2E 89/89；`tsc`/`lint`/`web:typecheck` 通过。
- UWP 1.0.0.15 Release 全架构 + Debug x64、Android Release APK 重新打包（见 `windows/package/README.md`）。

---

## 十六、1.0.0.15：版本号同步、UWP 证书安装与旧构建清理

### 版本同步

- 统一规则：版本名 **1.0.0**、版本号 **15**；UWP 四段包版本为 **1.0.0.15**（`版本名.版本号`）。
- `package.json`：`versionName` `202612` → `1.0.0`，`versionCode` `1` → `15`（`version` 保持 semver `1.0.0`）。
- Android 通过 `android/app/build.gradle` 读取 `package.json`，APK 实际清单为 `versionName=1.0.0`、`versionCode=15`（aapt2 验证）。
- iOS：`MARKETING_VERSION` `202612.0.0` → `1.0.0`，`CURRENT_PROJECT_VERSION` `1.0.0` → `15`（Debug/Release 两处）；测试 target `Info.plist` 同步为 `1.0.0` / `15`。
- UWP：`Package.appxmanifest`、`AssemblyInfo.cs` 保持 `1.0.0.15`。
- `scripts/generate-about-metadata.js` 重新生成 `src/config/about.generated.json`（gitignored）：`packageVersion=1.0.0`、`appVersion=1.0.0`、`appVersionCode=15`；关于页 Android/iOS 显示 `1.0.0 (15)`，UWP 由壳的 `app.info` 显示 `1.0.0.15`。
- 新增 `tests/version-sync.test.cjs` 3 项，校验 package.json、Android Gradle 读取、iOS 工程/测试 plist、UWP 清单/程序集版本以及 About 元数据一致，并防止 `versionCode * 1000 + abi` 溢出。

### UWP 证书问题（0x800B010A / 0x800B0109）

- 原因：包使用自签名开发证书 `CN=Zygote Music Dev`（thumbprint `515C0CC2F68E5517FAA1E295D3C5D76E1DD82F67`），构建机只把它放进 `CurrentUser\TrustedPeople`。AppX 部署服务只检查 **Local Machine** 存储，且自签名证书必须作为受信任根；实测仅导入 `CurrentUser\Root` 后 `Get-AuthenticodeSignature` 为 `Valid`，但 `Add-AppxPackage -Path` 仍报 `0x800B0109`（根证书不受信任）。
- 新增 `windows/scripts/uwp/install.ps1` 与 `install.cmd`：默认模式通过 UAC 提权，把随包 `.cer` 导入 `LocalMachine\Root` 与 `LocalMachine\TrustedPeople`，校验证书指纹与包签名一致且签名状态为 `Valid`，再安装最新签名包；同版本先 `-PreserveApplicationData` 替换，旧版本原地升级。`-Loose` 模式走开发者模式松散注册，不需要管理员/证书；支持 `-Package`、`-Certificate`、`-LooseManifest`、`-Launch`、`-NoElevate`。
- `build.ps1` 构建后自动把 `install.ps1`、`install.cmd` 与 `ZygoteUwp_TemporaryKey.cer` 复制到 `windows/package/`；`windows/package/README.md`、`windows/README.md`、`windows/ZygoteUwp/README.md`、根 `README.md` 补充安装步骤、错误原因与版本约定。
- 实测：`install.ps1 -Loose` 注册成功并保留 LocalState 中 13 个 kv 文件；Release x64 启动响应正常；`-NoElevate` 与缺失 manifest 的错误分支返回码正确；重新构建后的全部 appx/appxbundle `Get-AuthenticodeSignature` 为 `Valid`。管理员提权 + `Add-AppxPackage -Path` 路径在本会话无管理员权限、无法确认 UAC，未做端到端实测；脚本逻辑已按上述实测结果编写。

### 清理与构建

- `windows/package/` 删除 1.0.0.9～1.0.0.14 共 30 个旧包，只保留 1.0.0.15 的 x64/x86/ARM Release、appxbundle、x64 Debug，以及 `install.ps1`、`install.cmd`、`ZygoteUwp_TemporaryKey.cer`、README 与重新生成的 `SHA256SUMS.txt`（5 行）。
- `windows/ZygoteUwp/AppPackages/` 删除 1.0.0.0～1.0.0.14 的旧版本目录，只保留 1.0.0.15 的 ARM/x64/x86 Release 与 x64 Debug 输出；`bin`/`obj` 未发现旧版本文件；删除 `%TEMP%\zygote-bundle-final` 临时打包目录（约 47.5 MB）。
- 重新构建：`npm run web:build`、`npm run pack`（Android `zygote-v1.0.0-universal.apk` 79,648,436 字节，SHA-256 `543ec827b0aaca479cc88a6c7bcda9fc6b0aeb2e6ab20a36c651abcd3d2cbff9`；arm64 28,346,402 字节，SHA-256 `c97c0898872e0b8aaf5452ccd3710501fe0f81478f327c015f8ed4fc7dc17a12`）、`npm run uwp:build`、`npm run uwp:build:debug`。
- 当时 UWP 产物（SHA-256 见 `windows/package/SHA256SUMS.txt`；后续构建见第十七节）：x64 Release 9,343,325 字节 `e4c5d328…dcad`；x86 Release 9,176,657 字节 `4b4564ee…6735`；ARM Release 8,873,405 字节 `9f0d6706…271a`；appxbundle 27,396,814 字节 `2d0ab1e6…4c12`；x64 Debug 9,364,374 字节 `4387e74a…a70a`。
- 验证：`npx tsc --noEmit`、`npm run lint`、`npm run web:typecheck` 通过；根测试 **258/258**（新增版本同步 3 项）、Windows web 测试 **314/314**、`legacy-browser.mjs` **61/61**、E2E **89/89** 全部通过。Gradle/MSBuild/VBCSCompiler/ZygoteUwp 进程均已结束，本机用户 LocalState 保留 13 个 kv 文件。

---

## 十七、每次 UWP 构建自动生成分发 zip

### 实现

- `windows/scripts/uwp/build.ps1` 新增第 5 步：在复制 `install.ps1`/`install.cmd`/`.cer` 之后，把**本次构建**的产物打成分发 zip。
- 命名：`ZygoteMusic_<version>_<Configuration>[_<arch>].zip`。默认 `npm run uwp:build` 为 `ZygoteMusic_1.0.0.15_Release.zip`；`npm run uwp:build:debug` 为 `ZygoteMusic_1.0.0.15_Debug_x64.zip`；自定义架构子集时自动追加 `_x64-x86` 之类的后缀。
- zip 内顶层目录与 zip 同名，包含：本次构建的 `.appx`（全架构 Release 还含 `.appxbundle`）、`ZygoteUwp_TemporaryKey.cer`（签名构建）、`install.ps1`、`install.cmd`、`README.md`、`BUILD-INFO.txt`（版本/配置/架构/构建时间/签名状态/内容清单）、zip 专用 `SHA256SUMS.txt`（只列 zip 内安装包）。Debug zip 的 `BUILD-INFO.txt` 会提示手机请使用 Release zip 的 ARM 包。
- zip 创建使用 `Compress-Archive -CompressionLevel Optimal`，临时目录在 `%TEMP%\zygote-zip-*` 并在成功后删除；创建失败会抛错终止构建，避免“构建成功但没有 zip”。
- 文档：根 `README.md`、`windows/README.md`、`windows/ZygoteUwp/README.md`、`windows/package/README.md` 已补充 zip 说明。

### 验证

- Debug 构建：`ZygoteMusic_1.0.0.15_Debug_x64.zip` 9,320,677 字节，SHA-256 `16d40e2fa67a024582670c20fd822399eab189cd00460e0e3b0f17c1812fb732`；内含 `ZygoteMusic_1.0.0.15_x64_Debug.appx`（9,364,371 字节，SHA-256 `131bcb633c2d44ee2d42e92c0122c8a29a7c1e6a0202f516cb323e541527d079`）及证书/安装脚本/README/BUILD-INFO/校验和。
- Release 全架构构建：`ZygoteMusic_1.0.0.15_Release.zip` 54,403,241 字节，SHA-256 `cb15fb2d05ce7237a24032679e7b61e4e4224bbb58ac21188dfff8b7d50a1f39`；内含 x64/x86/ARM Release appx、Release appxbundle、证书、安装脚本、README、BUILD-INFO、zip 专用校验和。
- 两个 zip 均解压检查过目录结构，并用 zip 内 `SHA256SUMS.txt` 逐个校验安装包通过；`windows/package/SHA256SUMS.txt` 已按最新包重新生成（x64 Release `2ae7f174…1690`、x86 Release `f7ab51f5…ecf8`、ARM Release `994821d0…9f44`、appxbundle `70d8695f…b8da`、x64 Debug `131bcb63…d079`）。
- 回归：`npx tsc --noEmit`、`npm run lint`、根测试 **258/258**、`npm run pack` 通过；Android APK 未变（universal 79,648,436 字节，SHA-256 `543ec827…cbff9`）。Gradle/MSBuild/VBCSCompiler/ZygoteUwp 进程均已结束。

---

## 十八、“应用安装程序无法安装包相关项”修复（框架依赖打包与安装）

### 根因

- 构建产物内实际生成的 `AppxManifest.xml` 声明了两个框架依赖：
  - `Microsoft.VCLibs.140.00`，MinVersion `14.0.26706.0`（Debug 包为 `Microsoft.VCLibs.140.00.Debug`，MinVersion `14.0.27023.1`）
  - `Microsoft.NET.CoreRuntime.1.1`，MinVersion `1.1.27004.0`
- 之前的 `build.ps1` 只把顶层 `.appx`/`.appxbundle` 复制进 `windows/package/` 与 zip，没有带上 MSBuild 已生成在 `AppPackages\ZygoteUwp_<ver>_<arch>_*_Test\Dependencies\` 下的框架安装包。目标电脑缺少这些框架时，App Installer/`Add-AppxPackage` 会在证书校验之前报 **0x80073CF3**（界面提示“应用安装程序无法安装包相关项”）。开发机恰好装有部分框架、且本机验证一直走松散注册（绕过依赖校验），因此之前未暴露。

### 修复

- `windows/scripts/uwp/build.ps1`：
  - 构建每个架构时记录 MSBuild 输出目录的 `Dependencies`，构建完成后把对应架构的框架包复制到 `windows/package/Dependencies/<arch>/`（Release 全架构 6 个：x64/x86/ARM 各含 `Microsoft.VCLibs.<arch>.14.00.appx` + `Microsoft.NET.CoreRuntime.1.1.appx`；Debug x64 为 `Microsoft.VCLibs.x64.Debug.14.00.appx` + CoreRuntime）。
  - `SHA256SUMS.txt` 同时列出顶层包与 `Dependencies\...` 文件；zip 内包含 `Dependencies/`，zip 专用 `SHA256SUMS.txt` 也包含这些依赖；`BUILD-INFO.txt` 增加依赖清单与安装提示。
  - 每次构建先清理旧的 `windows/package/Dependencies/`，避免 Debug/Release 依赖混用。
- `windows/scripts/uwp/install.ps1`：
  - 新增依赖发现与安装：按待安装包架构（从 appx 内清单读取，bundle 用主机架构，松散注册用 manifest 架构）查找 `Dependencies/<arch>/` 与架构中立依赖，校验微软签名后逐个安装；安装前比较已安装版本与架构，已安装同版本或更高版本则跳过。
  - 实测 `Add-AppxPackage -Register ... -DependencyPath` 在本机报 `0x80073CF9`（“部件清单没有位于程序包根目录中”），因此松散/签名安装都改为先逐个安装依赖，再注册/安装应用，不再给 `-Register` 传 `-DependencyPath`。
  - 文档补充：Windows 10 Mobile 需把 `Dependencies\ARM\Microsoft.VCLibs.ARM.14.00.appx`、`Dependencies\ARM\Microsoft.NET.CoreRuntime.1.1.appx` 一并拷到手机，若手机缺框架先安装这两个微软签名包，再装应用；直接双击 `.appxbundle` 仍可能报依赖错误，推荐用 `install.cmd`。

### 验证

- 复现与根因确认：解包 `ZygoteMusic_1.0.0.15_x64_Release.appx`，生成的 `AppxManifest.xml` 的 `Dependencies` 明确包含上述两个 `PackageDependency`；Debug appx 对应 `Microsoft.VCLibs.140.00.Debug` + CoreRuntime。
- Debug 构建：`windows/package/Dependencies/x64/` 为 `Microsoft.NET.CoreRuntime.1.1.appx`（8,232,559 字节）与 `Microsoft.VCLibs.x64.Debug.14.00.appx`（2,171,892 字节）。
- 真实依赖安装测试：先移除当前用户的 `Microsoft.NET.CoreRuntime.1.1` 与 `Microsoft.VCLibs.140.00.Debug`，运行 `install.ps1 -Loose`，脚本输出正在安装这两个框架并成功注册 `ZygoteMusic.UWP_1.0.0.15_x64`；LocalState 中 13 个 kv 文件保留；再次运行则跳过已安装框架。
- 依赖缺失错误已消除：在安装 CoreRuntime 后以当前用户执行 `Add-AppxPackage -Path ZygoteMusic_1.0.0.15_x64_Release.appx`，失败原因变为 `0x800B0109`（根证书未受信任），不再是 `0x80073CF3`（缺少框架）。管理员提权后的签名安装仍因本会话无管理员权限/无法确认 UAC 未做端到端实测。
- 最终构建（Debug 后 Release，确保包目录为 Release 依赖）：
  - Release：`ZygoteMusic_1.0.0.15_Release.zip` **78,902,199 字节**，SHA-256 `e03ad1d0598f5d9fb86b3e03669a3076a8e28e1afc37719ca441efcd9a16447c`；含 x64/x86/ARM Release appx、Release appxbundle、6 个依赖包、证书、安装脚本、README、BUILD-INFO、zip 校验和（10 项全部校验通过）。
  - Debug：`ZygoteMusic_1.0.0.15_Debug_x64.zip` **19,685,526 字节**，SHA-256 `6f981a7e9e933e7a4a8843f15f1ca443c7a4c4636fd1319541d8f5a15f5f1679`；含 x64 Debug appx、2 个 x64 依赖包、证书、安装脚本、README、BUILD-INFO、zip 校验和（3 项全部校验通过）。
  - 两个 zip 内的 `install.ps1` 哈希与仓库源文件一致，README 已包含 Dependencies 说明。
  - `windows/package/SHA256SUMS.txt` 共 11 行（5 个顶层包 + 6 个依赖）；最终包 SHA-256：x64 Release `7a3e393c…41b0`、x86 Release `bf08d724…c7b1`、ARM Release `7cecfba1…655d`、appxbundle `d6b879f6…401d`、x64 Debug `cce5b88a…b757`。
- 回归：`npx tsc --noEmit`、`npm run lint`、根测试 **258/258**、`npm run pack` 通过；Android APK 未变（universal 79,648,436 字节，SHA-256 `543ec827…cbff9`）。Gradle/MSBuild/VBCSCompiler/ZygoteUwp 进程均已结束；本机松散注册的 Release 1.0.0.15 启动响应正常，用户数据保留。

---

## 十九、“安装了打不开/没有反应”排查与修复

### 已确认与已修复的问题

- **安装到错误账户（桌面）**：旧 `install.cmd`/`install.ps1` 把整个脚本提权后执行，`Add-AppxPackage` 在管理员账户上下文安装。如果标准用户 UAC 输入的是另一个管理员账号，应用只装到管理员账户，当前用户找不到或点击无反应；脚本却仍打印 `Installed`。现在改为**只对证书信任提权**：
  - 新增内部参数 `-TrustCertificateOnly`：提权子进程只把 `.cer` 写入 `LocalMachine\Root` 与 `LocalMachine\TrustedPeople` 后退出；
  - 原（非提权）进程继续校验签名、安装框架依赖、`Add-AppxPackage` 安装应用，最后按 `-Launch` 启动；`install.cmd` 默认追加 `-Launch`，安装成功后自动打开应用；
  - 已经是管理员运行脚本时行为不变（直接信任证书并安装）。
- **Release 启动无日志**：之前 Release 设置 `DebugLoggingEnabled=false` 且 `CrashLog.WriteEarly` 只在 `#if DEBUG` 生效，启动失败完全静默。现在 Release 也写最小启动日志 `LocalState\zygote-startup.log`（上限 128 KB，启动时不清除；详细 `zygote.log`/`zygote-crash.log` 仍仅 Debug 写入并在 Release 启动时清理）：
  - `App.OnLaunched` 记录 prelaunch/args、frame ready；`OnActivated`/`OnFileActivated`/`EnsureRootFrame` 失败、`OnNavigationFailed`、`OnUnhandledException` 记录异常；
  - `MainPage` 记录 `MainPage loaded`、`NavigationCompleted success/error`、`MainPage init failed`、`NavigateToApp failed`、`ShowError`。
- 本机无法复现“安装了打不开”：松散注册的 Release x64 1.0.0.15 可正常启动；没有管理员权限/真实 Windows 10 Mobile 设备，无法验证提权后签名安装与手机端真实启动。新增日志用于在用户设备上定位。

### 验证

- `npm run uwp:build:debug`、`npm run uwp:build` 编译成功（含新增 C# 启动日志）。
- `install.ps1 -Loose -Launch`：成功注册并启动 Release x64，进程响应正常；`LocalState\zygote-startup.log` 记录：
  `OnLaunched prelaunch=False args=` → `OnLaunched frame ready` → `MainPage loaded; starting shell init` → `NavigationCompleted success`。LocalState 中 13 个 kv 文件保留。
- 重新生成并解压验证最终 zip：`ZygoteMusic_1.0.0.15_Release.zip` **78,904,541 字节**，SHA-256 `d9a063368df283906773b496166825fa5c9a8ed595967c44ef167010d840cd8c`（10 项内部校验全部通过）；`ZygoteMusic_1.0.0.15_Debug_x64.zip` **19,686,185 字节**，SHA-256 `7262720a260026de80c3bb4e1225862f953fae37b141ae2350f650bf1b90b2e6`（3 项全部通过）。两个 zip 内 `install.ps1`/`install.cmd` 与仓库源文件哈希一致。
- 最终包 SHA-256：x64 Release 9,343,629 字节 `510f918c…40b2`；x86 Release 9,176,973 字节 `c5a5b57b…34de`；ARM Release 8,873,732 字节 `7c0434d2…af9c`；appxbundle 27,397,766 字节 `b76e9b3d…506c`；x64 Debug 9,364,536 字节 `0414dc67…0e3a`。
- 回归：`npx tsc --noEmit`、`npm run lint`、根测试 **258/258**、`npm run pack` 通过；Android APK 未变。Gradle/MSBuild/VBCSCompiler/ZygoteUwp 进程均已结束。

---

## 二十、Windows 10 Mobile 1709 布局错乱/逻辑丢失排查修复

### 根因与修复

- **手机被误判为宽屏/平板布局**：`useWideLayout` 只依据窗口宽高；若 Windows 10 Mobile 的 EdgeHTML WebView 上报物理像素视口（如 720×1280），会被判为竖屏平板，显示侧边导航/固定侧栏，底部 Tab 与抽屉逻辑缺失。现在 `useWideLayout` 检测 `__ZYGOTE_UWP__.platform === 'uwp' && isMobile`，手机一律使用紧凑布局；平板/桌面不受影响。
- **WebView 窗口尺寸/DPR 与原生不一致**：旧 `UtilsModule.getWindowSize` 使用 `window.innerWidth * devicePixelRatio`，再除以 RNW `Dimensions.scale`；EdgeHTML 15 上两者可能不一致，导致 `setSpText`/`scaleSizeW/H` 计算的字体与布局比例失真。现在 UWP 主机优先通过桥 `window.getInfo` 读取 `Window.Current.Bounds`（DIPs），按 `devicePixelRatio` 换算成既有“物理像素”契约，再由 `windowSizeTools` 除回 DIPs；UWP Mobile 跳过 `SizeView` 的 DOM onLayout 覆盖和 DOM `resize` 事件，改用原生 `window.resized` 更新尺寸。`windowSizeTools` 在 UWP Mobile 监听 `screen-size-changed` 并除以 `Dimensions.scale`。
- **EdgeHTML 15 flex gap 兜底依赖 `@supports` 门控**：`@supports not (color: color-mix(...))` 在 EdgeHTML 15 上是否稳定无法在本机验证；若门控误判，所有 flex gap 边距缺失，按钮/列表/弹窗间距错乱。现在 `edgehtml-css.mjs` 在保留原 `@supports` 规则的同时，额外输出 `html.zygote-edgehtml ...` 作用域的同一套 gap 规则；`polyfills-legacy.ts` 在 legacy 模式下用真实 flex 行测量做特性检测（不是仅看 `CSS.supports('gap')`，EdgeHTML 因 grid gap 会误报 true），仅当引擎确实忽略 flex gap 时给 `<html>` 加 `zygote-edgehtml`，避免 Chromium 原生 gap 与兜底边距叠加。UWP Mobile 强制 `LEGACY_MODE` 并设置 `__ZYGOTE_LEGACY_MODE__`，RNW 样式表桥 `hasCascadeLayers()` 也强制走 unlayered 分支，避免 `CSSLayerBlockRule` 存在但 `@layer` 不可用时的错乱。

### 验证

- `npm run web:build` 成功；`legacy-browser.mjs` **61/61**（modern/legacy/edgesim parity diffs 0）；`legacy-css.test.mjs` **19/19**（新增 class-scoped fallback 断言）；根测试 **261/261**（新增 `tests/uwp-mobile-layout.test.cjs` 3 项）；Windows web **315/315**；E2E **89/89**；`tsc`/`lint`/`web:typecheck` 通过。
- UWP Debug/Release 重建成功；Release x64 松散注册启动响应正常，`zygote-startup.log` 记录 `OnLaunched`→`frame ready`→`MainPage loaded`→`NavigationCompleted success`。
- 本机找到 Windows 10 Mobile 10.0.15063 模拟器镜像并用 XDE 启动；`WinAppDeployCmd` 成功向模拟器（x86 镜像）安装 `ZygoteMusic_1.0.0.15_x86_Release.appx` 及 `Dependencies/x86` 的 VCLibs/CoreRuntime，`WinAppDeployCmd list` 可见应用与两个框架包。模拟器前端二次启动需要管理员权限配置 Hyper-V 网络（非管理员会话无法完成），因此未能继续用 XDE 自动化点开应用/截图验证 EdgeHTML 15 手机界面；真机/模拟器实际布局仍需在可交互环境验收。
- 最终包（重建后）：`ZygoteMusic_1.0.0.15_Release.zip` **78,902,076 字节**，SHA-256 `c2d2bb28d7b3b80ead7fff37bb567e68cc149bbd20dfa59da493f3e1bfe4206d`；`ZygoteMusic_1.0.0.15_Debug_x64.zip` **19,685,970 字节**，SHA-256 `2b4e80d9c6f3eea09caf93b4038752df01938be832e817cd7fce3bbe4af0d3d3`；两个 zip 内部校验和全部通过。ARM appx 内已确认包含 `html.zygote-edgehtml` gap 规则。最终 ARM Release 8,873,406 字节 `42625b06…231e`，x64 Release 9,343,299 字节 `b2820b6f…6e55`，x86 Release 9,176,642 字节 `99118669…c317`，appxbundle 27,396,774 字节 `f12cfcfd…6ccc`，x64 Debug 9,364,204 字节 `1418bbd9…c093`。
- 回归：`npm run pack` 通过；Android APK 已随本次布局修复重建（universal 79,649,748 字节，SHA-256 `03dd6858…5e36`）。构建进程均已结束。

---

## 二十一、1.0.0.16：Windows 10 Mobile 修复版本发布

- 为了让手机上已安装的 1.0.0.15 能原地升级并保留数据，将版本号从 15 提升到 16：`package.json` `versionCode=16`（`versionName=1.0.0` 不变）、iOS `CURRENT_PROJECT_VERSION=16`（Debug/Release 与测试 target）、UWP `Package.appxmanifest`/`AssemblyInfo.cs` 为 `1.0.0.16`；重新生成 About 元数据。`tests/version-sync.test.cjs` 3 项通过。
- 重新构建 Android Release APK（`zygote-v1.0.0-universal.apk` 79,649,764 字节，SHA-256 `03c248996ab3f0ca53881c5f4e66b532ed341561310abf1216fa55d2b040cd7b`；arm64 28,347,726 字节，SHA-256 `b37c64d2a9f3fc2cc5832feb980d8c8cb45013453c3f3d4a24c962e33d85ef51`）、UWP 1.0.0.16 Debug/Release（x64/x86/ARM + appxbundle + zip）。
- 清理 `windows/package/` 中 1.0.0.15 的 5 个包与 2 个 zip，只保留 1.0.0.16；`windows/ZygoteUwp/AppPackages/` 只保留 1.0.0.16 四个目录；重新生成 `windows/package/SHA256SUMS.txt`（11 行：5 个顶层包 + 6 个依赖）。
- 最终 1.0.0.16 包：x64 Release 9,343,308 字节 `f4f64e61…a799`；x86 Release 9,176,636 字节 `72053999…fd54`；ARM Release 8,873,397 字节 `8e6f79d5…fa90`；appxbundle 27,396,761 字节 `27076ead…8a08`；x64 Debug 9,364,210 字节 `9c6d3c06…53d6`。`ZygoteMusic_1.0.0.16_Release.zip` 78,902,689 字节，SHA-256 `0928912cfca66a401af1f417795d4fd535f808b35b5f459610150f544c05ad4c`；`ZygoteMusic_1.0.0.16_Debug_x64.zip` 19,686,366 字节，SHA-256 `1773b1295987beebd7e9a8f9aea7cc8e32bf528d07197cfd693beb2e2fc15661`。
- 回归：`tsc`/`lint`/`web:typecheck`、根测试 **261/261**、web **315/315**、legacy-browser **61/61**、E2E **89/89**、`npm run pack` 通过；构建进程已清理。Windows 10 Mobile 15063 模拟器已成功安装 x86 包与依赖，但模拟器前端需要管理员权限配置网络，未完成手机界面截图验证。

---

## 二十二、移除 UWP 支持并标记“已弃用”

- 原因：Windows 10 Mobile 的 EdgeHTML 内核版本过低，无法可靠运行；UWP/Windows Web 移植不再维护。
- 移除内容：整个 `windows/` 目录（`ZygoteUwp` UWP 工程、`scripts/uwp` 构建/安装脚本、`web` 资源包与 EdgeHTML 兼容层、`package` 安装包/证书/zip 产物）；根测试中依赖 `windows/web` shim 的 `local-media-tags.test.cjs`、`local-media.test.cjs`、`media-cache.test.cjs` 及 UWP 专用 `uwp-mobile-layout.test.cjs`；`package.json` 中 `web:*`、`uwp:*` 脚本及仅 Windows/Web 使用的依赖；`global.css` 对 `windows/web` 的 `@source`、`tsconfig.json`/`.eslintrc.cjs`/`.gitignore` 中的 UWP 条目；并回退共享代码里仅为 UWP Mobile 添加的窗口尺寸/紧凑布局特殊分支。
- 保留：Android/iOS 共享业务代码与构建；`tests/version-sync.test.cjs` 改为校验 package.json、Android、iOS 与 About 元数据一致（不再检查 UWP）；共享代码中较早的 UWP 兼容分支暂留但不参与构建/支持，后续可按需清理。
- 标记：根 `README.md` 顶部和 Windows 章节、本审计文档顶部明确标注“Windows（UWP）支持已弃用并移除（Deprecated）”；当前仅支持 Android 与 iOS。
- 验证：`npm install --package-lock-only` 更新锁文件；`npx tsc --noEmit`、`npm run lint`、`node --test tests` 全部通过（根测试 **228/228**；删除 Windows/UWP 专用用例后数量减少）；`npm run pack` Android Release 构建成功，APK：`zygote-v1.0.0-universal.apk` 79,638,868 字节，SHA-256 `016b37ff1c90f183d9b08b8a485219fbca2d581351f3bebdcee53282aa4ec705`；`zygote-v1.0.0-arm64-v8a.apk` 28,336,830 字节，SHA-256 `258280f04a1e1abab1413408f295ab772398b4840f884b53b473f11008b2b608`。构建进程已清理。
