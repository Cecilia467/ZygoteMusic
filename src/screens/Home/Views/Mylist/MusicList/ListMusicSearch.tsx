import { useRef, useImperativeHandle, forwardRef, useState, useEffect } from 'react'
import SearchTipList, { type SearchTipListProps as _SearchTipListProps, type SearchTipListType } from '@/components/SearchTipList'
import { debounce } from '@/utils'
import { searchListMusic } from './listAction'
import { Button } from '@/components/ui/button'
import { Row } from '@/components/ui/row'
import { Text } from '@/components/ui/text'
import { View } from 'react-native'
import { scaleSizeH } from '@/utils/pixelRatio'
import { getListMusics } from '@/core/list'
import listState from '@/store/list/state'

type SearchTipListProps = _SearchTipListProps<LX.Music.MusicInfo>
interface ListMusicSearchProps {
  onScrollToInfo: (info: LX.Music.MusicInfo) => void
}
export const ITEM_HEIGHT = scaleSizeH(46)

export interface ListMusicSearchType {
  search: (keyword: string, height: number) => void
  hide: () => void
}

export const debounceSearchList = debounce((text: string, list: LX.List.ListMusics, callback: (list: LX.List.ListMusics) => void) => {
  callback(searchListMusic(list, text))
}, 200)


export default forwardRef<ListMusicSearchType, ListMusicSearchProps>(({ onScrollToInfo }, ref) => {
  const searchTipListRef = useRef<SearchTipListType<LX.Music.MusicInfo>>(null)
  const [visible, setVisible] = useState(false)
  // 用户是否仍希望看到提示层：点背景关闭后，在途/后续防抖结果不得重新弹出。
  const visibleListRef = useRef(false)
  const currentListIdRef = useRef('')
  const currentKeywordRef = useRef('')

  const handleShowList = (keyword: string, height: number) => {
    searchTipListRef.current?.setHeight(height)
    currentKeywordRef.current = keyword
    const id = currentListIdRef.current = listState.activeListId
    if (keyword) {
      void getListMusics(id).then(list => {
        debounceSearchList(keyword, list, (list) => {
          // 关键词已清空/变化时，旧的防抖结果不能再弹出（即使列表 id 未变）。
          if (!visibleListRef.current || currentKeywordRef.current !== keyword || currentListIdRef.current != id) return
          searchTipListRef.current?.setList(list)
        })
      })
    } else {
      searchTipListRef.current?.setList([])
    }
  }

  useImperativeHandle(ref, () => ({
    search(keyword, height) {
      visibleListRef.current = true
      if (visible) handleShowList(keyword, height)
      else {
        setVisible(true)
        requestAnimationFrame(() => {
          handleShowList(keyword, height)
        })
      }
    },
    hide() {
      visibleListRef.current = false
      currentKeywordRef.current = ''
      currentListIdRef.current = ''
      searchTipListRef.current?.setList([])
    },
  }))

  useEffect(() => {
    const updateList = (id: string) => {
      currentListIdRef.current = id
      if (!currentKeywordRef.current) return
      const keyword = currentKeywordRef.current
      void getListMusics(listState.activeListId).then(list => {
        debounceSearchList(keyword, list, (list) => {
          // 列表更新触发的重搜也要校验关键词与可见性：清空关键词/点背景关闭后旧结果不得复现。
          if (!visibleListRef.current || currentKeywordRef.current !== keyword || currentListIdRef.current != id) return
          searchTipListRef.current?.setList(list)
        })
      })
    }
    const handleChange = (ids: string[]) => {
      if (!ids.includes(listState.activeListId)) return
      updateList(listState.activeListId)
    }

    global.state_event.on('mylistToggled', updateList)
    global.app_event.on('myListMusicUpdate', handleChange)

    return () => {
      global.state_event.off('mylistToggled', updateList)
      global.app_event.off('myListMusicUpdate', handleChange)
    }
  }, [])

  const renderItem = ({ item, index }: { item: LX.Music.MusicInfo, index: number }) => {
    return (
      <Row key={index} style={{ height: ITEM_HEIGHT }}>
        <Button variant="plain" className="flex-1 flex-row items-center gap-2 px-2" onPress={() => { onScrollToInfo(item) }}>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text numberOfLines={1} size={14}>{item.name}</Text>
            <Text numberOfLines={1} size={12} className="text-muted-foreground">{item.singer} ({item.meta.albumName})</Text>
          </View>
          <Text size={12} className="text-muted-foreground">{item.source}</Text>
        </Button>
      </Row>
    )
  }
  const getkey: SearchTipListProps['keyExtractor'] = item => item.id
  const getItemLayout: SearchTipListProps['getItemLayout'] = (data, index) => {
    return { length: ITEM_HEIGHT, offset: ITEM_HEIGHT * index, index }
  }

  return (
    visible
      ? <SearchTipList
          ref={searchTipListRef}
          renderItem={renderItem}
          onPressBg={() => {
            visibleListRef.current = false
            searchTipListRef.current?.setList([])
          }}
          keyExtractor={getkey}
          getItemLayout={getItemLayout}
        />
      : null
  )
})
