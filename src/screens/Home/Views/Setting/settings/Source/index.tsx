import { memo } from 'react'

import Section from '../../components/Section'
import Source from '../Basic/Source'
import BiliCookie from '../Basic/BiliCookie'

export default memo(() => {
  return (
    <Section>
      <Source />
      <BiliCookie />
    </Section>
  )
})
