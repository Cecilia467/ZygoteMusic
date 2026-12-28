# 第二轮 Bug 审计与修复报告

审计基线：`7b3f8781`；本轮同时包含 B 站接口默认隐藏、Material 底栏指示器、分屏键盘缩放修复。

八个并行审计组共提交 **298 条原始候选**。去重、核实并扣除 1 条撤回（SD2-06）后：

- **240 项独立修复**：其中 **231 项完整修复**、**9 项部分修复/降级**
- 另有若干低优先级/待真机确认项未修，列在文末
- 用户要求的 B 站实验开关、Material 底栏圆角、分屏键盘缩放不计入上述 240 项

## 一、用户要求的三项修复

### 1. B 站接口默认隐藏

- 新增设置 `bili.enable`，默认 `false`。
- 设置 → 音乐源 新增“哔哩哔哩接口（实验性）”开关；关闭时不显示 B 站 Cookie 设置。
- 关闭时搜索来源、搜索类型切换、热搜和 B 站提示词入口均不显示/不请求；若已保存的搜索源是 B 站，会自动回退到第一个可见来源。
- 开启后无需重启即可在搜索来源中选择 B 站，并显示 B 站 CC 字幕 Cookie 设置。
- 已保存的 B 站歌曲不会被删除；关闭开关只隐藏入口，不影响已有歌曲播放。

涉及文件：`src/config/defaultSetting.ts`、`src/types/app_setting.d.ts`、`src/screens/Home/Views/Setting/settings/Source/index.tsx`、`src/screens/Home/Views/Search/index.tsx`、`src/core/hotSearch.ts`、三套语言文件、`tests/bili-toggle.test.cjs`。

### 2. Material 主题底栏指示器变方

根因：四个 tab 的指示器 View 始终挂载，只在透明与实色之间切换 `backgroundColor`；Android 上同一 View 从透明切到实色并携带大 `borderRadius`（MD3/MD3E 为 9999）时会丢失圆角，新选中的 tab 显示为方角。

修复：`BottomNav` 改为仅在选中且需要指示器时挂载独立背景 View；不再复用透明背景 View。模拟器验证 MD3 下 Home → Charts 切换后指示器顶部圆角宽度与 Home 一致（由 168px 宽收窄到 86px），不再变方。

涉及文件：`src/screens/Home/BottomNav.tsx`、`tests/bili-toggle.test.cjs`。

### 3. 分屏/小窗打开键盘时缩放异常

根因：上一轮在键盘可见时直接使用整块屏幕高度，导致分屏/小窗也按全屏高度放大。

修复：记录 IME 高度与键盘隐藏时的窗口高度；键盘弹出时优先按“当前窗口高度 + IME 高度”还原窗口自身高度，仅在全宽窗口且缺少 IME 高度时回退到显示高度。新增分屏+键盘回归测试。

涉及文件：`src/utils/pixelRatio.ts`、`tests/font-scaling.test.cjs`。

## 二、验证

- `npx tsc --noEmit`：通过
- `npm run lint -- --quiet`：0 error
- `node --test tests`：**532/532 通过**
- `npm run pack`：BUILD SUCCESSFUL（最终构建记录见交付说明）
- 模拟器验证：B 站默认隐藏、设置开关切换后 Cookie 设置显隐、搜索来源回退/出现、MD3 底栏指示器切页后仍为圆角

## 三、各审计组修复清单

> 编号沿用各组审计编号。部分编号在两组中指向同一问题，已去重（例如 `CU2-13` 与 `SD2-25`、`TB2-04` 与 `PL2-44`、`INIT2-11` 与 `PL2-06`）。

### Native / Android 原生（NAT2）：35 项

已修复：`NAT2-01、03–26、28–34、36–38`。

- 非 Android 平台 `UtilsModule`/`CacheModule` 缺失不再启动崩溃；缓存模块安全降级。
- 歌词窗口：`release()` 无条件停止时间轴与蓝牙歌词、窗口操作切回歌词线程、`setSingleLine` 失败回滚、`destroyView` 用 try/finally 清理、`invalidate` 通过销毁前监听等待线程释放、事件发送检查活跃 React 实例。
- 用户源：顶层先 init 再抛异常不再被当成功；`JsHandler` 活跃检查与旧线程消息丢弃；`loadScript` 先建 handler 再发布字段；失败路径销毁 QuickJS；超时/hex/错误归一化/二进制识别修复。
- 播放器/歌词原生：倍速切换不跳时间轴、拒绝非法倍速、时间解析与 offset 用 long、空行后同时间戳正文写入主文本、单行歌词延迟滚动与移除每帧日志。
- 其他：安装 APK 失败 reject、桌面歌词 setter 统一 try/catch、ColorModule 重定向/本地路径/并发取色/B 站 Referer、Locale.ROOT、Settings Intent `<queries>`、universal APK versionCode、AES key/IV 校验、缓存统计与 RSA 生成移出原生队列、debug bundle 依赖输入、`package-lock.json`。

未修：`NAT2-27`（未播放色在原生只有单层文本渲染，语义未定义）、`NAT2-35`（`tempLogs` 无上限，日志初始化失败场景，低优先级）。

### 核心工具 / 配置 / 备份 / 存储（CU2）：43 项

已修复：`CU2-01、03–41`（`CU2-02` 由 root 修复），以及 `INIT2-09/24、30、32`。

- 存储：按 key 串行化写入，修复并发旧分片清理删除新分片；分片循环不再多写空分片。
- 备份：单列表/旧列表/分片导入统一校验 id/name/list 与本地歌曲 `meta.filePath`；数字 id 归一化；覆盖导入保留同步元数据；自定义源元数据回退脚本头；在线歌曲校验 `songId/qualitys`；`xm` 不再被当有效内置源；重复自定义源 id 拒绝；导入失败如实抛错/串行化。
- 迁移/设置：`2.0.0-dev/alpha` 不再误按 v1 覆盖新键；audio-offload 迁移覆盖 2.0.x；用户列表排序缺失 sort 不再倒序；播放进度非法 maxTime 归零；搜索设置非法 type/source 回退默认；本地旧 `local_<path>` id 归一化。
- 工具/事件/退出：`dateFormat`/`formatPlayCount`/`formatPlayTime` 边界；`toNewMusicInfo` 空 filePath 回退；编辑歌词 marker 不再被 `_edited` 后缀误伤；`handleReadFile` 支持 BOM 与 content URI/扩展名提示；`throttle/flush` 等待保存 Promise；`Event.off` 删除全部注册、`emit` 调用时快照；`windowSizeTools` 监听快照与失败降级；`getFontSize` 失败回退；`cancelHttp` 取消不再报“超时”；`usePageVisible` 初始上报；`useWindowSize`/`useDeviceOrientation` 挂载同步。
- 缓存/日志/不喜欢：MetaCache/ResourceCache 失败 catch 与可重试；日志按时间戳倒序；不喜欢保存失败回滚并 toast；退出 flush 可等待。

部分修复：`CU2-37`（4 位毫秒分数不再拆成额外秒标签；`[mm:ss:xx]` 与 `[hh:mm:ss]` 歧义保留原行为）、`CU2-38`（allData/`exportAllList` 已统一路径拼接，我的列表 `exportList` 未改）。

未修：`CU2-40`（iOS 上 `ToastAndroid` 为 no-op，缺跨平台 toast 组件）。

### 音源 SDK（MS2）：25 项

已修复：`MS2-01–11、17、19–21、23–26、29、31–34、36`。

- QQ：QRC 解密改用 `pako.Z_SYNC_FLUSH`，新版 QRC 歌词恢复可用。
- 酷狗：KRC `inflate` 后正确转 UTF-8；搜索 `_interval` 统一毫秒；缺失字段/非 JSON 200/非法时长保护；歌单 `song_count` 兼容。
- 酷我：榜单坏包先校验状态与字符串再重试；缺 `N_MINFO` 只跳过该条不再整页失败；评论回复图片 decode。
- 咪咕：路径式歌单链接解析；推荐分页终止；旧 copyrightId→songId 映射；V5 封面补全域名；MRC/trc/详情失败回退 LRC；联想接口异常降级不重试；`hh:mm:ss` 解析不再依赖 `RegExp.$1`；单曲搜索真正重试；评论缺游标懒加载；非 ISO 时间手写解析。
- 网易：`###token` Cookie 不再持久化到模块状态；单段 `/playlist/<id>` 支持。
- 兜底/歌词：`findMusic` 未知时长放行；QQ 兜底按音质请求并返回实际类型。

部分修复/降级：`MS2-04`（咪咕推荐页按单页结束，标签页仍用 99999 兜底）、`MS2-06`（依赖搜索按 copyrightId 命中）、`MS2-11`（联想接口不可用，仅安全降级）、`MS2-25`（推荐项无歌数字段）、`MS2-34`（fallbackUrl 已修，online 缓存键未全部调整）。

未修：`MS2-22`（自定义源歌词 null 缓存键）、`MS2-27`（B 站 m3u8 解析失败仍可能被当 mp4）、`MS2-35`（内置请求 body 阶段超时 race）。

### 搜索 / 下载 / 列表 / 榜单（SD2）：38 项

已修复：`SD2-01–05、07–29、31、32`（30 项）；另修复 UI2 中的 `UI2-02、07、08、09、20、21、23、37`（8 项）。

- 搜索：缓存命中作废在途请求，防止串词混页；刷新失败重试走刷新；搜索提示可见性/切源竞态/热搜切源清空；Mylist 搜索背景关闭与列表更新重搜校验；`numColumns` 随列数加 key 防止 FlatList invariant；下拉刷新失败后错误重试不再错走加载更多。
- 下载：暂停后立即恢复的旧 job 不再删除新成品；覆盖模式复制失败保留旧成品；URL 扩展名变化后重新去重；侧车歌词按格式只写一次；并发槽位暂停即释放；mkdir 失败不缓存回退路径。
- 列表/歌单/榜单：刷新失败不再清空 id/source；缓存命中恢复 status；歌单详情刷新更新头部并用本页 id/source；收藏/同步/播放全部统一 catch+toast；榜单头部不再错名、播放/收藏不篡改绑定 id；重复歌曲按歌名+歌手分组；删除先持久化；单曲列表全选状态；点击按 id 实时定位；列表内搜索竞态；换源弹窗同曲禁用；本地元数据编辑同步所有列表。

撤回：`SD2-06`（复核后 `OnlineList.setList` 为替换语义，原报告误判）。

未修：`SD2-30`（下载页播放队列仍含未完成任务，需播放器队列过滤）。

### 播放器 / 歌词（PL2）：41 项

已修复：`PL2-01–33、35、37、40、41、44、45`（39 项），另 `UI2-04、UI2-22`。

- 队列/切歌：单曲循环遇到不喜欢当前歌不再卡住；暂停删除当前歌无下一首时停止/清空；删除当前+前序多首不再跳过后继；随机预加载缓存失效校验；随机历史预加载不再提前清空；自动清理删除当前歌列表时正确停止；列表变更锚点重算。
- 恢复/加载：初始化失败清 `restorePlayInfo`；恢复读取失败不阻断启动；暂停删除推进后补加载歌词/封面；加载中暂停/继续的代次处理；100s 加载超时按请求归属清理。
- 歌词：暂停时桌面歌词重新定位；蓝牙歌词关闭后迟到行事件不再覆盖标题；空选择不再清空通知标题；`getPosition` 失败回退进度；歌词解析器失败兜底；`isS2t` 切换即时重载；逐个 hook try/catch；`Lyric` 构造失败可重试；首次 100ms 定位定时器清理；`PlayLine` 布局对象复制触发重渲染；空歌词清空旧歌词行。
- 通知/设置/其他：暂停切歌不发布旧时长；播完退出等待期间播放错误直接退出；临时播放锚点保存进度；预加载节流写回；关闭蓝牙完整歌词清空 LYRICS；通知封面设置即时刷新；桌面歌词/锁定失败 catch；封面加载失败不清 `pic`；通知不复用失败封面；`timeoutExit` 立即通知 hooks；`useDrag` 零宽度/NaN 保护；`useProgress` 回前台同步；`useBufferProgress` Playing 也采样；`Artwork` 漏 appear 兜底。

未修：`PL2-34`（拖动中断持久化）、`PL2-36`（竖屏封面页常亮，产品预期未定）、`PL2-38`（随机历史重复歌曲位置语义）、`PL2-39`（试听列表重复 id 队列唯一键）、`PL2-42`（gettingUrlId 闸门丢弃真实暂停，待真机）、`PL2-43`（loadstart 看门狗，待真机）。

### 启动 / 初始化 / 导航 / Deeplink（INIT2）：22 项

已修复：`INIT2-02、03、05、06、08、13、14、15、16、17、18、19、22、25、26、27、29、31、33、34、35、36`。

- 用户源：init 失败/无可用 source 回退内置源并先结算 pending；快速切源序号防旧脚本覆盖；迟到失败事件忽略；删除源成功后才切源。
- 启动：`init()` 逐步容错与并发共享 Promise；设置/列表/不喜欢读取失败降级；设备语言探测失败回退；本地歌曲无扩展名/首次匹配失败继续文件名回退。
- 导航：只把真实页面记为 foreground，overlay 用 motion overlay 暂停并在关闭后恢复；push/pop 防重入与 catch；overlay dismiss 失败仍继续 deeplink 初始化。
- Deeplink/文件：query 值内 `?` 保留；scheme 大小写不敏感；列表路径只解码一次；`searchPlay` 按最后 `-` 拆分；文件打开扩展名补齐；`file.name` 为 null 不崩；`initDeeplink` 失败可重试。
- 其他：`useKeyboard` 挂载读取初始可见状态；系统文件选择唯一临时目录并清理；`useSystemPicker` 目录残留。

未修：`INIT2-01`（`apiList` 从未填充，内置源 `getMusicUrl` 恒抛，依赖 fallback；咪咕无 fallback，见文末说明）。

### 主题 / 动态色 / B 站（TB2）：19 项

已修复：`TB2-01、02、04、05、06、07、08、09、11、12、15、17、23、24、25、31、32、33、34`。

- 动态色：失败不写 `lastKey` 并按 4/8/12s 退避重试；保留 `lastSeed`，空 pic/失败不再清主题色；协议相对 `//` 统一补 `https:`；图片加载对 B 站域名带 UA+Referer；Web 动态背景 `crossOrigin` + 失败回退 CSS blur。
- B 站：空 bvid 回退 songmid；buvid 获取 3s 总预算；确定性错误不重试、搜索补全 6s 总预算；无 CC 返回空歌词不报错；Cookie 识别裸 SESSDATA 含 `=`；热搜 412 重试；时长 ≥1h 格式；albumName 截断；m3u8 query/相对路径解析；allPage 按请求 size 计算；view 失败保留 aid/cid；主 CDN 探测失败切 backup。

部分修复：`TB2-05`（JS 入口已升级 `//`，原生直接传 `//` 仍依赖 native 侧）、`TB2-12`（列表/播放栏/详情/动态背景已带 Referer，RNTP 通知栏 artwork 仍走默认头）。

未修/未纳入：`TB2-03`（原生灰阶封面仍返回 null；JS 已保留 lastSeed）、`TB2-13`（Home 页面卸载保留状态，改动风险高）、`TB2-14`（B 站 deeplink 源识别）、`TB2-18`（核心搜索状态层未统一门控）、`TB2-19`（关闭开关后 Cookie 不可见）、`TB2-22`（B 站预加载 HEAD 头）、`TB2-28`（底栏选中文字色）、`TB2-29`（原生页面背景快照）。

### UI / 主题 / 组件（UI2）：17 项

已修复：`UI2-05、10、14、16、18、19、24、25、27、31、32、33、34`（13 项）及 `TB2-10/27、TB2-21、TB2-26`（4 项）。

- 评论：切歌先清零旧计数；取消请求不再永久 loading。
- 元数据编辑：文件名占位与 `parsePath` 空值/无扩展名处理。
- 封面：失败后按 60s 定时重试。
- 排序弹窗：每次打开 reset。
- 抽屉：切到宽屏 pinned 时重置展开状态。
- 桌面歌词权限弹窗：`keyHide=false` 防返回键绕过。
- 菜单：选中项可点击并关闭；菜单项高度固定为 `s-menu-item`。
- 宽屏/动画/设置：`useWideLayout` 遇 IME 重排定时器；`usePlayerMotion` 冷启动不误关；在线导入非法 URL 提示；安全区/桌面歌词滑块无障碍标签；SideNav 使用导航令牌与圆角；非 Android 禁用动态取色并说明；主题预览跟随动态种子。

其余 UI2 条目已由 search2/player2/theme-bili/core2/init2 合并修复（见各组）。

## 四、未修/受限与说明

- `INIT2-01`：内置源 `apiList` 未填充是既有架构问题；kw/wy/tx/kg 依靠公共 fallback 可播放，咪咕无 fallback，本次未编造咪咕私有接口。
- `SD2-30`：下载页播放队列过滤需改播放器 `getList('download')`，超出搜索/下载组范围。
- 标注“待真机/待验证”的少数 P3（如 RNN overlay 时序、原生日期解析、真实 ROM 设置页可见性）只做了代码级修复/降级，未做全设备矩阵验证。
- 本轮原生 Java 改动通过 `javac` 静态编译与 Gradle Release 构建验证；未做 iOS 真机验证。
