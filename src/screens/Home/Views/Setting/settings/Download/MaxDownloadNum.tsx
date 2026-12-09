import { memo, useMemo } from 'react'
import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import CheckBoxItem from '../../components/CheckBoxItem'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'
import { confirmDialog } from '@/utils/tools'

const NUM_LIST = [1, 2, 3, 4, 5, 6] as const
type NumType = typeof NUM_LIST[number]

const useActive = (num: NumType) => {
  const maxDownloadNum = useSettingValue('download.maxDownloadNum')
  return useMemo(() => maxDownloadNum == num, [maxDownloadNum, num])
}

const Item = ({ num }: { num: NumType }) => {
  const t = useI18n()
  const isActive = useActive(num)

  const handleChange = () => {
    if (num <= 3) {
      updateSetting({ 'download.maxDownloadNum': num })
      return
    }
    void confirmDialog({
      title: t('setting_download_max_num'),
      message: t('setting_download_max_num_tip', { num }),
    }).then(confirm => {
      if (confirm) updateSetting({ 'download.maxDownloadNum': num })
    })
  }

  return <CheckBoxItem check={isActive} label={String(num)} onChange={handleChange} need />
}

export default memo(() => {
  const t = useI18n()

  return (
    <SubTitle title={t('setting_download_max_num')}>
      <View style={styles.list}>
        {NUM_LIST.map(num => <Item key={num} num={num} />)}
      </View>
    </SubTitle>
  )
})

const styles = {
  list: {},
}
