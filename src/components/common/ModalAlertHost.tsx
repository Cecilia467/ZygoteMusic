import { useEffect, useRef, useSyncExternalStore } from 'react'

import AlertContent, { type AlertContentType } from './AlertContent'
import {
  getPendingAlert,
  registerAlertCloser,
  resolveModalAlert,
  subscribeAlertHost,
} from '@/utils/alert'

interface Props {
  /** 当前 Modal 在 modalLayer 中的层级 id */
  layerId: string
}

/**
 * 确认弹窗宿主：渲染在 Modal 自己的窗口内、Modal 内容之上。
 * 因为与被遮挡的弹窗处于同一个窗口，所以不存在多窗口层叠顺序问题。
 */
export default ({ layerId }: Props) => {
  const request = useSyncExternalStore(subscribeAlertHost, getPendingAlert, getPendingAlert)
  const contentRef = useRef<AlertContentType>(null)
  const activeRequest = request && request.mode === 'modal' && request.layerId === layerId ? request : null

  useEffect(() => {
    if (!activeRequest) return
    // 返回键由 Modal 的 onRequestClose 转发到这里，先播放收起动画再结束
    registerAlertCloser(layerId, {
      bgClose: activeRequest.options.bgClose !== false,
      cancelValue: activeRequest.options.cancelValue,
      close: (value) => { contentRef.current?.close(value) },
    })
    return () => { registerAlertCloser(layerId, null) }
  }, [activeRequest, layerId])

  if (!activeRequest) return null

  return (
    <AlertContent
      key={activeRequest.token}
      ref={contentRef}
      origin={activeRequest.origin}
      title={activeRequest.options.title}
      message={activeRequest.options.message}
      actions={activeRequest.options.actions}
      bgClose={activeRequest.options.bgClose}
      cancelValue={activeRequest.options.cancelValue}
      onClosed={(value) => { resolveModalAlert(activeRequest.token, value) }}
    />
  )
}
