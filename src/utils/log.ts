import { temporaryDirectoryPath, existsFile, appendFile, unlink, writeFile, readFile } from '@/utils/fs'
import { Platform } from 'react-native'

/**
 * 全局日志模块
 *
 * 设计目标：
 * - 发布版本也强制开启 info 级别的详细日志，方便定位线上问题；
 * - 同时捕获 console.log/info/warn/error/debug，保证第三方库与业务日志都能落盘；
 * - 写入采用批量追加，避免频繁 I/O 影响播放与列表滚动；
 * - 初始化完成前的日志先进入内存缓冲，初始化后统一写入文件。
 */

const logPath = temporaryDirectoryPath + '/error.log'
// Web/UWP records warnings and errors only. Forced info logging wrote every HTTP
// request/state note through the WebView bridge to a file (dozens of RPCs and
// extra memory per interaction); errors stay visible in the app's error-log viewer.
const IS_WEB = (Platform as any)?.OS === 'web'
const MAX_MEMORY_LOGS = IS_WEB ? 300 : 2000
const WRITE_DELAY = IS_WEB ? 800 : 200

const LEVEL_VALUE = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
} as const

export type LogLevel = keyof typeof LEVEL_VALUE

/** 全局强制最低日志级别：info 及以上全部记录 */
const FORCE_MIN_LEVEL: LogLevel = IS_WEB ? 'warn' : 'info'

interface LogEntry {
  time: string
  level: LogLevel
  text: string
}

const memoryLogs: LogEntry[] = []
let tempLogs: LogEntry[] | null = []
let isInitialized = false
let isConsoleInstalled = false

let flushTimer: ReturnType<typeof setTimeout> | null = null
let pendingLines: string[] = []
let writePromise: Promise<void> | null = null
let isClearing = false

const originalConsole = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  debug: console.debug.bind(console),
}

const formatArg = (arg: unknown): string => {
  if (typeof arg == 'string') return arg
  if (arg instanceof Error) return arg.stack ?? `${arg.name}: ${arg.message}`
  if (arg === null) return 'null'
  if (arg === undefined) return 'undefined'
  switch (typeof arg) {
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(arg)
    case 'function':
      return `[Function ${arg.name || 'anonymous'}]`
    case 'symbol':
      return arg.toString()
    default:
      try {
        return JSON.stringify(arg)
      } catch {
        return String(arg)
      }
  }
}

const formatArgs = (args: unknown[]): string => args.map(formatArg).join(' ')

const formatLine = (entry: LogEntry) => `${entry.time} [${entry.level.toUpperCase()}] ${entry.text}`

const scheduleFlush = () => {
  if (flushTimer != null || !isInitialized) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    void flushPending()
  }, WRITE_DELAY)
}

const flushPending = async(): Promise<void> => {
  if (!isInitialized || isClearing || writePromise != null || !pendingLines.length) return
  const chunk = pendingLines.join('\n') + '\n'
  pendingLines = []
  const promise = appendFile(logPath, chunk).catch((err) => {
    originalConsole.error('write log failed', err)
  }).finally(() => {
    if (writePromise === promise) writePromise = null
    if (pendingLines.length && !isClearing) scheduleFlush()
  })
  writePromise = promise
  await promise
}

const appendMessage = (level: LogLevel, text: string) => {
  if (!text) return
  const entry: LogEntry = {
    time: new Date().toISOString(),
    level,
    text,
  }
  memoryLogs.push(entry)
  if (memoryLogs.length > MAX_MEMORY_LOGS) memoryLogs.splice(0, memoryLogs.length - MAX_MEMORY_LOGS)

  if (!isInitialized) {
    tempLogs?.push(entry)
    return
  }
  pendingLines.push(formatLine(entry))
  scheduleFlush()
}

const installConsoleInterceptor = () => {
  if (isConsoleInstalled) return
  isConsoleInstalled = true

  const patch = (method: 'log' | 'debug' | 'warn' | 'error', level: LogLevel, origin: (...args: any[]) => void) => {
    console[method] = (...args: unknown[]) => {
      // 低于强制级别（如 debug）的日志只输出到控制台，不落盘
      if (!isLevelEnabled(level)) {
        // Web/UWP: skip echoing high-volume info/debug logs to the EdgeHTML console too.
        if (!IS_WEB) origin(...args)
        return
      }
      {
        const text = formatArgs(args)
        // 忽略 React Native 的样式化日志
        if (!text.startsWith('%c')) appendMessage(level, text)
      }
      origin(...args)
    }
  }

  patch('log', 'info', originalConsole.log)
  patch('debug', 'debug', originalConsole.debug)
  patch('warn', 'warn', originalConsole.warn)
  patch('error', 'error', originalConsole.error)
}

const isLevelEnabled = (level: LogLevel) => LEVEL_VALUE[level] >= LEVEL_VALUE[FORCE_MIN_LEVEL]

const write = (level: LogLevel, args: unknown[], echo: boolean) => {
  if (!isLevelEnabled(level)) return
  const text = formatArgs(args)
  if (!text || text.startsWith('%c')) return
  appendMessage(level, text)
  if (!echo) return
  switch (level) {
    case 'debug':
      originalConsole.debug(text)
      break
    case 'warn':
      originalConsole.warn(text)
      break
    case 'error':
      originalConsole.error(text)
      break
    case 'info':
    default:
      originalConsole.info(text)
      break
  }
}

export const init = async() => {
  installConsoleInterceptor()
  try {
    if (!await existsFile(logPath)) await writeFile(logPath, '')
    isInitialized = true
    if (tempLogs?.length) {
      pendingLines.push(...tempLogs.map(formatLine))
      tempLogs = null
    }
    await flushPending()
  } catch (err) {
    originalConsole.error('init log failed', err)
  }
}

// 本次运行的快照也包含尚未落盘的日志；限制单次渲染量，最新条目置顶。
export const getRecentLogs = () => memoryLogs.slice(-100).reverse().map(formatLine)

export const getLogs = async() => {
  try {
    if (isInitialized) {
      await flushPending()
      // `flushPending` returns immediately when another append is already in
      // flight; wait for it so the freshly produced log lines are included.
      if (writePromise) await writePromise
      if (pendingLines.length) await flushPending()
    }
    return await readFile(logPath)
  } catch (err) {
    originalConsole.error('read log failed', err)
    return memoryLogs.map(formatLine).join('\n')
  }
}

export const clearLogs = async() => {
  pendingLines = []
  memoryLogs.length = 0
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
  isClearing = true
  try {
    // An append started before the clear must finish before the file is
    // truncated; otherwise its old chunk lands after the truncate and the
    // cleared log appears again.
    if (writePromise) await writePromise
    await unlink(logPath)
    await writeFile(logPath, '')
  } catch (err) {
    originalConsole.error('clear log failed', err)
  } finally {
    isClearing = false
    if (pendingLines.length) scheduleFlush()
  }
}

export const getLogPath = () => logPath

export const log = {
  log(...args: unknown[]) {
    write('info', args, true)
  },
  debug(...args: unknown[]) {
    write('debug', args, true)
  },
  info(...args: unknown[]) {
    write('info', args, true)
  },
  warn(...args: unknown[]) {
    write('warn', args, true)
  },
  error(...args: unknown[]) {
    write('error', args, true)
  },
}

// 尽早安装 console 拦截，保证启动阶段的日志也被记录
installConsoleInterceptor()
