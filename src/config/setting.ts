import { MUSIC_TOGGLE_MODE, isMusicToggleMode, storageDataPrefix, storageDataPrefixOld } from '@/config/constant'
import defaultSetting from '@/config/defaultSetting'
import { getData, removeData, saveData } from '@/plugins/storage'
import migrateSetting from './migrateSetting'
import settingState from '@/store/setting/state'
import { migrateMetaData, migrateListData } from './migrate'

// 业务相关工具方法


const primitiveType = ['string', 'boolean', 'number']
const checkPrimitiveType = (val: any): boolean => val === null || primitiveType.includes(typeof val)

const mergeSetting = (originSetting: LX.AppSetting, targetSetting?: Partial<LX.AppSetting> | null): {
  setting: LX.AppSetting
  updatedSettingKeys: Array<keyof LX.AppSetting>
  updatedSetting: Partial<LX.AppSetting>
} => {
  let originSettingCopy: LX.AppSetting = { ...originSetting }
  const updatedSettingKeys: Array<keyof LX.AppSetting> = []
  const updatedSetting: Partial<LX.AppSetting> = {}

  if (targetSetting) {
    const originSettingKeys = Object.keys(originSettingCopy)
    const targetSettingKeys = Object.keys(targetSetting)

    if (originSettingKeys.length > targetSettingKeys.length) {
      for (const key of targetSettingKeys as Array<keyof LX.AppSetting>) {
        const targetValue: any = targetSetting[key]
        const isPrimitive = checkPrimitiveType(targetValue)
        if (!isPrimitive || targetValue == originSettingCopy[key] || originSettingCopy[key] === undefined) continue
        updatedSettingKeys.push(key)
        updatedSetting[key] = targetValue
        // @ts-expect-error
        originSettingCopy[key] = targetValue
      }
    } else {
      for (const key of originSettingKeys as Array<keyof LX.AppSetting>) {
        const targetValue: any = targetSetting[key]
        const isPrimitive = checkPrimitiveType(targetValue)
        if (!isPrimitive || targetValue == originSettingCopy[key]) continue
        updatedSettingKeys.push(key)
        updatedSetting[key] = targetValue
        // @ts-expect-error
        originSettingCopy[key] = targetValue
      }
    }
  }

  return {
    setting: originSettingCopy,
    updatedSettingKeys,
    updatedSetting,
  }
}
export const updateSetting = (setting?: Partial<LX.AppSetting> | null, isInit: boolean = false) => {
  let originSetting: LX.AppSetting
  if (isInit) {
    originSetting = { ...defaultSetting }
  } else originSetting = settingState.setting

  // 保留固定深色主题；动态背景由用户独立控制。
  const result = mergeSetting(originSetting, {
    ...setting,
    'common.isAutoTheme': false,
    'theme.id': 'black',
    'theme.fontShadow': false,
    'theme.fontFamily': 'system',
  })

  result.setting.version = defaultSetting.version

  // Only single loop / list loop / shuffle are supported now. Migrate old
  // "list" / "none" values (settings or restored backups) to list loop.
  if (!isMusicToggleMode(result.setting['player.togglePlayMethod'])) {
    result.setting['player.togglePlayMethod'] = MUSIC_TOGGLE_MODE.listLoop
  }

  return result
}

export const initSetting = async() => {
  let setting: Partial<LX.AppSetting> | null = await getData(storageDataPrefix.setting)


  // try migrate setting before v1
  if (!setting) {
    const config = await getData<{ setting?: any }>(storageDataPrefixOld.setting)
    if (config != null) {
      setting = migrateSetting(config)
      try {
        await migrateListData()
        await migrateMetaData()
      } catch (err: any) {
        // Do not show a dialog here: app.ts already wraps init() and shows the
        // boot log/error in a single blocking "初始化失败" dialog. Showing a
        // second dialog while the first is pending made showAlert() auto-cancel
        // the outer one and exit the app before the user could read it.
        const detail = (err?.stack ?? err?.message ?? String(err)) as string
        const error = new Error(`数据迁移失败 (Failed to migrate data)：${detail}`)
        error.stack = `${error.message}\n${detail}`
        throw error
      }
      // Persist the migrated settings before deleting the old key so a crash
      // or write failure can never leave neither key behind.
      const updatedSetting = updateSetting(setting, true)
      await saveData(storageDataPrefix.setting, updatedSetting.setting)
      await removeData(storageDataPrefixOld.setting)
      return updatedSetting
    }
  }

  const updatedSetting = updateSetting(setting, true)
  await saveData(storageDataPrefix.setting, updatedSetting.setting)

  return updatedSetting
}
