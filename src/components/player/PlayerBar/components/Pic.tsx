import { StyleSheet } from 'react-native'
import { Button } from '@/components/ui/button'
import { navigations } from '@/navigation'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { scaleSizeH } from '@/utils/pixelRatio'
import commonState from '@/store/common/state'
import playerState from '@/store/player/state'
import { LIST_IDS, NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import Image from '@/components/common/Image'
import { useCallback } from 'react'
import { setLoadErrorPicUrl } from '@/core/player/playInfo'
import { useTheme } from '@/store/theme/hook'

// Never let the cover tap target shrink below 44px on 320px-wide windows.
const PIC_HEIGHT = Math.max(44, scaleSizeH(46))

const styles = StyleSheet.create({
  image: {
    width: PIC_HEIGHT,
    height: PIC_HEIGHT,
  },
})

export default ({ isHome }: { isHome: boolean }) => {
  const musicInfo = usePlayerMusicInfo()
  const theme = useTheme()
  const handlePress = () => {
    navigations.pushPlayDetailScreen(commonState.componentIds.home!)
  }

  const handleLongPress = () => {
    if (!isHome) return
    const listId = playerState.playMusicInfo.listId
    if (!listId || listId == LIST_IDS.DOWNLOAD) return
    global.app_event.jumpListPosition()
  }

  const handleError = useCallback((url: string | number) => {
    if (url !== playerState.musicInfo.pic) return
    setLoadErrorPicUrl(url)
    // 仅标记错误，不清空 pic：Image 组件自身会显示占位图，而 pic 还承担动态主题色 seed；
    // 通知栏/媒体会话由 playList 的 updateMetaInfo 跳过 loadErrorPicUrl 对应的失败地址
    global.app_event.picUpdated()
  }, [])

  return (
    <Button variant="plain" hitSlop={2} accessibilityLabel={musicInfo.name} onLongPress={handleLongPress} onPress={handlePress}>
      <Image url={musicInfo.pic} nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_pic} style={[styles.image, { borderRadius: theme['r-artwork'] }]} onError={handleError} />
    </Button>
  )
}
