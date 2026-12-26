import { memo } from 'react'
import { View } from 'react-native'
import { CheckBox, type CheckBoxProps } from '@/components/ui/checkbox'

export default memo((props: CheckBoxProps) => (
  <View className="justify-center py-2.5">
    <CheckBox {...props} />
  </View>
))
