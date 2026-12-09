import { View } from 'react-native'
import { useStatusbarHeight } from '@/store/common/hook'
import PageHeader from '../PageHeader'

export default () => {
  const statusBarHeight = useStatusbarHeight()
  return (
    <View className="bg-background" style={{ paddingTop: statusBarHeight }}>
      <PageHeader />
    </View>
  )
}
