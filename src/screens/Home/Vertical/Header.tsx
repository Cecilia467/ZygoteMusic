import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import StatusBar from '@/components/common/StatusBar'
import { useI18n } from '@/lang'
import { useBgPic, useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import SearchTypeSelector from '@/screens/Home/Views/Search/SearchTypeSelector'

const navigationLabels = { zh_cn: '导航菜单', zh_tw: '導覽選單', en_us: 'Navigation menu' }

const Header = () => {
  const theme = useTheme()
  const id = useNavActiveId()
  const t = useI18n()
  const statusBarHeight = useStatusbarHeight()
  const drawerLayoutPosition = useSettingValue('common.drawerLayoutPosition')
  const bgPic = useBgPic()
  const openMenu = () => { global.app_event.changeMenuVisible(true) }
  const menuButton = (
    <Button variant="ghost" size="icon" className="h-12 w-12 rounded-none shadow-none" accessibilityLabel={navigationLabels[global.i18n.locale]} onPress={openMenu}>
      <Icon color={theme['c-font']} name="menu" size={22} />
    </Button>
  )

  return (
    <>
      <StatusBar />
      <View style={{ paddingTop: statusBarHeight, backgroundColor: bgPic ? 'transparent' : theme['c-main-background'] }}>
        <View style={{ ...styles.row, borderBottomColor: theme['c-border-background'] }}>
          {drawerLayoutPosition == 'left' ? menuButton : null}
          <Button variant="ghost" className="h-auto min-h-12 flex-1 justify-start rounded-none px-2 py-3 shadow-none" onPress={openMenu}>
            <Text style={styles.title} size={19} color={theme['c-font']}>{t(id)}</Text>
          </Button>
          {id == 'nav_search' ? <SearchTypeSelector /> : null}
          {drawerLayoutPosition == 'right' ? menuButton : null}
        </View>
      </View>
    </>
  )
}

const styles = createStyle({
  row: {
    paddingHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
  },
  title: {
    fontWeight: '700',
    letterSpacing: -0.3,
    flexShrink: 1,
  },
})

export default Header
