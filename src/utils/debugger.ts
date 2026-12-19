import { Alert, TurboModuleRegistry, type TurboModule } from 'react-native'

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

const openDevTools = () => {
  try {
    // 内置 bundle 也会提供 DevSettings，但请求发给不存在的 Metro 只会再产生一条警告。
    const source = TurboModuleRegistry.get<SourceCode>('SourceCode')
    if (!/^https?:\/\//.test(source?.getConstants().scriptURL ?? '')) return
    TurboModuleRegistry.get<TurboModule & { openDebugger?: () => void }>('DevSettings')?.openDebugger?.()
  } catch {
    // 原生调试接口不可用时仍可使用设备上的 LogBox。
  }
}

let logBox: LogBoxData | undefined
let current: LogBoxState | undefined

if (__DEV__) {
  // Fusebox 默认把所有警告折叠成一次性的“Open debugger to view warnings”，
  // 点击只请求电脑端打开 DevTools。保留 LogBox 原始消息、堆栈和后续警告。
  const runtime = global as typeof global & { __FUSEBOX_HAS_FULL_CONSOLE_SUPPORT__?: boolean }
  runtime.__FUSEBOX_HAS_FULL_CONSOLE_SUPPORT__ = false
  // 仅在开发包加载 RN 内部模块，避免将调试 UI 引入发布包。
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  logBox = require('react-native/Libraries/LogBox/Data/LogBoxData') as LogBoxData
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
  openDevTools()
  return canInspect
}
