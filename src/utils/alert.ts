import { Alert } from 'react-native'
import { Navigation } from 'react-native-navigation'

import { ALERT_DIALOG } from '@/navigation/screenNames'
import { getThemePageColor, resolveThemeStyle } from '@/theme'
import settingState from '@/store/setting/state'
import commonState from '@/store/common/state'
import { getTopModalLayer, isModalLayerActive, subscribeModalLayer } from '@/utils/modalLayer'
import { getLastPressPoint, type PressPoint } from '@/utils/pressPoint'

export type AlertActionVariant = 'default' | 'outline' | 'ghost'

export interface AlertAction {
  text: string
  variant?: AlertActionVariant
  value?: string
}

export interface AlertOptions {
  title: string
  message: string
  actions: AlertAction[]
  /** 点击遮罩 / 返回键时返回的值 */
  cancelValue?: string
  /**
   * 已有弹窗在等待时，本次请求被自动放弃时返回的值。默认与 cancelValue
   * 相同以兼容旧调用方；需要区分“用户取消”和“被并发请求挤掉”的调用方
   * 可传入独立值（例如 'busy'）。
   */
  busyValue?: string
  bgClose?: boolean
}

type Resolver = (value?: string) => void

interface AlertRequest {
  token: string
  options: AlertOptions
  resolve: Resolver
  /**
   * modal: 渲染在最顶层 Modal 的同一个窗口内（不会被该 Modal 遮挡）
   * root: 渲染在应用根页面挂载的 GlobalAlert 窗口内
   */
  mode: 'modal' | 'root'
  layerId?: string
  /** 触发弹窗的屏幕坐标，用于“从哪里来、回哪里去”的展开动画 */
  origin: PressPoint | null
}

const resolvers = new Map<string, Resolver>()
let tokenSeed = 0
/** 同一时间只展示一个弹窗，避免连续触发时叠加 */
let activeToken: string | null = null

let pendingRequest: AlertRequest | null = null
const hostListeners = new Set<() => void>()

const emitHostChange = () => {
  for (const listener of hostListeners) listener()
}

export const subscribeAlertHost = (listener: () => void) => {
  hostListeners.add(listener)
  return () => {
    hostListeners.delete(listener)
  }
}

export const getPendingAlert = () => pendingRequest

export const resolveModalAlert = (token: string, value?: string) => {
  if (!pendingRequest || pendingRequest.token !== token) return
  const { resolve } = pendingRequest
  pendingRequest = null
  emitHostChange()
  if (activeToken === token) activeToken = null
  resolve(value)
}

export const resolveAlert = (token: string, value?: string) => {
  const resolve = resolvers.get(token)
  if (!resolve) return
  resolvers.delete(token)
  if (activeToken === token) activeToken = null
  resolve(value)
}

interface AlertCloser {
  bgClose: boolean
  cancelValue?: string
  close: (value?: string) => void
}

let alertCloser: (AlertCloser & { layerId: string }) | null = null

export const registerAlertCloser = (layerId: string, closer: AlertCloser | null) => {
  if (closer == null) {
    if (alertCloser?.layerId === layerId) alertCloser = null
    return
  }
  alertCloser = { layerId, ...closer }
}

export const hasAlertForLayer = (layerId: string) => {
  return pendingRequest != null && pendingRequest.mode === 'modal' && pendingRequest.layerId === layerId
}

/**
 * Modal 收到返回键时调用。返回 true 表示本次返回键已被确认弹窗消费。
 */
export const closeAlertForLayer = (layerId: string) => {
  if (!hasAlertForLayer(layerId)) return false
  if (alertCloser != null && alertCloser.layerId === layerId && alertCloser.bgClose) {
    alertCloser.close(alertCloser.cancelValue)
  }
  return true
}

// 宿主 Modal 被关闭时，把弹窗迁移到新的最顶层 Modal，或退回根页面宿主
const handleLayerChange = () => {
  if (!pendingRequest || pendingRequest.mode !== 'modal' || !pendingRequest.layerId) return
  if (isModalLayerActive(pendingRequest.layerId)) return
  const topLayer = getTopModalLayer()
  pendingRequest = {
    ...pendingRequest,
    mode: topLayer ? 'modal' : 'root',
    layerId: topLayer ?? undefined,
  }
  emitHostChange()
}

subscribeModalLayer(handleLayerChange)

// 根视图尚未就绪时（例如启动早期的致命错误），退回系统弹窗，至少不让用户卡死
const fallbackAlert = async(options: AlertOptions) => new Promise<string | undefined>((resolve) => {
  Alert.alert(
    options.title,
    options.message,
    options.actions.map(action => ({
      text: action.text,
      onPress: () => { resolve(action.value) },
    })),
    {
      cancelable: options.bgClose !== false,
      onDismiss: () => { resolve(options.cancelValue) },
    },
  )
})

const showOverlayAlert = async(token: string, options: AlertOptions) => new Promise<string | undefined>((resolve) => {
  resolvers.set(token, resolve)
  Navigation.showOverlay({
    component: {
      name: ALERT_DIALOG,
      passProps: { token, ...options },
      options: {
        layout: {
          componentBackgroundColor: 'transparent',
        },
        overlay: {
          interceptTouchOutside: true,
        },
        statusBar: {
          drawBehind: true,
          visible: true,
          style: 'light',
          backgroundColor: 'transparent',
        },
        navigationBar: {
          backgroundColor: getThemePageColor(
            resolveThemeStyle(settingState.setting['theme.style'], settingState.setting['theme.switch'] ?? true),
            (settingState.setting['theme.switch'] ?? true) && settingState.setting['theme.dynamicColor'] ? commonState.themeSeed : null,
            settingState.setting['theme.dynamicColorSource'],
          ),
        },
      },
    },
  }).catch((err) => {
    console.warn('showAlert fallback:', err)
    resolvers.delete(token)
    if (activeToken === token) activeToken = null
    void fallbackAlert(options).then(resolve)
  })
})

export const showAlert = async(options: AlertOptions) => {
  // 已有弹窗在等待用户操作时，后来的请求按取消处理，保证调用方不会被卡住。
  // 调用方可用 busyValue 区分“用户取消”和“被并发请求挤掉”。
  if (activeToken) return Promise.resolve(options.busyValue ?? options.cancelValue)
  const token = `alert_${Date.now()}_${++tokenSeed}`
  activeToken = token
  const origin = getLastPressPoint(1000)

  return new Promise<string | undefined>((resolve) => {
    // 优先渲染在最顶层 Modal 的同一个窗口内，避免被该 Modal 窗口遮挡
    const topLayer = getTopModalLayer()
    if (topLayer) {
      pendingRequest = { token, options, resolve, origin, mode: 'modal', layerId: topLayer }
      emitHostChange()
      return
    }
    // 其次由根页面的 AlertHost 渲染（RN Modal 窗口始终在 RNN 页面上方）
    if (hostListeners.size > 0) {
      pendingRequest = { token, options, resolve, origin, mode: 'root' }
      emitHostChange()
      return
    }
    // 根页面尚未就绪时退回 RNN overlay
    void showOverlayAlert(token, options).then(resolve)
  })
}
