// import { setUserApi as setUserApiAction } from '@renderer/utils/ipc'
import musicSdk from '@/utils/musicSdk'
// import apiSourceInfo from '@renderer/utils/musicSdk/api-source-info'
import { updateSetting } from './common'
import settingState from '@/store/setting/state'
import { destroyUserApi, setUserApi } from './userApi'
import apiSourceInfo from '@/utils/musicSdk/api-source-info'


export const setApiSource = (apiId: string) => {
  if (global.lx.apiInitPromise[1]) {
    global.lx.apiInitPromise[0] = new Promise(resolve => {
      global.lx.apiInitPromise[1] = false
      global.lx.apiInitPromise[2] = (result: boolean) => {
        global.lx.apiInitPromise[1] = true
        resolve(result)
      }
    })
  }
  if (/^user_api/.test(apiId)) {
    // A custom source that neither initializes nor errors (e.g. a script stuck in
    // its own startup promise on EdgeHTML) must not freeze music playback forever.
    // Give it 6 s, then fall back to the first available built-in source.
    const timeout = setTimeout(() => {
      if (global.lx.apiInitPromise[1]) return
      console.warn('user api source init timeout: ' + apiId)
      global.lx.apiInitPromise[2](false)
      // apiSourceInfo only lists optional/disabled entries (currently empty);
      // the built-in SDKs live in musicSdk.supportQuality (kw/kg/tx/wy/mg).
      const fallbackId = Object.keys(musicSdk.supportQuality ?? {})[0] ?? 'kw'
      if (fallbackId !== settingState.setting['common.apiSource']) setApiSource(fallbackId)
    }, 6000)
    setUserApi(apiId).then(() => {
      if (global.lx.apiInitPromise[1]) clearTimeout(timeout)
    }).catch(err => {
      clearTimeout(timeout)
      if (!global.lx.apiInitPromise[1]) global.lx.apiInitPromise[2](false)
      console.log(err)
      let api = apiSourceInfo.find(api => !api.disabled)
      if (!api) return
      if (api.id != settingState.setting['common.apiSource']) setApiSource(api.id)
    })
  } else {
    // @ts-expect-error
    global.lx.qualityList = musicSdk.supportQuality[apiId] ?? {}
    destroyUserApi()
    if (!global.lx.apiInitPromise[1]) global.lx.apiInitPromise[2](true)
    // apiSource.value = apiId
    // void setUserApiAction(apiId)
  }

  if (apiId != settingState.setting['common.apiSource']) {
    updateSetting({ 'common.apiSource': apiId })
    requestAnimationFrame(() => {
      global.state_event.apiSourceUpdated(apiId)
    })
  }
}
