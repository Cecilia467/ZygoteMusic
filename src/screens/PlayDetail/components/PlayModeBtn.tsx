import { memo } from 'react'
import { toast } from '@/utils/tools'
import { isMusicToggleMode, MUSIC_TOGGLE_MODE_LIST, MUSIC_TOGGLE_MODE } from '@/config/constant'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'
import PlayerIconButton from './PlayerIconButton'

const modes = {
  [MUSIC_TOGGLE_MODE.listLoop]: { icon: 'list-loop', label: 'play_list_loop' },
  [MUSIC_TOGGLE_MODE.random]: { icon: 'list-random', label: 'play_list_random' },
  [MUSIC_TOGGLE_MODE.singleLoop]: { icon: 'single-loop', label: 'play_single_loop' },
} as const

export default memo(function PlayModeBtn() {
  const mode = useSettingValue('player.togglePlayMethod')
  const t = useI18n()
  const current = modes[isMusicToggleMode(mode) ? mode : MUSIC_TOGGLE_MODE.listLoop]
  const toggleNextPlayMode = () => {
    const index = isMusicToggleMode(mode) ? MUSIC_TOGGLE_MODE_LIST.indexOf(mode) : -1
    const next = MUSIC_TOGGLE_MODE_LIST[(index + 1) % MUSIC_TOGGLE_MODE_LIST.length]
    updateSetting({ 'player.togglePlayMethod': next })
    toast(t(modes[next].label))
  }

  return <PlayerIconButton icon={current.icon} label={t(current.label)} onPress={toggleNextPlayMode} />
})
