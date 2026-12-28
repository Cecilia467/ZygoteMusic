// import { getPlayInfo } from '@/utils/data'
// import { log } from '@/utils/log'
import { init as musicSdkInit } from '@/utils/musicSdk'
import { getUserLists, setUserList } from '@/core/list'
import { setNavActiveId } from '../common'
import { bootLog } from '@/utils/bootLog'
import { getDislikeInfo, setDislikeInfo } from '@/core/dislikeList'
import { readDir, unlink } from '@/utils/fs'
import { TEMP_FILE_PATH } from '@/utils/tools'
import { initDownloadList } from '@/core/download'
import { log } from '@/utils/log'
// import { play, playList } from '../player/player'

// const initPrevPlayInfo = async(appSetting: LX.AppSetting) => {
//   const info = await getPlayInfo()
//   global.lx.restorePlayInfo = null
//   if (!info?.listId || info.index < 0) return
//   const list = await getListMusics(info.listId)
//   if (!list[info.index]) return
//   global.lx.restorePlayInfo = info
//   await playList(info.listId, info.index)

//   if (appSetting['player.startupAutoPlay']) setTimeout(play)
// }

const clearTempDir = async(path: string) => {
  try {
    const entries = await readDir(path)
    for (const entry of entries) {
      if (entry.isDirectory) await clearTempDir(entry.path)
      else await unlink(entry.path).catch(() => {})
    }
    await unlink(path).catch(() => {})
  } catch {
    // 目录不存在或读取失败时无需处理。
  }
}

export default async(appSetting: LX.AppSetting) => {
  // await Promise.all([
  //   initUserApi(), // 自定义API
  // ]).catch(err => log.error(err))
  void musicSdkInit().catch(err => { log.warn(err) }) // 初始化音乐sdk
  bootLog('User list init...')
  // 用户数据损坏/读取失败时使用空列表继续启动，不能因为单个存储 key 让应用无法进入。
  try {
    setUserList(await getUserLists()) // 获取用户列表
  } catch (err) {
    log.warn(err)
    bootLog('User list init failed, use empty list.')
  }
  try {
    setDislikeInfo(await getDislikeInfo()) // 获取不喜欢列表
  } catch (err) {
    log.warn(err)
    bootLog('Dislike list init failed, use empty list.')
  }
  bootLog('User list inited.')
  bootLog('Download list init...')
  await initDownloadList().catch(err => { log.warn(err) })
  bootLog('Download list inited.')
  // 页面状态不再持久化，每次启动固定进入搜索页
  setNavActiveId('nav_search')
  // TEMP_FILE_PATH 是目录（系统选择器/元数据编辑会在其下创建文件），只调
  // unlink 对非空目录无效，会留下上次会话的临时文件；递归清空后再删目录。
  void clearTempDir(TEMP_FILE_PATH)
  // await initPrevPlayInfo(appSetting).catch(err => log.error(err)) // 初始化上次的歌曲播放信息
}
