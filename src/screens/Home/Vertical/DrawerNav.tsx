import { memo } from 'react'
import { ScrollView, TouchableOpacity, View } from 'react-native'
import { useI18n } from '@/lang'
import { useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import { useTheme } from '@/store/theme/hook'
import { Icon } from '@/components/common/Icon'
import { confirmDialog, createStyle, exitApp as backHome } from '@/utils/tools'
import { LIST_ITEM_HEIGHT, NAV_MENUS } from '@/config/constant'
import { scaleSizeH } from '@/utils/pixelRatio'
import type { InitState } from '@/store/common/state'
// import { navigations } from '@/navigation'
// import commonState from '@/store/common/state'
import { exitApp, setNavActiveId } from '@/core/common'
import Text from '@/components/common/Text'
import { useSettingValue } from '@/store/setting/hook'

const styles = createStyle({
  container: {
    flex: 1,
    // alignItems: 'center',
    // justifyContent: 'center',
    // padding: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 25,
    paddingRight: 25,
    borderBottomWidth: 1,
  },
  headerText: {
    fontWeight: '600',
  },
  menus: {
    flex: 1,
  },
  list: {
    paddingTop: 8,
    paddingBottom: 8,
  },
  menuItem: {
    flexDirection: 'row',
    paddingLeft: 25,
    paddingRight: 25,
    alignItems: 'center',
    // backgroundColor: 'rgba(0, 0, 0, 0.2)',
  },
  iconContent: {
    width: 24,
    alignItems: 'center',
  },
  text: {
    paddingLeft: 20,
    // fontWeight: '500',
  },
})

const Header = () => {
  const theme = useTheme()
  const statusBarHeight = useStatusbarHeight()
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)
  return (
    <View style={{ paddingTop: statusBarHeight, backgroundColor: theme['c-content-background'] }}>
      <View style={{ ...styles.header, height: itemHeight, borderBottomColor: theme['c-border-background'] }}>
        <Text style={styles.headerText} size={14} color={theme['c-font']}>XY Player</Text>
      </View>
    </View>
  )
}

type IdType = InitState['navActiveId'] | 'nav_exit' | 'back_home'

const MenuItem = ({ id, icon, onPress }: {
  id: IdType
  icon: string
  onPress: (id: IdType) => void
}) => {
  const t = useI18n()
  const activeId = useNavActiveId()
  const theme = useTheme()
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)

  return activeId == id
    ? <View style={{ ...styles.menuItem, height: itemHeight, backgroundColor: theme['c-primary-background'] }}>
        <View style={styles.iconContent}>
          <Icon name={icon} size={20} color={theme['c-primary-font-active']} />
        </View>
        <Text style={styles.text} color={theme['c-font']}>{t(id)}</Text>
      </View>
    : <TouchableOpacity style={{ ...styles.menuItem, height: itemHeight }} onPress={() => { onPress(id) }}>
        <View style={styles.iconContent}>
          <Icon name={icon} size={20} color={theme['c-font-label']} />
        </View>
        <Text style={styles.text}>{t(id)}</Text>
      </TouchableOpacity>
}

export default memo(() => {
  const theme = useTheme()
  // console.log('render drawer nav')
  const showBackBtn = useSettingValue('common.showBackBtn')
  const showExitBtn = useSettingValue('common.showExitBtn')
  const drawerLayoutPosition = useSettingValue('common.drawerLayoutPosition')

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


  const content = (
    <>
      <Header />
      <ScrollView style={styles.menus}>
        <View style={styles.list}>
          {NAV_MENUS.map(menu => <MenuItem key={menu.id} id={menu.id} icon={menu.icon} onPress={handlePress} />)}
        </View>
      </ScrollView>

      {
        showBackBtn ? <MenuItem id="back_home" icon="home" onPress={handlePress} /> : null
      }
      {
        showExitBtn ? <MenuItem id="nav_exit" icon="exit2" onPress={handlePress} /> : null
      }
    </>
  )

  return (
    <View style={{
      ...styles.container,
      backgroundColor: theme['c-content-background'],
      borderColor: theme['c-border-background'],
      borderRightWidth: drawerLayoutPosition == 'left' ? 1 : 0,
      borderLeftWidth: drawerLayoutPosition == 'right' ? 1 : 0,
    }}>{content}</View>
  )
})

