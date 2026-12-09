import { memo } from 'react'
import { ScrollView, View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { useI18n } from '@/lang'
import { useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import type { InitState } from '@/store/common/state'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { confirmDialog, createStyle, exitApp as backHome } from '@/utils/tools'
import { NAV_MENUS } from '@/config/constant'
import { exitApp, setNavActiveId } from '@/core/common'

type IdType = InitState['navActiveId'] | 'nav_exit' | 'back_home'

const DrawerItem = ({ label, icon, selected, onPress }: {
  label: string
  icon: string
  selected: boolean
  onPress?: () => void
}) => {
  const theme = useTheme()
  const color = selected ? theme['c-button-font-selected'] : theme['c-font']
  return (
    <Button
      variant="ghost"
      className="h-auto min-h-12 justify-start gap-4 rounded-none px-4 py-3 shadow-none"
      style={selected ? { backgroundColor: theme['c-button-background-selected'] } : undefined}
      accessibilityState={{ selected }}
      onPress={onPress}
    >
      <Icon name={icon} size={20} color={color} />
      <Text style={[styles.label, selected ? styles.selectedText : undefined]} color={color}>{label}</Text>
    </Button>
  )
}

const MenuItem = ({ id, icon, onPress }: { id: IdType, icon: string, onPress: (id: IdType) => void }) => {
  const t = useI18n()
  const activeId = useNavActiveId()
  const selected = activeId == id
  return <DrawerItem label={t(id)} icon={icon} selected={selected} onPress={selected ? undefined : () => { onPress(id) }} />
}

export default memo(() => {
  const theme = useTheme()
  const t = useI18n()
  const statusBarHeight = useStatusbarHeight()
  const showBackBtn = useSettingValue('common.showBackBtn')
  const showExitBtn = useSettingValue('common.showExitBtn')
  const drawerLayoutPosition = useSettingValue('common.drawerLayoutPosition')
  const dividerColor = theme['c-border-background']

  const handlePress = (id: IdType) => {
    switch (id) {
      case 'nav_exit':
        void confirmDialog({
          title: global.i18n.t('dialog_title_exit_app'),
          message: global.i18n.t('exit_app_tip'),
          confirmButtonText: global.i18n.t('confirm'),
        }).then(isExit => {
          if (!isExit) return
          exitApp('Exit Btn')
        })
        return
      case 'back_home':
        backHome()
        return
    }

    global.app_event.changeMenuVisible(false)
    setNavActiveId(id)
  }

  return (
    <View style={{
      flex: 1,
      paddingTop: statusBarHeight,
      backgroundColor: theme['c-content-background'],
      borderColor: dividerColor,
      borderRightWidth: drawerLayoutPosition == 'left' ? 1 : 0,
      borderLeftWidth: drawerLayoutPosition == 'right' ? 1 : 0,
    }}>
      <View style={styles.header}>
        <Icon name="logo" color={theme['c-font']} size={22} />
        <Text accessibilityRole="header" size={19} color={theme['c-font']}>Zygote</Text>
      </View>
      <Separator style={{ backgroundColor: dividerColor }} />
      <ScrollView style={styles.menus} contentContainerStyle={styles.list}>
        {NAV_MENUS.map(({ id, icon }) => <MenuItem key={id} id={id} icon={icon} onPress={handlePress} />)}
      </ScrollView>
      {showBackBtn || showExitBtn ? (
        <>
          <Separator style={{ backgroundColor: dividerColor }} />
          <View style={styles.list}>
            {showBackBtn ? (
              <DrawerItem label={t('back_home')} icon="home" selected={false} onPress={() => { handlePress('back_home') }} />
            ) : null}
            {showExitBtn ? (
              <DrawerItem label={t('nav_exit')} icon="exit2" selected={false} onPress={() => { handlePress('nav_exit') }} />
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  )
})

const styles = createStyle({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 24,
    paddingVertical: 16,
    minHeight: 56,
  },
  menus: { flex: 1 },
  list: { padding: 8, gap: 2 },
  label: { flexShrink: 1 },
  selectedText: { fontWeight: '600' },
})
