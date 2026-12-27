# Zygote Music

又一个 LX Music 移动版分支

## 生成式人工智能使用披露

该项目本质是 AI Slop，我不建议你化身肉编器直接阅读项目代码，以免你不小心吃到屎。

区别于某些装货，我们负责任地披露项目的主要代码使用以下模型生成：

- GPT-6.1-Sol
- GPT-6.2-Sol
- DeepSeek-v4.1-Flash-1017

你可以自行携带你的 Agent 加入这个大模型竞技场，但如果你使用纯 AI 发布Issue 和 Pull Request ，那我会[*说了一些关于家人的文明用语]

## 上游说明

本项目基于 LX Music Mobile 修改而来，本项目更新了原项目所用的框架和依赖并重写了用户界面组件。

## 特性

- 兼容 LX Music 音源，绝大多数为 LX Music 设计的音源都可以正常使用。如有问题请提交 Issue。

- 为了避免可能的供应链投毒和法律隐患，本项目不会内置任何用于播放的音源，请自行寻找并添加。本项目不对使用第三方音源导致的设备损坏以及法律问题负责。

- 全新用户界面...可能会更好看也可能更丑...

## 构建

Node ≥ 22.11、JDK 17、Android SDK（compileSdk 37 / buildTools 37.0.0 / NDK 27.1.12297006）。

```bash
npm install     # 自动执行 dependencies-patch.js 与 patch-rnn-android.js
npm run pack    # cd android && gradlew.bat assembleRelease
npm run pack:debug  # 构建内置 JS 的 Debug 包（无 Metro 也能直接运行，构建后自动结束 Gradle 守护进程）
```

产物位于 `android/app/build/outputs/apk/release/`：

```
zygote-v<version>-arm64-v8a.apk
zygote-v<version>-universal.apk
```

Debug 包产物位于 `android/app/build/outputs/apk/debug/`。Debug 构建会自动把 JS bundle 打进 APK：
连接 Metro 时仍优先使用 Metro（可热更新），没有 Metro 时自动回退到内置 bundle，可直接在设备上运行。

Debug 包中，点底部警告或错误可查看对应的消息和调用栈。「我的 → 设置 → 其他 → React Native 调试器」提供以下操作：

- 本次运行日志：随时查看、刷新或复制最近 100 条日志。分享前请检查日志中的个人信息和请求地址。
- 若 JS 从 Metro 加载，可从开发者菜单或底部警告、错误通知请求在电脑上打开 React Native DevTools。
- 打开开发者菜单、切换元素检查器，或确认后重新加载 JS。重新加载可能中断播放。

常用命令：

```bash
npx tsc --noEmit   # 类型检查
npm run lint       # ESLint
npm start          # Metro
npm run dev        # 安装并运行到已连接设备
```

> 从分包切到 universal 包安装时，因两者 versionCode 不同需先卸载旧包。

### 版本号同步

所有端共用同一套版本（`tests/version-sync.test.cjs` 会校验一致性）：

- **版本名**：`1.0.0`，对应 `package.json` 的 `versionName`、Android `versionName`、iOS `MARKETING_VERSION`。
- **版本号**：`15`，对应 `package.json` 的 `versionCode`、Android `versionCode`、iOS `CURRENT_PROJECT_VERSION`。
- **UWP 四段版本**：`1.0.0.15`（`版本名.版本号`），对应 `Package.appxmanifest` 的 `Identity Version` 与 `AssemblyInfo.cs` 的 `AssemblyVersion`/`AssemblyFileVersion`。

`package.json` 的 `versionName`/`versionCode` 同时驱动 Android 构建与关于页元数据（`scripts/generate-about-metadata.js` 生成 `src/config/about.generated.json`）。发布新版本时请同时更新以上位置。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | React Native 0.88.2 / React 19.3（新架构） |
| 导航 | react-native-navigation 8.9（含本地补丁） |
| 样式 | Uniwind + React Native Reusables（`src/components/ui`） |
| 播放 | react-native-track-player（lyswhut fork）、QuickJS 自定义源运行时 |
| 构建 | Gradle 9.4.1 / AGP 9.1 / Kotlin 2.2.20 |

## Windows（UWP）

同一套 React Native 界面、主题与业务逻辑已移植为 UWP 应用，目标为 **Windows 10 Mobile 1703（10.0.15063）及之后的桌面 Windows 10/11**。桌面端与移动端共用同一个 UWP 工程、同一份 Web 资源包和同一个 JS 桥接层。

架构、构建步骤、功能对照与已知限制见 [windows/README.md](./windows/README.md)。常用命令：

```bash
npm run web:build       # 构建 Windows Web 资源包（含 EdgeHTML 15 兼容处理）
npm run web:typecheck   # 检查 Windows 端 TypeScript
npm run web:test        # Windows 端单元/集成测试
npm run web:e2e         # 浏览器端到端测试（需本机 Edge）
npm run uwp:build:debug # 构建 x64 Debug UWP 包
npm run uwp:run         # 注册并启动本机 UWP 应用（开发模式）
```

产物位于 `windows/package/`（`.appx` / `.appxbundle`），同目录还会附带签名证书 `ZygoteUwp_TemporaryKey.cer`、安装脚本 `install.cmd` / `install.ps1`，以及 `Dependencies\<arch>\` 下的微软框架依赖（`Microsoft.VCLibs.140.00`、`Microsoft.NET.CoreRuntime.1.1`）。每次 UWP 构建（Release 或 Debug）都会自动生成一个分发 zip：`ZygoteMusic_<version>_Release.zip` 或 `ZygoteMusic_<version>_Debug_x64.zip`，内含本次构建的安装包、证书、依赖框架、安装脚本、README、`BUILD-INFO.txt` 和 `SHA256SUMS.txt`。在另一台电脑上解压后双击 `install.cmd`，接受管理员 UAC 提示后脚本会信任开发证书、自动安装缺失的框架依赖、为**当前用户**安装应用并在完成后自动启动；只有证书信任步骤提权，避免 UAC 使用其他管理员账号时应用只装到管理员账户。直接双击 `.appxbundle` 若提示“应用安装程序无法安装包相关项”，请改用 `install.cmd`。Release 会把最小启动/异常日志写到 `LocalState\zygote-startup.log`，便于排查“安装了打不开”。详见 [windows/README.md](./windows/README.md)。

## 说明

- 本地构建未配置发布证书时使用开发签名；正式分发前应配置自己的签名证书。
- 依赖补丁会检查源码上下文；安装失败时应先解决补丁错误，再进行构建。
- 项目源代码使用 [Apache License 2.0](LICENSE)。上游归属和第三方声明见 [NOTICE](NOTICE)，组件依各自许可证授权。
- Android 本地媒体元数据模块内含带 LGPL 声明的 jaudiotagger 代码及带 Oracle 版权声明的文件。对外分发前需核对对应源码的授权、随包许可文本与适用的源码交付和替换要求。
- Android 为主要验证平台；Windows UWP 端的验证范围与限制见 [windows/README.md](./windows/README.md)。iOS 工程暂无条件测试。
