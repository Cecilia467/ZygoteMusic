import { memo, useRef, useState, useEffect } from 'react'
import { View } from 'react-native'
import { getLogs, clearLogs } from '@/utils/log'

import SubTitle from '../../components/SubTitle'
import { Button } from '@/components/ui/button'
import { toast } from '@/utils/tools'
import ConfirmAlert, { type ConfirmAlertType } from '@/components/common/ConfirmAlert'
import { useI18n } from '@/lang'
import { Text } from '@/components/ui/text'

export default memo(() => {
  const t = useI18n()
  const alertRef = useRef<ConfirmAlertType>(null)
  const [logText, setLogText] = useState('')
  const isUnmountedRef = useRef(true)

  const getErrorLog = () => {
    void getLogs().then(log => {
      if (isUnmountedRef.current) return
      // log.ts writes one entry per line as `<ISO time> [LEVEL] <text>` (stack
      // traces may span following lines). The old `----lx log----` separator
      // is no longer emitted anywhere, so splitting on it left a single
      // element and `reverse()` did nothing. Split on entry timestamps and
      // keep legacy separators working too.
      const normalized = log.replace(/\n?----lx log----\n?/g, '\n')
      const logArr = normalized.split(/(?=^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z \[(?:DEBUG|INFO|WARN|ERROR)\] )/m).filter(item => item.trim() !== '')
      logArr.reverse()
      setLogText(logArr.join('\n\n').replace(/^\n+|\n+$/, ''))
    })
  }

  const openLogModal = () => {
    getErrorLog()
    alertRef.current?.setVisible(true)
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
        <Button size="auto" className="self-start" onPress={openLogModal}>{t('setting_other_log_btn_show')}</Button>
      </SubTitle>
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
