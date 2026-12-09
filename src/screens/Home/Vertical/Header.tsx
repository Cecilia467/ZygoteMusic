import { View } from 'react-native'
import StatusBar from '@/components/common/StatusBar'
import { useStatusbarHeight } from '@/store/common/hook'
import PageHeader from '../PageHeader'

export default () => {
  const statusBarHeight = useStatusbarHeight()
  return (
    <View style={{ paddingTop: statusBarHeight }} className="bg-background">
      <StatusBar />
      <PageHeader />
    </View>
  )
}
