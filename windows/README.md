# Zygote Music · Windows / UWP 移植

将 Zygote Music 的 React Native 界面与业务逻辑移植为 **UWP 应用**，目标系统：

- **Windows 10 Mobile 1703（10.0.15063）及之后的手机版 Windows**（ARM 包）
- **Windows 10 1703 及之后的桌面 Windows 10 / 11**（x64 / x86 包；桌面 UWP 的 WebView 同样是 EdgeHTML）

桌面与手机共用同一个 UWP 工程、同一份 Web 资源包和同一个 JS 桥接层。

> 这是一次**真实可运行**的移植：Home、榜单、歌单、我的、设置、搜索、自定义源导入/初始化、播放控制、歌词、歌单/设置持久化等都由原 `src/` 的同一套代码驱动，样式仍由 Uniwind/Tailwind + 主题变量生成。Windows 平台无法直接复用的 Android 原生能力（播放器、文件、存储、QuickJS、导航等）在 `windows/web/` 中以兼容层实现；C#/XAML 壳负责 WebView 宿主与原生桥接。**没有**把 Android 的 APK 或 Android 运行时打包进来。

---

## 1. 目录结构

```
windows/
├─ web/                         # 与平台无关的 Web 资源包（Vite + react-native-web + uniwind）
│  ├─ index.html / main.tsx     # Web 入口；经典 IIFE 脚本，无 ES module 依赖
│  ├─ vite.config.ts            # 别名、经典脚本、RNW 样式层修复、EdgeHTML CSS 管线
│  ├─ polyfills.ts              # 基础 polyfill（ShadowRoot、TextEncoder、AbortController…）
│  ├─ legacy/                   # EdgeHTML 15/18 兼容：CSS 扁平化/降级、运行时 polyfill
│  ├─ bridge/                   # JS ↔ UWP 桥：传输、协议、类型化 facade、fetch 代理
│  ├─ runtime/user-api/         # LX 自定义音源运行时（替代 Android QuickJS）
│  ├─ shims/                    # 被 Vite 别名替换的原生/第三方模块
│  │  ├─ navigation/            # 浏览器版 react-native-navigation（栈/弹窗/覆盖层/返回）
│  │  ├─ player/                # 基于 HTMLAudioElement 的 TrackPlayer 引擎
│  │  ├─ native/                # 存储、文件、元数据、加密、剪贴板、UWP 模块、兼容 shim
│  │  ├─ ui/                    # SVG、Slider、PagerView、Image 等 RNW 组件
│  │  └─ rn-extras.ts           # ToastAndroid 等 RNW 未导出的符号
│  └─ tests/                    # 单元/集成/E2E 测试（Node + Playwright）
├─ ZygoteUwp/                   # C#/XAML UWP 工程
│  ├─ App.xaml(.cs)             # 应用入口
│  ├─ MainPage.xaml(.cs)        # WebView 宿主、宿主脚本注入、outbox 轮询、诊断
│  ├─ Bridge/                   # 原生桥：分发、文件、HTTP/下载、存储、迷你 JSON
│  ├─ host/zygote-uwp-host.js   # 注入到页面头部的宿主标记/兼容脚本
│  ├─ Assets/                   # 磁贴、启动图、应用图标；Assets/www 由构建脚本暂存
│  └─ Package.appxmanifest      # 身份、15063 最低版本、能力声明
├─ scripts/uwp/                 # build.ps1（暂存资源+MSBuild+签名+打包）、run.ps1（开发运行）
└─ package/                     # 构建产物（.appx/.appxbundle、截图；已 gitignore）
```

原有 `src/`（Android）仍是业务与 UI 的唯一来源；本移植只对 3 个文件做了平台兼容性修复（见 §7），并新增了 Windows 依赖/脚本。

---

## 2. 为什么是「WebView + JS 桥」而不是 React Native Windows 原生控件

- React Native Windows 只支持桌面 Windows，**不支持 Windows 10 Mobile / 15063**；且当前 RNW 版本与项目的 RN 0.88.2 不匹配。
- 现有界面/样式（Uniwind `className`、`Animated`、`react-native-svg`、`Modal`、`PagerView` 等）在 `react-native-web` 下可以高度复用，Windows 10 Mobile 1703 的 EdgeHTML 15 与桌面 UWP 的 EdgeHTML 18 都能运行同一份经典脚本。
- 代价是原生能力需要自己实现。项目已经有一套完整的 Android 原生模块（Utils、Cache、Crypto、Lyric、UserApi、文件、播放器），因此这里为它们逐个提供 Web/UWP 实现，而不是重写页面。

更详细的设计取舍见 [WINDOWS-DESKTOP-PORT.local.md](../WINDOWS-DESKTOP-PORT.local.md)（本地评估笔记，未入库）。

---

## 3. 构建与运行

### 前置条件

- Node.js ≥ 22.11、npm ≥ 10
- Windows 10/11 x64 开发机
- Visual Studio 2017（含 C# UWP 工作负载）或等效 MSBuild；Windows SDK **10.0.15063.0**（XAML 编译器与 UWP 参考）+ 10.0.19041.0（构建工具）
- 本机 Edge（`msedge.exe`，用于 `web:e2e` / 浏览器测试）
- 打包签名会在 `windows/scripts/uwp/.signing/` 生成本地自签名证书；构建本身不需要管理员权限，但**在任意电脑上安装已签名包**需要管理员权限把证书加入“本地计算机”的受信任存储（见下文“安装 / 运行”）
- 本机未安装 .NET Native 工具链，因此 Release 也以 IL 方式构建（`UseDotNetNativeToolchain=false`）；如需上架商店，请安装对应工具链后打开

### 安装依赖

```bash
npm install --ignore-scripts   # 或正常 npm install（postinstall 会执行 Android 依赖补丁）
```

Windows 相关依赖已写入 `package.json`：`vite`、`react-native-web`、`react-dom`、`vite-plugin-rnw`、`@tailwindcss/vite`、`playwright-core`、`esbuild`、`big-integer`、`crypto-js` 等。

### 构建 Web 资源包

```bash
npm run web:build       # 输出 windows/web/dist：index.html、assets/app.js（单文件经典 IIFE）、assets/style.css
npm run web:dev         # 本地开发服务器 http://127.0.0.1:5199
npm run web:typecheck   # tsc -p windows/web/tsconfig.json --noEmit
npm run web:test        # node --test windows/web/tests（218 项）
npm run web:e2e         # Playwright 端到端（真实 Edge + 测试音源）
```

> `vite.config.ts` 使用仓库根目录作为 Tailwind/Uniwind 的 CSS 扫描基准，请从**仓库根目录**执行 `web:build`（npm 脚本已保证）。

### 构建 UWP

```bash
npm run uwp:build:debug                  # x64 Debug（快速验证）
npm run uwp:build                        # Release，x64 + x86 + ARM，签名并尝试生成 appxbundle
powershell -ExecutionPolicy Bypass -File windows/scripts/uwp/build.ps1 -Configuration Debug -Architectures x64
```

`build.ps1` 会：

1. 把 `windows/web/dist` 暂存到 `windows/ZygoteUwp/Assets/www`（缺失时可用 `-UsePlaceholder` 使用桥接自检页）；
2. 注入 `zygote-uwp-host.js`（宿主标记 + 兼容脚本）；
3. 调用 VS2017 MSBuild 编译（`TargetPlatformVersion=10.0.15063.0`，`TargetPlatformMinVersion=10.0.15063.0`）；
4. 用本地自签名证书签名并打包到 `windows/package/`；三架构齐全时生成 `.appxbundle`；
5. 把 MSBuild 解析出的框架依赖复制到 `windows/package/Dependencies/<arch>/`（`Microsoft.VCLibs.140.00` 与 `Microsoft.NET.CoreRuntime.1.1`；Debug 为 `Microsoft.VCLibs.140.00.Debug`）；
6. 把 `install.ps1`、`install.cmd` 与公钥证书 `ZygoteUwp_TemporaryKey.cer` 复制到 `windows/package/`，让产物目录可直接拷到别的电脑安装；
7. 自动把本次构建的安装包、证书、`Dependencies/`、安装脚本、README、`BUILD-INFO.txt` 与本次校验和打成分发 zip：`ZygoteMusic_<version>_Release.zip`（全架构 Release）或 `ZygoteMusic_<version>_Debug_x64.zip`（Debug x64）。自定义架构子集时 zip 名会带 `_x64-x86` 之类的后缀。

### 安装 / 运行

- **开发（免安装证书信任）**：开启 Windows 开发者模式后：

  ```bash
  npm run uwp:run
  # 或：powershell -ExecutionPolicy Bypass -File windows/scripts/uwp/run.ps1
  ```

  该脚本用 `Add-AppxPackage -Register` 注册 `bin\<arch>\<config>\AppxManifest.xml` 的松散布局，通过 `shell:AppsFolder` 启动。Release 不写详细诊断日志（`zygote.log` 等由 Debug 构建写入：`shell:`、`bridge:` RPC 与页面探针，`run.ps1` 仅在存在该文件时打印其尾部），但 Release 会写最小启动/致命错误日志 `LocalState\zygote-startup.log`（`OnLaunched`、`MainPage loaded`、导航完成、未处理异常/启动失败）。Release 启动时会清理旧版/Debug 留下的 `zygote.log`、`zygote.prev.log`、`zygote-crash.log`，不会删除 `zygote-startup.log`。

- **安装签名包（桌面 Windows 推荐）**：`windows/package/` 同时提供 `install.cmd`、`install.ps1`、`ZygoteUwp_TemporaryKey.cer`。双击 `install.cmd`，在 UAC 提示中选“是”。`install.cmd`/`install.ps1` 依赖桌面 PowerShell、UAC 和 `LocalMachine` 证书存储，**不适用于 Windows 10 Mobile**（手机步骤见下方“Windows 10 Mobile”）。脚本会：
  1. **只对证书信任步骤提权**：把 `.cer` 加入本机 `LocalMachine\Root`（受信任的根证书颁发机构）与 `LocalMachine\TrustedPeople`（受信任的人）；随后回到运行 `install.cmd` 的当前用户上下文继续安装（避免 UAC 使用另一个管理员账号时把应用只装到管理员账户）；
  2. 校验 `.cer` 指纹与包签名一致、且包签名已受信任；
  3. 自动安装 `Dependencies\<arch>\` 中缺失的微软框架依赖（已安装更高版本则跳过）；
  4. 默认安装最新的 `*_Release.appxbundle`（找不到时用 `*_x64_Release.appx`；也可用 `-Package` 指定）；
  5. 同版本会先以 `-PreserveApplicationData` 替换，旧版本则原地升级并保留用户数据；
  6. 安装完成后自动启动应用（`install.cmd` 会传 `-Launch`）。

  也可手动以管理员身份执行：

  ```powershell
  Import-Certificate -FilePath .\ZygoteUwp_TemporaryKey.cer -CertStoreLocation Cert:\LocalMachine\Root
  Import-Certificate -FilePath .\ZygoteUwp_TemporaryKey.cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople
  $deps = (Get-ChildItem .\Dependencies\x64\*.appx).FullName
  Add-AppxPackage -Path .\ZygoteMusic_1.0.0.16_Release.appxbundle -DependencyPath $deps
  ```

  或双击 `.cer` → 安装证书 → 选择“本地计算机” → 将所有的证书都放入下列存储 → “受信任的根证书颁发机构” → 完成；为稳妥起见可在“受信任的人”中再导入一次。

- **提示 `0x800B010A` / `0x800B0109`（无法验证发布者证书 / 根证书不受信任）**：原因是自签名证书的根不在本机“本地计算机”的受信任存储中。开发机的构建脚本只把证书放进了 `CurrentUser\TrustedPeople`，它只够本机构建/松散注册使用，不足以让 AppX 部署服务信任签名（实测只导入当前用户存储仍报 `0x800B0109`）。按上一条用管理员权限把随包 `.cer` 导入 `LocalMachine\Root` 与 `LocalMachine\TrustedPeople`，或直接运行 `install.cmd` 即可。没有管理员权限时，使用下面的开发者模式松散注册。

- **提示“应用安装程序无法安装包相关项” / `0x80073CF3`**：目标电脑缺少包清单声明的框架依赖 `Microsoft.VCLibs.140.00`（Debug 为 `Microsoft.VCLibs.140.00.Debug`）和 `Microsoft.NET.CoreRuntime.1.1`。现在构建会把 MSBuild 解析出的依赖放进 `windows/package/Dependencies/<arch>/` 并随 zip 分发；`install.cmd`/`install.ps1` 会先自动安装对应架构的依赖，再安装应用。直接双击 `.appxbundle` 仍可能因为不加载依赖而报此错，请改用 `install.cmd`，或手动先安装 `Dependencies\<arch>\*.appx`。

- **安装了但打不开/没有反应**：
  - 先确认使用的是 **Release zip**；Debug zip 只有 x64，用于诊断，手机必须用 Release zip 的 ARM 包。
  - 重新运行新的 `install.cmd`：它现在只对证书信任提权，应用与框架安装都在当前用户下完成，安装后自动启动。旧版 `install.cmd` 整个流程都在提权进程中执行；若 UAC 用了另一个管理员账号，应用会被装到管理员账户，当前用户点击自然没有反应。
  - 若仍无反应，查看任务管理器里是否有 `ZygoteUwp` 进程，并检查 `%LOCALAPPDATA%\Packages\ZygoteMusic.UWP_mqjpkjh1qkpxa\LocalState\zygote-startup.log`（Release 新写的最小启动日志，记录激活/导航/异常）；Windows 10 Mobile 可在 Device Portal/文件访问中取同一路径。再查看“事件查看器 → Windows 日志 → 应用程序”中 `Application Error` / `AppModel` 对 `ZygoteUwp` 的记录。

- **开发者模式松散注册（不需要证书信任和管理员权限）**：先在“设置 → 更新和安全 → 开发者选项”开启“开发人员模式”，并已构建 `windows/ZygoteUwp/bin/x64/Release/AppxManifest.xml`（或 Debug）：

  ```powershell
  powershell -ExecutionPolicy Bypass -File windows\scripts\uwp\install.ps1 -Loose
  # 也可指定：-LooseManifest windows\ZygoteUwp\bin\x64\Release\AppxManifest.xml
  ```

  或直接运行 `npm run uwp:run`。

- **Windows 10 Mobile（1703 / build 15063 及以上）**：手机端没有桌面 UAC/`LocalMachine` 证书存储，不能运行 `install.cmd`；请在手机上手动安装证书和 ARM 包：

  1. 检查系统版本：“设置 → 系统 → 关于 → 更多信息”，OS 内部版本必须不低于 `10.0.15063.0`（1703；后续 15254 也可以）。低于 15063 无法安装当前清单（MinVersion 15063）的包，需要先升级手机或另行降级目标版本重建。
  2. 开启开发者模式：“设置 → 更新和安全 → 开发人员选项 → 开发人员模式”。
  3. 把 `ZygoteMusic_1.0.0.16_ARM_Release.appx`、`ZygoteUwp_TemporaryKey.cer` 以及 `Dependencies/ARM/` 下的 `Microsoft.VCLibs.ARM.14.00.appx`、`Microsoft.NET.CoreRuntime.1.1.appx` 拷到手机（USB/MTP 传到“下载”或 SD 卡，或用 OneDrive/邮件）。手机是 32 位 ARM，**不要装 x64/x86 包**；也可以试 `ZygoteMusic_1.0.0.16_Release.appxbundle`，它会自动选择 ARM 包。
  4. 在手机“文件资源管理器”里点开 `ZygoteUwp_TemporaryKey.cer`，查看证书详情（颁发者 `Zygote Music Dev`，指纹 `515C0CC2F68E5517FAA1E295D3C5D76E1DD82F67`，有效期 2026-12-26 至 2031-12-26），点“安装证书/安装”。若文件管理器没有安装按钮，改用邮件附件或 OneDrive 打开 `.cer`，不要用浏览器预览。
  5. 如果手机提示缺少框架，先依次点开 `Dependencies/ARM/` 下的 `Microsoft.VCLibs.ARM.14.00.appx`、`Microsoft.NET.CoreRuntime.1.1.appx` 安装（微软签名，无需导入证书；若提示已安装则跳过）。
  6. 再点开 `ZygoteMusic_1.0.0.16_ARM_Release.appx` →“安装”。同发布者/同家族的旧版本会原地升级并保留数据；如果旧包来自不同发布者，需要先卸载旧包（会丢失旧包数据）。若 `.appx` 无法安装，可改试 `.appxbundle`。

  若仍报 `0x800B010A`/`0x800B0109`：确认导入的是随包这份证书、设备日期时间已设为自动；如之前装错过证书，先在证书管理中删除旧证书再重装。文件点开没有安装入口时，也可在手机开启“设备门户/Device Portal”，从电脑浏览器进入手机的 Device Portal 部署 ARM 包（证书仍需先在手机上信任）。目前没有 Windows 10 Mobile 真机，本机只验证了 ARM 包可编译、签名有效和清单 MinVersion；手机端实际安装/启动/播放尚未真机验收。若使用应用商店/企业分发，请替换为正式证书并更新清单身份。

---

## 4. 运行时架构

```
┌──────────────────────────── UWP App (ZygoteUwp.exe) ────────────────────────────┐
│  MainPage.xaml: WebView (EdgeHTML)                                               │
│    └─ ms-appx-web://zygotemusic.uwp/Assets/www/index.html                       │
│         ├─ zygote-uwp-host.js   （宿主标记/兼容）                                │
│         ├─ assets/style.css     （经 legacyEdgeHtmlCss 处理的样式）              │
│         └─ assets/app.js        （经典 IIFE，全部 JS）                           │
│                                                                                  │
│  JS  ── 出站队列/notify ──▶  C# BridgeHost（storage/files/http/download/...）    │
│  JS  ◀── __ZYGOTE_UWP_DISPATCH__（分块重组 >480KB）──  C# BridgeHost             │
└──────────────────────────────────────────────────────────────────────────────────┘
```

### 4.1 传输

- **JS → 原生**：优先 `window.external.notify(JSON)`；实测桌面 EdgeHTML WebView 中 `window.external.notify` 在延迟脚本阶段不可用（只在解析早期暴露）。桥自动降级为 **outbox 轮询**：消息进入 `window.__ZYGOTE_UWP_OUTBOX__`，C# 每 30ms 调 `window.__ZYGOTE_DRAIN_OUTBOX__()` 取一条（一次一条，避免 `InvokeScriptAsync` 大小限制），逐条交给 `BridgeHost.HandleNotifyAsync`。`window.external.notify` 可用时直接发送，outbox 为空。
- **原生 → JS**：`window.__ZYGOTE_UWP_DISPATCH__(json)`；大于 480KB 的消息由 C# 拆成 `{__zygoteChunk:{transfer,seq,total,data}}` 分块，JS `bridge/transport.ts` 重组后分发。
- 请求/响应带数字 `id`；事件为 `{event,payload}`。完整契约见 [`windows/web/bridge/PROTOCOL.md`](web/bridge/PROTOCOL.md)。

### 4.2 原生能力（C# `Bridge/`）

| 分组 | 方法 |
| --- | --- |
| app | `app.info`、`app.exit`、`app.setKeepAwake`、`app.setStatusBar` |
| window | `window.getInfo`、`window.setFullscreen`、`window.setSize`、`window.setTitle` |
| device/locale | `device.info`、`locale.get` |
| clipboard/share | `clipboard.getText`、`clipboard.setText`、`share.text` |
| notifications | `notifications.show/cancel/clear/schedule/cancelScheduled` |
| storage/secure | `storage.get/set/remove/keys/clear`、`secure.get/set/remove/keys/clear` |
| files | `files.pickFile`、`pickFolder`、`saveFile`、`read`、`write`、`download`、`cancelDownload`、`stat`、`list`、`delete`、`mkdir`、`exists`、`move`、`copy` |
| http | `http.fetch`（绕过 CORS/UA 限制、支持请求头/表单/二进制/超时/取消）、`http.abort` |
| system/log | `system.openUrl`、`log.write`、`bridge.ping` |

路径约定：`local:/…` → `ApplicationData.LocalFolder`（持久化）；`temp:/…` → `ApplicationData.TemporaryFolder`（缓存/临时）；`pick:<token>:/…` → 用户通过文件/文件夹选择器授权的 `FutureAccessList` 位置；普通相对路径按 `local:` 处理；拒绝越出根目录的 `..`。绝对 Windows 路径仅在应用已有权限时尽力而为。**不**支持 `file://` URI。

安全边界：WebView 只加载包内 `ms-appx-web:///Assets/www/`；外部导航一律取消并交给系统浏览器；`ScriptNotify` 仅接受本地包来源；用户自定义音源在隔离的 Web Worker（Blob URL）中执行，Worker 不可用时退化为 `sandbox="allow-scripts"` 的 opaque-origin iframe，无 DOM/存储/网络/桥接全局；每个沙箱实例使用随机 token 校验消息，`eval`/`Function`/原型链逃逸被阻断。详见 [`windows/web/runtime/user-api/README.md`](web/runtime/user-api/README.md)。

### 4.3 Web 端兼容层

| 原 Android 模块/依赖 | Windows/Web 实现 |
| --- | --- |
| `react-native-navigation` | `shims/navigation/**`：纯状态机 `core.ts` + React DOM 渲染器，保留栈、覆盖层（PactModal/AlertDialog）、Modal、转场、`componentDidAppear` 等事件、返回处理；`window.__ZYGOTE_NAV__.goBack()` 供壳调用 |
| `react-native-track-player` | `shims/player/**`：基于 `HTMLAudioElement` 的引擎，复刻 fork 的队列/占位曲/自动下一曲/RepeatMode/事件（`playback-track-changed` 等）；`getState()` 等 getter 返回 Promise；支持 `window.__ZYGOTE_PLAYER__` 远程控制钩子、Media Session（桌面 Chromium 有则启用） |
| `react-native-background-timer` | 基于 `setTimeout/setInterval` 的 drift 校正实现（`shims/player/background-timer.mjs`） |
| 桌面歌词 `LyricModule` | 应用内歌词完整保留；浮动桌面歌词窗口未实现。`lyricDesktop.ts` 在无宿主钩子时对 `showDesktopLyricView` 拒绝 `desktop_lyric_unavailable`，应用自动关闭对应设置；预留 `window.__ZYGOTE_DESKTOP_LYRIC__` 钩子 |
| QuickJS 用户音源 | `runtime/user-api/**`：复用 Android 的 `user-api-preload.js`（字节一致，仅做 3 处 ES2017→ES5 兼容改写），在 Worker/iframe 沙箱中运行；纯 JS MD5/Base64/AES/RSA/SHA1；与 `UserApiModule` 事件形状一致 |
| AsyncStorage | `shims/native/async-storage.ts`：UWP 经桥写入 `ApplicationData`；浏览器退回 `localStorage`/内存 |
| 文件/FS | `shims/native/react-native-file-system.ts`、`react-native-fs.ts`：UWP 经桥（分块读写、gzip 由 pako 完成）；浏览器内存 VFS；选择器/下载/取消/进度 |
| 本地媒体元数据 | `shims/native/react-native-local-media-metadata.ts`：JS 解析 ID3v2.3/2.4、ID3v1、FLAC Vorbis/PICTURE、Ogg Vorbis 注释；封面返回 data URL；写标签不改音频文件（歌词写同名 `.lrc` 旁车） |
| 加密 | `shims/native/crypto/**`：纯 JS MD5/SHA1/AES-CBC/ECB/RSA(NoPadding/OAEP-SHA1)，与 Android/Node 向量交叉验证；供用户音源与音乐 SDK 使用 |
| Utils/Cache/Lyric 等 | `shims/native/*`：窗口尺寸、设备信息、区域设置、剪贴板、分享、屏幕常亮、通知可用性、缓存清理等 |
| UI 依赖 | `shims/ui/**`：`react-native-svg`（真实 SVG DOM，lucide 图标）、自定义 Slider、PagerView、Image；RNW 的 `Modal/Animated/Pressable/FlatList/ScrollView` 等直接复用 |
| 其它 | `big-integer` 重写咪咕 MRC 解密（去除 BigInt 字面量，EdgeHTML 15 可运行）；酷我 `objStr2JSON` 去除正则 lookbehind；`fetch` 的 `cache` 参数归一化；`ShadowRoot`/`CSS.escape`/`MediaQueryList.addEventListener`/`AbortSignal`/`Promise.finally`/`Array.at` 等 polyfill；`ResizeObserver` 轮询实现使 RNW `onLayout` 在 EdgeHTML 生效 |

---

## 5. EdgeHTML 15（Windows 10 Mobile 1703）兼容

Windows 10 Mobile 1703 的 WebView 是 EdgeHTML 15（15063）；桌面 Windows 10 的 UWP WebView 是 EdgeHTML 18（同样没有 Chromium 的现代特性）。移植做了以下针对性处理：

1. **脚本格式**：Vite 输出单个经典 IIFE（`format: 'iife'`、`inlineDynamicImports: true`），HTML 中把 `<script type="module">` 改写为 `<script defer>`；esbuild `target: 'es2015'` 降级语法（可选链、空值合并、对象展开、async 等）。
2. **CSS**：`windows/web/legacy/edgehtml-css.mjs` 在 `generateBundle` 阶段处理 `style.css`：
   - 展开 `@layer`（EdgeHTML 不支持级联层）、丢弃 `@property`、展开 `@supports`；
   - 改写/降级 `:where()/:is()/:host/::backdrop`、`color-mix()`（提供 rgba 回退 + 运行时变量）、逻辑属性、`#RGBA`、range 媒体查询、`translate/scale/rotate`、`env()` 等；
   - 为 flex `gap` 生成子元素 margin 回退（在支持 `color-mix` 的现代浏览器中禁用，避免重复间距）；
   - RNW 0.22 的 `createOrderedCSSStyleSheet` 在 EdgeHTML 分支不插入 `@layer rnw`，改用原生无序样式表（`shims/native/createOrderedCSSStyleSheet.ts`）；现代 Chromium 仍走 uniwind 的层叠路径。
3. **运行时 polyfill**：`polyfills.ts` + `legacy/polyfills-legacy.ts` + `shims/native/index.ts` 的 `installEdgeHtmlCompat()`：`ShadowRoot`、`CSS.escape`、`MediaQueryList.addEventListener`、`AbortSignal`、`Promise.finally/allSettled`、`Array/String.at`、`Object.hasOwn`、`ResizeObserver` 轮询、`display:contents` 主题包裹层回退、`TextEncoder/Decoder`、`AbortController`、`structuredClone`、`requestIdleCallback`、`setImmediate` 等。
4. **验证方式**：本机没有 Windows 10 Mobile 真机/EdgeHTML 15 引擎。验证组合为：
   - Chromium 中强制 legacy 分支（`CSSLayerBlockRule` 置空）并加载扁平 CSS；
   - Edge-sim（去掉 `gap` 等 EdgeHTML 不支持声明的模拟样式）与 modern 的 computed-style 对比；
   - **真实 EdgeHTML 18**：桌面 Windows 10 19045 的 UWP WebView 实际启动并渲染；
   - 真机 ARM 包可编译，但未在 1703 手机上运行验收。

已知的 EdgeHTML 视觉/功能差异（详见 `legacy/README.md` 与测试报告）：

- `color-mix()` 半透明颜色在 EdgeHTML 使用实色回退（例如部分遮罩更不透明）；
- flex `gap` 由 margin 回退近似，个别嵌套/换行布局的间距可能与现代浏览器有 1–2px 差异；
- 不支持 `backdrop-filter` 等装饰效果；`@container`、部分逻辑属性被丢弃；
- EdgeHTML 15 的媒体能力：MP3/AAC/M4A/WAV 可播；FLAC 取决于系统编解码器（尽力而为）；**Ogg/Opus、HLS/DASH 不支持**；Web Audio/Media Session 不可用或未启用（桌面 Chromium 下 Media Session 可用）。

---

## 6. 功能对照

| 功能 | 状态 | 说明 |
| --- | --- | --- |
| 全部页面与主题样式 | ✅ 保留 | 同一套 `src/screens`、`components`、`theme`；Uniwind 样式经 RNW + legacy CSS 还原；中/繁/英界面与字号、动态背景、自定义主题色保留 |
| 底部导航 / 返回 / 页面转场 | ✅ | 导航 shim 复刻 RNN 栈与转场；Android 返回键语义映射到 `goBack()`（UWP 返回由壳转发，实际返回键/标题栏返回需真机验证） |
| 设置、我的列表、收藏、下载列表 | ✅ | 经 AsyncStorage → 桥存储持久化；UWP 实测写入 `LocalState\bridge\kv`（设置、列表键） |
| 在线搜索（kw/kg/tx/wy/mg） | ✅（浏览器验证；UWP 需真机/网络验证） | 浏览器（关闭 CORS）实测聚合搜索、多源结果；UWP 走 `http.fetch` 原生代理，本机因代理回环隔离未完成真实联网验收，桥逻辑经 mock/自检 |
| 榜单 / 歌单 / 评论 / 歌词 | ✅ 代码路径保留 | 依赖对应平台 API 可用性；歌词显示、翻译/罗马音切换、滚动等由原逻辑驱动；在线接口可能随上游变化 |
| LX 自定义音源 | ✅ | 导入（本地文件/在线链接）、启用、初始化、musicUrl/lyric/pic 请求、更新提示、日志、销毁；浏览器 E2E 已用测试源实测播放；真实社区源脚本需为 EdgeHTML 15 可解析语法（见 §8） |
| 播放 / 暂停 / 切歌 / 进度 / 音量 / 倍速 / 播放模式 | ✅ | 自研 HTMLAudio 引擎；浏览器真实播放测试源 WAV/MP3 成功，状态/进度/自动下一曲/队列事件通过 94 项测试；UWP 真实音频输出待真机/本机交互验证（见 §8） |
| 歌单详情 / 播放详情（竖屏 Pager、横屏布局） | ✅ | PlayDetail push/pop 动画、Pager 手势、封面、歌词、控制栏、设置弹窗；E2E 已打开播放详情并返回 |
| 本地音乐导入 | ⚠️ 部分 | 目录选择（`pickFolder`/FutureAccessList）、目录扫描、ID3v1/v2、FLAC/Ogg 标签、内嵌封面可读；**不写回音频标签**（元数据编辑仅改界面/列表数据；歌词写旁车 `.lrc`）；`readMetadata` 不计算时长/码率（显示 00:00，播放时由音频元素给出真实时长） |
| 下载 | ⚠️ 代码完成，未真机验收 | 桥 `files.download` 支持进度/取消/重定向/超时，测试通过；浏览器回退为 fetch 写 VFS；下载目录用系统文件夹选择器；真实 UWP 联网下载受本机代理回环限制未实测 |
| 备份与恢复 | ✅ 逻辑保留 | GZip 用 pako 在 JS 完成，经桥读写文件；系统文件选择器保存/打开；未做真机大文件验收 |
| 桌面歌词悬浮窗 | ❌ 未实现 | 应用内歌词保留；设置中的桌面歌词选项在无宿主钩子时会自动关闭；预留 `window.__ZYGOTE_DESKTOP_LYRIC__` 供后续原生悬浮窗接入 |
| 系统通知 / 锁屏媒体控制 | ❌ 未接入 | 桥有通知方法；当前播放不发送系统媒体通知；桌面 Chromium 的 Media Session 可选启用，EdgeHTML 无此 API |
| 后台/锁屏播放 | ⚠️ 未保证 | HTMLAudio 在桌面最小化时通常继续；Windows 10 Mobile 挂起/锁屏后可能暂停；已声明 `backgroundMediaPlayback`，真正后台播放需原生 MediaPlayer/BackgroundMediaPlayback 宿主，未实现 |
| 蓝牙/耳机按键、音频焦点 | ❌ 未实现 | Android 原生能力；HTMLAudio 仅响应系统/页面控制 |
| 桌面歌词/本地音乐扫描的权限细节 | ⚠️ | UWP 文件系统隔离：任意 `C:\` 路径不可直接读写；必须经选择器授权或应用数据目录；`musicLibrary`/`removableStorage` 能力已声明但未做库枚举 |
| 自动更新 / 安装 APK | — | 不适用于 UWP；APK 更新逻辑保留但不调用 |

图例：✅ 已实现并验证（至少浏览器/单元测试；UWP 真机项另注）；⚠️ 部分实现/有限验证；❌ 未实现或平台不适用。

---

## 7. 对原有代码的最小改动

为让 Android 与 Windows 共用同一份 `src/`，只修改了 3 个业务文件（均为跨平台正确性修复，Android 行为不变）：

1. `src/utils/musicSdk/mg/utils/mrc.js`：用 `big-integer` 实现同样的有符号 64 位 TEA 解密，去掉 BigInt 字面量（EdgeHTML 15 无 BigInt，也无法被 esbuild 降级）；200 组随机向量与原实现输出逐字符一致。
2. `src/utils/musicSdk/kw/util.js`：`objStr2JSON` 去掉正则 lookbehind（EdgeHTML 15 解析该正则会抛 SyntaxError），改为等价的前向扫描。
3. `src/navigation/registerScreens.tsx`：把 `EnhancedComponent` 从 `inject` 内部移到外层，保持每个已注册页面的组件身份稳定。原实现每次屏幕宿主重渲染（例如 push 新页面）都会生成新的组件类型，导致 React 卸载并重挂整个下层页面；修复后下层页面真正保持挂载，搜索列表、滚动位置等状态在返回时保留（对 Android 同样是正确性改进）。
4. 依赖与配置：`package.json`/`package-lock.json` 增加 Windows 构建依赖与脚本；`tsconfig.json` 将 `windows/` 排除出 RN 根工程（Windows 端由 `windows/web/tsconfig.json` 独立检查）；`.eslintrc.cjs` 忽略 `windows/**`（该目录有自己的类型与测试）；`.gitignore` 增加 Windows 构建产物。

`src/` 的其余文件未改；Android 原有测试 68/68 通过。

---

## 8. 已知限制与未验证项（请务必阅读）

1. **没有 Windows 10 Mobile 真机**：ARM 包可编译、清单/能力按 15063 编写，但未在 1703 手机上安装、启动、播放或触摸验收。EdgeHTML 15 的运行时兼容是通过 Chromium 强制 legacy 分支 + Edge-sim + 真实 EdgeHTML 18 桌面 UWP 推断的；真机上仍可能暴露未覆盖的 API/样式差异。
2. **UWP 联网边界**：开发机通过 `127.0.0.1:7890` 代理访问 GitHub 等站点；UWP 回环隔离使 WinRT HttpClient 无法使用该代理，需在无代理环境或真机访问被墙站点。酷我/QQ/网易等音乐接口在本机 UWP 中可直连：已实测真实 UWP 加载在线歌单列表、歌单详情与歌曲列表。UWP 到局域网测试服务器的连接还受主机防火墙影响（已声明 `privateNetworkClientServer`），真实下载验收改用可达外网 URL 完成。
3. **UWP 真实播放/物理点击未完整自动化**：本机桌面会话在验证时处于锁屏状态，CUA 无法做物理鼠标/触摸点击或截图。Debug 构建内置仅开发期编译的 `LocalState\debug-scenario.js` 场景通道（以及 `selftest.flag` UI 自检），在真实 EdgeHTML 18 WebView 中运行脚本并派发 `mousedown → mouseup → click` 事件：已实测自定义源初始化（`window.lx.apis=["kw"]`）、许可协议、标签/设置/复选框、对话框/菜单、歌单详情、下载全流程（行菜单 → 下载 → 品质 → 文件写入 `Music\ZygoteMusic`）、桌面歌词开关/锁定/隐藏、透明背景与文字对齐。**未**在本机 UWP 中实测：真实音频输出（脚本合成的点击不被 EdgeHTML 视为可信手势，`audio.play()` 停在 Buffering）、真实键盘输入搜索、系统文件选择器、剪贴板、分享、通知点击；这些依赖真实手势/前台会话或真机。相关业务逻辑在浏览器 E2E 与播放器/桥测试中验证。
4. **音源脚本语法**：用户导入的 LX 脚本若使用可选链 `?.`、空值合并 `??`、对象展开等 EdgeHTML 15 不支持的语法，在手机上会解析失败（桌面 EdgeHTML 18 也不支持其中部分）；运行时不做转译。Android/现代 Chromium 可用。
5. **音频格式/协议**：见 §5；FLAC 依系统编解码器；Ogg/Opus、HLS/DASH 不支持；无原生缓存（`isCached` 恒 false，缓存设置不生效）；本地大文件先读完整再播放（30 秒超时）。
6. **本地元数据写回**：不修改音频文件标签（Android 的 jaudiotagger 写标签未移植）；元数据编辑器对本地文件只更新应用内数据；歌词写旁车 `.lrc`。
7. **桌面歌词是应用内悬浮层，不是独立置顶窗口**：1.0.0.2 起实现了应用内可拖动的悬浮歌词层（支持拖动并记忆位置、锁定穿透、颜色、透明度、字号、宽度、最大行数、单行、翻译/罗马音、播放/暂停/倍速/进度同步，设置开关与 PlayDetail 按钮均可用）。UWP 15063 没有跨设备的“始终置顶”窗口 API，因此它显示在应用窗口最上层，不会悬浮在其他应用之上；系统媒体通知、后台/锁屏播放保证、蓝牙按键仍未实现。
8. **签名**：当前用仓库脚本生成的本地自签名证书；正式分发需替换证书与发布者身份并重新打包。本机自动化无法完成「信任根证书」的交互提示，故签名 appx 的 `Add-AppxPackage` 未在自动化中验证，使用松散注册验证运行。
9. **ARM/Release**：需在最终打包后确认产物；若未安装 .NET Native，Release 为 IL 构建，体积/启动性能不如原生编译。
10. **浏览器开发模式**：`npm run web:dev` 下没有 UWP 桥，使用 localStorage/内存 VFS；在线搜索受浏览器 CORS 限制（测试用 `--disable-web-security`）；这不是 UWP 的运行方式。

---

## 9. 测试与验证

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 原有 RN 类型检查 | `npx tsc --noEmit` | 通过（`windows/` 由独立 tsconfig 检查） |
| 原有 ESLint | `npm run lint` | 通过（`windows/**` 单独维护） |
| Android/原有测试 | `node --test tests` | 68/68 通过 |
| Windows TS 检查 | `npm run web:typecheck` | 通过 |
| Windows 单元/集成测试 | `npm run web:test` | 218/218 通过（导航 30、播放器 94、桥 13、加密 13、用户音源 43+、EdgeHTML CSS/legacy 16、ResizeObserver、音乐 SDK 兼容 2、EdgeHTML 点击回归 1 等） |
| 浏览器 E2E | `npm run web:e2e` | 88/88 通过（启动/许可协议、首页四个标签、九个设置分组、搜索、自定义源导入+启用+初始化、播放/暂停/恢复/切歌、播放详情/上一曲/下一曲/返回后列表保持、刷新后持久化）；30 张截图与报告在 `windows/web/.artifacts/e2e/` |
| EdgeHTML 交互回归 | `node --test windows/web/tests/edgehtml-click.test.mjs` | 通过：删除 `Event.prototype.composedPath` 后真实鼠标点击接受许可协议、切换标签/设置、切换复选框均正常；启动后的运行时错误不再弹出红色调试遮罩 |
| 播放器真实浏览器探针 | `node windows/web/tests/player-browser-smoke.mjs` | 通过（真实 HTMLAudioElement 播放/进度/自动下一曲/远程控制/本地 blob 解析） |
| 导航真实浏览器探针 | `node windows/web/tests/navigation-browser.mjs` | 通过（36 项：转场、返回、弹窗、覆盖层、缩放） |
| 用户音源真实浏览器探针 | `node windows/web/tests/user-api-browser.mjs` | 34/34（Worker/iframe 隔离、请求往返、token 校验） |
| EdgeHTML 模拟测试 | `node windows/web/tests/legacy-browser.mjs` | 见 `windows/web/.artifacts/` 报告（modern / forced-legacy / edge-sim 三模式 computed-style 对比） |
| UWP Mock 桥冒烟 | `node windows/web/tests/uwp-mock-smoke.mjs` | 通过（直接 notify 与 outbox 两种传输；存储、文件、HTTP 分块/二进制、媒体 URL 解析、退出） |
| UWP 真实启动（桌面 x64，EdgeHTML 18） | `npm run uwp:run` | 当时 Release 启动成功且不产生日志文件（旧的 `zygote.log` 被清理；1.0.0.15 起 Release 另写最小 `zygote-startup.log`）；Debug 启动可见 Home + 许可协议渲染、桥 RPC 成功、设置/列表落盘、`bootErrors=[]`、`hostErrors=[]`。证据：`windows/package/evidence/`（含 `debug-ui-selftest.log`）、`windows/package/screenshots/` |

最终打包产物（`windows/package/`，已 gitignore，版本 **1.0.0.9**，哈希见 `SHA256SUMS.txt`）：`ZygoteMusic_1.0.0.9_x64_Release.appx`（已实际启动验证，启动后工作集约 416 MB；QuickJS 野花源 init 成功、状态保持）、`ZygoteMusic_1.0.0.9_x86_Release.appx`、`ZygoteMusic_1.0.0.9_ARM_Release.appx`（Windows 10 Mobile 1703 目标）、`ZygoteMusic_1.0.0.9_Release.appxbundle`（三架构合一，可直接覆盖升级旧 1.0.0.8/1.0.0.7/1.0.0.6/1.0.0.5/1.0.0.4/1.0.0.3/1.0.0.2/1.0.0.1/1.0.0.0）、`ZygoteMusic_1.0.0.9_x64_Debug.appx`（仅诊断/性能分析用）。说明与安装步骤见 `windows/package/README.md`、`windows/ZygoteUwp/README.md`、`windows/ZygoteUwp/BRIDGE.md`。

> 测试脚本、截图与详细报告位于 `windows/web/tests/`、`windows/web/.artifacts/`、`windows/package/screenshots/`（构建产物与临时报告已 gitignore）。

---

## 10. 后续可做

- 在 Windows 10 Mobile 1703 真机与干净 Win10 1703/22H2、Win11 上做安装/播放/联网验收；
- 原生悬浮桌面歌词窗口（UWP 多视图/置顶）、SMTC 媒体控制与后台 MediaPlayer；
- 本地音频标签写回与时长/码率解析、系统媒体库枚举；
- 下载/备份恢复的真机大文件与权限路径回归；
- 用真实社区 LX 音源（EdgeHTML 兼容语法）做兼容性矩阵；
- 商店上架（正式证书、隐私声明、第三方许可复核）。

---

## 11. 1.0.0.2 修复记录（2026-12-27）

- **通透模式与部分对话框太透明**：根因有两个——(1) react-native-web 的 `Modal` 把 Dialog/Alert/Menu/Popup 传送到 `<body>`，不在每屏 `ScopedVariables` 子树内，导致 `--c-popover` 等变量为空，弹窗卡片实际 `background-color: transparent`、文字颜色也丢失；(2) 通透模式的 artwork 调色板把 panel/surface/primary/selected 全部设为 `transparent`。现在 `ThemeProvider` 会把当前调色板同步到 `<html>`（传送门继承），artwork 调色板改为：popover `rgba(20,20,20,0.98)`、panel `rgba(20,20,20,0.78)`、surface/card/input/muted `rgba(28,28,28,0.88)`、primary `rgba(244,244,244,0.16)`、selected `rgba(244,244,244,0.14)`。真实 UWP 实测弹窗背景 `rgb(20,20,20)`、标题色 `rgb(244,244,244)`；通透模式面板/弹窗使用上述半透明深色底。
- **封面/背景图不显示**：UWP WebView 直接 `<img src="http://…">` 不可靠；现在远程图片经原生 `http.fetch`（base64）转 `data:` URL 并缓存，`Image` 与 `DynamicBackground` 共用 `useImageUri`。同时补 `HTMLImageElement.prototype.decode` polyfill（EdgeHTML 无此方法，RNW 的 `ImageLoader` 在每个图片 onload 里调用它，否则抛错且图片永远停在隐藏状态）。真实 UWP 实测 25 张封面/背景成功加载，`data:image` 背景元素 `opacity:1`。
- **下载**：所有列表行的“操作”菜单与下拉菜单改为用按钮 DOM rect / 点击坐标定位（不再依赖 RNW 异步 `measure()` 回调）；首次下载默认保存到用户「音乐」库 `music:/ZygoteMusic`（`musicLibrary` 能力，`BridgeHost.Files.cs` 新增 `music:` 路径；失败回退 `local:/Music`），不再强制弹出文件夹选择器；设置中仍可选择自定义目录。清单新增 `privateNetworkClientServer`。真实 UWP 实测完整流程（歌单→行操作→下载→普通音质 128K）成功：`C:\Users\StarSalt\Music\ZygoteMusic\我偏要 - 张碧晨.mp3` 124,647 字节。**播放/下载仍需要先在「设置 → 音源设置」导入可用的自定义源**（与 Android 版一致，本机无内置音乐 URL 接口）；下载缓存到期的旧 URL 时会自动刷新重试。
- **桌面歌词**：`shims/player/desktop-lyric-overlay.mjs` 实现 `window.__ZYGOTE_DESKTOP_LYRIC__` 宿主桥（应用内悬浮歌词层）：LRC/翻译/罗马音解析、播放/暂停/倍速/进度同步、拖动并回写位置、锁定（`pointer-events:none` 穿透）、颜色/透明度/字号/宽度/最大行数/单行/对齐；真实 UWP 实测通过设置开关启用后显示真实歌词、锁定后 `pointer-events:none`、再次关闭即移除；Chromium 中另测拖动 `set-position` 事件、翻译与字号。限制见 §8 第 7 条（应用内悬浮，不是独立置顶窗口）。
- **歌单**：行操作/排序/源切换等菜单恢复正常（菜单定位修复）；弹窗与下拉菜单背景/文字恢复；歌单封面经桥加载；收藏歌单与「我的列表」抽屉实测正常（收藏「高铁5小时，适合听的华语歌」后出现在抽屉中）；歌单详情与歌曲列表加载正常。歌曲播放依赖自定义源提供 URL。
- **文字没有居左**：EdgeHTML 不支持 `text-align: start/end`，RNW `Text` 默认 `text-align:start` 被丢弃后继承父级 `center`。`legacy/createOrderedCSSStyleSheet.ts` 在 EdgeHTML 分支把 `text-align:start/end` 改写为 `left/right`。真实 UWP 实测除底部导航等显式 `.text-center` 外，可见文本均为 `left`。
- 回归：`node --test tests` 68/68（更新 `tests/dynamic-background.test.cjs` 以匹配新的可读性调色板/Provider mock）、`node --test windows/web/tests` 218/218、`web:e2e` 88/88；根 `tsc`/`lint`、Web `tsc` 通过。证据汇总见 `windows/package/evidence/fix-verification-0606.md`。

---

## 12. 1.0.0.3 性能优化（2026-12-27）

问题现象：Release 1.0.0.2 运行约 2 分钟后工作集约 1.1 GB，空闲 CPU 约 4%，滚动/切页掉帧；应用日志每次交互写入大量 info/请求日志；聚合搜索等待最慢源（15 秒超时）。

主要优化（共享 `src/` 的改动在 Android 上行为不变）：

1. **桥 RPC 批处理**：JS 一次 `InvokeScriptAsync` 最多取出 64 条 outbox 请求（`__ZYGOTE_DRAIN_OUTBOX_BATCH__`），C# 并发分发；轮询在忙碌时立即继续、短间隔 16 ms、空闲约 0.4 s 后退到 50 ms。慢的 `http.fetch`/下载不再阻塞后续 RPC。
2. **KV 内存缓存**：C# `BridgeHost.Storage` 用字典镜像 KV 文件（含“已知缺失”），`storage.get` 不再每次读 WinRT 文件；`set/remove/clear` 同步更新。
3. **远程图片改用 Blob URL**：桥取回 base64 → bytes → `Blob` → `URL.createObjectURL`，DOM 中只保留短 `blob:` 地址（不再把 166 KB+ 的 base64 `data:` 写进 style 属性）；缓存上限 100，图片拉取并发 4；`DynamicBackground` 同样使用解析后的 blob URL。
4. **典型列表关闭虚拟化窗口**：OnlineList（搜索结果/歌单详情 ≤120 行）、我的列表歌曲（≤120）、我的列表抽屉（≤80）、歌单网格（≤80）、评论（≤80）在 web/UWP 上一次性渲染全部行（`disableVirtualization` + `initialNumToRender`），消除 EdgeHTML 上滚动时 RNW VirtualizedList 反复挂载/卸载 cell 的长帧；超长列表仍保留虚拟化。
5. **滚动时延迟加载新封面**：`ArtworkVisibility` 把任意 `onScroll`（含滚轮/程序滚动）视为滚动中，停止 140 ms 后才让新进入视口的行发起 `getPicUrl`/图片请求；已加载的封面保持显示。
6. **通透模式背景改为静态**：web/UWP 不再运行 JS 驱动的旋转/流光 `Animated.loop`（两张超大模糊图每帧重绘是主要掉帧源之一），保留模糊背景与暗色遮罩；Android 保留动画。
7. **Web/UWP 只记录 warn/error**：`log.ts` 在 web 上不再把 info/debug（含每个 HTTP 请求的 `---start---`）写入 `error.log` 或回显 EdgeHTML 控制台；内存环形缓冲 300 条、800 ms 批量落盘；错误日志查看器仍可用。
8. **ResizeObserver 退避**：稳定后轮询间隔 160 ms → 500 ms → 1.5 s（原 160 ms → 700 ms），减少空闲时强制布局读取。
9. **聚合搜索渐进显示**：`core/search/music.ts` 在第 1 页每收到一个音源的结果就通过 `onPartial` 回调通知 `Search/MusicList` 立即渲染，最终 Promise 仍合并全部音源；慢源/超时源不再阻塞整个结果列表。

实测（真实 UWP 桌面 x64 EdgeHTML 18；Debug x64 + `perf.flag` 关闭全部诊断日志/页面探针，与 Release 走相同业务代码路径）：

- 空闲 CPU：**0.08 s / 5 s（约 1.6%）**，优化前 Release 1.0.0.2 基线 0.20 s / 5 s（约 4%）。
- 工作集：Home 空闲 **343 MB**；打开歌单详情并加载 30 张封面后 **379–432 MB**（优化前 Release 1.0.0.2 浏览后 1,106.8 MB，旧方案为 data URL）。
- `storage.get` 单次（命中缓存）**1.7 ms**；10 个并发 `storage.get` 合计 **31.8 ms**；`files.stat` 仍约 27.6 ms（WinRT 文件 I/O，已非热路径）。
- 空闲 rAF：平均 **16.2 ms**、最大 32.1 ms（约 60 fps）；榜单 tab 83 ms、歌单 tab 338 ms。
- 歌单网格平滑滚动：平均 **16.1 ms**、p95 **18.9 ms**、最大 31.3 ms；歌单详情平滑滚动：平均 **17.8 ms**、p95 **22 ms**（优化前平均 19.2 ms / p95 34.6 ms），滚动停止后延迟加载封面时有一次约 170 ms 的峰值。
- 真实 UWP 搜索「周杰伦」：**572 ms** 显示首批 20 行结果；聚合搜索现在按音源渐进显示，不再等待 15 秒超时源。
- 远程图片样式元素为 28–30 个 `blob:` URL、0 个 `data:` URL。

完整数据、方法与限制见 `windows/package/evidence/performance-optimization-0606.md`。限制：慢源本身的网络耗时仍存在（只是不再阻塞已返回结果）；UWP 真实音频输出未复测；没有 Windows 10 Mobile 真机，EdgeHTML 15 的性能可能低于桌面 EdgeHTML 18，但以上优化同样适用。

---

## 13. 1.0.0.4 修复：播放器流光背景模糊 + 音源导入（在线/离线）

**流光背景模糊**（`src/components/DynamicBackground.tsx`、`src/utils/motionVisibility.ts`）：

- 根因 1：`DynamicBackground` 用相对路径 `./common/Image` 导入，绕过了 web 端把 `@/components/common/Image` 指向桥接 shim 的别名，背景拿到的是原始 `http://…` 封面地址而不是桥接后的 `blob:`；现已改为 `@/components/common/Image`。
- 根因 2：EdgeHTML 不支持 CSS `filter: blur()`（实测 `CSS.supports('filter','blur(16px)') === false`），RNW `blurRadius` 写出的 `filter: blur(16px)` 不生效，背景是硬边清晰图。现在 web/UWP 在 48×48 小 canvas 上做两次盒式模糊后平滑放大到 160×160 PNG 作为背景层（实测 PNG 约 29.5 KB，相邻像素平均差 1.13，明显柔和）；Android 保留原生 `blurRadius` 路径。
- 根因 3：`useForegroundScreen` 用 `useState + useEffect` 订阅，`componentDidAppear` 在渲染与副作用之间触发时会被漏掉，导致 `foreground` 恒为 `null`、`active` 恒为 false，流光旋转/呼吸动画在 web/UWP 从未运行。现改用 `useSyncExternalStore`；`useMotionOverlayActive` 同样处理。
- 流光动画改为 CSS `@keyframes`（底层 64 s 匀速旋转，光晕层 44 s 反向旋转 + 8 s 透明度 0.18↔0.55 呼吸），零逐帧 JS；被覆盖页面/弹窗打开/系统减少动态效果时暂停。真实 UWP 实测：`zygote-bg-spin` 的 transform 在 800 ms 内持续变化，光晕层 opacity 0.219→0.324；`perf.flag` 关闭诊断下空闲 CPU 0.16 s / 5 s（约 3.2%，静态版为 0.08 s / 5 s），工作集 342.9 MB。

**音源导入**（`BridgeHost.Files.cs`、`src/utils/data.ts`、`ScriptImportOnline.tsx`、`fetch-proxy.ts`、语言文件）：

- 本地导入根因：`MapStartLocation("any")` 返回 `PickerLocationId.Unspecified`，而 `FileOpenPicker.SuggestedStartLocation` 对 Unspecified 抛 `ArgumentException: 参数错误`，在选择器打开前就失败（日志 `files.pickFile failed: System.ArgumentException`）。现仅在映射到具体位置时才设置 `SuggestedStartLocation`（文件夹选择器同样保护）。修复后真实 UWP 中 `files.pickFile` 不再报错，`PickerHost` 的「打开」对话框正常出现。
- 脚本规范化：`addUserApi` 现在会去掉 UTF-8 BOM 和前导空白再匹配 `/* … */` 元数据块，修复 Windows 编辑器保存的带 BOM 脚本、CDN 返回带空行脚本被误判为“无效的自定义源文件”的问题。
- 在线导入：菜单/对话框/导入逻辑正常（stub `fetch` 下实测成功导入 `UI Online Test`）。真实网络中本机 UWP AppContainer 到 GitHub / unpkg / jsDelivr / ghproxy / baidu 的 HTTPS 均超时，`raw.githubusercontent.com` 直接重置，系统代理 `127.0.0.1:7890` 因回环隔离不可达（`useProxy:true` 仍超时，WebView 原生 fetch 也超时）——这是本机网络/回环限制。为此：直连失败后**并行**尝试系统代理（`fetch-proxy` 已透传 `useProxy`）与 GitHub 镜像（`fastly/gcore/cdn.jsdelivr.net`、`ghproxy.net`）；并在在线导入对话框新增多行文本框 +「导入粘贴的脚本」按钮——可在浏览器（可用系统代理）打开链接复制脚本全文后粘贴导入。真实 UWP 实测粘贴带 BOM+前导空行的脚本：提示“导入成功”，列表出现 `Pasted Script Import Tes... v2.0.0`，`@user_api__` 写入完整脚本。
- 离线导入的完整后置链路（选择器返回 → 复制到 `temp:/tempFile` → 读取 → 导入 → 列表/kv/提示）通过桥层 stub `files.pickFile` + 真实文件读写实测成功（`Local BOM Import Test v1.2.3`）；系统对话框本身因桌面锁屏无法完成物理点选，仅验证到对话框正常打开。

证据与细节见 `windows/package/evidence/blur-import-verification-0606.md`。回归：根 `tsc`/`lint`、Web `tsc`、根测试 68/68、Windows 测试 218/218、E2E 88/88。

---

## 14. 1.0.0.5 回调通透模式设计：无底色、仅框线、其余压暗（Android + UWP 同步）

按用户要求把 1.0.0.2 为提升可读性加入的半透明深色填充撤掉，恢复原设计：

- **面板/卡片/输入框/按钮/选中项一律无底色**：`artworkColors` 中 `c-panel`、`c-surface`、`c-primary`、`c-selected` 恢复为 `transparent`；仅保留框线 `c-border-background: rgba(255,255,255,0.32)`、`c-divider: rgba(255,255,255,0.18)`、`c-primary-border/c-selected-border/c-secondary-border: #f4f4f4`。
- **其余部分压暗**：壁纸层保持全屏遮罩 `rgba(8,9,14,0.66)`；对话框/抽屉遮罩 `c-overlay` / `c-drawer-overlay` 恢复 `rgba(0,0,0,0.82)`，打开弹窗时背景整体压暗。
- **浮动菜单/对话框**保留 `c-popover: rgba(20,20,20,0.94)` 的深色底（原设计即如此，避免文字直接压在壁纸上不可读）；1.0.0.2 的 portal 根变量同步修复保留，因此弹窗仍能拿到该变量和前景色，不会回到“全透明不可读”。
- **多端同步**：Android 与 Windows/UWP 共用 `src/theme/index.ts` 与 `DynamicBackground` 遮罩，两端同时生效；Android APK 与 UWP 1.0.0.5 均已重新构建。项目没有云端账号同步，“多端同步”是设计/代码层同步；跨设备数据仍通过「备份与恢复」手动迁移。

真实 UWP 实测（Debug x64，最终 web 包，用户状态 `dynamicBg=true`）：根变量 `--c-panel/--c-surface/--c-primary/--c-selected: transparent`、`--c-popover: rgba(20,20,20,0.94)`、`--c-overlay: rgba(0,0,0,0.82)`；Home 上 33 个透明背景，非透明背景只有页面底 `rgb(20,20,20)`、全屏压暗层 `rgba(8,9,14,0.66)`、1 px 分隔线与 2 px 前景进度线，无任何面板/卡片/输入框/按钮底色；打开「自定义源管理」后全屏遮罩 `rgba(0,0,0,0.82)`、对话框底 `rgba(20,20,20,0.94)`、标题 `rgb(244,244,244)` 且居左。详见 `windows/package/evidence/translucent-design-0606.md`。

---

## 15. 1.0.0.6 自查审计与批量修复

完整审计清单（3 个只读子审计 + 真实 UWP 场景复核，含未实现项/环境限制/逐项状态）见仓库根目录 `AUDIT.md`；实测证据见 `windows/package/evidence/audit-fixes-0606.md`。

本轮已修复并验证：

- **桌面歌词**：字号/透明度单位归一化（app 的 100–500 / 10–100 正确映射，默认 24px 而非 72px）；`seek` 同步（播放中重定应用内歌词+桌面歌词，暂停时新增桌面 `seek` 桥）；支持 `[offset:]`、`hh:mm:ss`、重复时间戳多行；拖动中换行不弹回；多行模式自动换行+视口高度限制；宽度下限 10%；空歌词本地化；切换动画用 120ms CSS 淡入淡出。
- **播放/缓冲**：`useBufferProgress` 在 None/Stopped/卸载竞态下不再泄漏 interval；Buffering 时启动 25s 看门狗（旧 loadstart 守卫在 isPlay=false 时永不触发）；本地源刷新重试始终先走本地文件；本地大文件 Blob 直接由分块构造，去掉整文件二次拷贝；`onStateChange`/`setLoop` 潜在 bug 修正。
- **备份/下载**：列表导出失败不再吞错（真实 UWP 模拟写入失败显示“歌单导出失败”）；UWP 隐藏内嵌封面/歌词开关（Android 保留），旧设置 `isEmbedLyric=true` 时在成品旁写 `.lrc` 旁车并清理 temp `.lrc`；下载超时映射到 bridge 总超时（不再 0=无限）；下载目录 `pick:` token 友好显示。
- **本地音乐**：`scanAudioFiles` 递归子目录（深度/环保护）；读取失败恢复 fetching 并提示；新增 MP3/FLAC/WAV/Ogg 时长解析与真实扩展名（m4a/aac/ape 不再标 mp3；未知时长留空由播放回填）；`clearPicCache` 容忍 ENOENT，内嵌封面恢复。
- **UWP 桥/图片/网络**：资源缓存通过 `files.list/delete` 真实统计并清理 `temp:/`/`cache:/`（保留 error.log 与进行中的 download）；评论图 `getSize` 走桥接 blob；远程图片 blob 引用计数 + 淘汰/清缓存时安全 revoke；fetch 代理保留超时/过大/TLS 错误信息；`clipboard.setText`/`notifications.clear`/`cancelDownload` 返回类型与 C# 对齐；`files.pickFile` 复制到 `toPath` 时不再申请 FutureAccessList token；Android-only 播放设置（音频焦点/卸载/蓝牙歌词/通知封面/缓存大小）在 UWP 隐藏；菜单当前项加粗（选中描边沿用 Row 的 selected-line）；英文 `{Total}` 占位符修正。
- **回归**：根测试 **70/70**（新增 `tests/local-media.test.cjs`）、Windows 测试 **222/222**（新增 `player-desktop-lyric-overlay.test.mjs`）、E2E **88/88**、`tsc`/Web `tsc`/`lint` 通过；Android `npm run pack` 与 UWP 1.0.0.6 全架构重建。

仍未实现（已在 `AUDIT.md` 第三节记录，不在本轮声称完成）：完整“所有数据（列表+设置+音源等）”备份/恢复、深链/文件关联、SMTC/媒体通知/锁屏控制/蓝牙按键、保证后台播放、跨应用置顶歌词窗口、原生播放缓存、音频标签/封面/歌词写回、Ogg 内嵌封面与 GBK ID3v1 解码、状态栏/移动版 insets 接入。环境限制（锁屏导致物理点击/真实音频未验、外链 HTTPS 不可达、无 Win10 Mobile/Android 真机）同样保留。

---

## 16. 1.0.0.7 第二轮：用户反馈 UWP 问题修复

详见 `AUDIT.md` 第七节与 `windows/package/evidence/round2-fixes-0606.md`。摘要：

- **标题栏变白**：`App.xaml` 强制 `RequestedTheme="Dark"`，`MainPage.ApplyDarkTitleBar()` 显式设置 `#141414` 标题栏/按钮配色；真实 UWP `PrintWindow` 不再有白色标题栏。
- **顶栏上方意外透明**：`Home/Header.tsx` 外层 `bg-panel` → `bg-background`（`#141414` 不透明）；通透模式（`dynamicBg=true`）下顶栏不再透明露底。
- **UWP 无法联网**：本机 AppContainer 仅首个 TLS 握手成功、后续 HTTPS 挂起；`fetch-proxy` 对 `https://` 先请求等价 `http://`（不跟随重定向），非 3xx 直接返回，3xx 快速失败，仅 HTTP 完全无响应才回退 HTTPS；C# HTTP 直连走 WinRT、HTTPS 走 `System.Net.Http`，`followRedirects` 真正生效。排行榜已能加载歌曲；歌单列表/详情接口可达。
- **歌曲源 Syntax error**：离线打包 `@babel/standalone@7.12.17`（`vendor/babel.min.js`，1.69 MB），用户源加载前按 IE11 目标降级（可选链等）；沙箱与窗口补齐 `Promise.any/allSettled`、`AggregateError`、`at`、`replaceAll`、`Object.fromEntries`。语法错误已消除；但「野花🌷」混淆源在 EdgeHTML 自身 `Promise.any` 拒绝回调中仍不发出 `inited`（Node/裸 Worker 正常），属于该第三方脚本的运行期兼容问题；`apiSource.ts` 增加 6 秒超时并自动回退内置源，避免卡死。**该项未完全达成，已如实记录。**
- **无法嵌入元数据**：新增 `audio-tag-writer.ts`，真实写回 MP3（ID3v2.3：标题/歌手/专辑/APIC 封面/USLT 歌词）与 FLAC（Vorbis comments + PICTURE + LYRICS）；`writeMetadata/writePic/writeLyric` 分块改写；`readLyric` 优先读内嵌；UWP 恢复 `EmbedData` 开关；仅非 MP3/FLAC 写 `.lrc` 旁车。真实 UWP：合成 MP3 212→394 字节，读回标题/歌手/专辑/扩展名/歌词/PNG 封面全部正确。
- **歌单/排行榜卡死**：HTTP 优先 + 源初始化 6 秒超时回退 + 请求超时/abort；排行榜渲染歌曲列表，歌单列表正常，不再无限“加载中”。
- 测试：根 70/70；Windows 测试 **225/225**（新增 `audio-tag-writer.test.mjs` 3 项）；E2E 88/88；Android `npm run pack`；UWP 1.0.0.7 全架构重建并静默启动验证。

---

## 17. 1.0.0.8 第三轮：UWP 大项收尾、QuickJS 移动端等价运行时、通透顶栏、60 bug 审计

完整逐项状态见 `AUDIT.md` 第八节、`AUDIT-ROUND3.md` 与 `audit/round3/{shims,flows}.md`；真机证据见 `windows/package/evidence/round3-fixes-0606.md`、`round3-native-evidence/`、`round3-quickjs-evidence/`。

- **UWP 大项全部落地**：U-1 SMTC/媒体键/锁屏信息/封面（真实 SMTC 回读 Playing/Paused、七里香/周杰伦、hasThumbnail=true；`media.button` 驱动真实播放服务；sendText→SMTC 歌词）；U-2 `ExtendedExecutionSession` 播放时保持后台存活（Allowed，后台 >30s；暂停后释放）；U-3 桌面原生 Win32 分层置顶歌词窗口（TOPMOST/LAYERED/TOOLWINDOW/NOACTIVATE，250% DPI 截图 28,829 黄色像素、拖动持久化、点击穿透、隐藏；失败回退应用内浮层）；U-4 完整所有数据备份/恢复（`lx_all_data.lxmc`，allData_v2+userApi，桌面兼容，严格校验/确认/失败诚实）；U-5 `lxmusic://`/`xyplayer://` 协议 + `.lxmc/.json/.js/音频` 文件关联（冷/热协议、冷/热文件激活实测；`OnFileActivated` 关键修复）；U-6 原生磁盘缓存 `cache:/audio`（.part→校验→原子 move、命中 blob 播放、淘汰/清理、MaxCache UI 放开）；U-7 全格式标签写回（MP3/FLAC/Ogg/Opus/WAV/M4A/APE，原子单次读写，`writeMediaTags` 接入下载）；U-8 insets/状态栏 bridge（桌面 zeros 实测；移动代码路径）；U-9 About 挂载为陈旧记录，修复真实版本/平台显示（1.0.0.8 / Windows Desktop…）；U-10 GBK ID3v1/ID3v2+Ogg 封面+Opus 时长；U-11 Debug/Android 占位保留。
- **1:1 移动端运行环境（QuickJS）**：UWP 用户脚本改在真实 QuickJS 引擎运行（quickjs-emscripten-core 0.27.0 + pre-bulk-memory WASM，内联 base64，约 +835KB；0.32 的 DataCount 节被 EdgeHTML 18 拒绝）；Android 同一份 preload → `lx_setup` → 用户源；host 完整实现 native calls/crypto/timers/log/error 语义；WebAssembly 不可用或失败回退 eval 沙箱（补 regenerator-runtime + Promise/AggregateError 等 polyfill；iframe CSP + QuickJS）。真实 UWP：野花源 **init 成功**（`lx.apis=["kw","kg","tx","wy","mg"]`、`apiInitPromise=[true,true,fn]`）；musicUrl 经 QuickJS handler → `http.fetch` → 97.64.37.235 返回 404（该第三方上游对所有探测 id/source 均 404，主机 curl 同样 404，属服务端问题）；Node mock 上游成功路径返回 `status:true, result.data.url`。初始化超时 15s（QuickJS 启动 + npm registry HTTP 探测/受控 TLS 回退约 10s）。
- **顶栏通透修复**：`Home/Header` 恢复 `bg-panel`（通透模式 transparent、普通模式 #141414），壁纸层覆盖视口含顶栏；真实 UWP 用户状态（dynamicBg=true）计算样式透明、顶栏/中部平均色一致（22.2/22.7）、无异常透明块/白条；标题栏保持深色。
- **60 bug 审计与修复**：`audit/round3/shims.md`（30：P1×3/P2×7/P3×20）+ `audit/round3/flows.md`（30：P1×1/P2×16/P3×13）；`AUDIT-ROUND3.md` 总览全部标为已修复并记录取舍；覆盖搜索竞态/分页、下载状态机、源超时/回退、评论/歌单竞态、播放器初始化卡死、退出 flush、Android 悬浮窗授权、搜索历史、随机播放清理、https 明文降级收紧、HTTPS 下载回退、沙箱原型链逃逸、启动白屏、ResizeObserver、导航返回竞态/伪造 back、标签原子写、Blob 生命周期、媒体查询边界等。仍记录：S-02 后网易云 POST 直连 HTTPS 在本机可能超时（安全取舍）；S-05 EdgeHTML15 eval 回退 iframe DOM 残余；内置源无 URL 解析器（移动端同样靠自定义源提供 musicUrl）。
- 验证：根 **231/231**、Windows **305/305**、E2E **88/88**、tsc/lint 通过；Android pack；UWP 1.0.0.8 全架构 + Debug；真实 UWP 证据见 evidence。环境限制：硬件媒体键/真实音频输出/锁屏无法在非交互无音频端点会话注入；无 Win10 Mobile/Android 真机；HTTPS-only 站点（npm registry 等）受本机 AppContainer TLS 限制。

---

## 18. 1.0.0.9（UWP 包 1.0.0.10）：修复“脚本未返回音频链接，但安卓端可以正常使用”

详见 `AUDIT.md` 第九节与 `windows/package/evidence/round4-fixes-0606.md`。

- **定位**：真实 UWP 捕获 野花🌷 `getMusicUrl` 实际请求 `http://97.64.37.235/flower/v1/url/kw/228908/128k`，headers `user-agent: lx-music/mobile / ver: 2.0.0 / source-ver: 1 / tag: 5b0a…0a5d`（脚本自身算法）与 Android 同 preload/QuickJS 应发完全一致；上游对该 IP 返回 nginx 404。**1.0.0.9 复核更正**：Android 资产 preload 与官方 `lyswhut/lx-music-mobile` master 逐字节一致，野花脚本 md5 与 npm `flower-source-info@1.0.1` 的 `vinfo["1"].m` 一致；用同一 URL/headers/tag 从其他中国出口请求得到 `200 {"code":0,"msg":"success","data":"http://car-er.kuwo.cn/...mp3"}`，把 tag 改错则所有出口都 404；本机直连与部分其他出口 404。结论是**服务端按来源 IP 区别返回**（手机为联通出口，PC 为移动出口），不是 UWP 请求构造/QuickJS/脚本版本问题；PC 直连该 IP 无法靠改请求参数绕开。详见 `AUDIT.md` 第十节。
- **修复**：新增 `src/utils/musicSdk/fallbackUrl.ts`，自定义源/内置源拿不到 URL 时对酷我、网易云、QQ 音乐、酷狗歌曲走公共解析（酷我 `antiserver.kuwo.cn` flac→320k→128k；网易云 `music.163.com/api/song/enhance/player/url`；QQ `u.y.qq.com` vkey 不传 filename；酷狗 `m.kugou.com` playInfo），回退成功的真实音质随结果返回；`core/music/utils.ts` 两处取 URL 失败后先走回退，再走原切源逻辑。本机直连公共 API 实测四个平台均解析出真实地址且音频 Range 返回 206；VIP/无版权返回 null。Migu 暂无公开回退。`playable-url.ts` 将 UWP 的 http 远程音频经 `files.download` 下到 `temp:/remote-audio/<hash>.<ext>` 再以 blob 播放（直接给 HTMLAudioElement 会停在 Buffering/position 0）。
- **顺带修回归**：`kw/leaderboard.js` 改显式 `http://wbd.kuwo.cn`（S-02 收紧后签名 URL 不再被降级）；`fetch-proxy` 对 3xx 不再重试 TLS（仅 4xx/5xx 做受控 TLS 尝试），QuickJS 源 init 由 6–10s 降至 106–1217ms。
- **真实 UWP 验证**：源 init 106ms；榜单 29 首歌正常（wbd 200）；点歌 → 野花上游 404 → 回退 antiserver 200 → 队列 URL 为真实 `http://kw-bj.kuwo.cn/...mp3`；`files.download` 成功写入 `temp:/remote-audio/` 并进入 blob 解析。**限制**：验证窗口内桌面空闲挂起应用且本机无音频端点，未确认实际出声/position 增长；解析、下载与队列 URL 已验证。
- 测试：根 **236/236**（`fallback-url.test.cjs` 5 项，覆盖 kw/wy/tx/kg 与 null 分支）、Windows **305/305**、E2E **88/88**、tsc/lint 通过；Android pack；UWP 1.0.0.9 全架构 + Debug 重建。
- 建议：野花源 `97.64.37.235` 对 PC 当前出口仍返回 404；要让该源本身可用，请让 PC 走服务端接受的出口（手机热点/可用代理或 VPN），或换用更新版源。UWP 已对 kw/wy/tx/kg 自动回退公共解析，不再因该 404 卡死；Migu 仍需可用出口或更新版源。

---

## 19. 1.0.0.11：UWP 布局审计 50 项（溢出/间距/触控/宽屏/窄屏）

完整逐项清单见 [`audit/round4/uwp-layout.md`](audit/round4/uwp-layout.md)，根目录 `AUDIT.md` 第十一节为摘要。

- **EdgeHTML flex-wrap gap 行首缩进**：`polyfills-legacy.ts` 新增 `refreshGapWrapLines()`，按实际行首打 `zygote-gap-line-start(-reverse)`；`legacy/edgehtml-css.mjs` 回退块清零行首 `margin-left/right`。修复热门搜索（17 行）、搜索历史（3 行）、标签选择器 7 个分组、桌面歌词 9 个主题色、缓存按钮、歌曲详情编辑 5 行、自定义源 TIP 行的换行缩进 6/8px。
- **自定义源管理 TIP 溢出**：长 TIP 从 `flex-wrap` 行拆为独立块级 Text；真实 UWP 复测 `clip=0 spill=0 hclip=0 wraps=[]`（原 1077px 单行溢出 432px 容器）。
- **Badge 1px 裁切**：Badge Text 加 `leading-4`；真实 UWP 歌单详情 `h=16/scrollHeight=16`（原 13/14）。
- **触控热区**：播放栏标题 20→32px、进度条 12→24px（布局高度不变）；复选框 23→36px（320px 宽度下 6 个设置页）；菜单/榜单分类行 37→44px、播放栏封面 39→44px；搜索历史清除 32→44px；输入清除 36→40px；帮助按钮 32→36px；Pact 按钮 34→44px。
- **对齐**：帮助按钮 `ml-auto`，真实 UWP 基本设置两个帮助图标都对齐到 x=431（原 168/243 随标签漂移）。
- **宽屏**：设置列表、9 个设置分组、关于页内容 `maxWidth:760` 居中；真实 UWP 1139 宽基本设置复选框 x=33→222，窄窗保持 100%。
- **窄屏/中文**：320px 下隐藏播放栏时间文本，状态/歌词行不再被压到 68px；榜单左侧分类 `maxWidth` 180→200 且 `px-4→px-3`，「YouTube音乐排行榜」文本区 147→175px 完整显示。
- 验证：真实 UWP EdgeHTML 18.19045（1.0.0.11 Debug x64）复测上述关键项；EdgeHTML 模拟 320×568/393×852 修复后全部页面 `overflow=0 clipped=0 spill=0 small=0 overlap=0`；`legacy-browser.mjs` 61/61、parity diff 0；根测试 236/236、Windows web 测试 306/306、tsc/lint/web:typecheck 通过。Android APK 与 UWP 1.0.0.11（x64/x86/ARM Release + appxbundle + x64 Debug）重建。
- 局限：未在 Windows 10 Mobile 真机运行；320/360 宽度为 EdgeHTML 模拟；`MetadataEditModal` 5 个 flex-wrap 容器为代码级同模式修复。

---

## 20. 1.0.0.12：歌单点击/歌词修复与平板/电脑模式

- **歌单点不进去**：`DrawerLayoutFixed` 关闭时不再渲染可点击的透明 `Backdrop`（并给抽屉面板加 `pointerEvents="none"`）。此前透明遮罩在 Web/UWP 上仍参与命中测试，真实点击全部被吞掉；浏览器 E2E 新增真实鼠标点击歌单行用例（`tabs.songlist.openDetail`）。
- **歌词获取失败**：QQ 音乐歌词改为新版 QRC 与旧版 `c.y.qq.com` base64 LRC 接口并行竞速，旧接口不依赖数字 songId；修复翻译时间精度匹配；咪咕 MRC 解密改为 32 位双半字实现（UWP 约 6.5 s → 约 1.4 s，不再卡主线程）；歌词成功后清除遗留的“歌词获取失败”状态。
- **平板/电脑模式**：新增 `isWideLayout`；宽屏用左侧 `SideNav` 竖向导航替代底部 Tab，歌单标签栏与“我的列表”歌单库固定为左侧栏，列表/播放栏限制最大宽度并居中；手机保持原紧凑布局。
- **验证**：根测试 248/248、Windows web 306/306、E2E 89/89、宽屏浏览器/EdgeHTML 模拟 24/24；真实 UWP EdgeHTML 18（1152×864 Debug x64）验证真实点击打开歌单、固定标签侧栏、QQ/咪咕歌词缓存写入；`tsc`/`lint`/`web:typecheck` 通过。

---

## 21. 1.0.0.13：热门搜索闪烁修复与 UWP 后台播放/音频控制

- **热门搜索不停换行刷新**：EdgeHTML 的行首去边距回退改为确定性贪心排版（`legacy/wrap-lines.mjs` 的 `computeWrapLineStarts`），不再根据会被自身改动的渲染位置判断行首，消除 `class` 来回切换与 `MutationObserver` 自激循环。EdgeHTML 模拟 8 个宽度与真实 UWP 1152×864 均 `mutations=0`、布局稳定。
- **UWP 后台播放/音频控制**：新增原生 `MediaPlayer` 音频后端（`NativeAudioHost.cs` + `audio.*` 桥接）与 HTMLAudioElement 兼容适配器（`shims/player/native-audio.mjs`）；原生音频激活时跳过 blob 下载/读取，由壳直接解析 http(s)/local:/temp:/cache:/pick: 路径。原生 `MediaPlayer` 打不开媒体时引擎自动回退一次到 WebView HTMLAudio 并重试当前歌曲。保留 ExtendedExecutionSession 与 SMTC 媒体卡；播放/暂停/停止/拖动进度同时直接作用于原生播放器，下一曲/上一曲仍由 Web 队列处理。宿主能力新增 `audio`。
- **验证**：根测试 248/248、Windows web 测试 314/314、E2E 89/89、`legacy-browser` 61/61、宽屏 24/24；真实 UWP Debug x64 验证热门搜索稳定、SMTC 状态、后台保活 `Allowed/active=true`、pause/play/next/seek 控制与 HTMLAudio 回退（原生 `MediaPlayer` 在本次自动化会话返回 `SourceNotSupported`，真机可听输出未确认）。

---

## 22. 1.0.0.14：歌词组件头部大段空白修复

- **根因**：歌词 FlatList 的上下占位用 `paddingTop: '100%'`，在 Web/UWP 上按容器**宽度**解析；同时当前行固定锚定视口 42%，宽屏/高窗口下首行前出现大段空白（真实 UWP 1152×864 横屏：占位 553px、首行文本距顶部 334px）。首屏 `scrollToIndex` 未测量到 cell 时还会停在顶部直接露出整块占位。
- **修复**：`onLayout` 实测歌词视口高度并作为占位高度；当前行锚点封顶 `min(height * 0.42, 180px)`；优先按实测行高直接 `scrollToOffset` 定位当前行（连续播放保留平滑滚动），仅未测量时回退 `scrollToIndex`；进度线 `PlayLine` 同步使用同一锚点。新增 `tests/lyric-layout.test.cjs` 2 项防回归。
- **验证**：真实 UWP 1152×864 修复后占位 864px（视口高）、`scrollTop=719`、首行行块 `y=145`、文本 `y=162`，顶部空白从 334px 降至 145px；根测试 250/250、Windows web 314/314、E2E 89/89、legacy 61/61、tsc/lint/web:typecheck 通过。

---

## 23. 1.0.0.15：网易云音乐歌单拉取失败修复

- **根因**：网易云 `weapi/playlist/list`、`catalogue`、`hottags`、`weapi/v3/song/detail` 及 `linuxapi` 转发当前返回 HTTP 200 空响应体，歌单列表/标签/详情和歌曲详情全部拿不到数据，重试后显示“加载失败”。
- **修复**：`wy/songList.js` 切换到公开 `GET /api/playlist/list`、`/api/playlist/catalogue`、`/api/playlist/hottags`、`/api/v6/playlist/detail`；`wy/musicDetail.js` 与 `wy/musicInfo.js` 改用 `POST /api/v3/song/detail`；`wy/leaderboard.js` 改用 `/api/toplist` 与 `/api/v6/playlist/detail`。歌单详情在 `trackIds` 多于 `privileges` 时继续用 `musicDetailApi` 批量补全曲目。新增 `tests/wy-songlist-api.test.cjs` 5 项。
- **验证**：真实模块链路标签 5 组 + 热门 10、列表 30 条（total 676）、详情 24 首；真实浏览器歌单页 30 条并可点击进入详情 24 首、0 控制台错误；根测试 255/255、Windows web 314/314、E2E 89/89、tsc/lint/web:typecheck 通过。

---

## 24. 1.0.0.15：版本同步、UWP 证书安装脚本与旧构建清理

- **版本统一**：版本名 `1.0.0`、版本号 `15`，UWP 四段版本 `1.0.0.15`。`package.json` 的 `versionName`/`versionCode`、Android、iOS `MARKETING_VERSION`/`CURRENT_PROJECT_VERSION`（含测试 target）、UWP 清单/程序集版本、关于页生成元数据全部对齐；新增 `tests/version-sync.test.cjs` 3 项防回归。Android APK 现输出 `zygote-v1.0.0-universal.apk`，实测清单 `versionName=1.0.0`、`versionCode=15`。
- **证书安装**：新增 `windows/scripts/uwp/install.ps1` 与 `install.cmd`，随包提供 `ZygoteUwp_TemporaryKey.cer`。双击 `install.cmd` 后接受 UAC，脚本将证书导入 `LocalMachine\Root` 与 `LocalMachine\TrustedPeople`、校验包签名并安装最新签名包；同版本先保留应用数据再替换，旧版本原地升级。`0x800B010A`/`0x800B0109` 的根因、手动导入步骤及无管理员权限时的开发者模式松散注册方案已写入根 README、本文件、`ZygoteUwp/README.md` 与 `windows/package/README.md`。
- **旧构建清理**：`windows/package/` 只保留 1.0.0.15 最新五个包，删除 1.0.0.9～1.0.0.14 的 30 个旧包；`windows/ZygoteUwp/AppPackages/` 只保留 1.0.0.15 的四个输出目录；清理旧临时打包目录。`SHA256SUMS.txt` 重新生成，仅含最新 5 个包。
- **验证**：`install.ps1 -Loose` 在本机注册成功并保留 13 个 kv 文件，Release x64 启动响应正常；重新构建后的 appx/appxbundle 的 `Get-AuthenticodeSignature` 均为 `Valid`。根测试 **258/258**、Windows web 测试 **314/314**、`legacy-browser.mjs` **61/61**、E2E **89/89**、`tsc`/`lint`/`web:typecheck` 全部通过。管理员提权后的 `Add-AppxPackage -Path` 流程因本会话无管理员权限且无法确认 UAC，未做端到端实测。

---

## 25. 1.0.0.15：每次 UWP 构建自动生成分发 zip

- `build.ps1` 在每次构建结束时生成 `ZygoteMusic_<version>_<Configuration>[_<arch>].zip`：`npm run uwp:build` 生成 `ZygoteMusic_1.0.0.15_Release.zip`，`npm run uwp:build:debug` 生成 `ZygoteMusic_1.0.0.15_Debug_x64.zip`；自定义架构子集会在名字后追加架构。
- zip 顶层目录与 zip 同名，包含本次构建的安装包（全架构 Release 还含 `.appxbundle`）、签名证书（签名构建）、`install.ps1`、`install.cmd`、`README.md`、`BUILD-INFO.txt` 与 zip 专用 `SHA256SUMS.txt`；Debug zip 不含 ARM 包，其 `BUILD-INFO.txt` 会提示手机使用 Release zip。
- 校验：Debug zip 9,320,677 字节、SHA-256 `16d40e2fa67a024582670c20fd822399eab189cd00460e0e3b0f17c1812fb732`；Release zip 54,403,241 字节、SHA-256 `cb15fb2d05ce7237a24032679e7b61e4e4224bbb58ac21188dfff8b7d50a1f39`。两个 zip 均解压检查结构并用内部 `SHA256SUMS.txt` 逐项校验通过；zip 创建失败会使构建失败。
- 回归：`npx tsc --noEmit`、`npm run lint`、根测试 **258/258**、`npm run pack` 通过；Android APK 未变（universal SHA-256 `543ec827…cbff9`）。Gradle/MSBuild/VBCSCompiler/ZygoteUwp 进程均已结束。

---

## 26. 1.0.0.15：“应用安装程序无法安装包相关项”修复（框架依赖打包）

- **根因**：包内生成的 AppxManifest 依赖 `Microsoft.VCLibs.140.00`（Debug 为 `.Debug`）与 `Microsoft.NET.CoreRuntime.1.1`，但之前只分发顶层 appx/appxbundle，没有带上 MSBuild 生成的 `Dependencies` 框架包。目标电脑缺少框架时，App Installer 报“应用安装程序无法安装包相关项”/`0x80073CF3`，甚至到不了证书校验。
- **修复**：`build.ps1` 现在把各架构的框架依赖复制到 `windows/package/Dependencies/<arch>/`（Release 全架构 6 个，Debug x64 2 个），写入 `SHA256SUMS.txt`，并随 zip 分发、列入 zip 内校验和与 `BUILD-INFO.txt`；`install.ps1` 会按架构检测并安装缺失的微软签名框架（已装同版本或更高版本则跳过），再安装应用/松散注册。`install.cmd` 仍负责提权并信任开发证书。
- **验证**：移除当前用户的 CoreRuntime 与 Debug VCLibs 后运行 `install.ps1 -Loose`，脚本自动补装两个框架并成功注册，13 个 kv 文件保留；再次运行会跳过已安装框架。安装依赖后以普通用户 `Add-AppxPackage -Path` 签名包，失败原因已从 `0x80073CF3` 变为仅剩证书信任 `0x800B0109`。Release zip **78,902,199 字节**、SHA-256 `e03ad1d0598f5d9fb86b3e03669a3076a8e28e1afc37719ca441efcd9a16447c`；Debug zip **19,685,526 字节**、SHA-256 `6f981a7e9e933e7a4a8843f15f1ca443c7a4c4636fd1319541d8f5a15f5f1679`；两个 zip 解压后内部校验和全部通过。
- **Windows 10 Mobile**：Release zip 的 `Dependencies/ARM/` 含 `Microsoft.VCLibs.ARM.14.00.appx` 与 `Microsoft.NET.CoreRuntime.1.1.appx`；若手机缺框架，先安装这两个微软签名包，再安装 `ZygoteMusic_1.0.0.15_ARM_Release.appx`。`install.cmd` 仅桌面可用。
- **回归**：`npx tsc --noEmit`、`npm run lint`、根测试 **258/258**、`npm run pack` 通过；Android APK 未变。Gradle/MSBuild/VBCSCompiler/ZygoteUwp 进程均已结束。

---

## 28. Windows 10 Mobile 1709 布局错乱/逻辑丢失修复

- **强制手机紧凑布局**：`useWideLayout` 检测 `__ZYGOTE_UWP__.platform === 'uwp' && isMobile` 时直接返回 `false`；即使 EdgeHTML WebView 上报 720×1280 之类的物理像素视口，手机也不会误用平板/桌面侧边导航与固定侧栏。
- **原生窗口尺寸为准**：`UtilsModule.getWindowSize` 在 UWP 主机上改用桥 `window.getInfo` 的原生 `Window.Current.Bounds`（DIPs），再按既有物理像素契约返回；UWP Mobile 跳过 `SizeView` 的 DOM onLayout 覆盖与 DOM `resize`，改由原生 `window.resized` → `screen-size-changed` 更新；`windowSizeTools` 监听并换算回 DIPs。避免 EdgeHTML 15 的 `innerWidth`/`devicePixelRatio` 不一致导致字号、布局缩放失真。
- **EdgeHTML 15 flex gap 兜底**：`edgehtml-css.mjs` 额外输出 `html.zygote-edgehtml` 作用域的 gap 边距规则，不再只依赖 `@supports not (color-mix)` 门控；`polyfills-legacy.ts` 通过真实 flex 行测量判断引擎是否支持 flex gap，仅在确实不支持时添加类，防止 Chromium 原生 gap 与兜底边距叠加；UWP Mobile 强制 legacy 模式，RNW 样式表桥强制 unlayered 分支。
- **验证**：`legacy-browser` 61/61、`legacy-css` 19/19、根测试 **261/261**、Windows web **315/315**、E2E 89/89、`tsc`/`lint`/`web:typecheck` 通过；UWP Release x64 松散启动正常；Windows 10 Mobile 15063 模拟器已启动并成功部署 x86 包与框架依赖，但模拟器前端配置网络需要管理员权限，未能完成手机界面自动化截图/点开应用验证；真机布局仍需验收。最终 Release zip **78,902,076 字节**、SHA-256 `c2d2bb28d7b3b80ead7fff37bb567e68cc149bbd20dfa59da493f3e1bfe4206d`；Debug zip **19,685,970 字节**、SHA-256 `2b4e80d9c6f3eea09caf93b4038752df01938be832e817cd7fce3bbe4af0d3d3`。
- **回归**：`npm run pack` 通过；Android APK 已重建（universal 79,649,748 字节，SHA-256 `03dd6858…5e36`）。构建进程均已结束。

---

## 29. 1.0.0.16：手机修复版本（便于覆盖升级）

- 版本号提升到 16、版本名保持 `1.0.0`，UWP 为 `1.0.0.16`（Android `versionCode=16`、iOS `CURRENT_PROJECT_VERSION=16`，测试 target 同步），这样手机上已装的 1.0.0.15 可直接升级并保留数据。
- 重新打包 Android APK（universal 79,649,764 字节，SHA-256 `03c248996ab3f0ca53881c5f4e66b532ed341561310abf1216fa55d2b040cd7b`）和 UWP 1.0.0.16 Debug/Release；清理 1.0.0.15 旧包与 zip，只保留 1.0.0.16。
- 最终 `ZygoteMusic_1.0.0.16_Release.zip` 78,902,689 字节，SHA-256 `0928912cfca66a401af1f417795d4fd535f808b35b5f459610150f544c05ad4c`；`ZygoteMusic_1.0.0.16_Debug_x64.zip` 19,686,366 字节，SHA-256 `1773b1295987beebd7e9a8f9aea7cc8e32bf528d07197cfd693beb2e2fc15661`。
- 验证：`tsc`/`lint`/`web:typecheck`、根测试 **261/261**、web **315/315**、legacy-browser **61/61**、E2E **89/89**、`npm run pack` 通过；构建进程已清理。Windows 10 Mobile 15063 模拟器安装 x86 包与依赖成功，手机界面截图验证受模拟器网络提权限制。

---

## 27. 1.0.0.15：“安装了打不开/没有反应”排查修复（仅证书步骤提权 + 启动日志）

- **安装账户修复**：旧版 `install.cmd` 整个流程都在 UAC 提权进程中运行；若 UAC 使用另一个管理员账号，应用只装到管理员账户，当前用户点击无反应。现在 `install.ps1` 新增内部 `-TrustCertificateOnly`：提权子进程只信任证书，父进程回到当前用户上下文安装框架依赖和应用；`install.cmd` 默认追加 `-Launch`，安装成功后自动启动应用。已是管理员时直接安装。
- **Release 启动日志**：新增 `LocalState\zygote-startup.log`（上限 128 KB，Release 保留），记录 `OnLaunched`、frame ready、`MainPage loaded`、`NavigationCompleted success/error`、激活/导航/未处理异常；详细 `zygote.log`、`zygote-crash.log` 仍仅 Debug 使用并在 Release 启动时清理。用于定位“安装了打不开”是未激活、启动异常还是 WebView 导航失败。
- **验证**：Debug/Release 构建成功；`install.ps1 -Loose -Launch` 启动 Release x64，进程响应正常，启动日志完整记录 4 个阶段，13 个 kv 文件保留。最终 Release zip **78,904,541 字节**、SHA-256 `d9a063368df283906773b496166825fa5c9a8ed595967c44ef167010d840cd8c`；Debug zip **19,686,185 字节**、SHA-256 `7262720a260026de80c3bb4e1225862f953fae37b141ae2350f650bf1b90b2e6`；两个 zip 内部校验和全部通过，安装脚本与源文件一致。
- **限制**：本机松散注册的 Release 可正常启动，未能复现用户端“无反应”；无管理员权限/无 Windows 10 Mobile 真机，提权后签名安装与手机端真实启动仍未端到端验证。若新包仍无反应，请提供 `LocalState\zygote-startup.log` 及事件查看器中 `ZygoteUwp`/`AppModel` 错误。
- **回归**：`npx tsc --noEmit`、`npm run lint`、根测试 **258/258**、`npm run pack` 通过；Android APK 未变。Gradle/MSBuild/VBCSCompiler/ZygoteUwp 进程均已结束。
