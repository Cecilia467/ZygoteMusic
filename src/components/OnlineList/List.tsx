import { useMemo, useRef, useState, forwardRef, useImperativeHandle } from 'react'
import { FlatList, Platform, type FlatListProps } from 'react-native'

import ListItem from './ListItem'
import { LIST_ITEM_HEIGHT } from '@/config/constant'
import { scaleSizeH } from '@/utils/pixelRatio'
import { getRowInfo, type RowInfoType } from '@/utils/tools'
import type { Position } from './ListMenu'
import type { SelectMode } from './MultipleModeBar'
import settingState from '@/store/setting/state'
import ArtworkVisibility, { useArtworkVisibility } from '@/components/OnlineList/ArtworkVisibility'
import { ListStatusFooter, useListRefresh } from '@/components/OnlineList/ListPresentation'
import { handlePlay } from './listAction'
import { useSettingValue } from '@/store/setting/hook'
import { useWindowSize } from '@/utils/hooks'

type FlatListType = FlatListProps<LX.Music.MusicInfoOnline>

export type {
  RowInfoType,
}

export interface ListProps {
  onShowMenu: (musicInfo: LX.Music.MusicInfoOnline, index: number, position: Position) => void
  onMuiltSelectMode: () => void
  onSelectAll: (isAll: boolean) => void
  onRefresh: () => void
  onLoadMore: () => void
  onPlayList?: (index: number) => void
  /** 播放前是否清空试听列表（榜单/歌单页面使用） */
  resetTrialListOnPlay?: boolean
  progressViewOffset?: number
  ListHeaderComponent?: FlatListType['ListHeaderComponent']
  ListEmptyComponent?: FlatListType['ListEmptyComponent']
  rowType?: RowInfoType
}
export interface ListType {
  setList: (list: LX.Music.MusicInfoOnline[], isAppend: boolean, showSource: boolean) => void
  setIsMultiSelectMode: (isMultiSelectMode: boolean) => void
  setSelectMode: (mode: SelectMode) => void
  selectAll: (isAll: boolean) => void
  getSelectedList: () => LX.Music.MusicInfoOnline[]
  getList: () => LX.Music.MusicInfoOnline[]
  setStatus: (val: Status) => void
}
export type Status = 'loading' | 'refreshing' | 'end' | 'error' | 'idle'


const List = forwardRef<ListType, ListProps>(({
  onShowMenu,
  onMuiltSelectMode,
  onSelectAll,
  onRefresh,
  onLoadMore,
  onPlayList,
  resetTrialListOnPlay = false,
  progressViewOffset,
  ListHeaderComponent,
  ListEmptyComponent,
  rowType,
}, ref) => {
  const [currentList, setList] = useState<LX.Music.MusicInfoOnline[]>([])
  // 行组件被 memo 缓存，分页追加后旧行仍持有旧的 onPress 闭包，
  // 因此选择/播放逻辑统一从 ref 读取最新列表，避免区间选择漏掉新追加的歌曲。
  const currentListRef = useRef<LX.Music.MusicInfoOnline[]>([])
  const [showSource, setShowSource] = useState(false)
  const isMultiSelectModeRef = useRef(false)
  const selectModeRef = useRef<SelectMode>('single')
  const prevSelectIndexRef = useRef(-1)
  const [selectedList, setSelectedList] = useState<LX.Music.MusicInfoOnline[]>([])
  const selectedItems = useMemo(() => new Set(selectedList), [selectedList])
  const artworkVisibility = useArtworkVisibility()
  const selectedListRef = useRef<LX.Music.MusicInfoOnline[]>([])
  // 记录最近一次失败的操作：下拉刷新失败后，错误重试应重试刷新而不是加载下一页。
  const retryRef = useRef<'more' | 'refresh'>('more')
  const [status, setStatus] = useState<Status>('idle')
  // status 的同步副本，用于在 onEndReached 连续触发时立即阻止重复加载
  // （setState 是异步的，仅用 status 闭包值可能会重复请求同一页）
  const statusRef = useRef<Status>('idle')
  const windowSize = useWindowSize()
  // Row count/width depends on the live window aspect ratio. Computing this
  // only once in a ref left lists in the old column layout after rotation or
  // a window resize.
  const rowInfo = useMemo(
    () => getRowInfo(rowType),
    [rowType, windowSize.width, windowSize.height],
  )
  const isShowAlbumName = useSettingValue('list.isShowAlbumName')
  const isShowInterval = useSettingValue('list.isShowInterval')

  useImperativeHandle(ref, () => ({
    setList(list, isAppend, showSource) {
      currentListRef.current = list
      setList(list)
      setShowSource(showSource)
      if (!isAppend && selectedListRef.current.length) setSelectedList(selectedListRef.current = [])
    },
    setIsMultiSelectMode(isMultiSelectMode) {
      isMultiSelectModeRef.current = isMultiSelectMode
      if (!isMultiSelectMode) {
        prevSelectIndexRef.current = -1
        handleUpdateSelectedList([])
      }
    },
    setSelectMode(mode) {
      selectModeRef.current = mode
    },
    selectAll(isAll) {
      let list: LX.Music.MusicInfoOnline[]
      if (isAll) {
        list = [...currentListRef.current]
      } else {
        list = []
      }
      selectedListRef.current = list
      setSelectedList(list)
    },
    getSelectedList() {
      return selectedListRef.current
    },
    getList() {
      return currentList
    },
    setStatus(val) {
      statusRef.current = val
      setStatus(val)
    },
  }))


  const handleUpdateSelectedList = (newList: LX.Music.MusicInfoOnline[]) => {
    const list = currentListRef.current
    // 单曲列表从 0 选中到唯一一首时，之前要求 selectedListRef.current.length 非 0
    // 会漏掉“全选”状态；只要新选中数量等于列表长度就应同步全选。
    if (newList.length && newList.length == list.length) onSelectAll(true)
    else if (selectedListRef.current.length == list.length) onSelectAll(false)
    selectedListRef.current = newList
    setSelectedList(newList)
  }
  const handleSelect = (item: LX.Music.MusicInfoOnline, pressIndex: number) => {
    const list = currentListRef.current
    let newList: LX.Music.MusicInfoOnline[]
    if (selectModeRef.current == 'single') {
      prevSelectIndexRef.current = pressIndex
      const index = selectedListRef.current.indexOf(item)
      if (index < 0) {
        newList = [...selectedListRef.current, item]
      } else {
        newList = [...selectedListRef.current]
        newList.splice(index, 1)
      }
    } else {
      if (selectedListRef.current.length) {
        const prevIndex = prevSelectIndexRef.current
        const currentIndex = pressIndex
        if (prevIndex == currentIndex) {
          newList = []
        } else if (currentIndex > prevIndex) {
          newList = list.slice(prevIndex, currentIndex + 1)
        } else {
          newList = list.slice(currentIndex, prevIndex + 1)
          newList.reverse()
        }
      } else {
        newList = [item]
        prevSelectIndexRef.current = pressIndex
      }
    }

    handleUpdateSelectedList(newList)
  }

  const handlePress = (item: LX.Music.MusicInfoOnline, index: number) => {
    requestAnimationFrame(() => {
      // 列表可能在点击与 rAF 之间被同步/删除/重排，按 id 重新定位，避免用旧下标播错歌。
      const latestIndex = currentListRef.current.findIndex(musicInfo => musicInfo.id == item.id)
      if (latestIndex < 0) return
      const latestItem = currentListRef.current[latestIndex]
      if (isMultiSelectModeRef.current) {
        handleSelect(latestItem, latestIndex)
      } else {
        if (settingState.setting['list.isClickPlayList'] && onPlayList != null) {
          onPlayList(latestIndex)
        } else {
          handlePlay(latestItem, { resetTrialList: resetTrialListOnPlay })
        }
      }
    })
  }

  const handleLongPress = (item: LX.Music.MusicInfoOnline, index: number) => {
    if (isMultiSelectModeRef.current) return
    prevSelectIndexRef.current = index
    handleUpdateSelectedList([item])
    onMuiltSelectMode()
  }

  const handleLoadMore = () => {
    // 使用同步的状态副本，避免 onEndReached 被连续触发时重复加载同一页
    if (statusRef.current != 'idle') return
    statusRef.current = 'loading'
    retryRef.current = 'more'
    onLoadMore()
  }
  const handleRefresh = () => {
    retryRef.current = 'refresh'
    onRefresh()
  }


  const renderItem: FlatListType['renderItem'] = ({ item, index }) => (
    <ListItem
      item={item}
      index={index}
      showSource={showSource}
      onPress={handlePress}
      onLongPress={handleLongPress}
      onShowMenu={onShowMenu}
      selectedItems={selectedItems}
      rowInfo={rowInfo}
      isShowAlbumName={isShowAlbumName}
      isShowInterval={isShowInterval}
    />
  )
  const getkey: FlatListType['keyExtractor'] = item => item.id
  const getItemLayout: FlatListType['getItemLayout'] = (data, index) => {
    const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)
    return { length: itemHeight, offset: itemHeight * index, index }
  }
  const refreshProps = useListRefresh(status, handleRefresh, ListHeaderComponent)
  // EdgeHTML's JS-driven VirtualizedList mounts/unmounts cells while scrolling,
  // which produces long frames on this engine. For typical result/playlist
  // lengths render every row once (stable DOM, smooth scrolling); keep
  // virtualization for very long lists to bound memory.
  const webFullRender = Platform.OS === 'web' && currentList.length > 0 && currentList.length <= 120

  return (
    <ArtworkVisibility.Provider value={artworkVisibility}>
      <FlatList
        key={`grid-${rowInfo.rowNum ?? 1}`}
        className="flex-1"
        data={currentList}
        numColumns={rowInfo.rowNum ?? 1}
        horizontal={false}
        disableVirtualization={webFullRender}
        maxToRenderPerBatch={webFullRender ? currentList.length : 6}
        updateCellsBatchingPeriod={32}
        windowSize={5}
        removeClippedSubviews={false}
        initialNumToRender={webFullRender ? currentList.length : 12}
        renderItem={renderItem}
        keyExtractor={getkey}
        getItemLayout={getItemLayout}
        onViewableItemsChanged={artworkVisibility.onViewableItemsChanged}
        viewabilityConfig={artworkVisibility.viewabilityConfig}
        {...artworkVisibility.scrollHandlers}
        {...refreshProps}
        overScrollMode="never"
        bounces={false}
        onEndReachedThreshold={0.5}
        onEndReached={handleLoadMore}
        progressViewOffset={progressViewOffset}
        ListEmptyComponent={ListEmptyComponent}
        ListFooterComponent={<ListStatusFooter status={status} empty={!currentList.length} onRetry={() => {
          if (retryRef.current == 'refresh') handleRefresh()
          else onLoadMore()
        }} />}
      />
    </ArtworkVisibility.Provider>
  )
})

export default List
