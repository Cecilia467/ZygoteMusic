import { memo } from 'react'

import { useSettingValue } from '@/store/setting/hook'

import Section from '../../components/Section'
import Source from '../Basic/Source'
import BiliCookie from '../Basic/BiliCookie'

export default memo(() => {
  const biliEnabled = useSettingValue('bili.enable')
  return (
    <Section>
      {biliEnabled ? <BiliCookie /> : null}
      <Source />
    </Section>
  )
})
