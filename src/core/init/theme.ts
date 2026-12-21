import { Uniwind } from 'uniwind'
import StatusBar from '@/components/common/StatusBar'

export default async(_setting: LX.AppSetting) => {
  Uniwind.setTheme('dark')
  StatusBar.setBarStyle('light-content')
}
