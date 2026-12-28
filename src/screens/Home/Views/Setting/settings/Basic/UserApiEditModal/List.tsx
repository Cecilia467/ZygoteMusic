import { useCallback } from 'react'
import { View, ScrollView } from 'react-native'
import { Button } from '@/components/ui/button'
import { Row } from '@/components/ui/row'
import { Text } from '@/components/ui/text'
import { confirmDialog, toast } from '@/utils/tools'
import { log } from '@/utils/log'
import { useI18n } from '@/lang'
import { useUserApiList, state as userApiState } from '@/store/userApi'
import { useSettingValue } from '@/store/setting/hook'
import { removeUserApi, setUserApiAllowShowUpdateAlert } from '@/core/userApi'
import { CheckBox } from '@/components/ui/checkbox'
import { Icon } from '@/components/ui/icon'
import settingState from '@/store/setting/state'
import apiSourceInfo from '@/utils/musicSdk/api-source-info'
import { setApiSource } from '@/core/apiSource'

const formatVersionName = (version: string) => {
  return /^\d/.test(version) ? `v${version}` : version
}
const ListItem = ({ item, activeId, onRemove, onChangeAllowShowUpdateAlert }: {
  item: LX.UserApi.UserApiInfo
  activeId: string
  onRemove: (id: string, name: string) => void
  onChangeAllowShowUpdateAlert: (id: string, enabled: boolean) => void
}) => {
  const t = useI18n()
  const changeAllowShowUpdateAlert = (check: boolean) => {
    onChangeAllowShowUpdateAlert(item.id, check)
  }
  const handleRemove = () => {
    onRemove(item.id, item.name)
  }

  return (
    <Row selected={activeId === item.id} className="flex-row items-center gap-2 px-2 py-2.5">
      <View className="flex-1 gap-0.5">
        <Text className="text-sm">
          {item.name}
          {item.version ? <Text variant="muted" className="text-xs">   {formatVersionName(item.version)}</Text> : null}
          {item.author ? <Text variant="muted" className="text-xs">   {item.author}</Text> : null}
        </Text>
        {item.description ? <Text variant="muted" className="text-xs">{item.description}</Text> : null}
        <CheckBox check={item.allowShowUpdateAlert} label={t('user_api_allow_show_update_alert')} onChange={changeAllowShowUpdateAlert} />
      </View>
      <Button variant="ghost" size="icon" accessibilityLabel={`${t('dialog_title_remove_source')} ${item.name}`} onPress={handleRemove}>
        <Icon name="close" size={16} />
      </Button>
    </Row>
  )
}

export default () => {
  const sourceList = useUserApiList()
  const apiSource = useSettingValue('common.apiSource')
  const t = useI18n()

  const handleRemove = useCallback(async(id: string, name: string) => {
    const confirm = await confirmDialog({
      title: global.i18n.t('dialog_title_remove_source'),
      message: global.i18n.t('user_api_remove_tip', { name }),
      cancelButtonText: global.i18n.t('cancel_button_text_2'),
      confirmButtonText: global.i18n.t('confirm_button_text'),
      bgClose: false,
    })
    if (!confirm) return
    void removeUserApi([id]).then(() => {
      if (settingState.setting['common.apiSource'] == id) {
        let backApiId = apiSourceInfo.find(api => !api.disabled)?.id
        if (!backApiId) backApiId = userApiState.list[0]?.id
        setApiSource(backApiId ?? '')
      }
    }).catch((err: any) => {
      // 删除失败时源仍在列表里，不能把当前音源切走；同时避免未处理拒绝。
      log.error(err?.stack ?? err)
      toast(`${global.i18n.t('dialog_title_remove_source')}: ${String(err?.message ?? err)}`, 'long')
    })
  }, [])
  const handleChangeAllowShowUpdateAlert = useCallback((id: string, enabled: boolean) => {
    void setUserApiAllowShowUpdateAlert(id, enabled)
  }, [])

  return (
    <ScrollView overScrollMode="never" bounces={false} className="grow-0" keyboardShouldPersistTaps={'always'}>
      <View onStartShouldSetResponder={() => true}>
        {sourceList.map(item => (
          <ListItem
            key={item.id}
            item={item}
            activeId={apiSource}
            onRemove={handleRemove}
            onChangeAllowShowUpdateAlert={handleChangeAllowShowUpdateAlert}
          />
        ))}
        {!sourceList.length && <Text variant="muted" className="mb-4 mt-6 text-center">{t('user_api_empty')}</Text>}
      </View>
    </ScrollView>
  )
}
