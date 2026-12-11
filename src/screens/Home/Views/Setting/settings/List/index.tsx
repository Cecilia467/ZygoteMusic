import { memo } from 'react'

import Section from '../../components/Section'
import AddMusicLocationType from './AddMusicLocationType'
import IsClickPlayList from './IsClickPlayList'
import IsShowAlbumName from './IsShowAlbumName'
import IsShowInterval from './IsShowInterval'


export default memo(() => {
  return (
    <Section>
      <IsClickPlayList />
      <IsShowAlbumName />
      <IsShowInterval />
      <AddMusicLocationType />
    </Section>
  )
})
