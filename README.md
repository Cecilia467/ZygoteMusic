<p align="center"><img width="200" src="./avatar.jpg" alt="Zygote icon"></p>

<h1 align="center">Zygote</h1>

<p align="center">基于 React Native 的个人非公开音乐播放器构建</p>

## 项目说明

Zygote是基于 [LX Music Mobile](https://github.com/lyswhut/lx-music-mobile)（洛雪音乐移动版）上游源码进行个人学习性修改的构建版本，遵循 Apache License 2.0。

本构建具有以下限制：

- 非公开构建，未上架任何应用商店；
- 不提供官方账号、客服、更新推送或捐赠渠道；
- 不代表上游项目或上游作者，请勿与上游官方版本混淆；
- 仅用于个人学习与技术研究，请勿用于商业用途。

若你通过第三方渠道获取本安装包，请自行甄别来源与安全性。

## 技术栈与平台

- React Native 0.73 + TypeScript
- Android 5.0 及以上（targetSdk 29）

iOS 工程保留在仓库中，但本次构建未做验证。

## 数据来源

在线歌曲、歌词、封面等信息来自各音乐平台公开可访问的接口，由软件内置音源或你选择的“自定义源”返回；列表、播放记录、下载文件与设置保存在你的设备或你连接的同步服务中。

本应用不对第三方数据的准确性、合法性或可用性作任何保证。使用过程中可能产生版权数据，请在 24 小时内自行清除；请尊重版权、支持正版。

## 免责声明

因使用或无法使用本应用产生的任何直接、间接、特殊、偶然或结果性损害，由使用者自行承担。禁止在违反当地法律法规的情况下使用本应用。

本应用内使用的字体、图片等资源来源于互联网，相关权利归各自权利人所有。

## 本地构建

环境要求：Node.js、JDK 17、Android SDK（compileSdk 36）。

```bash
npm install
cd android
./gradlew assembleDebug
```

Debug 包输出目录：`android/app/build/outputs/apk/debug/`。

## 上游与许可

- 上游项目：<https://github.com/lyswhut/lx-music-mobile>
- 上游作者：落雪无痕（lyswhut）
- 许可证：[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)

本仓库保留上游项目在许可证要求下的署名与许可声明。上游项目自身的协议与文档请以其官方仓库为准。
