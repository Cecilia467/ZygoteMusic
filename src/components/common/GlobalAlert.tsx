import { useRef, useSyncExternalStore } from 'react'
import { Modal } from 'react-native'

import AlertContent, { type AlertContentType } from './AlertContent'
import { getPendingAlert, resolveModalAlert, subscribeAlertHost } from '@/utils/alert'

/**
 * 根页面弹窗宿主：没有可用的 Modal 窗口时，用 RN Modal 渲染确认框。
 * 如果当前有打开的 Modal，则确认框会直接渲染到那个 Modal 窗口内（见 ModalAlertHost），
 * 这里只处理无弹窗场景。
 */
export default () => {
  const request = useSyncExternalStore(subscribeAlertHost, getPendingAlert, getPendingAlert)
  const contentRef = useRef<AlertContentType>(null)

  if (!request || request.mode !== 'root') return null

  const { token, options, origin } = request

  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      hardwareAccelerated
      onRequestClose={() => {
        if (options.bgClose === false) return
        contentRef.current?.close(options.cancelValue)
      }}
    >
      <AlertContent
        key={token}
        ref={contentRef}
        origin={origin}
        title={options.title}
        message={options.message}
        actions={options.actions}
        bgClose={options.bgClose}
        cancelValue={options.cancelValue}
        onClosed={(value) => { resolveModalAlert(token, value) }}
      />
    </Modal>
  )
}
