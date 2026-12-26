import { Navigation } from 'react-native-navigation'

let launched = false
let broadcastDone = false
const handlers: Array<() => void> = []


export const listenLaunchEvent = () => {
  Navigation.events().registerAppLaunchedListener(() => {
    // console.log('Register app launched listener', launched)
    launched = true
    setImmediate(() => {
      // Snapshot the list: a handler may register another late listener while
      // the broadcast is running. That listener is notified by onAppLaunched's
      // late-registration branch below, so it must not be called twice.
      broadcastDone = true
      for (const handler of handlers.slice()) handler()
    })
  })
}

export const onAppLaunched = (handler: () => void) => {
  handlers.push(handler)
  // If the launch broadcast is still queued, it will include this handler. Only
  // schedule an immediate call once that broadcast has already run; otherwise a
  // late registration between the appLaunched event and the queued setImmediate
  // would fire the handler twice (which duplicated the licence overlay).
  if (launched && broadcastDone) {
    setImmediate(() => {
      handler()
    })
  }
}
