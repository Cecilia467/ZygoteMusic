import { memo } from 'react'
import { View } from 'react-native'

import CheckBoxItem from '../../components/CheckBoxItem'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'
import { createStyle } from '@/utils/tools'

const DownloadTLyric = ({ disabled }: { disabled: boolean }) => {
  const t = useI18n()
  const isDownloadTLrc = useSettingValue('download.isDownloadTLrc')

  return (
    <CheckBoxItem
      disabled={disabled}
      check={isDownloadTLrc}
      label={t('setting_download_tlyric')}
      onChange={isDownloadTLrc => { updateSetting({ 'download.isDownloadTLrc': isDownloadTLrc }) }} />
  )
}

const DownloadRLyric = ({ disabled }: { disabled: boolean }) => {
  const t = useI18n()
  const isDownloadRLrc = useSettingValue('download.isDownloadRLrc')

  return (
    <CheckBoxItem
      disabled={disabled}
      check={isDownloadRLrc}
      label={t('setting_download_rlyric')}
      onChange={isDownloadRLrc => { updateSetting({ 'download.isDownloadRLrc': isDownloadRLrc }) }} />
  )
}

export default memo(() => {
  const t = useI18n()
  const isDownloadLrc = useSettingValue('download.isDownloadLrc')

  const handleChange = (isDownloadLrc: boolean) => {
    updateSetting({ 'download.isDownloadLrc': isDownloadLrc })
  }

  return (
    <View>
      <CheckBoxItem check={isDownloadLrc} label={t('setting_download_lyric')} onChange={handleChange} />
      <View style={styles.children}>
        <DownloadTLyric disabled={!isDownloadLrc} />
        <DownloadRLyric disabled={!isDownloadLrc} />
      </View>
    </View>
  )
})

const styles = createStyle({
  children: {
    paddingLeft: 16,
  },
})
