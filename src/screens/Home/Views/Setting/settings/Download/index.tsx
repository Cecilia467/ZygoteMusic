import { memo } from 'react'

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
      {/* MP3 (ID3v2.3) and FLAC (Vorbis comments + PICTURE) are embedded by the
          web/UWP tag writer; other containers fall back to an .lrc sidecar. */}
      <EmbedData />
      <Lyric />
      <LyricFormat />
    </Section>
  )
})
