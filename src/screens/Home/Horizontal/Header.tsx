import { View } from 'react-native'
import Text from '@/components/common/Text'
import StatusBar from '@/components/common/StatusBar'
import SearchTypeSelector from '@/screens/Home/Views/Search/SearchTypeSelector'
import { useI18n } from '@/lang'
import { useBgPic, useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'

const Header = () => {
  const theme = useTheme()
  const id = useNavActiveId()
  const t = useI18n()
  const statusBarHeight = useStatusbarHeight()
  const drawerLayoutPosition = useSettingValue('common.drawerLayoutPosition')
  const bgPic = useBgPic()

  return (
    <>
      <StatusBar />
      <View style={{ paddingTop: statusBarHeight, backgroundColor: bgPic ? 'transparent' : theme['c-main-background'] }}>
        <View style={{ ...styles.row, borderBottomColor: theme['c-border-background'], paddingLeft: drawerLayoutPosition == 'left' ? 12 : 16 }}>
          <Text accessibilityRole="header" style={styles.title} size={19} color={theme['c-font']}>{t(id)}</Text>
          {id == 'nav_search' ? <SearchTypeSelector /> : null}
        </View>
      </View>
    </>
  )
}

const styles = createStyle({
  row: {
    minHeight: 49,
    paddingRight: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
  },
  title: { flexShrink: 1, fontWeight: '700', letterSpacing: -0.3 },
})

export default Header
