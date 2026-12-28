import { Navigation } from 'react-native-navigation'
import * as screenNames from './screenNames'
import * as navigations from './navigation'

import registerScreens from './registerScreens'
import { removeComponentId } from '@/core/common'
import { onAppLaunched } from './regLaunchedEvent'
import { setForegroundScreen } from '@/utils/motionVisibility'
import { isForegroundScreenName } from './screenNames'

let unRegisterEvent: ReturnType<ReturnType<typeof Navigation.events>['registerScreenPoppedListener']>
let unRegisterAppearEvent: ReturnType<ReturnType<typeof Navigation.events>['registerComponentDidAppearListener']> | undefined
let unRegisterAppLaunched: (() => void) | undefined

const init = (callback: () => void | Promise<void>) => {
  // Register all screens on launch
  registerScreens()

  if (unRegisterEvent) unRegisterEvent.remove()
  unRegisterAppearEvent?.remove()
  // RNN keeps covered stack screens attached and does not emit disappear for them on push,
  // so track the most recently appeared screen to pause wallpaper motion on covered pages.
  // Overlays also emit componentDidAppear but never re-appear the page below on
  // dismiss; ignore them here and pause motion via addMotionOverlay instead.
  unRegisterAppearEvent = Navigation.events().registerComponentDidAppearListener(({ componentId, componentName }) => {
    if (!isForegroundScreenName(componentName)) return
    setForegroundScreen(componentId)
  })

  unRegisterEvent = Navigation.events().registerScreenPoppedListener(({ componentId }) => {
    removeComponentId(componentId)
  })
  unRegisterAppLaunched?.()
  unRegisterAppLaunched = onAppLaunched(() => {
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
