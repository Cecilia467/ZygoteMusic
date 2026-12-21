import { memo, useCallback, useMemo, useRef } from 'react'

import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import CheckBoxItem from '../../components/CheckBoxItem'
import { setApiSource } from '@/core/apiSource'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { useStatus, useUserApiList } from '@/store/userApi'
import { Button } from '@/components/ui/button'
import UserApiEditModal, { type UserApiEditModalType } from './UserApiEditModal'
import { Text } from '@/components/ui/text'

const useActive = (id: string) => {
  const activeLangId = useSettingValue('common.apiSource')
  const isActive = useMemo(() => activeLangId == id, [activeLangId, id])
  return isActive
}

const Item = ({ id, name, desc, statusLabel, change }: {
  id: string
  name: string
  desc?: string
  statusLabel?: string
  change: (id: string) => void
}) => {
  const isActive = useActive(id)
  return (
    <CheckBoxItem check={isActive} onChange={() => { change(id) }} need>
      <Text>
        {name}
        {desc ? <Text variant="muted">  {desc}</Text> : null}
        {statusLabel ? <Text className="text-sm">  {statusLabel}</Text> : null}
      </Text>
    </CheckBoxItem>
  )
}

export default memo(() => {
  const t = useI18n()
  const setApiSourceId = useCallback((id: string) => {
    setApiSource(id)
  }, [])
  const userApiList = useUserApiList()
  const apiStatus = useStatus()
  const apiSourceSetting = useSettingValue('common.apiSource')

  const apiList = useMemo(() => {
    const getApiStatus = () => {
      let status
      if (apiStatus.status) status = t('setting_basic_source_status_success')
      else if (apiStatus.message == 'initing') status = t('setting_basic_source_status_initing')
      else status = t('setting_basic_source_status_failed')

      return status
    }

    return userApiList.map(api => {
      const statusLabel = api.id == apiSourceSetting ? `[${getApiStatus()}]` : ''
      return {
        id: api.id,
        name: api.name,
        desc: [/^\d/.test(api.version) ? `v${api.version}` : api.version].filter(Boolean).join(', '),
        statusLabel,
      }
    })
  }, [userApiList, apiStatus, apiSourceSetting, t])

  const modalRef = useRef<UserApiEditModalType>(null)
  const handleShow = () => {
    modalRef.current?.show()
  }

  return (
    <View>
      <SubTitle title={t('setting_basic_source_custom')}>
        {apiList.map(({ id, name, desc, statusLabel }) => <Item name={name} desc={desc} statusLabel={statusLabel} id={id} key={id} change={setApiSourceId} />)}
        {!apiList.length && <Text variant="muted">{t('setting_basic_source_empty_tip')}</Text>}
        <Button size="auto" className="mt-3 self-start" onPress={handleShow}>{t('setting_basic_source_user_api_btn')}</Button>
      </SubTitle>
      <UserApiEditModal ref={modalRef} />
    </View>
  )
})
