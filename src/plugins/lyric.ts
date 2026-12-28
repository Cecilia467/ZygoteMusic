import { useEffect, useState, useSyncExternalStore } from 'react'
import Lyric, { type Lines } from 'lrc-file-parser'
export type Line = Lines[number]
type PlayHook = () => void
type SetLyricHook = (lines: Lines) => void

const lrcTools = {
  isInited: false,
  lrc: null as Lyric | null,
  currentLineData: { line: 0, text: '' },
  currentLines: [] as Lines,
  playHooks: [] as PlayHook[],
  setLyricHooks: [] as SetLyricHook[],
  offset: 0,
  isShowTranslation: false,
  isShowRoma: false,
  lyricText: '',
  translationText: '' as string | null | undefined,
  romaText: '' as string | null | undefined,
  init() {
    if (this.isInited) return
    this.lrc = new Lyric({
      onPlay: this.onPlay.bind(this),
      onSetLyric: this.onSetLyric.bind(this),
      // lrc-file-parser 2.5.0 起构造参数由 offset 改为 globalOffset（单位 ms）
      globalOffset: 100,
    })
    // 构造成功后才标记已初始化，构造失败时允许下次重试
    this.isInited = true
  },
  onPlay(line: number, text: string) {
    if (this.currentLineData.line === line && this.currentLineData.text === text) return
    this.currentLineData = { line, text }
    for (const hook of [...this.playHooks]) {
      try {
        hook()
      } catch (err) {
        console.warn('lyric play hook failed', err)
      }
    }
  },
  onSetLyric(lines: Lines, offset: number, globalOffset: number) {
    this.offset = offset + globalOffset
    this.currentLines = lines
    for (const hook of [...this.setLyricHooks]) {
      try {
        hook(lines)
      } catch (err) {
        console.warn('lyric set hook failed', err)
      }
    }
  },
  addSetLyricHook(hook: SetLyricHook) {
    this.setLyricHooks.push(hook)
    hook(this.currentLines)
  },
  removeSetLyricHook(hook: SetLyricHook) {
    const index = this.setLyricHooks.indexOf(hook)
    if (index < 0) return
    this.setLyricHooks.splice(index, 1)
  },
  setLyric() {
    const extendedLyrics = [] as string[]
    if (this.isShowTranslation && this.translationText) extendedLyrics.push(this.translationText)
    if (this.isShowRoma && this.romaText) extendedLyrics.push(this.romaText)
    this.lrc!.setLyric(this.lyricText, extendedLyrics)
  },
}


export const init = async() => {
  lrcTools.init()
}

export const setLyric = (lyric: string, translation?: string, romalrc?: string) => {
  if (lrcTools.lyricText === lyric && lrcTools.translationText === translation && lrcTools.romaText === romalrc) return false
  lrcTools.lyricText = lyric
  lrcTools.translationText = translation
  lrcTools.romaText = romalrc
  lrcTools.setLyric()
  lrcTools.onPlay(0, '')
  return true
}
export const setPlaybackRate = (playbackRate: number) => {
  lrcTools.lrc!.setPlaybackRate(playbackRate)
}
export const toggleTranslation = (isShow: boolean) => {
  if (lrcTools.isShowTranslation === isShow) return
  lrcTools.isShowTranslation = isShow
  if (lrcTools.lyricText) lrcTools.setLyric()
}
export const toggleRoma = (isShow: boolean) => {
  if (lrcTools.isShowRoma === isShow) return
  lrcTools.isShowRoma = isShow
  if (lrcTools.lyricText) lrcTools.setLyric()
}
export const play = (time: number) => {
  lrcTools.lrc!.play(time)
}
export const pause = () => {
  lrcTools.lrc!.pause()
}

export const seek = (time: number) => {
  const { currentLines, offset } = lrcTools
  if (!currentLines.length) return
  const position = time + offset
  let line = currentLines.length - 1
  while (line > 0 && currentLines[line].time > position) line--
  lrcTools.onPlay(line, currentLines[line].text)
}

const subscribePlay = (hook: PlayHook) => {
  lrcTools.playHooks.push(hook)
  return () => {
    const index = lrcTools.playHooks.indexOf(hook)
    if (index < 0) return
    lrcTools.playHooks.splice(index, 1)
  }
}
const subscribeInactive = () => () => {}
const getLineSnapshot = () => lrcTools.currentLineData

export const useLrcPlay = (autoUpdate = true) => {
  return useSyncExternalStore(autoUpdate ? subscribePlay : subscribeInactive, getLineSnapshot)
}

// on lyric set hook
export const useLrcSet = () => {
  const [lines, setLines] = useState<Lines>(lrcTools.currentLines)
  useEffect(() => {
    const callback = (lines: Lines) => {
      setLines(lines)
    }
    lrcTools.addSetLyricHook(callback)
    return () => { lrcTools.removeSetLyricHook(callback) }
  }, [])

  return lines
}
