import { memo, useCallback, useMemo, useRef, useState } from 'react'

import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import CheckBoxItem from '../../components/CheckBoxItem'
import { confirmDialog, createStyle, toast } from '@/utils/tools'
import { setApiSource } from '@/core/apiSource'
import { initPresetUserApis } from '@/core/presetUserApi'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { useStatus, useUserApiList } from '@/store/userApi'
import Button from '../../components/Button'
import UserApiEditModal, { type UserApiEditModalType } from './UserApiEditModal'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'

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
  const theme = useTheme()
  return (
    <CheckBoxItem check={isActive} onChange={() => { change(id) }} need>
      <Text style={styles.sourceLabel}>
        {name}
        {
          desc ? <Text style={styles.sourceDesc} color={theme['c-500']} size={13}>  {desc}</Text> : null
        }
        {
          statusLabel ? <Text style={styles.sourceStatus} size={13}>  {statusLabel}</Text> : null
        }
      </Text>
    </CheckBoxItem>
  )
}

export default memo(() => {
  const t = useI18n()
  const theme = useTheme()
  const setApiSourceId = useCallback((id: string) => {
    setApiSource(id)
  }, [])
  const userApiListRaw = useUserApiList()
  const apiStatus = useStatus()
  const apiSourceSetting = useSettingValue('common.apiSource')
  const [reinitBusy, setReinitBusy] = useState(false)

  const { presetList, customList } = useMemo(() => {
    const getApiStatus = () => {
      let status
      if (apiStatus.status) status = t('setting_basic_source_status_success')
      else if (apiStatus.message == 'initing') status = t('setting_basic_source_status_initing')
      else status = t('setting_basic_source_status_failed')

      return status
    }
    const mapApi = (api: LX.UserApi.UserApiInfo) => {
      const statusLabel = api.id == apiSourceSetting ? `[${getApiStatus()}]` : ''
      return {
        id: api.id,
        name: api.name,
        desc: [/^\d/.test(api.version) ? `v${api.version}` : api.version].filter(Boolean).join(', '),
        statusLabel,
      }
    }
    return {
      presetList: userApiListRaw.filter(api => !!api.isPreset).map(mapApi),
      customList: userApiListRaw.filter(api => !api.isPreset).map(mapApi),
    }
  }, [userApiListRaw, apiStatus, apiSourceSetting, t])

  const modalRef = useRef<UserApiEditModalType>(null)
  const handleShow = () => {
    modalRef.current?.show()
  }

  const handleReinit = () => {
    if (reinitBusy) return
    void confirmDialog({
      title: t('dialog_title_preset_source_reinit'),
      message: t('setting_basic_source_reinit_confirm'),
      confirmButtonText: t('setting_basic_source_reinit_btn'),
    }).then(confirmed => {
      if (!confirmed) return
      setReinitBusy(true)
      toast(t('setting_basic_source_reinit_tip'), 'long')
      void initPresetUserApis(true).then(result => {
        setReinitBusy(false)
        if (result.success == result.total) {
          toast(t('setting_basic_source_reinit_success'))
        } else if (result.success == 0) {
          toast(t('setting_basic_source_reinit_failed'), 'long')
        } else {
          toast(t('setting_basic_source_reinit_partial', { name: result.failed.join(', ') }), 'long')
        }
      }).catch(() => {
        setReinitBusy(false)
        toast(t('setting_basic_source_reinit_failed'), 'long')
      })
    })
  }

  return (
    <View>
      <SubTitle title={t('setting_basic_source_preset')}>
        <Text style={styles.groupTip} color={theme['c-500']} size={12}>
          {t('setting_basic_source_preset_tip')}
        </Text>
        <View style={styles.list}>
          {
            presetList.map(({ id, name, desc, statusLabel }) => <Item name={name} desc={desc} statusLabel={statusLabel} id={id} key={id} change={setApiSourceId} />)
          }
        </View>
        <View style={styles.btn}>
          <Button disabled={reinitBusy} onPress={handleReinit}>
            {reinitBusy ? t('setting_basic_source_status_initing') : t('setting_basic_source_reinit_btn')}
          </Button>
        </View>
      </SubTitle>
      <SubTitle title={t('setting_basic_source_custom')}>
        <View style={styles.list}>
          {
            customList.map(({ id, name, desc, statusLabel }) => <Item name={name} desc={desc} statusLabel={statusLabel} id={id} key={id} change={setApiSourceId} />)
          }
        </View>
        <View style={styles.btn}>
          <Button onPress={handleShow}>{t('setting_basic_source_user_api_btn')}</Button>
        </View>
      </SubTitle>
      <UserApiEditModal ref={modalRef} />
    </View>
  )
})

const styles = createStyle({
  list: {
    flexGrow: 0,
    flexShrink: 1,
  },
  btn: {
    marginTop: 10,
    flexDirection: 'row',
  },
  groupTip: {
    marginBottom: 8,
    lineHeight: 18,
  },
  sourceLabel: {

  },
  sourceDesc: {

  },
  sourceStatus: {

  },
})
