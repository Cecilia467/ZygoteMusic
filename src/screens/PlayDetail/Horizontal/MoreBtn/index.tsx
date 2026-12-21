import { View } from 'react-native'
import PlayModeBtn from '../../components/PlayModeBtn'
import MusicAddBtn from '../../components/MusicAddBtn'
import TimeoutExitBtn from '../../components/TimeoutExitBtn'

export default function MoreBtn() {
  return (
    <View className="shrink-0 justify-center">
      <TimeoutExitBtn />
      <MusicAddBtn />
      <PlayModeBtn />
    </View>
  )
}
