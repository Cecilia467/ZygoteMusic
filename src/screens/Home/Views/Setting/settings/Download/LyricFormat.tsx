import { memo, useMemo } from 'react'
import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import CheckBoxItem from '../../components/CheckBoxItem'
import Text from '@/components/common/Text'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'
import { createStyle } from '@/utils/tools'

type LrcFormat = LX.AppSetting['download.lrcFormat']

const LIST = [
  {
    id: 'utf8',
    name: 'setting_download_lyric_format_utf8',
  },
  {
    id: 'gbk',
    name: 'setting_download_lyric_format_gbk',
  },
] as const

const Item = ({ id, name, disabled }: {
  id: LrcFormat
  name: string
  disabled: boolean
}) => {
  const lrcFormat = useSettingValue('download.lrcFormat')
  const isActive = useMemo(() => lrcFormat == id, [lrcFormat, id])
  return <CheckBoxItem disabled={disabled} check={isActive} label={name} onChange={() => { updateSetting({ 'download.lrcFormat': id }) }} need />
}

export default memo(() => {
  const t = useI18n()
  const theme = useTheme()
  const isDownloadLrc = useSettingValue('download.isDownloadLrc')

  const list = useMemo(() => {
    return LIST.map(item => ({ id: item.id, name: t(item.name) }))
  }, [t])

  return (
    <SubTitle title={t('setting_download_lyric_format')}>
      <View style={styles.list}>
        {list.map(({ id, name }) => <Item key={id} id={id} name={name} disabled={!isDownloadLrc} />)}
      </View>
      <Text style={styles.tip} size={12} color={theme['c-font-label']}>{t('setting_download_lyric_format_tip')}</Text>
    </SubTitle>
  )
})

const styles = createStyle({
  list: {},
  tip: {
    marginTop: 3,
  },
})
