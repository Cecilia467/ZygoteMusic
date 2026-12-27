# Zygote Music 自查审计（2026-12-27，基线 1.0.0.5 / `a7fac8cc`）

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
