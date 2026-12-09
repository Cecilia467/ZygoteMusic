import { useEffect, useRef } from 'react'
import { BackHandler } from 'react-native'
import { Navigation } from 'react-native-navigation'

import AlertContent, { type AlertContentType } from '@/components/common/AlertContent'
import { resolveAlert, type AlertAction } from '@/utils/alert'

export interface AlertDialogProps {
  componentId: string
  token: string
  title?: string
  message?: string
  actions?: AlertAction[]
  cancelValue?: string
  bgClose?: boolean
}

export default ({
  componentId,
  token,
  title = '',
  message = '',
  actions = [],
  cancelValue,
  bgClose = true,
}: AlertDialogProps) => {
  const contentRef = useRef<AlertContentType>(null)

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (bgClose) contentRef.current?.close(cancelValue)
      return true
    })
    return () => { subscription.remove() }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <AlertContent
      ref={contentRef}
      title={title}
      message={message}
      actions={actions}
      bgClose={bgClose}
      cancelValue={cancelValue}
      onClosed={(value) => {
        resolveAlert(token, value)
        void Navigation.dismissOverlay(componentId)
      }}
    />
  )
}
