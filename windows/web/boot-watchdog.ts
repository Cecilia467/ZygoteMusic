// Boot watchdog for the UWP/Web entry (audit S-08).
//
// The splash is removed and `__ZYGOTE_READY__` is set only once the app has
// really booted: the navigation root is mounted, the nav bridge exists and no
// boot error was collected. A bare timeout is never treated as success — it
// keeps the splash/error overlay visible and appends a timeout message with
// the errors collected so far. The watchdog keeps polling after a timeout so a
// late successful boot (slow device) can still clean up its own timeout note.
//
// DOM/window are injected so this logic is unit-testable with `node --test`.

export const BOOT_TIMEOUT_MS = 20000
export const BOOT_TIMEOUT_TEXT = '启动超时：应用在 '

export interface BootWatchdogOptions {
  timeoutMs?: number
  intervalMs?: number
  /** Called once when the boot times out; used to forward diagnostics to the native log. */
  onTimeout?: (message: string) => void
}

export interface BootWatchdogHandle {
  stop(): void
}

export function installBootWatchdog(win: any, doc: any, options: BootWatchdogOptions = {}): BootWatchdogHandle {
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : BOOT_TIMEOUT_MS
  const intervalMs = typeof options.intervalMs === 'number' && options.intervalMs > 0 ? options.intervalMs : 60
  const splashStart = Date.now()
  let timeoutMessage: string | null = null
  let timeoutReported = false
  let stopped = false

  const readErrors = (): string[] => {
    const errors = win.__ZYGOTE_BOOT_ERRORS__
    return Array.isArray(errors) ? errors : []
  }
  const removeSplash = () => {
    const splash = doc.getElementById('boot-splash')
    if (!splash) return
    splash.style.transition = 'opacity 180ms ease-out'
    splash.style.opacity = '0'
    setTimeout(() => { if (splash.parentNode) splash.parentNode.removeChild(splash) }, 200)
  }
  const clearBootError = () => {
    const bootError = doc.getElementById('boot-error')
    if (!bootError) return
    bootError.style.display = 'none'
    bootError.textContent = ''
  }
  const reportTimeout = (errors: string[]) => {
    timeoutReported = true
    win.__ZYGOTE_BOOT_TIMED_OUT__ = true
    const seconds = Math.round(timeoutMs / 1000)
    const collected = errors.slice()
    timeoutMessage = BOOT_TIMEOUT_TEXT + seconds + ' 秒内未完成启动（可能卡在初始化、资源加载或网络请求）。' +
      (collected.length ? '\n已收集的启动错误：\n' + collected.join('\n') : '\n未捕获到具体错误；请检查网络/存储后重试。')
    // showBootError (index.html) appends to __ZYGOTE_BOOT_ERRORS__ and the red
    // overlay; fall back to writing the overlay directly if it is unavailable.
    if (typeof win.__ZYGOTE_BOOT_ERROR__ === 'function') {
      win.__ZYGOTE_BOOT_ERROR__(timeoutMessage)
    } else {
      errors.push(timeoutMessage)
      const bootError = doc.getElementById('boot-error')
      if (bootError) {
        bootError.style.display = 'block'
        bootError.textContent += timeoutMessage + '\n'
      }
    }
    try {
      options.onTimeout?.(timeoutMessage + (collected.length ? ' | errors: ' + collected.join(' || ') : ''))
    } catch {}
  }
  const tick = () => {
    if (stopped) return
    const nav = win.__ZYGOTE_NAV__
    const root = doc.getElementById('zygote-nav-root')
    const mounted = !!(root && root.childElementCount > 0)
    const errors = readErrors()
    // A timeout note we injected ourselves does not count as a boot failure if
    // the app finishes booting later (slow device): clean it up then.
    const onlyTimeoutMessage = timeoutMessage != null && errors.length === 1 && errors[0] === timeoutMessage
    if (mounted && nav && (errors.length === 0 || onlyTimeoutMessage)) {
      stopped = true
      clearInterval(timer)
      removeSplash()
      win.__ZYGOTE_READY__ = true
      win.__ZYGOTE_BOOT_TIMED_OUT__ = false
      if (onlyTimeoutMessage) errors.length = 0
      clearBootError()
      return
    }
    if (timeoutReported || Date.now() - splashStart <= timeoutMs) return
    reportTimeout(errors)
  }
  const timer = setInterval(tick, intervalMs)
  return {
    stop() {
      stopped = true
      clearInterval(timer)
    },
  }
}
