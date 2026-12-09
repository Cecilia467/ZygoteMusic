import { memo } from 'react'
import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import CheckBoxItem from '../../components/CheckBoxItem'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'
import { createStyle } from '@/utils/tools'

const EmbedPic = () => {
  const t = useI18n()
  const isEmbedPic = useSettingValue('download.isEmbedPic')

  return (
    <CheckBoxItem
      check={isEmbedPic}
      label={t('setting_download_embed_pic')}
      onChange={isEmbedPic => { updateSetting({ 'download.isEmbedPic': isEmbedPic }) }} />
  )
}

const EmbedLyricT = ({ disabled }: { disabled: boolean }) => {
  const t = useI18n()
  const isEmbedLyricT = useSettingValue('download.isEmbedLyricT')

  return (
    <CheckBoxItem
      disabled={disabled}
      check={isEmbedLyricT}
      label={t('setting_download_embed_tlyric')}
      onChange={isEmbedLyricT => { updateSetting({ 'download.isEmbedLyricT': isEmbedLyricT }) }} />
  )
}

const EmbedLyricR = ({ disabled }: { disabled: boolean }) => {
  const t = useI18n()
  const isEmbedLyricR = useSettingValue('download.isEmbedLyricR')

  return (
    <CheckBoxItem
      disabled={disabled}
      check={isEmbedLyricR}
      label={t('setting_download_embed_rlyric')}
      onChange={isEmbedLyricR => { updateSetting({ 'download.isEmbedLyricR': isEmbedLyricR }) }} />
  )
}

export default memo(() => {
  const t = useI18n()
  const isEmbedLyric = useSettingValue('download.isEmbedLyric')

  return (
    <SubTitle title={t('setting_download_data_embed')}>
      <EmbedPic />
      <CheckBoxItem
        check={isEmbedLyric}
        label={t('setting_download_embed_lyric')}
        onChange={isEmbedLyric => { updateSetting({ 'download.isEmbedLyric': isEmbedLyric }) }} />
      <View style={styles.children}>
        <EmbedLyricT disabled={!isEmbedLyric} />
        <EmbedLyricR disabled={!isEmbedLyric} />
      </View>
    </SubTitle>
  )
})

const styles = createStyle({
  children: {
    paddingLeft: 16,
  },
})
