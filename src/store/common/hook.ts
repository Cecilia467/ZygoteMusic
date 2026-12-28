import { type COMPONENT_IDS } from '@/config/constant'
import { useEffect, useState, useSyncExternalStore } from 'react'
import state, { type InitState } from './state'
import { isApiSourceSupported } from '@/utils/tools'

export const useFontSize = () => {
  const [value, update] = useState(state.fontSize)

  useEffect(() => {
    global.state_event.on('fontSizeUpdated', update)
    return () => {
      global.state_event.off('fontSizeUpdated', update)
    }
  }, [])

  return value
}

const subscribeStatusbarHeight = (update: () => void) => {
  global.state_event.on('statusbarHeightUpdated', update)
  return () => {
    global.state_event.off('statusbarHeightUpdated', update)
  }
}

const getStatusbarHeight = () => state.statusbarHeight

export const useStatusbarHeight = () => useSyncExternalStore(subscribeStatusbarHeight, getStatusbarHeight)

export const useComponentIds = () => {
  const [value, update] = useState(state.componentIds)

  useEffect(() => {
    global.state_event.on('componentIdsUpdated', update)
    return () => {
      global.state_event.off('componentIdsUpdated', update)
    }
  }, [])

  return value
}

const hasVisible = (visibleNames: COMPONENT_IDS[], ids: InitState['componentIds']) => {
  const names = Object.keys(ids)
  return names.length == visibleNames.length ? visibleNames.every(n => names.includes(n)) : false
}
export const usePageVisible = (visibleNames: COMPONENT_IDS[], onChange: (visible: boolean) => void) => {
  useEffect(() => {
    let visible = hasVisible(visibleNames, state.componentIds)
    // Report the state at mount too. Consumers such as PlayInfo start with
    // their own default (autoUpdate=true); if they mount while already
    // covered by another screen, waiting for the next componentIdsUpdated
    // event would leave them updating in the background forever.
    onChange(visible)
    const handlecheck = (ids: InitState['componentIds']) => {
      const res = hasVisible(visibleNames, ids)
      if (res == visible) return
      visible = res
      onChange(visible)
    }
    global.state_event.on('componentIdsUpdated', handlecheck)
    return () => {
      global.state_event.off('componentIdsUpdated', handlecheck)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}


export const useAssertApiSupport = (source: LX.Source) => {
  // 与 utils/tools 的 assertApiSupport 共用同一判定：内置音源不依赖 qualityList 是否已填充
  const [value, update] = useState(isApiSourceSupported(source))

  useEffect(() => {
    update(isApiSourceSupported(source))
    const handleUpdate = () => {
      update(isApiSourceSupported(source))
    }

    global.state_event.on('apiSourceUpdated', handleUpdate)
    return () => {
      global.state_event.off('apiSourceUpdated', handleUpdate)
    }
  }, [source])

  return value
}


export const useNavActiveId = () => {
  const [value, update] = useState(state.navActiveId)

  useEffect(() => {
    global.state_event.on('navActiveIdUpdated', update)
    return () => {
      global.state_event.off('navActiveIdUpdated', update)
    }
  }, [])

  return value
}

const subscribeArtwork = (update: () => void) => {
  global.state_event.on('bgPicUpdated', update)
  return () => { global.state_event.off('bgPicUpdated', update) }
}
const getArtwork = () => state.bgPic
export const useBgPic = () => useSyncExternalStore(subscribeArtwork, getArtwork)

const subscribeThemeSeed = (update: () => void) => {
  global.state_event.on('themeSeedUpdated', update)
  return () => { global.state_event.off('themeSeedUpdated', update) }
}
const getThemeSeed = () => state.themeSeed
export const useThemeSeed = () => useSyncExternalStore(subscribeThemeSeed, getThemeSeed)


export const useSourceNames = () => {
  const [value, update] = useState(state.sourceNames)

  useEffect(() => {
    global.state_event.on('sourceNamesUpdated', update)
    return () => {
      global.state_event.off('sourceNamesUpdated', update)
    }
  }, [])

  return value
}
