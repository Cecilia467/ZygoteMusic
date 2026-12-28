import PlayerIconButton from './PlayerIconButton'
import { useI18n } from '@/lang'
import { usePlayMusicInfo, usePlayerMusicInfo } from '@/store/player/hook'
import { navigations } from '@/navigation'
import commonState from '@/store/common/state'


export default () => {
  const t = useI18n()
  const { name, singer } = usePlayerMusicInfo()
  const playMusicInfo = usePlayMusicInfo()
  const current = playMusicInfo?.musicInfo
  const source = current
    ? ('progress' in current ? current.metadata.musicInfo.source : current.source)
    : ''
  // 无歌曲/无来源（如空播放器、异常临时项）时没有可评论对象，隐藏按钮避免打开空白评论页
  if (!current || !source || source === 'bili') return null
  const handleShowCommentScreen = () => {
    navigations.pushCommentScreen(commonState.componentIds.playDetail!)
  }

  return <PlayerIconButton icon="comment" label={t('comment_title', { name, singer })} onPress={handleShowCommentScreen} />
}
