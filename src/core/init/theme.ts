import { Uniwind } from 'uniwind'
import { setShouldUseDarkColors, applyTheme } from '@/core/theme'
import { getTheme } from '@/theme/themes/index'
import StatusBar from '@/components/common/StatusBar'

export default async(_setting: LX.AppSetting) => {
  Uniwind.setTheme('dark')
  setShouldUseDarkColors(true)
  applyTheme(await getTheme())
  StatusBar.setBarStyle('light-content')

  global.state_event.on('themeUpdated', () => {
    StatusBar.setBarStyle('light-content')
  })
}
