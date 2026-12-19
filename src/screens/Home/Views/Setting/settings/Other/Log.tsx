import { memo, useRef, useState, useEffect } from 'react'
import { View } from 'react-native'
import { getLogs, clearLogs, getRecentLogs } from '@/utils/log'
import { openDebugger } from '@/utils/debugger'

import SubTitle from '../../components/SubTitle'
import Button from '../../components/Button'
import { createStyle, toast } from '@/utils/tools'
import ConfirmAlert, { type ConfirmAlertType } from '@/components/common/ConfirmAlert'
import { useI18n } from '@/lang'
import Text from '@/components/common/Text'

export default memo(() => {
  const t = useI18n()
  const alertRef = useRef<ConfirmAlertType>(null)
  const debuggerRef = useRef<ConfirmAlertType>(null)
  const [logText, setLogText] = useState('')
  const [recentLogs, setRecentLogs] = useState('')
  const isUnmountedRef = useRef(true)

  const getErrorLog = () => {
    void getLogs().then(log => {
      if (isUnmountedRef.current) return
      const logArr = log.split(/^----lx log----\n|\n----lx log----\n|\n----lx log----$/)
      // console.log(logArr)
      logArr.reverse()
      setLogText(logArr.join('\n\n').replace(/^\n+|\n+$/, ''))
    })
  }

  const openLogModal = () => {
    getErrorLog()
    alertRef.current?.setVisible(true)
  }

  const refreshDebugger = () => { setRecentLogs(getRecentLogs()) }
  const handleOpenDebugger = () => {
    if (openDebugger()) return
    refreshDebugger()
    debuggerRef.current?.setVisible(true)
  }

  const handleCleanLog = () => {
    void clearLogs().then(() => {
      toast(t('setting_other_log_tip_clean_success'))
      getErrorLog()
    })
  }

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])

  return (
    <>
      <SubTitle title={t('setting_other_log')}>
        <View style={styles.btn}>
          <Button onPress={openLogModal}>{t('setting_other_log_btn_show')}</Button>
          {__DEV__ && <Button onPress={handleOpenDebugger}>{t('setting_other_log_btn_debugger')}</Button>}
        </View>
      </SubTitle>
      {__DEV__ && (
        <ConfirmAlert
          ref={debuggerRef}
          title={t('debugger_session')}
          cancelText={t('setting_other_log_btn_hide')}
          confirmText={t('debugger_refresh')}
          onConfirm={refreshDebugger}
          onHide={() => { setRecentLogs('') }}
        >
          <Text selectable size={13}>{recentLogs || t('setting_other_log_tip_null')}</Text>
        </ConfirmAlert>
      )}
      <ConfirmAlert
        ref={alertRef}
        title={t('dialog_title_log')}
        cancelText={t('setting_other_log_btn_hide')}
        confirmText={t('setting_other_log_btn_clean')}
        onConfirm={handleCleanLog}
        showConfirm={!!logText}
        reverseBtn={true}
        >
        <View onStartShouldSetResponder={() => true}>
          {
            logText
              ? <Text selectable size={13}>{ logText }</Text>
              : <Text size={13}>{t('setting_other_log_tip_null')}</Text>
          }
        </View>
      </ConfirmAlert>
    </>
  )
})

const styles = createStyle({
  btn: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
})
