import PlayerIconButton from './PlayerIconButton'
import { useI18n } from '@/lang'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { navigations } from '@/navigation'
import commonState from '@/store/common/state'


export default () => {
  const t = useI18n()
  const { name, singer } = usePlayerMusicInfo()
  const handleShowCommentScreen = () => {
    navigations.pushCommentScreen(commonState.componentIds.playDetail!)
  }

  return <PlayerIconButton icon="comment" label={t('comment_title', { name, singer })} onPress={handleShowCommentScreen} />
}
