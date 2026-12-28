import { hideDesktopLyric } from './desktopLyric'
import { exitApp as utilExitApp } from '@/utils/nativeModules/utils'
import { destroy as destroyPlayer } from '@/plugins/player/utils'
import { initSetting as initAppSetting } from '@/config/setting'
import { setLanguage as applyLanguage } from '@/lang/i18n'

import settingActions from '@/store/setting/action'
import settingState from '@/store/setting/state'
import commonActions from '@/store/common/action'
import commonState, { type InitState as CommonStateType } from '@/store/common/state'

import { storageDataPrefix } from '@/config/constant'
import { saveData } from '@/plugins/storage'
import { throttle, flushThrottled } from '@/utils/common'
import {
  saveFontSize,
  saveDownloadListImmediate,
  getSearchHistory,
  getSearchSetting,
  getSongListSetting,
  getLeaderboardSetting,
  getListPrevSelectId,
  getListUpdateInfo,
} from '@/utils/data'
import downloadState from '@/store/download/state'
import { flushPlayInfo } from '@/core/init/player/playProgress'
import { showPactModal as handleShowPactModal } from '@/navigation'
import { hideDesktopLyricView } from '@/utils/nativeModules/lyricDesktop'


const throttleSaveSetting = throttle(async() => {
  await saveData(storageDataPrefix.setting, settingState.setting)
}, 100)

/**
 * 初始化设置
 */
export const initSetting = async() => {
  const setting = (await initAppSetting()).setting
  settingActions.updateSetting(setting)
  return setting
}

/**
 * 更新设置
 * @param setting 新设置
 */
export const updateSetting = (setting: Partial<LX.AppSetting>) => {
  settingActions.updateSetting(setting)
  throttleSaveSetting()
}

export const setLanguage = (locale: Parameters<typeof applyLanguage>[0]) => {
  updateSetting({ 'common.langId': locale })
  global.state_event.languageChanged(locale)
  requestAnimationFrame(() => {
    applyLanguage(locale)
  })
}


let isDestroying = false
const flushBeforeExit = async() => {
  try {
    // 先立即执行仍在节流窗口内的写入（列表滚动位置、列表更新信息等），避免节流定时器随进程结束被丢弃
    await flushThrottled()
  } catch (err) {
    console.warn('flush throttled data failed', err)
  }
  const save = async(task: () => Promise<unknown>) => {
    try {
      await task()
    } catch (err) {
      console.warn('flush data before exit failed', err)
    }
  }
  await Promise.all([
    // 关键持久化：设置、下载列表、播放进度/队列、搜索历史、列表相关设置
    save(async() => {
      await saveData(storageDataPrefix.setting, settingState.setting)
    }),
    save(async() => {
      await saveData(storageDataPrefix.fontSize, commonState.fontSize)
    }),
    save(async() => {
      if (typeof downloadState.isInitedList === 'boolean' && !downloadState.isInitedList) return
      await saveDownloadListImmediate(downloadState.downloadList)
    }),
    save(flushPlayInfo),
    save(async() => {
      await saveData(storageDataPrefix.searchHistoryList, await getSearchHistory())
    }),
    save(async() => {
      await saveData(storageDataPrefix.searchSetting, await getSearchSetting())
    }),
    save(async() => {
      await saveData(storageDataPrefix.songListSetting, await getSongListSetting())
    }),
    save(async() => {
      await saveData(storageDataPrefix.leaderboardSetting, await getLeaderboardSetting())
    }),
    save(async() => {
      await saveData(storageDataPrefix.listPrevSelectId, await getListPrevSelectId())
    }),
    save(async() => {
      await saveData(storageDataPrefix.listUpdateInfo, await getListUpdateInfo())
    }),
    // 其余非关键节流写入（如列表滚动位置）已在 flushThrottled 中触发，留一点时间让它们完成
    new Promise<void>(resolve => { setTimeout(resolve, 100) }),
    save(hideDesktopLyric),
    save(destroyPlayer),
    save(hideDesktopLyricView),
  ])
}
export const exitApp = (reason: string) => {
  console.log('Handle Exit App, Reason: ' + reason)
  if (isDestroying) return
  isDestroying = true
  void flushBeforeExit().finally(() => {
    isDestroying = false
    utilExitApp()
  })
}

export const setFontSize = (size: number) => {
  // `global.lx.fontSize` is read by setSpText/scaleSize*; keep it in sync so
  // the new size applies immediately instead of only after the next app start.
  global.lx.fontSize = size
  commonActions.setFontSize(size)
  void saveFontSize(size).catch((err) => {
    console.warn('saveFontSize failed', err)
  })
}

export const setStatusbarHeight = (size: number) => {
  commonActions.setStatusbarHeight(size)
}

export const setComponentId = (name: keyof CommonStateType['componentIds'], id: string) => {
  commonActions.setComponentId(name, id)
}
export const removeComponentId = (name: string) => {
  commonActions.removeComponentId(name)
}

export const setNavActiveId = (id: Parameters<typeof commonActions.setNavActiveId>['0']) => {
  if (id == commonState.navActiveId) return
  commonActions.setNavActiveId(id)
}

export const showPactModal = () => {
  handleShowPactModal()
}

export const setBgPic = (pic: string | null) => {
  commonActions.setBgPic(pic)
}

export const setThemeSeed = (seed: string | null) => {
  commonActions.setThemeSeed(seed)
}
