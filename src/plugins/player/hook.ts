import { useEffect, useState, useRef } from 'react'
import TrackPlayer, { State, Event } from 'react-native-track-player'

/** Get current playback state and subsequent updatates  */
export const usePlaybackState = () => {
  const [state, setState] = useState(State.None)

  useEffect(() => {
    let isUnmounted = false
    let hasPlaybackStateEvent = false
    async function setPlayerState() {
      const playerState = await TrackPlayer.getState()
      // A PlaybackState event may arrive while getState() is in flight; the event is newer.
      if (isUnmounted || hasPlaybackStateEvent) return
      setState(playerState)
    }

    void setPlayerState()

    const sub = TrackPlayer.addEventListener(Event.PlaybackState, data => {
      hasPlaybackStateEvent = true
      setState(data.state as State)
    })

    return () => {
      isUnmounted = true
      sub.remove()
    }
  }, [])

  return state
}

const pollTrackPlayerStates = [
  State.Playing,
  State.Buffering,
] as const
/**
 * Poll for track progress for the given interval (in miliseconds)
 * @param updateInterval - ms interval
 */
export function useProgress(updateInterval: number) {
  const [state, setState] = useState({ position: 0, duration: 0, buffered: 0 })
  const playerState = usePlaybackState()
  const stateRef = useRef(state)
  const isUnmountedRef = useRef(true)
  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])

  const getProgress = async() => {
    const [position, duration, buffered] = await Promise.all([
      TrackPlayer.getPosition(),
      TrackPlayer.getDuration(),
      TrackPlayer.getBufferedPosition(),
    ])
    // After the asynchronous code is executed, if the component has been uninstalled, do not update the status
    if (isUnmountedRef.current) return

    if (
      position === stateRef.current.position &&
      duration === stateRef.current.duration &&
      buffered === stateRef.current.buffered
    ) return

    const state = { position, duration, buffered }
    stateRef.current = state
    setState(state)
  }

  useEffect(() => {
    // @ts-expect-error
    if (!pollTrackPlayerStates.includes(playerState)) return

    void getProgress()

    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    const poll = setInterval(getProgress, updateInterval || 1000)
    return () => { clearInterval(poll) }
  }, [playerState, updateInterval])

  return state
}

export function useBufferProgress() {
  const [progress, setProgress] = useState(0)

  useEffect(() => {
    let isUnmounted = false
    let preBuffered = 0
    let duration = 0
    let interval: ReturnType<typeof setInterval> | null = null
    // 每次曲目/状态重置都递增：丢弃切换前仍在途的缓冲采样，避免把旧歌时长写进新歌
    let generation = 0

    const clearItv = () => {
      if (!interval) return
      clearInterval(interval)
      interval = null
    }
    const startItv = () => {
      if (interval) return
      generation++
      interval = setInterval(updateBuffer, 1000)
      void updateBuffer()
    }
    const updateBuffer = async() => {
      const sampleGeneration = generation
      const buffered = await (duration ? TrackPlayer.getBufferedPosition() : Promise.all([TrackPlayer.getBufferedPosition(), TrackPlayer.getDuration()]).then(([buffered, _duration]) => {
        duration = _duration
        return buffered
      }))
      // After the asynchronous code is executed, if the component has been uninstalled, do not update the status
      if (isUnmounted || sampleGeneration !== generation) return
      if (buffered > 0 && buffered == duration) clearItv()
      if (buffered == preBuffered) return
      preBuffered = buffered
      setProgress(duration ? (buffered / duration) : 0)
    }

    const sub = TrackPlayer.addEventListener(Event.PlaybackState, data => {
      switch (data.state) {
        case State.None:
        case State.Stopped:
          generation++
          clearItv()
          duration = 0
          preBuffered = 0
          setProgress(0)
          break
        case State.Buffering:
          generation++
          clearItv()
          duration = 0
          // The buffered position restarts for a new track; force the next sample to be published.
          preBuffered = 0
          interval = setInterval(updateBuffer, 1000)
          void updateBuffer()
          break
        case State.Playing:
          // 直接进入 Playing（缓存命中/打开详情页时已在播放）也要持续采样缓冲进度
          startItv()
          break
        case State.Paused:
        case State.Ready:
          clearItv()
          break
      }
    })

    void updateBuffer()
    const stateGeneration = generation
    void TrackPlayer.getState().then((state) => {
      if (isUnmounted) return
      // 挂载后若已收到新的状态事件，getState 的结果已过期，不能覆盖事件建立的轮询
      if (stateGeneration !== generation) return
      clearItv()
      if (state == State.Buffering || state == State.Playing) {
        startItv()
      }
    })
    return () => {
      isUnmounted = true
      sub.remove()
      clearItv()
    }
  }, [])

  return progress
}
