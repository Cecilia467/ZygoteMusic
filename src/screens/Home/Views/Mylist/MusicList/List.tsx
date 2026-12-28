import ArtworkVisibility, { useArtworkVisibility } from '@/components/OnlineList/ArtworkVisibility'
import { ListEmpty } from '@/components/OnlineList/ListPresentation'
import { useI18n } from '@/lang'
import { playList } from '@/core/player/player'
import { useMemo, useRef, useState, useEffect, forwardRef, useImperativeHandle } from 'react'
import { FlatList, Platform, type NativeScrollEvent, type NativeSyntheticEvent, type FlatListProps } from 'react-native'

import listState from '@/store/list/state'
import playerState from '@/store/player/state'
import { getListPosition, getListPrevSelectId, saveListPosition } from '@/utils/data'
import { getListMusics, setActiveList } from '@/core/list'
import ListItem from './ListItem'
import { LIST_ITEM_HEIGHT } from '@/config/constant'
import { scaleSizeH } from '@/utils/pixelRatio'
import { createStyle, getRowInfo } from '@/utils/tools'
import { useWindowSize } from '@/utils/hooks'
import { usePlayInfo, usePlayMusicInfo } from '@/store/player/hook'
import type { Position } from './ListMenu'
import type { SelectMode } from '@/components/OnlineList/MultipleModeBar'
import { useActiveListId } from '@/store/list/hook'
import { useSettingValue } from '@/store/setting/hook'
import { getListMusicSync } from '@/utils/listManage'

type FlatListType = FlatListProps<LX.Music.MusicInfo>

export interface ListProps {
  onShowMenu: (musicInfo: LX.Music.MusicInfo, index: number, position: Position) => void
  onMuiltSelectMode: () => void
  onSelectAll: (isAll: boolean) => void
}
export interface ListType {
  setIsMultiSelectMode: (isMultiSelectMode: boolean) => void
  setSelectMode: (mode: SelectMode) => void
  selectAll: (isAll: boolean) => void
  getSelectedList: () => LX.List.ListMusics
  scrollToInfo: (info: LX.Music.MusicInfo) => void
  scrollToTop: () => void
}

const usePlayIndex = () => {
  const activeListId = useActiveListId()
  const playMusicInfo = usePlayMusicInfo()
  const playInfo = usePlayInfo()

  const playIndex = useMemo(() => {
    return playMusicInfo.listId == activeListId ? playInfo.playIndex : -1
  }, [activeListId, playInfo.playIndex, playMusicInfo.listId])

  return playIndex
}


const List = forwardRef<ListType, ListProps>(({ onShowMenu, onMuiltSelectMode, onSelectAll }, ref) => {
  const flatListRef = useRef<FlatList>(null)
  const [currentList, setList] = useState<LX.List.ListMusics>([])
  const listFirstScrollRef = useRef(false)
  const lastPositionUpdate = useRef(0)
  const isMultiSelectModeRef = useRef(false)
  const selectModeRef = useRef<SelectMode>('single')
  const prevSelectIndexRef = useRef(-1)
  const [selectedList, setSelectedList] = useState<LX.List.ListMusics>([])
  const selectedItems = useMemo(() => new Set(selectedList), [selectedList])
  const artworkVisibility = useArtworkVisibility()
  const selectedListRef = useRef<LX.List.ListMusics>([])
  const currentListIdRef = useRef('')
  const waitJumpListPositionRef = useRef(false)
  const windowSize = useWindowSize()
  const rowInfo = useMemo(() => getRowInfo(), [windowSize.width, windowSize.height])
  const isShowAlbumName = useSettingValue('list.isShowAlbumName')
  const isShowInterval = useSettingValue('list.isShowInterval')

  useImperativeHandle(ref, () => ({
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
      let list: LX.List.ListMusics
      if (isAll) {
        list = [...currentList]
      } else {
        list = []
      }
      selectedListRef.current = list
      setSelectedList(list)
    },
    getSelectedList() {
      return selectedListRef.current
    },
    scrollToInfo(info) {
      void getListMusics(listState.activeListId).then((list) => {
        const index = list.findIndex(m => m.id == info.id)
        if (index < 0) return
        flatListRef.current?.scrollToIndex({ index: Math.floor(index / (rowInfo.rowNum ?? 1)), viewPosition: 0.3, animated: true })
      })
    },
    scrollToTop() {
      flatListRef.current?.scrollToOffset({
        offset: 0,
        animated: true,
      })
    },
  }))

  useEffect(() => {
    let isUpdateingList = true
    // 初始读取“上次选择列表”是异步的；用户先手动切列表/播放跳转后，迟到的初始值不能再覆盖。
    let initialPending = true
    const updateList = (id: string) => {
      if (currentListIdRef.current == id) return
      isUpdateingList = true
      setList([])
      currentListIdRef.current = id
      void Promise.all([getListMusics(id), getListPosition(id)]).then(([list, position]) => {
        requestAnimationFrame(() => {
          if (currentListIdRef.current != id) return
          selectedListRef.current = []
          setSelectedList([])
          setList([...list])
          requestAnimationFrame(() => {
            // 外层 rAF 已校验过 id，但内层 rAF 执行前用户仍可能切到别的列表；
            // 不能把旧列表的滚动位置/更新标记应用到新列表。
            if (currentListIdRef.current != id) return
            isUpdateingList = false
            listFirstScrollRef.current = true
            if (waitJumpListPositionRef.current) {
              waitJumpListPositionRef.current = false
              if (playerState.playMusicInfo.listId == id && playerState.playInfo.playIndex > -1) {
                try {
                  flatListRef.current?.scrollToIndex({ index: Math.floor(playerState.playInfo.playIndex / (rowInfo.rowNum ?? 1)), viewPosition: 0.3, animated: false })
                  return
                } catch {}
              }
            }
            flatListRef.current?.scrollToOffset({ offset: position, animated: false })
          })
        })
      })
    }
    const handleChange = (ids: string[]) => {
      if (!ids.includes(listState.activeListId)) return
      initialPending = false
      const id = listState.activeListId
      void getListMusics(id).then((list) => {
        if (currentListIdRef.current != id) return
        selectedListRef.current = []
        setSelectedList([])
        setList([...list])
      })
    }

    const handleJumpPosition = () => {
      requestAnimationFrame(() => {
        const listId = playerState.playMusicInfo.listId
        if (!listId) return
        if (listId != listState.activeListId) {
          setActiveList(listId)
          if (currentListIdRef.current != listId) waitJumpListPositionRef.current = true
        } else if (playerState.playInfo.playIndex > -1) {
          if (isUpdateingList) waitJumpListPositionRef.current = true
          else {
            try {
              flatListRef.current?.scrollToIndex({ index: Math.floor(playerState.playInfo.playIndex / (rowInfo.rowNum ?? 1)), viewPosition: 0.3, animated: true })
            } catch {}
          }
        }
      })
    }
    const handleToggle = (activeListId: string) => {
      initialPending = false
      updateList(activeListId)
    }
    const loadInitial = (id: string) => {
      if (!initialPending) return
      initialPending = false
      updateList(id)
    }
    if (global.lx.jumpMyListPosition) {
      global.lx.jumpMyListPosition = false
      if (playerState.playMusicInfo.listId) {
        initialPending = false
        waitJumpListPositionRef.current = true
        updateList(playerState.playMusicInfo.listId)
      } else void getListPrevSelectId().then(loadInitial)
    } else void getListPrevSelectId().then(loadInitial)

    global.state_event.on('mylistToggled', handleToggle)
    global.app_event.on('myListMusicUpdate', handleChange)
    global.app_event.on('jumpListPosition', handleJumpPosition)

    return () => {
      global.state_event.off('mylistToggled', handleToggle)
      global.app_event.off('myListMusicUpdate', handleChange)
      global.app_event.off('jumpListPosition', handleJumpPosition)
    }
  }, [])

  const t = useI18n()
  const activeIndex = usePlayIndex()
  const handlePlay = (index: number) => {
    void playList(listState.activeListId, index)
  }

  const handleUpdateSelectedList = (newList: LX.List.ListMusics) => {
    // 单曲列表从 0 选中到唯一一首时，之前要求 selectedListRef.current.length 非 0
    // 会漏掉“全选”状态；只要新选中数量等于列表长度就应同步全选。
    if (newList.length && newList.length == currentList.length) onSelectAll(true)
    else if (selectedListRef.current.length == currentList.length) onSelectAll(false)
    selectedListRef.current = newList
    setSelectedList(newList)
  }
  const handleSelect = (item: LX.Music.MusicInfo, pressIndex: number) => {
    let newList: LX.List.ListMusics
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
          newList = currentList.slice(prevIndex, currentIndex + 1)
        } else {
          newList = currentList.slice(currentIndex, prevIndex + 1)
          newList.reverse()
        }
      } else {
        newList = [item]
        prevSelectIndexRef.current = pressIndex
      }
    }

    handleUpdateSelectedList(newList)
  }

  const handlePress = (item: LX.Music.MusicInfo, index: number) => {
    requestAnimationFrame(() => {
      // 列表可能在点击与 rAF 之间被同步/删除/重排；按 id 在实时列表中重新定位，
      // 避免用旧下标播放/选中错误的歌曲。
      const latestList = getListMusicSync(listState.activeListId)
      const latestIndex = latestList.findIndex(musicInfo => musicInfo.id == item.id)
      if (latestIndex < 0) return
      if (isMultiSelectModeRef.current) {
        handleSelect(latestList[latestIndex], latestIndex)
      } else {
        handlePlay(latestIndex)
      }
    })
  }

  const handleLongPress = (item: LX.Music.MusicInfo, index: number) => {
    if (isMultiSelectModeRef.current) return
    prevSelectIndexRef.current = index
    handleUpdateSelectedList([item])
    onMuiltSelectMode()
  }

  const handleScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>, settled = false) => {
    if (listFirstScrollRef.current) {
      listFirstScrollRef.current = false
      return
    }
    const id = currentListIdRef.current
    const now = Date.now()
    if (!id || id !== listState.activeListId || (!settled && now - lastPositionUpdate.current < 100)) return
    lastPositionUpdate.current = now
    void saveListPosition(id, nativeEvent.contentOffset.y)
  }


  const renderItem: FlatListType['renderItem'] = ({ item, index }) => (
    <ListItem
      item={item}
      index={index}
      activeIndex={activeIndex}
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
  const webFullRender = Platform.OS === 'web' && currentList.length > 0 && currentList.length <= 120

  return (
    <ArtworkVisibility.Provider value={artworkVisibility}>
      <FlatList
        key={`grid-${rowInfo.rowNum ?? 1}`}
        ref={flatListRef}
        scrollEventThrottle={16}
        {...artworkVisibility.scrollHandlers}
        onScroll={event => {
          artworkVisibility.scrollHandlers.onScroll()
          handleScroll(event)
        }}
        overScrollMode="never"
        bounces={false}
        onScrollEndDrag={event => {
          artworkVisibility.scrollHandlers.onScrollEndDrag()
          handleScroll(event, true)
        }}
        onMomentumScrollEnd={event => {
          artworkVisibility.scrollHandlers.onMomentumScrollEnd()
          handleScroll(event, true)
        }}
        style={styles.list}
        data={currentList}
        ListEmptyComponent={<ListEmpty label={t('no_item')} />}
        disableVirtualization={webFullRender}
        maxToRenderPerBatch={webFullRender ? currentList.length : 6}
          numColumns={rowInfo.rowNum ?? 1}
        horizontal={false}
        updateCellsBatchingPeriod={32}
        windowSize={5}
        removeClippedSubviews={!webFullRender}
        initialNumToRender={webFullRender ? currentList.length : 12}
        renderItem={renderItem}
        keyExtractor={getkey}
        extraData={activeIndex}
        getItemLayout={getItemLayout}
        onViewableItemsChanged={artworkVisibility.onViewableItemsChanged}
        viewabilityConfig={artworkVisibility.viewabilityConfig}
      />
    </ArtworkVisibility.Provider>
  )
})

const styles = createStyle({
  list: {
    flexGrow: 1,
    flexShrink: 1,
  },
})

export default List
