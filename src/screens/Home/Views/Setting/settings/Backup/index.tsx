import { memo } from 'react'

import Section from '../../components/Section'
import All from './All'
import Part from './Part'
import Reset from './Reset'

export default memo(() => {
  return (
    <Section>
      <All />
      <Part />
      <Reset />
    </Section>
  )
})
