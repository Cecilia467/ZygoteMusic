import { useRef, useEffect, useState } from 'react'
import { type LayoutChangeEvent, View } from 'react-native'

import HeaderBar, { type HeaderBarProps, type HeaderBarType } from './HeaderBar'
import searchState, { type SearchType } from '@/store/search/state'
import searchMusicState from '@/store/search/music/state'
import searchSonglistState from '@/store/search/songlist/state'
import { getSearchSetting, saveSearchSetting } from '@/utils/data'
import { createStyle } from '@/utils/tools'
import TipList, { type TipListType } from './TipList'
import List, { type ListType } from './List'
import { addHistoryWord, setTempSource } from '@/core/search/search'
import { clearListInfo } from '@/core/search/music'
import { useSettingValue } from '@/store/setting/hook'
import musicSdk from '@/utils/musicSdk'
import { type UpItem } from '@/store/search/up/state'


interface SearchInfo {
  source: LX.OnlineSource
  searchType: SearchType
}

const sourcesByType: Record<SearchType, LX.OnlineSource[]> = {
  music: searchMusicState.sources,
  songlist: searchSonglistState.sources,
  up: ['bili'],
}

const getVisibleSources = (type: SearchType, biliEnabled: boolean) => {
  if (type === 'up') return biliEnabled ? ['bili'] as LX.OnlineSource[] : []
  const sources = sourcesByType[type]
  return biliEnabled ? sources : sources.filter(source => source !== 'bili')
}

function getAvailableSource(type: SearchType, source: SearchInfo['source'], biliEnabled: boolean) {
  const sources = getVisibleSources(type, biliEnabled)
  return sources.includes(source) ? source : (sources[0] ?? 'kw')
}

const normalizeSelection = (type: SearchType, source: LX.OnlineSource, biliEnabled: boolean): SearchInfo => {
  if (type === 'up') {
    if (biliEnabled && source === 'bili') return { source: 'bili', searchType: 'up' }
    // UP主 search is Bilibili-only. Switching away from Bilibili (or disabling
    // the experimental source) returns to the normal song search of the
    // requested source instead of forcing Bilibili back.
    return { source: getAvailableSource('music', source, biliEnabled), searchType: 'music' }
  }
  // Bilibili has no playlist search; its second tab is UP主 search instead.
  if (source === 'bili' && type === 'songlist') return { source: 'bili', searchType: 'music' }
  return { source: getAvailableSource(type, source, biliEnabled), searchType: type }
}

const clearPinnedUp = () => {
  // A pinned UP session keeps its own upload list in the shared Bilibili search
  // cache. Leaving that scope must drop the cache too; otherwise a manual search
  // for the same keyword hits the UP-only list as if it were a normal result.
  if (musicSdk.bili.musicSearch.clearPinnedUp?.()) clearListInfo('bili')
}

export default () => {
  const headerBarRef = useRef<HeaderBarType>(null)
  const searchTipListRef = useRef<TipListType>(null)
  const listRef = useRef<ListType>(null)
  const layoutHeightRef = useRef<number>(0)
  const searchInfo = useRef<SearchInfo>({ source: 'kw', searchType: 'music' })
  // 输入框当前关键词的同步副本。来源/类型切换必须沿用它，而不是被 500ms 提示防抖改写的
  // searchState.searchText，否则切换时可能搜到上一次的旧词。
  const queryTextRef = useRef(searchState.searchText)
  // 初始读取搜索设置是异步的；用户先切类型/来源后，迟到的初始设置不能覆盖用户选择。
  const settingLoadSeqRef = useRef(0)
  const [searchType, setSearchType] = useState<SearchType | null>(null)
  const [searchSource, setSearchSource] = useState<LX.OnlineSource>('kw')
  const timeoutRef = useRef<NodeJS.Timeout | null>(null)
  const biliEnabled = useSettingValue('bili.enable')
  const biliEnabledRef = useRef(biliEnabled)
  biliEnabledRef.current = biliEnabled

  useEffect(() => {
    let active = true
    const seq = ++settingLoadSeqRef.current
    void getSearchSetting().then(info => {
      if (!active || seq !== settingLoadSeqRef.current) return
      const selection = normalizeSelection(info.type, info.source, biliEnabledRef.current)
      const { source, searchType: type } = selection
      setTempSource(source)
      searchTipListRef.current?.reset()
      searchInfo.current = selection
      setSearchType(type)
      setSearchSource(source)
      headerBarRef.current?.setSourceList(getVisibleSources(type, biliEnabledRef.current), source)
      const text = queryTextRef.current
      headerBarRef.current?.setText(text)
      if (type !== info.type || source !== info.source) void saveSearchSetting({ type, source })
      listRef.current?.loadList(text, source, type)
    })

    const handleTypeChange = (type: SearchType) => {
      settingLoadSeqRef.current += 1
      clearPinnedUp()
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }
      searchTipListRef.current?.reset()
      const requestedSource = type === 'up' ? 'bili' : searchInfo.current.source
      const selection = normalizeSelection(type, requestedSource, biliEnabledRef.current)
      const { source, searchType: nextType } = selection
      setTempSource(source)
      searchInfo.current = selection
      setSearchType(nextType)
      setSearchSource(source)
      headerBarRef.current?.setSourceList(getVisibleSources(nextType, biliEnabledRef.current), source)
      void saveSearchSetting({ type: nextType, source })
      listRef.current?.loadList(queryTextRef.current, source, nextType)
    }
    global.app_event.on('searchTypeChanged', handleTypeChange)

    return () => {
      active = false
      global.app_event.off('searchTypeChanged', handleTypeChange)
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }
    }
  }, [])

  // The Bilibili source is experimental and hidden by default. When the
  // switch changes while the search page is mounted, refresh the selector and
  // move an already-selected Bilibili source back to the first visible one.
  useEffect(() => {
    const selection = normalizeSelection(searchInfo.current.searchType, searchInfo.current.source, biliEnabled)
    const { source, searchType: type } = selection
    const changed = type !== searchInfo.current.searchType || source !== searchInfo.current.source
    if (changed) {
      settingLoadSeqRef.current += 1
      clearPinnedUp()
      searchInfo.current = selection
      setSearchType(type)
      setSearchSource(source)
      setTempSource(source)
      searchTipListRef.current?.reset()
      void saveSearchSetting({ type, source })
      listRef.current?.loadList(queryTextRef.current, source, type)
    }
    headerBarRef.current?.setSourceList(getVisibleSources(type, biliEnabled), source)
  }, [biliEnabled])


  const handleLayout = (e: LayoutChangeEvent) => {
    layoutHeightRef.current = e.nativeEvent.layout.height
  }

  const handleSourceChange: HeaderBarProps['onSourceChange'] = (source) => {
    settingLoadSeqRef.current += 1
    clearPinnedUp()
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
    // 切源后旧来源的提示必须立刻收起并清空，否则会展示旧源提示或被迟到回包覆盖。
    searchTipListRef.current?.reset()
    const selection = normalizeSelection(searchInfo.current.searchType, source, biliEnabledRef.current)
    searchInfo.current = selection
    setSearchType(selection.searchType)
    setSearchSource(selection.source)
    setTempSource(selection.source)
    headerBarRef.current?.setSourceList(getVisibleSources(selection.searchType, biliEnabledRef.current), selection.source)
    void saveSearchSetting({ type: selection.searchType, source: selection.source })
    listRef.current?.loadList(queryTextRef.current, selection.source, selection.searchType)
  }
  const handleOpenUp = (up: UpItem) => {
    // Pin the chosen mid so duplicate UP names still open the selected account.
    clearListInfo('bili')
    musicSdk.bili.musicSearch.setPinnedUp?.(up.mid, up.name, { exclusive: true, videos: up.videos })
    queryTextRef.current = up.name
    headerBarRef.current?.setText(up.name)
    searchTipListRef.current?.reset()
    searchInfo.current = { source: 'bili', searchType: 'music' }
    setSearchType('music')
    setSearchSource('bili')
    setTempSource('bili')
    headerBarRef.current?.setSourceList(getVisibleSources('music', biliEnabledRef.current), 'bili')
    void saveSearchSetting({ type: 'music', source: 'bili' })
    listRef.current?.loadList(up.name, 'bili', 'music')
  }
  const handleTipSearch: HeaderBarProps['onTipSearch'] = (text) => {
    queryTextRef.current = text
    if (timeoutRef.current) clearTimeout(timeoutRef.current)
    timeoutRef.current = setTimeout(() => {
      timeoutRef.current = null
      searchTipListRef.current?.search(text, layoutHeightRef.current)
    }, 500)
  }
  const handleHideTipList = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
    searchTipListRef.current?.hide()
  }
  const handleSearch: HeaderBarProps['onSearch'] = (text) => {
    const keyword = text.trim()
    clearPinnedUp()
    queryTextRef.current = keyword
    handleHideTipList()
    // 只同步关键词，不在提交后重新请求/展开提示层。
    searchTipListRef.current?.syncKeyword(keyword)
    headerBarRef.current?.setText(keyword)
    headerBarRef.current?.blur()
    void addHistoryWord(keyword)
    listRef.current?.loadList(keyword, searchInfo.current.source, searchInfo.current.searchType)
  }
  const handleShowTipList: HeaderBarProps['onShowTipList'] = () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current)
    timeoutRef.current = setTimeout(() => {
      timeoutRef.current = null
      searchTipListRef.current?.show(layoutHeightRef.current)
    }, 500)
  }

  return (
    <View style={styles.container}>
      <HeaderBar
        ref={headerBarRef}
        searchType={searchType}
        source={searchSource}
        onTypeChange={(type) => { global.app_event.searchTypeChanged(type) }}
        onSourceChange={handleSourceChange}
        onTipSearch={handleTipSearch}
        onSearch={handleSearch}
        onHideTipList={handleHideTipList}
        onShowTipList={handleShowTipList}
      />
      <View style={styles.content} onLayout={handleLayout}>
        <TipList ref={searchTipListRef} onSearch={handleSearch} />
        <List ref={listRef} onSearch={handleSearch} onOpenUp={handleOpenUp} />
      </View>
    </View>
  )
}

const styles = createStyle({
  container: {
    width: '100%',
    flex: 1,
  },
  content: {
    flex: 1,
  },
})
