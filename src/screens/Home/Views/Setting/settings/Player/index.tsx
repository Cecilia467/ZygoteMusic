import { memo } from 'react'
import { Platform } from 'react-native'

import Section from '../../components/Section'
import IsSavePlayTime from './IsSavePlayTime'
import PlayHighQuality from './PlayHighQuality'
import IsHandleAudioFocus from './IsHandleAudioFocus'
import IsEnableAudioOffload from './IsEnableAudioOffload'
import IsAutoCleanPlayedList from './IsAutoCleanPlayedList'
import IsShowBluetoothLyric from './IsShowBluetoothLyric'
import IsShowBluetoothFullLyric from './IsShowBluetoothFullLyric'
import IsShowNotificationImage from './IsShowNotificationImage'
import IsShowLyricTranslation from './IsShowLyricTranslation'
import IsShowLyricRoma from './IsShowLyricRoma'
import IsS2T from './IsS2T'
import MaxCache from './MaxCache'


export default memo(() => {
  // Audio focus/offload, media notifications, Bluetooth lyrics and the native
  // disk cache are Android-player features; the UWP/web HTMLAudioElement engine
  // cannot honour them, so don't present dead switches there.
  const isWeb = Platform.OS === 'web'
  return (
    <Section>
      <IsSavePlayTime />
      <IsAutoCleanPlayedList />
      {!isWeb && <IsHandleAudioFocus />}
      {!isWeb && <IsEnableAudioOffload />}
      {!isWeb && <IsShowBluetoothLyric />}
      {!isWeb && <IsShowBluetoothFullLyric />}
      {!isWeb && <IsShowNotificationImage />}
      <IsShowLyricTranslation />
      <IsShowLyricRoma />
      <IsS2T />
      {!isWeb && <MaxCache />}
      <PlayHighQuality />
    </Section>
  )
})
