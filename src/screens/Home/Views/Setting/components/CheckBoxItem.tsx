import { memo } from 'react'
import { View } from 'react-native'

import CheckBox, { type CheckBoxProps } from '@/components/common/CheckBox'

export default memo((props: CheckBoxProps) => (
  <View className="justify-center border-b border-border py-2.5">
    <CheckBox {...props} />
  </View>
))
