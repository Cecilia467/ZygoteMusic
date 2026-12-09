import { memo, useMemo } from 'react'

import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import CheckBoxItem from '../../components/CheckBoxItem'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'

const LIST = [
  {
    value: 'serif',
    name: 'setting_appearance_font_serif',
  },
  {
    value: 'sans',
    name: 'setting_appearance_font_sans',
  },
  {
    value: 'system',
    name: 'setting_appearance_font_system',
  },
] as const

type FontValue = typeof LIST[number]['value']

const useActive = (value: FontValue) => {
  const fontFamily = useSettingValue('theme.fontFamily')
  const isActive = useMemo(() => fontFamily == value, [fontFamily, value])
  return isActive
}

const Item = ({ value, label }: {
  value: FontValue
  label: string
}) => {
  const isActive = useActive(value)
  return <CheckBoxItem check={isActive} label={label} onChange={() => { updateSetting({ 'theme.fontFamily': value }) }} need />
}

export default memo(() => {
  const t = useI18n()

  const list = useMemo(() => {
    return LIST.map((item) => ({ value: item.value, name: t(item.name) }))
  }, [t])

  return (
    <SubTitle title={t('setting_appearance_font')}>
      <View style={styles.list}>
        {
          list.map(({ value, name }) => <Item key={value} value={value} label={name} />)
        }
      </View>
    </SubTitle>
  )
})

const styles = {
  list: {},
}
