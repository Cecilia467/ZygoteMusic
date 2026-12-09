import { memo } from 'react'

import Theme from '../Theme'
import Section from '../../components/Section'
import Language from '../Basic/Language'
import FontSize from '../Basic/FontSize'
import FontFamily from './FontFamily'
import DrawerLayoutPosition from '../Basic/DrawerLayoutPosition'
import { useI18n } from '@/lang'

export default memo(() => {
  const t = useI18n()

  return (
    <Section title={t('setting_appearance')}>
      <Theme />
      <FontFamily />
      <Language />
      <FontSize />
      <DrawerLayoutPosition />
    </Section>
  )
})
