import { memo, useMemo } from 'react'

import SubTitle from '../../components/SubTitle'
import CheckBoxItem from '../../components/CheckBoxItem'
import { Text } from '@/components/ui/text'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'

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
  const isDownloadLrc = useSettingValue('download.isDownloadLrc')

  const list = useMemo(() => {
    return LIST.map(item => ({ id: item.id, name: t(item.name) }))
  }, [t])

  return (
    <SubTitle title={t('setting_download_lyric_format')}>
      {list.map(({ id, name }) => <Item key={id} id={id} name={name} disabled={!isDownloadLrc} />)}
      <Text className="mt-1" variant="muted">{t('setting_download_lyric_format_tip')}</Text>
    </SubTitle>
  )
})
