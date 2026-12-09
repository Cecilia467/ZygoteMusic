import { memo, useMemo } from 'react'
import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import CheckBoxItem from '../../components/CheckBoxItem'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'

type FileNameType = LX.AppSetting['download.fileName']

const LIST = [
  {
    id: '歌名 - 歌手',
    name: 'setting_download_file_name_name_singer',
  },
  {
    id: '歌手 - 歌名',
    name: 'setting_download_file_name_singer_name',
  },
  {
    id: '歌名',
    name: 'setting_download_file_name_name',
  },
] as const

const useActive = (id: FileNameType) => {
  const fileName = useSettingValue('download.fileName')
  return useMemo(() => fileName == id, [fileName, id])
}

const Item = ({ id, name }: {
  id: FileNameType
  name: string
}) => {
  const isActive = useActive(id)
  return <CheckBoxItem check={isActive} label={name} onChange={() => { updateSetting({ 'download.fileName': id }) }} need />
}

export default memo(() => {
  const t = useI18n()

  const list = useMemo(() => {
    return LIST.map(item => ({ id: item.id, name: t(item.name) }))
  }, [t])

  return (
    <SubTitle title={t('setting_download_file_name')}>
      <View style={styles.list}>
        {list.map(({ id, name }) => <Item key={id} id={id} name={name} />)}
      </View>
    </SubTitle>
  )
})

const styles = {
  list: {},
}
