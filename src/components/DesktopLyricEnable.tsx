import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { AppState } from 'react-native'

import ConfirmAlert, { type ConfirmAlertType } from '@/components/common/ConfirmAlert'

import { toast } from '@/utils/tools'

import { useI18n } from '@/lang'
import { checkDesktopLyricOverlayPermission, hideDesktopLyric, openDesktopLyricOverlayPermissionActivity, showDesktopLyric } from '@/core/desktopLyric'
import { updateSetting } from '@/core/common'

export interface DesktopLyricEnableType {
  setEnabled: (enabled: boolean) => void
}

export default forwardRef<DesktopLyricEnableType, {}>((props, ref) => {
  const t = useI18n()
  const [visible, setVisible] = useState(false)
  // const setIsShowDesktopLyric = useDispatch('common', 'setIsShowDesktopLyric')
  const confirmAlertRef = useRef<ConfirmAlertType>(null)
  // 已发起开启请求但尚未成功（通常是缺少悬浮窗权限，等待用户从系统授权页返回后重试）
  const pendingEnableRef = useRef(false)

  const handleShowModal = useCallback(() => {
    setVisible(true)
    requestAnimationFrame(() => {
      confirmAlertRef.current?.setVisible(true)
    })
  }, [])

  const handleChangeEnableDesktopLyric = useCallback(async(isEnable: boolean) => {
    if (isEnable) {
      try {
        await checkDesktopLyricOverlayPermission()
        await showDesktopLyric()
      } catch (err) {
        console.log(err)
        // 权限检查或显示失败时不能把开关写成已开启：保持/恢复 false，并记录待重试
        pendingEnableRef.current = true
        updateSetting({ 'desktopLyric.enable': false })
        handleShowModal()
        return
      }
      // 只有权限检查与悬浮窗显示都成功后才写入 enable=true
      pendingEnableRef.current = false
      updateSetting({ 'desktopLyric.enable': true })
      return
    }
    pendingEnableRef.current = false
    try {
      await hideDesktopLyric()
    } catch (err) {
      console.log(err)
    }
    updateSetting({ 'desktopLyric.enable': false })
  }, [handleShowModal])

  useImperativeHandle(ref, () => ({
    setEnabled(enabled) {
      void handleChangeEnableDesktopLyric(enabled)
    },
  }), [handleChangeEnableDesktopLyric])

  // 从系统悬浮窗授权页返回应用后：若之前已请求开启，重新检查权限并显示悬浮窗
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state != 'active' || !pendingEnableRef.current) return
      pendingEnableRef.current = false
      void handleChangeEnableDesktopLyric(true)
    })
    return () => {
      subscription.remove()
    }
  }, [handleChangeEnableDesktopLyric])

  const handleTipsCancel = () => {
    pendingEnableRef.current = false
    updateSetting({ 'desktopLyric.enable': false })
    toast(t('disagree_tip'), 'long')
  }
  const handleTipsConfirm = () => {
    pendingEnableRef.current = true
    confirmAlertRef.current?.setVisible(false)
    void openDesktopLyricOverlayPermissionActivity().catch((err) => {
      console.log(err)
    })
  }

  return (
    visible
      ? (
          <ConfirmAlert
            ref={confirmAlertRef}
            title={t('dialog_title_desktop_lyric_permission')}
            onCancel={handleTipsCancel}
            onConfirm={handleTipsConfirm}
            bgHide={false}
            closeBtn={false}
            cancelText={t('disagree')}
            confirmText={t('agree_go')}
            text={t('setting_lyric_desktop_permission_tip')} />
        )
      : null
  )
})
