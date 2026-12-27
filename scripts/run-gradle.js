'use strict'

const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const androidDir = path.join(root, 'android')
const distDir = path.join(root, 'dist')
const apkOutputRoot = path.join(androidDir, 'app', 'build', 'outputs', 'apk')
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

function collectBuildArtifacts(tasks) {
  const variants = new Set()
  for (const task of tasks) {
    const name = task.split(':').pop()
    const match = /^assemble([A-Za-z]+)?$/.exec(name)
    if (!match) continue
    if (match[1]) variants.add(match[1][0].toLowerCase() + match[1].slice(1))
    else {
      variants.add('debug')
      variants.add('release')
    }
  }
  return variants
}

/**
 * All final APKs live in <repo>/dist. Gradle still produces them under
 * android/app/build/outputs/apk; move them out after a successful assemble so
 * the repo has a single, predictable artifact directory.
 */
function publishBuildArtifacts(tasks) {
  const variants = collectBuildArtifacts(tasks)
  const hasClean = tasks.some(task => task.split(':').pop() === 'clean')

  if (variants.size > 0) {
    fs.mkdirSync(distDir, { recursive: true })
    for (const variant of variants) {
      const sourceDir = path.join(apkOutputRoot, variant)
      if (!fs.existsSync(sourceDir)) continue
      for (const name of fs.readdirSync(sourceDir)) {
        if (!name.endsWith('.apk')) continue
        const source = path.join(sourceDir, name)
        const target = path.join(distDir, name)
        fs.rmSync(target, { force: true })
        fs.renameSync(source, target)
        console.log(`[build] artifact -> ${path.relative(root, target)}`)
      }
    }
    return
  }

  if (hasClean && fs.existsSync(distDir)) {
    fs.rmSync(distDir, { recursive: true, force: true })
    console.log('[build] cleared dist/')
  }
}

async function main() {
  let exitCode = 1
  try {
    exitCode = await runGradle(tasks)
    if (exitCode === 0) {
      try {
        publishBuildArtifacts(tasks)
      } catch (err) {
        console.error('[build] failed to publish build artifacts:', err?.message ?? err)
        exitCode = 1
      }
    }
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
