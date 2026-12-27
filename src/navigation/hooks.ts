import { useEffect } from 'react'
import { type EmitterSubscription } from 'react-native'
import { Navigation } from 'react-native-navigation'

const noop = () => {}

export const useNavigationCommandComplete = (callback = noop) => {
  useEffect(() => {
    let commandCompletedListener: EmitterSubscription | null = Navigation.events().registerCommandCompletedListener(() => {
      callback()
      if (!commandCompletedListener) return
      commandCompletedListener.remove()
      commandCompletedListener = null
    })
    return () => {
      if (!commandCompletedListener) return
      commandCompletedListener.remove()
      commandCompletedListener = null
    }
  }, [callback])
}
export const useNavigationComponentDidAppear = (componentId: string, callback = noop) => {
  useEffect(() => {
    const listener = {
      componentDidAppear: () => {
        callback()
      },
    }
    const unsubscribe = Navigation.events().registerComponentListener(listener, componentId)
    return () => {
      unsubscribe.remove()
    }
  }, [callback, componentId])
}

export const onNavigationComponentDidDisappearEvent = (componentId: string, callback = noop) => {
  const listener = {
    componentDidDisappear: () => {
      callback()
    },
  }
  const unsubscribe = Navigation.events().registerComponentListener(listener, componentId)
  return unsubscribe
}

export const useNavigationComponentDidDisappear = (componentId: string, callback = noop) => {
  useEffect(() => {
    const unsubscribe = onNavigationComponentDidDisappearEvent(componentId, callback)
    return () => {
      unsubscribe.remove()
    }
  }, [callback, componentId])
}
