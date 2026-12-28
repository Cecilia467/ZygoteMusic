import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { remoteLyricTip } from '@/utils/tools'
import { memo } from 'react'
import { useSettingValue } from '@/store/setting/hook'


import CheckBoxItem from '../../components/CheckBoxItem'
import { showRemoteLyric } from '@/core/desktopLyric'
import { setLastLyric } from '@/core/player/playInfo'
import { updateNowPlayingTitles } from '@/plugins/player/utils'
import playerState from '@/store/player/state'

export default memo(() => {
  const t = useI18n()
  const isShowBluetoothLyric = useSettingValue('player.isShowBluetoothLyric')
  const setShowBluetoothLyric = async(isShowBluetoothLyric: boolean) => {
    if (isShowBluetoothLyric) {
      await remoteLyricTip()
    }
    updateSetting({ 'player.isShowBluetoothLyric': isShowBluetoothLyric })
    if (!isShowBluetoothLyric) {
      // 先等待原生关闭发送，再重置标题/歌词缓存，避免在途 lyric-line-play 事件把标题重新写回歌词
      try {
        await showRemoteLyric(false)
      } catch (err) {
        console.warn('disable remote lyric failed', err)
      }
      setLastLyric()
      void updateNowPlayingTitles({
        title: playerState.musicInfo.name,
        artist: playerState.musicInfo.singer ?? '',
        album: playerState.musicInfo.album ?? '',
      })
    } else {
      void showRemoteLyric(true).catch((err) => {
        console.warn('enable remote lyric failed', err)
      })
    }
  }

  return <CheckBoxItem check={isShowBluetoothLyric} onChange={setShowBluetoothLyric} label={t('setting_play_show_bluetooth_lyric')} />
})
