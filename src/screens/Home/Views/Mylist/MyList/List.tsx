import { memo, useEffect, useRef } from 'react'
import { FlatList, Platform, type NativeScrollEvent, type NativeSyntheticEvent, type FlatListProps } from 'react-native'
import { Button, type ButtonRef } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { Row } from '@/components/ui/row'


import { useTheme } from '@/store/theme/hook'
import { useActiveListId, useListFetching, useMyList } from '@/store/list/hook'
import { createStyle, getMenuPosition } from '@/utils/tools'
import { LIST_SCROLL_POSITION_KEY } from '@/config/constant'
import { getListPosition, saveListPosition } from '@/utils/data'
import { setActiveList } from '@/core/list'
import { ListRowAction } from '@/components/OnlineList/ListPresentation'
import { type Position } from './ListMenu'
import { scaleSizeH } from '@/utils/pixelRatio'
import Loading from '@/components/common/Loading'

type FlatListType = FlatListProps<LX.List.MyListInfo>

const ListItem = memo(({ item, index, activeId, onPress, onShowMenu }: {
  onPress: (item: LX.List.MyListInfo) => void
  index: number
  activeId: string
  item: LX.List.MyListInfo
  onShowMenu: (item: LX.List.MyListInfo, index: number, position: { x: number, y: number, w: number, h: number }) => void
}) => {
  const theme = useTheme()
  const itemHeight = scaleSizeH(44)
  const moreButtonRef = useRef<ButtonRef>(null)
  const fetching = useListFetching(item.id)

  const active = activeId == item.id

  const handleShowMenu = (event?: any) => {
    onShowMenu(item, index, getMenuPosition(event, moreButtonRef))
  }

  const handlePress = () => {
    onPress(item)
  }

  return (
    <Row className="flex-row items-center" selected={active} style={{ height: itemHeight }}>
      { fetching ? <Loading color={theme['c-font']} style={styles.loading} /> : null }
      <Button variant="plain" className="h-full min-w-0 flex-1 justify-center px-4" accessibilityState={{ selected: active }} onPress={handlePress}>
        <Text size={14} numberOfLines={1} style={active ? styles.listNameActive : undefined}>{item.name}</Text>
      </Button>
      <ListRowAction onPress={handleShowMenu} ref={moreButtonRef} />
    </Row>
  )
}, (prevProps, nextProps) => {
  return !!(prevProps.item === nextProps.item &&
    prevProps.index === nextProps.index &&
    prevProps.item.name == nextProps.item.name &&
    prevProps.activeId != nextProps.item.id &&
    nextProps.activeId != nextProps.item.id
  )
})


export default ({ onShowMenu }: {
  onShowMenu: (info: { listInfo: LX.List.MyListInfo, index: number }, position: Position) => void
}) => {
  const flatListRef = useRef<FlatList>(null)
  const allList = useMyList()
  const activeListId = useActiveListId()

  const handleToggleList = (item: LX.List.MyListInfo) => {
    // setVisiblePanel(false)
    global.app_event.changeLoveListVisible(false)
    requestAnimationFrame(() => {
      setActiveList(item.id)
    })
  }


  const handleScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    void saveListPosition(LIST_SCROLL_POSITION_KEY, nativeEvent.contentOffset.y)
  }

  const showMenu = (listInfo: LX.List.MyListInfo, index: number, position: Position) => {
    onShowMenu({ listInfo, index }, position)
  }

  useEffect(() => {
    void getListPosition(LIST_SCROLL_POSITION_KEY).then((offset) => {
      flatListRef.current?.scrollToOffset({ offset, animated: false })
    })
  }, [])

  const renderItem: FlatListType['renderItem'] = ({ item, index }) => (
    <ListItem
      key={item.id}
      item={item}
      index={index}
      activeId={activeListId}
      onPress={handleToggleList}
      onShowMenu={showMenu}
    />
  )
  const getkey: FlatListType['keyExtractor'] = item => item.id
  const getItemLayout: FlatListType['getItemLayout'] = (data, index) => {
    const itemHeight = scaleSizeH(44)
    return { length: itemHeight, offset: itemHeight * index, index }
  }
  const webFullRender = Platform.OS === 'web' && allList.length > 0 && allList.length <= 80

  return (
    <FlatList
      ref={flatListRef}
      overScrollMode="never"
      bounces={false}
      onScroll={handleScroll}
      style={styles.container}
      data={allList}
      disableVirtualization={webFullRender}
      maxToRenderPerBatch={webFullRender ? allList.length : 9}
      // updateCellsBatchingPeriod={80}
      windowSize={9}
      removeClippedSubviews={!webFullRender}
      initialNumToRender={webFullRender ? allList.length : 18}
      renderItem={renderItem}
      keyExtractor={getkey}
      // extraData={activeIndex}
      getItemLayout={getItemLayout}
    />
  )
}


const styles = createStyle({
  container: {
    flexShrink: 1,
    flexGrow: 0,
  },
  loading: {
    marginRight: 5,
  },
  listNameActive: {
    fontWeight: '600',
  },
})
