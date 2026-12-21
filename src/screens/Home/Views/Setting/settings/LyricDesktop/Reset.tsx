import { useState } from 'react'
import { View } from 'react-native'

import { Button } from '@/components/ui/button'
import { updateSetting } from '@/core/common'
import { desktopLyricDefaults, hideDesktopLyric } from '@/core/desktopLyric'
import { useI18n } from '@/lang'
import { confirmDialog, toast } from '@/utils/tools'

export default function Reset() {
  const t = useI18n()
  const [pending, setPending] = useState(false)

  const handleReset = async() => {
    setPending(true)
    try {
      const confirmed = await confirmDialog({
        title: t('setting_lyric_desktop_reset'),
        message: t('setting_lyric_desktop_reset_tip'),
      })
      if (!confirmed) return

      await hideDesktopLyric()
      updateSetting(desktopLyricDefaults)
      toast(t('setting_lyric_desktop_reset_success'))
    } catch (error) {
      console.warn('Desktop lyric reset failed', error)
      toast(t('setting_lyric_desktop_reset_error'))
    } finally {
      setPending(false)
    }
  }

  return (
    <View className="items-start py-3">
      <Button variant="outline" size="auto" disabled={pending} onPress={() => { void handleReset() }}>
        {t('setting_lyric_desktop_reset')}
      </Button>
    </View>
  )
}
