import { memo } from 'react'
import { Platform } from 'react-native'

import Section from '../../components/Section'
import IsEnable from './IsEnable'
import SavePath from './SavePath'
import IsSkipExistFile from './IsSkipExistFile'
import IsSavePathGroupByListName from './IsSavePathGroupByListName'
import MaxDownloadNum from './MaxDownloadNum'
import IsUseOtherSource from './IsUseOtherSource'
import FileName from './FileName'
import EmbedData from './EmbedData'
import Lyric from './Lyric'
import LyricFormat from './LyricFormat'

export default memo(() => {
  return (
    <Section>
      <IsEnable />
      <SavePath />
      <IsSkipExistFile />
      <IsSavePathGroupByListName />
      <MaxDownloadNum />
      <IsUseOtherSource />
      <FileName />
      {/* UWP/web cannot write audio tags or embedded artwork yet; the controls
          would silently do nothing, so only expose them on Android for now. */}
      {Platform.OS !== 'web' && <EmbedData />}
      <Lyric />
      <LyricFormat />
    </Section>
  )
})
