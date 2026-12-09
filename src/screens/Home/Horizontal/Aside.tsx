import { memo } from 'react'
import { ScrollView, View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Icon } from '@/components/common/Icon'
import { useI18n } from '@/lang'
import { useBgPic, useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import type { InitState } from '@/store/common/state'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { confirmDialog, createStyle, exitApp as backHome } from '@/utils/tools'
import { NAV_MENUS } from '@/config/constant'
import { exitApp, setNavActiveId } from '@/core/common'

type IdType = InitState['navActiveId'] | 'nav_exit' | 'back_home'

const MenuItem = ({ id, icon, onPress }: {
  id: IdType
  icon: string
  onPress: (id: IdType) => void
}) => {
  const t = useI18n()
  const activeId = useNavActiveId()
  const theme = useTheme()
  const selected = activeId == id

  return (
    <Button
      variant="ghost"
      size="icon"
      className="h-12 w-12 rounded-none shadow-none"
      style={selected ? { backgroundColor: theme['c-button-background-selected'] } : undefined}
      accessibilityLabel={t(id)}
      accessibilityState={{ selected }}
      onPress={selected ? undefined : () => { onPress(id) }}
    >
      <Icon name={icon} size={20} color={selected ? theme['c-button-font-selected'] : theme['c-font']} />
    </Button>
  )
}

export default memo(() => {
  const theme = useTheme()
  const statusBarHeight = useStatusbarHeight()
  const bgPic = useBgPic()
  const showBackBtn = useSettingValue('common.showBackBtn')
  const showExitBtn = useSettingValue('common.showExitBtn')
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
    <View style={{ ...styles.container, paddingTop: statusBarHeight, borderRightColor: dividerColor, backgroundColor: bgPic ? 'transparent' : theme['c-main-background'] }}>
      <View style={styles.header}>
        <Icon name="logo" color={theme['c-font']} size={22} />
      </View>
      <Separator style={{ backgroundColor: dividerColor }} />
      <ScrollView style={styles.menus} contentContainerStyle={styles.list}>
        {NAV_MENUS.map(({ id, icon }) => <MenuItem key={id} id={id} icon={icon} onPress={handlePress} />)}
      </ScrollView>
      {showBackBtn || showExitBtn ? (
        <>
          <Separator style={{ backgroundColor: dividerColor }} />
          <View style={styles.list}>
            {showBackBtn ? <MenuItem id="back_home" icon="home" onPress={handlePress} /> : null}
            {showExitBtn ? <MenuItem id="nav_exit" icon="exit2" onPress={handlePress} /> : null}
          </View>
        </>
      ) : null}
    </View>
  )
})

const styles = createStyle({
  container: { width: 68, borderRightWidth: 1 },
  header: { height: 48, justifyContent: 'center', alignItems: 'center' },
  menus: { flex: 1 },
  list: { padding: 8, alignItems: 'center', gap: 2 },
})
