import { memo } from 'react'

import { Text } from '@/components/ui/text'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import InputItem from '../../components/InputItem'
import SubTitle from '../../components/SubTitle'

export default memo(() => {
  const t = useI18n()
  const cookie = useSettingValue('bili.cookie')
  return (
    <SubTitle title={t('setting_basic_bili_cookie')}>
      <Text variant="muted" className="mb-2 text-xs leading-5">{t('setting_basic_bili_cookie_tip')}</Text>
      <InputItem
        value={cookie}
        label={t('setting_basic_bili_cookie')}
        placeholder="SESSDATA=..."
        onChanged={(text, callback) => {
          const next = text.trim()
          updateSetting({ 'bili.cookie': next })
          callback(next)
        }}
      />
    </SubTitle>
  )
})
