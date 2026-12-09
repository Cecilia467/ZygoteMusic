import { memo } from 'react'

import { View } from 'react-native'

import CheckBox, { type CheckBoxProps } from '@/components/common/CheckBox'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'


export default memo((props: CheckBoxProps) => {
  const theme = useTheme()
  return (
    <View style={{ ...styles.container, borderBottomColor: theme['c-border-background'] }}>
      <CheckBox {...props} />
    </View>
  )
})

const styles = createStyle({
  container: {
    paddingVertical: 11,
    borderBottomWidth: 1,
  },
})
