import { Navigation } from 'react-native-navigation'
import * as screenNames from './screenNames'
import * as navigations from './navigation'

import registerScreens from './registerScreens'
import { removeComponentId } from '@/core/common'
import { onAppLaunched } from './regLaunchedEvent'
import { setForegroundScreen } from '@/utils/motionVisibility'

let unRegisterEvent: ReturnType<ReturnType<typeof Navigation.events>['registerScreenPoppedListener']>
let unRegisterAppearEvent: ReturnType<ReturnType<typeof Navigation.events>['registerComponentDidAppearListener']> | undefined

const init = (callback: () => void | Promise<void>) => {
  // Register all screens on launch
  registerScreens()

  if (unRegisterEvent) unRegisterEvent.remove()
  unRegisterAppearEvent?.remove()
  // RNN keeps covered stack screens attached and does not emit disappear for them on push,
  // so track the most recently appeared screen to pause wallpaper motion on covered pages.
  unRegisterAppearEvent = Navigation.events().registerComponentDidAppearListener(({ componentId }) => {
    setForegroundScreen(componentId)
  })

  Navigation.setDefaultOptions({
    // animations: {
    //   setRoot: {
    //     waitForRender: true,
    //   },
    // },
  })
  unRegisterEvent = Navigation.events().registerScreenPoppedListener(({ componentId }) => {
    removeComponentId(componentId)
  })
  onAppLaunched(() => {
    console.log('Register app launched listener')
    void callback()
  })
}

export * from './utils'
export * from './event'
export * from './hooks'

export {
  init,
  screenNames,
  navigations,
}
