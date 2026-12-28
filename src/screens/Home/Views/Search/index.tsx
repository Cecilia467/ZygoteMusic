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
import { useSettingValue } from '@/store/setting/hook'


interface SearchInfo {
  source: LX.OnlineSource
  searchType: SearchType
}

const sourcesByType = { music: searchMusicState.sources, songlist: searchSonglistState.sources }

const getVisibleSources = (type: SearchType, biliEnabled: boolean) => {
  const sources = sourcesByType[type]
  return biliEnabled ? sources : sources.filter(source => source !== 'bili')
}

function getAvailableSource(type: SearchType, source: SearchInfo['source'], biliEnabled: boolean) {
  const sources = getVisibleSources(type, biliEnabled)
  return sources.includes(source) ? source : (sources[0] ?? 'kw')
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
  const timeoutRef = useRef<NodeJS.Timeout | null>(null)
  const biliEnabled = useSettingValue('bili.enable')
  const biliEnabledRef = useRef(biliEnabled)
  biliEnabledRef.current = biliEnabled

  useEffect(() => {
    let active = true
    const seq = ++settingLoadSeqRef.current
    void getSearchSetting().then(info => {
      if (!active || seq !== settingLoadSeqRef.current) return
      const source = getAvailableSource(info.type, info.source, biliEnabledRef.current)
      setTempSource(source)
      searchTipListRef.current?.reset()
      searchInfo.current = { source, searchType: info.type }
      setSearchType(info.type)
      headerBarRef.current?.setSourceList(getVisibleSources(info.type, biliEnabledRef.current), source)
      const text = queryTextRef.current
      headerBarRef.current?.setText(text)
      listRef.current?.loadList(text, source, info.type)
    })

    const handleTypeChange = (type: SearchType) => {
      settingLoadSeqRef.current += 1
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }
      searchTipListRef.current?.reset()
      const source = getAvailableSource(type, searchInfo.current.source, biliEnabledRef.current)
      setTempSource(source)
      searchInfo.current = { source, searchType: type }
      setSearchType(type)
      headerBarRef.current?.setSourceList(getVisibleSources(type, biliEnabledRef.current), source)
      void saveSearchSetting({ type, source })
      listRef.current?.loadList(queryTextRef.current, source, type)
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
    const type = searchInfo.current.searchType
    const sources = getVisibleSources(type, biliEnabled)
    let source = searchInfo.current.source
    if (!sources.includes(source)) {
      source = sources[0] ?? 'kw'
      settingLoadSeqRef.current += 1
      searchInfo.current.source = source
      setTempSource(source)
      searchTipListRef.current?.reset()
      void saveSearchSetting({ source })
      listRef.current?.loadList(queryTextRef.current, source, type)
    }
    headerBarRef.current?.setSourceList(sources, source)
  }, [biliEnabled])


  const handleLayout = (e: LayoutChangeEvent) => {
    layoutHeightRef.current = e.nativeEvent.layout.height
  }

  const handleSourceChange: HeaderBarProps['onSourceChange'] = (source) => {
    settingLoadSeqRef.current += 1
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
    // 切源后旧来源的提示必须立刻收起并清空，否则会展示旧源提示或被迟到回包覆盖。
    searchTipListRef.current?.reset()
    searchInfo.current.source = source
    setTempSource(source)
    void saveSearchSetting({ source })
    listRef.current?.loadList(queryTextRef.current, source, searchInfo.current.searchType)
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
        onTypeChange={(type) => { global.app_event.searchTypeChanged(type) }}
        onSourceChange={handleSourceChange}
        onTipSearch={handleTipSearch}
        onSearch={handleSearch}
        onHideTipList={handleHideTipList}
        onShowTipList={handleShowTipList}
      />
      <View style={styles.content} onLayout={handleLayout}>
        <TipList ref={searchTipListRef} onSearch={handleSearch} />
        <List ref={listRef} onSearch={handleSearch} />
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
