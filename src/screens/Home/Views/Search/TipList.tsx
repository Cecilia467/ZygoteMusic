import { useRef, useImperativeHandle, forwardRef, useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Row } from '@/components/ui/row'
import SearchTipList, { type SearchTipListProps as _SearchTipListProps, type SearchTipListType as _SearchTipListType } from '@/components/SearchTipList'
import { Icon } from '@/components/ui/icon'
import { useTheme } from '@/store/theme/hook'
import { Text } from '@/components/ui/text'
import { scaleSizeH } from '@/utils/pixelRatio'
import musicSdk from '@/utils/musicSdk'
import searchState, { type InitState as SearchState } from '@/store/search/state'
import { setSearchText, setTipList, setTipListInfo } from '@/core/search/search'
import { debounce } from '@/utils'

export const debounceTipSearch = debounce((keyword: string, source: SearchState['temp_source'], callback: (list: string[]) => void) => {
  void musicSdk[source].tipSearch.search(keyword).then(callback)
}, 200)


export type SearchTipListProps = _SearchTipListProps<string>
export type SearchTipListType = _SearchTipListType<string>

interface TipListProps {
  onSearch: (keyword: string) => void
}
export interface TipListType {
  search: (keyword: string, height: number) => void
  show: (height: number) => void
  hide: () => void
  /** 只同步关键词（提交搜索时调用），不请求、不展示提示列表。 */
  syncKeyword: (keyword: string) => void
  /** 切换来源/类型时清空提示数据并关闭提示层。 */
  reset: () => void
}

export default forwardRef<TipListType, TipListProps>(({ onSearch }, ref) => {
  const theme = useTheme()
  const searchTipListRef = useRef<SearchTipListType>(null)
  const [visible, setVisible] = useState(false)
  const visibleListRef = useRef(false)
  const isUnmountedRef = useRef(false)

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])

  const handleSearch = (keyword: string, height: number) => {
    searchTipListRef.current?.setHeight(height)
    setSearchText(keyword)
    const source = searchState.temp_source
    if (keyword) {
      setTipListInfo(keyword, source)
      debounceTipSearch(keyword, source, (list) => {
        // 关键词或来源已经变化（切源/继续输入）时，旧回包不得写入或展示。
        if (keyword != searchState.tipListInfo.text || source != searchState.tipListInfo.source || source != searchState.temp_source) return
        setTipList(list)
        if (!visibleListRef.current || isUnmountedRef.current) return
        searchTipListRef.current?.setList(list)
      })
    } else {
      setTipListInfo(keyword, source)
      setTipList([])
      searchTipListRef.current?.setList([])
    }
  }

  const handleShowList = (height: number) => {
    searchTipListRef.current?.setHeight(height)
    if (searchState.tipListInfo.list.length) {
      visibleListRef.current = true
      searchTipListRef.current?.setList([...searchState.tipListInfo.list])
    }
  }

  useImperativeHandle(ref, () => ({
    search(keyword, height) {
      // 用户正在输入：允许后续防抖结果展示提示层。此前只有 show() 会置 true，
      // 点背景关闭/提交搜索后继续输入时回调会被 visibleListRef 拦掉，提示永不再出现。
      visibleListRef.current = true
      if (visible) handleSearch(keyword, height)
      else {
        setVisible(true)
        requestAnimationFrame(() => {
          handleSearch(keyword, height)
        })
      }
    },
    show(height) {
      visibleListRef.current = true
      if (visible) handleShowList(height)
      else {
        setVisible(true)
        requestAnimationFrame(() => {
          handleShowList(height)
        })
      }
    },
    hide() {
      visibleListRef.current = false
      requestAnimationFrame(() => {
        searchTipListRef.current?.setList([])
      })
    },
    syncKeyword(keyword) {
      visibleListRef.current = false
      setSearchText(keyword)
      setTipListInfo(keyword, searchState.temp_source)
      setTipList([])
    },
    reset() {
      visibleListRef.current = false
      setTipListInfo('', searchState.temp_source)
      setTipList([])
      searchTipListRef.current?.setList([])
    },
  }), [visible])

  const renderItem: SearchTipListProps['renderItem'] = ({ item, index }) => {
    return (
      <Row key={index} style={{ height: scaleSizeH(44) }}>
        <Button variant="plain" className="flex-1 flex-row items-center gap-2 px-2" onPress={() => { onSearch(item) }}>
          <Icon name="search-2" size={16} color={theme['c-font-label']} />
          <Text className="shrink" size={14} numberOfLines={1}>{item}</Text>
        </Button>
      </Row>
    )
  }
  const getkey: SearchTipListProps['keyExtractor'] = (item, index) => String(index)
  const getItemLayout: SearchTipListProps['getItemLayout'] = (data, index) => {
    const itemHeight = scaleSizeH(44)
    return { length: itemHeight, offset: itemHeight * index, index }
  }

  return (
    visible
      ? <SearchTipList
          ref={searchTipListRef}
          renderItem={renderItem}
          onPressBg={() => {
            // 背景关闭后不能再被仍在途的提示请求重新弹出。
            visibleListRef.current = false
            searchTipListRef.current?.setList([])
          }}
          keyExtractor={getkey}
          getItemLayout={getItemLayout}
        />
      : null
  )
})
