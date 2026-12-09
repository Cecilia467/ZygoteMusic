# Zygote

基于 [LX Music Mobile](https://github.com/lyswhut/lx-music-mobile) 的个人非公开构建：React Native 0.88 + React Native Navigation 8.9，界面按 React Native Reusables（shadcn 风格）重写，纯黑白配色、0px 圆角。

> 非官方版本，不公开分发、不上架应用商店，仅供学习与技术研究。

## 特性

- 在线搜索 / 歌单 / 排行榜（内置 kw、kg、tx、wy、mg 数据源实现），播放、下载、歌词、桌面歌词等沿用上游能力
- **不内置、不自动拉取任何第三方音源脚本**：播放前需在「设置 → 音源 → 自定义源管理」中导入自己的 LX 音源脚本
- 纯黑白 UI、0px 圆角；主题仅「深色 / 浅色 / 跟随系统」
- Android 发布构建只产出 `arm64-v8a` 分包与 universal 通用包

## 构建

要求：Node ≥ 22.11、JDK 17、Android SDK（compileSdk 37 / buildTools 37.0.0 / NDK 27.1.12297006）。

```bash
npm install     # 自动执行 dependencies-patch.js 与 patch-rnn-android.js
npm run pack    # cd android && gradlew.bat assembleRelease
```

产物位于 `android/app/build/outputs/apk/release/`：

```
zygote-v<version>-arm64-v8a.apk
zygote-v<version>-universal.apk
```

常用命令：

```bash
npx tsc --noEmit   # 类型检查
npm run lint       # ESLint
npm start          # Metro
npm run dev        # 安装并运行到已连接设备
```

> 从分包切到 universal 包安装时，因两者 versionCode 不同需先卸载旧包。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | React Native 0.88.2 / React 19.3（新架构） |
| 导航 | react-native-navigation 8.9（含本地补丁） |
| 样式 | Uniwind + React Native Reusables（`src/components/ui`） |
| 播放 | react-native-track-player（lyswhut fork）、QuickJS 自定义源运行时 |
| 构建 | Gradle 9.4.1 / AGP 9.1 / Kotlin 2.2.20 |

## 说明

- 保留 LX 的搜索、歌单和排行榜实现；播放链接由使用者导入的音源脚本提供。
- 本地构建未配置发布证书时使用开发签名；正式分发前应配置自己的签名证书。
- 依赖补丁会检查源码上下文；安装失败时应先解决补丁错误，再进行构建。
- 代码遵循 Apache License 2.0 并保留上游署名；`src/components/ui` 组件来自 [React Native Reusables](https://reactnativereusables.com)（MIT）。
- 目前仅验证 Android；iOS 工程未测试。
