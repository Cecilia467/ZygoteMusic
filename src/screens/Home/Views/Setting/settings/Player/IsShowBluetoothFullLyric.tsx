import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { remoteLyricTip } from '@/utils/tools'
import { memo } from 'react'
import { useSettingValue } from '@/store/setting/hook'


import CheckBoxItem from '../../components/CheckBoxItem'
import { updateNowPlayingTitles } from '@/plugins/player/utils'
import playerState from '@/store/player/state'

export default memo(() => {
  const t = useI18n()
  const isShowBluetoothFullLyric = useSettingValue('player.isShowBluetoothFullLyric')
  const setShowBluetoothFullLyric = async(isShowBluetoothFullLyric: boolean) => {
    if (isShowBluetoothFullLyric) await remoteLyricTip()
    updateSetting({ 'player.isShowBluetoothFullLyric': isShowBluetoothFullLyric })
    if (isShowBluetoothFullLyric && playerState.musicInfo.lrc) {
      void updateNowPlayingTitles({
        lyric: playerState.musicInfo.lrc,
      })
    } else if (!isShowBluetoothFullLyric) {
      // 关闭完整歌词时清空媒体会话里的 LYRICS，避免蓝牙歌词继续读到旧完整歌词
      void updateNowPlayingTitles({
        lyric: '',
      })
    }
  }

  return <CheckBoxItem check={isShowBluetoothFullLyric} onChange={setShowBluetoothFullLyric} label={t('setting_play_show_bluetooth_full_lyric')} />
})
