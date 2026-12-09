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
import { useI18n } from '@/lang'

export default memo(() => {
  const t = useI18n()

  return (
    <Section title={t('setting_download')}>
      <IsEnable />
      <SavePath />
      <IsSkipExistFile />
      <IsSavePathGroupByListName />
      <MaxDownloadNum />
      <IsUseOtherSource />
      <FileName />
      <EmbedData />
      <Lyric />
      <LyricFormat />
    </Section>
  )
})
