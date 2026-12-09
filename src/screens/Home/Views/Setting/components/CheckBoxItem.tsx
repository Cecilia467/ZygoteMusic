import { memo } from 'react'
import { View } from 'react-native'

import CheckBox, { type CheckBoxProps } from '@/components/common/CheckBox'

export default memo((props: CheckBoxProps) => (
  <View className="justify-center border-b border-black/10 py-2.5 dark:border-white/15">
    <CheckBox {...props} />
  </View>
))
