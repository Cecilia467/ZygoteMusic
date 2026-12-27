import { useEffect, useState } from 'react'
import state from './state'

export const useSetting = () => {
  const [setting, updateSetting] = useState(state.setting)

  useEffect(() => {
    const handleUpdate = () => {
      updateSetting(state.setting)
    }
    global.state_event.on('configUpdated', handleUpdate)
    return () => {
      global.state_event.off('configUpdated', handleUpdate)
    }
  }, [])

  return setting
}

export const useSettingValue = <T extends keyof LX.AppSetting>(key: T): LX.AppSetting[T] => {
  const [value, update] = useState(state.setting[key])

  useEffect(() => {
    // key 变化时同步到新配置项的值，避免继续返回上一个 key 的旧值
    update(state.setting[key])
    const handleUpdate = (keys: Array<keyof LX.AppSetting>) => {
      if (!keys.includes(key)) return
      update(state.setting[key])
    }
    global.state_event.on('configUpdated', handleUpdate)
    return () => {
      global.state_event.off('configUpdated', handleUpdate)
    }
  }, [key])

  return value
}
