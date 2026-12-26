import { useRef, useState, forwardRef, useImperativeHandle } from 'react'
import { FlatList, Platform, type FlatListProps } from 'react-native'

// import { useMusicList } from '@/store/list/hook'
import CommentFloor from './CommentFloor'
import { Row } from '@/components/ui/row'
import { createStyle } from '@/utils/tools'
import { type Comment } from '../utils'
import { ListStatusFooter, useListRefresh } from '@/components/OnlineList/ListPresentation'

type FlatListType = FlatListProps<Comment>

export interface ListProps {
  onRefresh: () => void
  onLoadMore: () => void
}
export interface ListType {
  setList: (list: Comment[]) => void
  getList: () => Comment[]
  setStatus: (val: Status) => void
}
export type Status = 'loading' | 'refreshing' | 'end' | 'error' | 'idle'

const List = forwardRef<ListType, ListProps>(({
  onRefresh,
  onLoadMore,
}, ref) => {
  // const t = useI18n()
  const flatListRef = useRef<FlatList>(null)
  const [currentList, setList] = useState<Comment[]>([])
  const [status, setStatus] = useState<Status>('idle')
  // const currentListIdRef = useRef('')
  // console.log('render comment list')

  useImperativeHandle(ref, () => ({
    setList(list) {
      setList(list)
    },
    getList() {
      return currentList
    },
    setStatus(val) {
      setStatus(val)
    },
  }))

  const handleLoadMore = () => {
    if (status != 'idle') return
    onLoadMore()
  }

  const renderItem: FlatListType['renderItem'] = ({ item }) => (
    <Row className="py-3"><CommentFloor comment={item} /></Row>
  )

  const getkey: FlatListType['keyExtractor'] = item => item.id

  const refreshProps = useListRefresh(status, onRefresh)
  const footerComponent = <ListStatusFooter status={status} empty={!currentList.length} onRetry={onLoadMore} />
  const webFullRender = Platform.OS === 'web' && currentList.length > 0 && currentList.length <= 80

  return (
    <FlatList
      ref={flatListRef}
      {...refreshProps}
      overScrollMode="never"
      bounces={false}
      style={styles.list}
      data={currentList}
      onEndReachedThreshold={0.5}
      // maxToRenderPerBatch={4}
      // updateCellsBatchingPeriod={80}
      // windowSize={8}
      removeClippedSubviews={false}
      disableVirtualization={webFullRender}
      initialNumToRender={webFullRender ? currentList.length : undefined}
      maxToRenderPerBatch={webFullRender ? currentList.length : undefined}
      // initialNumToRender={12}
      renderItem={renderItem}
      keyExtractor={getkey}
      onEndReached={handleLoadMore}
      ListFooterComponent={footerComponent}
    />
  )
})

const styles = createStyle({
  container: {
    flex: 1,
  },
  list: {
    flexGrow: 1,
    flexShrink: 1,
    paddingLeft: 15,
    paddingRight: 15,
  },
})

export default List
