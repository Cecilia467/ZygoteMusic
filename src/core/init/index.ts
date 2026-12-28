import { initSetting, showPactModal } from '@/core/common'
import registerPlaybackService from '@/plugins/player/service'
import initTheme from './theme'
import initI18n from './i18n'
import initUserApi from './userApi'
import initPlayer from './player'
import restorePlayInfo from './player/playInfo'
import dataInit from './dataInit'
import initCommonState from './common'
import initDynamicColor from './dynamicColor'
import { initDeeplink } from './deeplink'
import { setApiSource } from '@/core/apiSource'
import commonActions from '@/store/common/action'
import settingState from '@/store/setting/state'
import { bootLog } from '@/utils/bootLog'

let isFirstPush = true
const handlePushedHomeScreen = () => {
  if (settingState.setting['common.isAgreePact']) {
    if (isFirstPush) {
      isFirstPush = false
      void initDeeplink()
    }
  } else {
    if (isFirstPush) isFirstPush = false
    showPactModal()
  }
}

let isInited = false
let initPromise: Promise<() => void> | null = null

const doInit = async() => {
  if (isInited) return handlePushedHomeScreen
  bootLog('Initing...')
  commonActions.setFontSize(global.lx.fontSize)
  bootLog('Font size changed.')
  let setting: LX.AppSetting
  try {
    setting = await initSetting()
    bootLog('Setting inited.')
  } catch (err) {
    // 设置损坏/读取失败时使用默认设置继续启动；用户仍可在设置里修复或重置。
    console.warn('init setting failed, use defaults', err)
    bootLog('Setting init failed, use defaults.')
    setting = settingState.setting
  }
  // console.log(setting)

  const runStep = async(name: string, task: () => void | Promise<void>) => {
    try {
      await task()
      bootLog(`${name} inited.`)
    } catch (err) {
      console.warn(`init ${name} failed`, err)
      bootLog(`${name} init failed.`)
    }
  }

  await runStep('Theme', async() => initTheme(setting))
  await runStep('I18n', async() => initI18n(setting))
  await runStep('User Api', async() => initUserApi(setting))

  await runStep('Api', () => { setApiSource(setting['common.apiSource']) })

  await runStep('Playback Service', () => { registerPlaybackService() })
  await runStep('Player', async() => initPlayer(setting))
  await runStep('Data', async() => dataInit(setting))
  try {
    await restorePlayInfo(setting)
    bootLog('Play info restored.')
  } catch (err) {
    // 恢复失败时清掉标记，否则后续播放/退出保存会一直认为“正在恢复”。
    global.lx.restorePlayInfo = null
    console.warn('restore play info failed', err)
    bootLog('Play info restore failed.')
  }
  await runStep('Common State', async() => initCommonState(setting))
  await runStep('Dynamic color', async() => initDynamicColor())

  // syncSetting()

  isInited ||= true

  return handlePushedHomeScreen
}

export default async() => {
  if (isInited) return handlePushedHomeScreen
  if (initPromise) return initPromise
  initPromise = doInit()
  try {
    return await initPromise
  } finally {
    // eslint-disable-next-line require-atomic-updates
    initPromise = null
  }
}
