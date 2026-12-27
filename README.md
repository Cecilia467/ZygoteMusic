# Zygote Music

又一个 LX Music 移动版分支

> **Windows（UWP）支持已弃用并移除（Deprecated）**
>
> 由于 Windows 10 Mobile 的 EdgeHTML 内核版本过低，无法可靠运行本应用，自 2026-12-27 起不再提供 UWP 工程、Web 兼容层、构建脚本、安装包与技术支持。当前仅支持 Android 与 iOS。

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

Android、iOS 共用同一套版本（`tests/version-sync.test.cjs` 会校验一致性）：

- **版本名**：`1.0.0`，对应 `package.json` 的 `versionName`、Android `versionName`、iOS `MARKETING_VERSION`。
- **版本号**：`16`，对应 `package.json` 的 `versionCode`、Android `versionCode`、iOS `CURRENT_PROJECT_VERSION`。
- UWP 支持已弃用并移除，不再参与版本同步。

`package.json` 的 `versionName`/`versionCode` 同时驱动 Android 构建与关于页元数据（`scripts/generate-about-metadata.js` 生成 `src/config/about.generated.json`）。发布新版本时请同时更新以上位置。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | React Native 0.88.2 / React 19.3（新架构） |
| 导航 | react-native-navigation 8.9（含本地补丁） |
| 样式 | Uniwind + React Native Reusables（`src/components/ui`） |
| 播放 | react-native-track-player（lyswhut fork）、QuickJS 自定义源运行时 |
| 构建 | Gradle 9.4.1 / AGP 9.1 / Kotlin 2.2.20 |

## Windows（UWP）— 已弃用（Deprecated）

**UWP 支持已弃用并移除。** Windows 10 Mobile 的 EdgeHTML 内核版本过低，无法可靠运行本应用；此前提供的 UWP 工程、Web 兼容层、构建/安装脚本、签名证书和 `.appx`/`.appxbundle` 包均已删除，不再维护。

本仓库当前只支持 **Android** 与 **iOS**。UWP 的历史设计与审计记录仅保留在 git 历史和 [AUDIT.md](./AUDIT.md) 中，不再代表受支持的功能。

## 说明

- 本地构建未配置发布证书时使用开发签名；正式分发前应配置自己的签名证书。
- 依赖补丁会检查源码上下文；安装失败时应先解决补丁错误，再进行构建。
- 项目源代码使用 [Apache License 2.0](LICENSE)。上游归属和第三方声明见 [NOTICE](NOTICE)，组件依各自许可证授权。
- Android 本地媒体元数据模块内含带 LGPL 声明的 jaudiotagger 代码及带 Oracle 版权声明的文件。对外分发前需核对对应源码的授权、随包许可文本与适用的源码交付和替换要求。
- Android 为主要验证平台；iOS 工程暂无条件测试。Windows（UWP）支持已弃用并移除。
