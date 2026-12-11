import { memo } from 'react'

import Section from '../../components/Section'
import IsShowHotSearch from './IsShowHotSearch'
import IsShowHistorySearch from './IsShowHistorySearch'


export default memo(() => {
  return (
    <Section>
      <IsShowHotSearch />
      <IsShowHistorySearch />
    </Section>
  )
})
