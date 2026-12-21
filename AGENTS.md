# Agent 规则

## 默认交付

- 本仓库的代码改动完成后，除非用户另有说明，默认执行下方验证、使用 `npm run pack` 构建 Release APK、按功能分批提交本次改动并推送到 `origin` 的当前分支。
- 验证或构建失败时先修复或报告阻塞，不带错推送。不强制推送，不提交无关变更、密钥或构建产物。完成后核对远端提交并提供 APK 链接。

## 构建

- **构建/打包任务结束后，必须主动结束构建进程以节约内存。**
  - Gradle 任务（`assembleDebug`、`assembleRelease`、`clean` 等）结束后执行 `cd android && gradlew.bat --stop` 关闭 Gradle/Kotlin 守护进程。
  - 使用仓库脚本 `npm run pack:debug` / `npm run pack` 时已自动执行上述清理；如果手动运行了 Gradle 或其他构建命令，也要在结束后自行清理。
  - 如果构建过程中额外启动过后台进程（例如 Metro、文件监视器），构建结束后同样要结束它们。
  - 清理后再确认没有残留的 `java` / `node` 构建进程。

## 验证

- 代码改动后至少运行 `npx tsc --noEmit`、`npm run lint` 和 `node --test tests`。
- Android 构建产物位于 `android/app/build/outputs/apk/`。
