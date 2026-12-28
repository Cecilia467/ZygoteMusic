import { memo, useRef } from 'react'

import SubTitle from '../../components/SubTitle'
import { Button } from '@/components/ui/button'
import { toast } from '@/utils/tools'
import { useI18n } from '@/lang'
import { Text } from '@/components/ui/text'
import { state, useRuleNum } from '@/store/dislikeList'
import DislikeEditModal, { type DislikeEditModalType } from './DislikeEditModal'
import { overwirteDislikeInfo } from '@/core/dislikeList'
import { log } from '@/utils/log'

export default memo(() => {
  const t = useI18n()
  const modalRef = useRef<DislikeEditModalType>(null)
  const ruleNum = useRuleNum()

  const handleShow = () => {
    modalRef.current?.show(state.dislikeInfo.rules)
  }

  const handleSave = async(rules: string) => {
    if (state.dislikeInfo.rules.trim() == rules.trim()) return
    try {
      await overwirteDislikeInfo(rules)
      toast(t('setting__other_dislike_list_saved_tip'))
    } catch (err) {
      log.error(err)
      toast(t('metadata_edit_modal_failed'))
    }
  }

  return (
    <SubTitle title={t('setting__other_dislike_list')}>
      <Text className="mb-2">{t('setting__other_dislike_list_label', { num: ruleNum })}</Text>
      <Button size="auto" className="self-start" onPress={handleShow}>{t('setting_other_dislike_list_show_btn')}</Button>
      <DislikeEditModal ref={modalRef} onSave={handleSave} />
    </SubTitle>
  )
})
