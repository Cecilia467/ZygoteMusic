# Zygote Music

LX Music Mobile 的 Android/iOS 分支（Android 为主，iOS 未实机验证；Windows/UWP 已弃用并移除）。

## 生成式人工智能使用披露

该项目本质是 AI Slop，我不建议你化身肉编器直接阅读项目代码，以免你不小心吃到屎。

区别于某些装货，我们负责任地披露项目的主要代码使用以下模型生成：

- GPT-6.1-Sol
- GPT-6.2-Sol
- DeepSeek-v4.1-Flash-1017

你可以自行携带你的 Agent 加入这个大模型竞技场，但如果你使用纯 AI 发布Issue 和 Pull Request ，那我会[*说了一些关于家人的文明用语]

## 构建

需要 Node ≥ 22.11、JDK 17、Android SDK（compileSdk 37 / buildTools 37.0.0 / NDK 27.1.12297006）。

```bash
npm install
npm run pack        # Release APK
npm run pack:debug  # Debug APK
```

APK 统一输出到仓库根目录的 `dist/`。检查：`npx tsc --noEmit`、`npm run lint`、`node --test tests`。

## 说明

- 不内置任何音源，请自行添加；使用第三方音源及下载内容的版权与法律风险由使用者承担。
- 许可证 Apache-2.0；上游与第三方声明见 [NOTICE](NOTICE) 与 [licenses](licenses/)。
- 常见问题见 [FAQ.md](FAQ.md)。
