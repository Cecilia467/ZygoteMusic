import apiSourceInfo from './api-source-info'

import settingState from '@/store/setting/state'


const apiList = {}
const supportQuality = {}

for (const api of apiSourceInfo) {
  supportQuality[api.id] = api.supportQualitys
}

// Bilibili is a built-in music source with a direct public API, not a selectable
// user-API slot. Declaring its quality here lets shared quality helpers resolve
// the single audio-only stream it exposes.
supportQuality.bili = { bili: ['128k'] }

const getAPI = source => apiList[`${settingState.setting['common.apiSource']}_api_${source}`]

const apis = source => {
  if (/^user_api/.test(settingState.setting['common.apiSource'])) return global.lx.apis[source]
  const api = getAPI(source)
  if (api) return api
  throw new Error('Api is not found')
}

export { apis, supportQuality }
