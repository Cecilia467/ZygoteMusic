import { Alert, DevMenu, DevSettings, TurboModuleRegistry, type TurboModule } from 'react-native'

// RN 0.88 的公开 LogBox API 没有提供选中日志或监听通知点击的方法。
interface Issue {
  level: 'warn' | 'error' | 'fatal' | 'syntax'
  category: string
  message: { content: string }
  onNotificationPress?: (() => void) | null
}

interface LogBoxState {
  logs: Set<Issue>
  selectedLogIndex: number
}

interface LogBoxData {
  observe: (listener: (state: LogBoxState) => void) => { unsubscribe: () => void }
  setSelectedLog: (index: number) => void
}

interface SourceCode extends TurboModule {
  getConstants: () => { scriptURL: string }
}

interface NativeDevSettings extends TurboModule {
  openDebugger?: () => void
  toggleElementInspector?: () => void
}

// 表示当前 JS 的加载来源，不代表 Metro 此刻仍然在线。
export const isMetroBundle = () => {
  if (!__DEV__) return false
  try {
    const source = TurboModuleRegistry.get<SourceCode>('SourceCode')
    return /^https?:\/\//.test(source?.getConstants().scriptURL ?? '')
  } catch {
    return false
  }
}

// 原生接口没有成功回调，true 只表示请求已发出。
export const runDebugAction = (action: 'menu' | 'inspector' | 'reload' | 'devtools') => {
  if (!__DEV__) return false
  try {
    switch (action) {
      case 'menu':
        DevMenu.show()
        break
      case 'reload':
        DevSettings.reload()
        break
      case 'inspector':
      case 'devtools': {
        // 对内置 bundle 请求打开电脑端 DevTools 会再产生一条警告。
        if (action === 'devtools' && !isMetroBundle()) return false
        const settings = TurboModuleRegistry.get<NativeDevSettings>('DevSettings')
        const method = action === 'inspector' ? 'toggleElementInspector' : 'openDebugger'
        if (typeof settings?.[method] !== 'function') return false
        settings[method]()
        break
      }
    }
    return true
  } catch {
    return false
  }
}

let logBox: LogBoxData | undefined
let current: LogBoxState | undefined

if (__DEV__) {
  // Fusebox 默认把所有警告折叠成一次性的“Open debugger to view warnings”，
  // 点击只请求电脑端打开 DevTools。保留 LogBox 原始消息、堆栈和后续警告。
  const runtime = global as typeof global & { __FUSEBOX_HAS_FULL_CONSOLE_SUPPORT__?: boolean }
  runtime.__FUSEBOX_HAS_FULL_CONSOLE_SUPPORT__ = false
  // 由 Metro 解析到 RN 已加载的同一份日志数据，仅开发包使用。
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  logBox = require('zygote-logbox-data') as LogBoxData
  logBox.observe(state => {
    current = state
    for (const issue of state.logs) {
      if (issue.level !== 'warn' && issue.level !== 'error') continue
      if (issue.onNotificationPress && issue.category !== 'fusebox-warnings-migration') continue
      issue.onNotificationPress = () => {
        if (!openDebugger(issue)) Alert.alert(issue.level, issue.message.content)
      }
    }
  })
}

// 返回值仅表示是否有本机详情可展示，Metro 的打开请求没有成功回调。
export const openDebugger = (issue?: Issue) => {
  if (!__DEV__ || !logBox || !current) return false
  const logs = Array.from(current.logs)
  const index = issue ? logs.indexOf(issue) : logs.length - 1
  const canInspect = index >= 0 && TurboModuleRegistry.get('LogBox') != null
  if (canInspect) {
    // 原生窗口未能显示或被系统关闭时，JS 可能仍保留选中项。
    // LogBox 仅在从未选中切换到选中时调用原生 show()。
    if (current.selectedLogIndex >= 0) logBox.setSelectedLog(-1)
    logBox.setSelectedLog(index)
  }
  runDebugAction('devtools')
  return canInspect
}
