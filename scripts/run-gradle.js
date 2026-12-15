'use strict'

const { spawn } = require('child_process')
const path = require('path')

const root = path.resolve(__dirname, '..')
const androidDir = path.join(root, 'android')
const isWindows = process.platform === 'win32'
const gradleCommand = isWindows ? 'gradlew.bat' : './gradlew'

const tasks = process.argv.slice(2)
if (!tasks.length) {
  console.error('Usage: node scripts/run-gradle.js <gradle tasks...>')
  process.exit(1)
}

/**
 * 运行 Gradle 任务。构建结束后必须调用 stopGradle()，
 * 主动结束 Gradle/Kotlin 守护进程，避免它们长时间占用内存。
 */
function runGradle(args, { quiet = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(gradleCommand, args, {
      cwd: androidDir,
      stdio: quiet ? 'ignore' : 'inherit',
      shell: isWindows,
    })
    child.on('error', reject)
    child.on('close', code => { resolve(code ?? 1) })
  })
}

async function stopGradleDaemons() {
  try {
    const code = await runGradle(['--stop'], { quiet: true })
    if (code === 0) console.log('[build] Gradle daemon stopped, memory released.')
  } catch (err) {
    console.warn('[build] failed to stop Gradle daemon:', err?.message ?? err)
  }
}

async function main() {
  let exitCode = 1
  try {
    exitCode = await runGradle(tasks)
  } catch (err) {
    console.error('[build] failed to run Gradle:', err?.message ?? err)
  } finally {
    // 无论构建成功还是失败都清理守护进程，避免残留占用内存
    await stopGradleDaemons()
  }
  process.exit(exitCode)
}

main().catch((err) => {
  console.error('[build] unexpected error:', err?.message ?? err)
  process.exit(1)
})
