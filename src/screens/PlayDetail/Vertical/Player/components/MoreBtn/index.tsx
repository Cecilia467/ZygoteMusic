import { View } from 'react-native'
import PlayModeBtn from '../../../../components/PlayModeBtn'
import MusicAddBtn from '../../../../components/MusicAddBtn'
import DesktopLyricBtn from '../../../../components/DesktopLyricBtn'
import CommentBtn from '../../../../components/CommentBtn'

export default function MoreBtn() {
  return (
    <View className="flex-row items-center justify-between px-2 pt-1">
      <DesktopLyricBtn />
      <MusicAddBtn />
      <PlayModeBtn />
      <CommentBtn />
    </View>
  )
}
