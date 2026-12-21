import { memo, useRef, useState, type ComponentRef } from 'react'
import { ScrollView, View } from 'react-native'
import Dialog, { type DialogType } from '@/components/common/Dialog'
import { Text } from '@/components/ui/text'
import { Separator } from '@/components/ui/separator'
import { useI18n } from '@/lang'
import { isMetroBundle, runDebugAction } from '@/utils/debugger'
import { getRecentLogs } from '@/utils/log'
import { clipboardWriteText, confirmDialog, toast } from '@/utils/tools'
import { Button } from '@/components/ui/button'
import SubTitle from '../../components/SubTitle'

export default memo(() => {
  const t = useI18n()
  const sessionRef = useRef<DialogType>(null)
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
  const [recentLogs, setRecentLogs] = useState<string[]>([])
  const refresh = () => {
    setRecentLogs(getRecentLogs())
    scrollRef.current?.scrollTo({ y: 0, animated: false })
  }
  const showSession = () => {
    refresh()
    sessionRef.current?.setVisible(true)
  }
  const copySession = () => {
    clipboardWriteText(recentLogs.join('\n'))
    toast(t('copy_name_tip'))
  }
  const run = (action: 'menu' | 'inspector' | 'reload') => {
    if (!runDebugAction(action)) toast(t('debugger_unavailable'))
  }
  const reload = async() => {
    if (await confirmDialog({ title: t('debugger_reload'), message: t('debugger_reload_confirm') })) run('reload')
  }

  return (
    <SubTitle title={t('debugger_title')}>
      <Text variant="muted" className="mb-3">{t(isMetroBundle() ? 'debugger_metro' : 'debugger_embedded')}</Text>
      <View className="flex-row flex-wrap gap-2">
        <Button size="auto" onPress={showSession}>{t('debugger_recent')}</Button>
        <Button size="auto" variant="outline" onPress={() => { run('menu') }}>{t('debugger_menu')}</Button>
        <Button size="auto" variant="outline" onPress={() => { run('inspector') }}>{t('debugger_inspector')}</Button>
        <Button size="auto" variant="outline" onPress={() => { void reload() }}>{t('debugger_reload')}</Button>
      </View>
      <Dialog
        ref={sessionRef}
        height="78%"
        title={t('debugger_recent')}
        onHide={() => { setRecentLogs([]) }}
      >
        <ScrollView
          ref={scrollRef}
          className="flex-1"
          contentContainerClassName="gap-2 p-4"
          overScrollMode="never"
          bounces={false}
          nestedScrollEnabled
        >
          {recentLogs.length ? recentLogs.map((line, index) => (
            <Text key={index} className="text-sm" pointerEvents="none">{line}</Text>
          )) : <Text variant="muted">{t('setting_other_log_tip_null')}</Text>}
        </ScrollView>
        <Separator />
        <View className="flex-row flex-wrap justify-end gap-2 p-3">
          <Button size="auto" variant="outline" onPress={() => sessionRef.current?.setVisible(false)}>{t('setting_other_log_btn_hide')}</Button>
          <Button size="auto" variant="outline" disabled={!recentLogs.length} onPress={copySession}>{t('debugger_copy')}</Button>
          <Button size="auto" onPress={refresh}>{t('debugger_refresh')}</Button>
        </View>
      </Dialog>
    </SubTitle>
  )
})
