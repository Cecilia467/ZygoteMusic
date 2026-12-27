import { memo } from 'react'

import Section from '../../components/Section'
import All from './All'
import Part from './Part'
import Reset from './Reset'
// import MaxCache from './MaxCache'

export default memo(() => {
  return (
    <Section>
      <All />
      <Part />
      <Reset />
      {/* <MaxCache /> */}
    </Section>
  )
})
