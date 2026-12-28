import { getSongListSetting, saveSongListSetting } from '@/utils/data'
import { useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'

import HeaderBar, { type HeaderBarProps, type HeaderBarType } from './HeaderBar'
import songlistState, { type InitState, type SortInfo } from '@/store/songlist/state'
import List, { type ListType } from './List'
import useWideLayout from '@/utils/hooks/useWideLayout'


interface SonglistInfo {
  source: InitState['sources'][number]
  sortId: SortInfo['id']
  tagId: string
}

export default ({ onInfoChange }: {
  /** Wide layout: reports the active source/tag so the pinned tag sidebar can load them. */
  onInfoChange?: (info: { source: SonglistInfo['source'], tagId: string }) => void
} = {}) => {
  const headerBarRef = useRef<HeaderBarType>(null)
  const listRef = useRef<ListType>(null)
  const songlistInfo = useRef<SonglistInfo>({ source: 'kw', sortId: '5', tagId: '' })
  // 初始设置异步读取；用户先切排序/标签/来源后，迟到结果不能覆盖用户选择。
  const settingLoadSeqRef = useRef(0)
  const isWide = useWideLayout()

  useEffect(() => {
    let active = true
    const seq = ++settingLoadSeqRef.current
    const loadDefault = () => {
      const source = songlistState.sources[0] ?? 'kw'
      const sortId = songlistState.sortList[source]?.[0]?.id ?? 'new'
      songlistInfo.current.source = source
      songlistInfo.current.sortId = sortId
      songlistInfo.current.tagId = ''
      headerBarRef.current?.setSource(source, sortId, '', '')
      listRef.current?.loadList(source, sortId, '')
      onInfoChange?.({ source, tagId: '' })
    }
    void getSongListSetting().then(info => {
      if (!active || seq !== settingLoadSeqRef.current) return
      songlistInfo.current.source = info.source
      songlistInfo.current.sortId = info.sortId
      songlistInfo.current.tagId = info.tagId
      headerBarRef.current?.setSource(info.source, info.sortId, info.tagName, info.tagId)
      listRef.current?.loadList(info.source, info.sortId, info.tagId)
      onInfoChange?.({ source: info.source, tagId: info.tagId })
    }).catch(() => {
      if (!active || seq !== settingLoadSeqRef.current) return
      loadDefault()
    })
    return () => {
      active = false
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSortChange: HeaderBarProps['onSortChange'] = (id) => {
    settingLoadSeqRef.current += 1
    songlistInfo.current.sortId = id
    void saveSongListSetting({ sortId: id })
    listRef.current?.loadList(songlistInfo.current.source, id, songlistInfo.current.tagId)
  }

  const handleTagChange: HeaderBarProps['onTagChange'] = (name, id) => {
    settingLoadSeqRef.current += 1
    songlistInfo.current.tagId = id
    void saveSongListSetting({ tagName: name, tagId: id })
    listRef.current?.loadList(songlistInfo.current.source, songlistInfo.current.sortId, id)
    onInfoChange?.({ source: songlistInfo.current.source, tagId: id })
  }

  const handleSourceChange: HeaderBarProps['onSourceChange'] = (source) => {
    settingLoadSeqRef.current += 1
    songlistInfo.current.source = source
    songlistInfo.current.tagId = ''
    songlistInfo.current.sortId = songlistState.sortList[source]?.[0]?.id ?? 'new'
    void saveSongListSetting({ sortId: songlistInfo.current.sortId, source, tagId: '', tagName: '' })
    headerBarRef.current?.setSource(source, songlistInfo.current.sortId, '', songlistInfo.current.tagId)
    listRef.current?.loadList(source, songlistInfo.current.sortId, songlistInfo.current.tagId)
    onInfoChange?.({ source, tagId: '' })
  }

  return (
    <View style={[styles.container, isWide && styles.containerWide]}>
      <HeaderBar
        ref={headerBarRef}
        onSortChange={handleSortChange}
        onTagChange={handleTagChange}
        onSourceChange={handleSourceChange}
      />
      <List ref={listRef} />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    flex: 1,
  },
  containerWide: {
    width: '100%',
    maxWidth: 1000,
    alignSelf: 'center',
  },
})
