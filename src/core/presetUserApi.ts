import { PRESET_USER_API_SOURCES, type PresetUserApiSource } from '@/config/constant'
import { getUserApiList } from '@/utils/data'
import { importUserApi, log, removeUserApi, setUserApiList } from '@/core/userApi'
import { setApiSource } from '@/core/apiSource'
import { httpFetch } from '@/utils/request'
import settingState from '@/store/setting/state'

const MAX_SCRIPT_SIZE = 9_000_000
const FETCH_TIMEOUT = 8_000

const fetchScript = async(source: PresetUserApiSource): Promise<string | null> => {
  for (const url of [source.url, ...source.fallbackUrls]) {
    try {
      const resp = await httpFetch(url, { timeout: FETCH_TIMEOUT }).promise as { body: unknown }
      if (typeof resp.body == 'string' && resp.body.length > 0 && resp.body.length <= MAX_SCRIPT_SIZE) return resp.body
      log.warn(`预置音源 ${source.name} 内容无效: ${url}`)
    } catch (err: any) {
      log.warn(`拉取预置音源 ${source.name} 失败: ${url} ${(err as Error).message}`)
    }
  }
  return null
}

export interface PresetInitResult {
  /** 本次需要处理的音源数量 */
  total: number
  /** 成功导入的数量 */
  success: number
  /** 导入失败的音源名称 */
  failed: string[]
}

const doInit = async(force: boolean): Promise<PresetInitResult> => {
  const result: PresetInitResult = { total: 0, success: 0, failed: [] }
  const list = await getUserApiList()
  const existPresetIds = new Set(list.filter(item => item.isPreset).map(item => item.presetId))
  const targets = force
    ? PRESET_USER_API_SOURCES
    : PRESET_USER_API_SOURCES.filter(source => !existPresetIds.has(source.id))
  result.total = targets.length
  if (!targets.length) return result

  const currentSourceId = settingState.setting['common.apiSource']
  const current = list.find(item => item.id === currentSourceId)
  // 重新初始化时记住当前选中的预置音源，下载完成后恢复选择
  const keepPresetId = force && current?.isPreset ? current.presetId : undefined

  if (force) {
    const presetIds = list.filter(item => item.isPreset).map(item => item.id)
    if (presetIds.length) {
      await removeUserApi(presetIds)
      if (presetIds.includes(currentSourceId)) setApiSource('')
    }
  }

  let selectedId = ''
  for (const source of targets) {
    const script = await fetchScript(source)
    if (!script) {
      result.failed.push(source.name)
      continue
    }
    try {
      const info = await importUserApi(script, {
        isPreset: true,
        presetId: source.id,
        name: source.name,
      })
      result.success++
      if (force) {
        if (keepPresetId === source.id) selectedId = info.id
      } else if (!selectedId && !settingState.setting['common.apiSource']) {
        selectedId = info.id
      }
      log.info(`预置音源导入成功: ${source.name}`)
    } catch (err: any) {
      log.error(`导入预置音源 ${source.name} 失败: ${(err as Error).message}`)
      result.failed.push(source.name)
    }
  }

  const newList = await getUserApiList()
  setUserApiList(newList)
  const currentId = settingState.setting['common.apiSource']
  if (!newList.some(item => item.id === currentId)) {
    let target: string | undefined = selectedId
    if (!target) target = newList.find(item => item.isPreset)?.id
    if (!target) target = newList[0]?.id
    if (target) setApiSource(target)
    else if (currentId) setApiSource('')
  }
  return result
}

// 串行执行，避免重新初始化与首次启动自动拉取同时进行
let queue: Promise<unknown> = Promise.resolve()

/**
 * 拉取预置音源。
 * - 首次启动时补齐缺失的预置音源；
 * - force 为 true 时删除所有预置音源后重新下载（用于更新/修复）。
 */
export const initPresetUserApis = async(force = false): Promise<PresetInitResult> => {
  const task = queue.then(async() => doInit(force))
  queue = task.catch(() => {})
  return task
}
