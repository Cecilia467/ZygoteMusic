import { memo } from 'react'

import Section from '../../components/Section'
import ShareType from './ShareType'
import Language from './Language'
import IsStartupAutoPlay from './IsStartupAutoPlay'
import IsStartupPushPlayDetailScreen from './IsStartupPushPlayDetailScreen'
import IsAutoHidePlayBar from './IsAutoHidePlayBar'
import IsAllowProgressBarSeek from './IsAllowProgressBarSeek'
import IsAlwaysKeepStatusbarHeight from './IsAlwaysKeepStatusbarHeight'
import SafeArea from './SafeArea'

export default memo(() => {
  return (
    <Section>
      <IsStartupAutoPlay />
      <IsStartupPushPlayDetailScreen />
      <IsAutoHidePlayBar />
      <IsAllowProgressBarSeek />
      <IsAlwaysKeepStatusbarHeight />
      <SafeArea />
      <ShareType />
      <Language />
    </Section>
  )
})
