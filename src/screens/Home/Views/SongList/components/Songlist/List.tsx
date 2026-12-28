import { useRef, useState, forwardRef, useImperativeHandle } from 'react'
import { FlatList, Platform, View, type FlatListProps } from 'react-native'

import ListItem from './ListItem'
import { type ListInfoItem } from '@/store/songlist/state'
import { createStyle } from '@/utils/tools'
import { ListStatusFooter, useListRefresh } from '@/components/OnlineList/ListPresentation'

type FlatListType = FlatListProps<ListInfoItem>

export interface ListProps {
  onRefresh: () => void
  onLoadMore: () => void
  onOpenDetail: (item: ListInfoItem, index: number) => void
}
export type Status = 'loading' | 'refreshing' | 'end' | 'error' | 'idle'

export interface ListType {
  setList: (list: ListInfoItem[], showSource?: boolean) => void
  setStatus: (val: Status) => void
}

export default forwardRef<ListType, ListProps>(({ onRefresh, onLoadMore, onOpenDetail }, ref) => {
  const flatListRef = useRef<FlatList>(null)
  const [currentList, setList] = useState<ListInfoItem[]>([])
  const [showSource, setShowSource] = useState(false)
  const [status, setStatus] = useState<Status>('idle')
  // status 的同步副本：onEndReached 可能在重渲染前连续触发，避免重复请求同一页。
  const statusRef = useRef<Status>('idle')
  // 记录最近一次失败的操作：下拉刷新失败后的错误重试应重试刷新，而不是加载更多。
  const retryRef = useRef<'more' | 'refresh'>('more')

  useImperativeHandle(ref, () => ({
    setList(list, showSource = false) {
      setList(list)
      setShowSource(showSource)
    },
    setStatus(val) {
      statusRef.current = val
      setStatus(val)
    },
  }))

  const handleLoadMore = () => {
    if (statusRef.current != 'idle') return
    statusRef.current = 'loading'
    retryRef.current = 'more'
    onLoadMore()
  }
  const handleRefresh = () => {
    retryRef.current = 'refresh'
    onRefresh()
  }
  const handleRetry = () => {
    if (retryRef.current == 'refresh') handleRefresh()
    else onLoadMore()
  }

  const renderItem: FlatListType['renderItem'] = ({ item, index }) => (
    <ListItem
      item={item}
      index={index}
      showSource={showSource}
      onPress={onOpenDetail}
    />
  )
  const getkey: FlatListType['keyExtractor'] = item => item.id
  const refreshProps = useListRefresh(status, handleRefresh)
  const footerComponent = <ListStatusFooter status={status} empty={!currentList.length} onRetry={handleRetry} />
  const emptyComponent = currentList.length === 0 && status !== 'loading' && status !== 'refreshing' ? <ListStatusFooter status="end" empty onRetry={handleRetry} /> : undefined
  const webFullRender = Platform.OS === 'web' && currentList.length > 0 && currentList.length <= 80

  return (
    <View style={styles.container}>
      <FlatList
        ref={flatListRef}
        {...refreshProps}
        overScrollMode="never"
        bounces={false}
        style={styles.list}
        data={currentList}
        ListEmptyComponent={emptyComponent}
        disableVirtualization={webFullRender}
        maxToRenderPerBatch={webFullRender ? currentList.length : 8}
        windowSize={8}
        removeClippedSubviews={!webFullRender}
        initialNumToRender={webFullRender ? currentList.length : undefined}
        renderItem={renderItem}
        keyExtractor={getkey}
        onEndReachedThreshold={0.6}
        onEndReached={handleLoadMore}
        ListFooterComponent={footerComponent}
      />
    </View>
  )
})

const styles = createStyle({
  container: {
    flex: 1,
    overflow: 'hidden',
  },
  list: {
    flex: 1,
    paddingLeft: 8,
    paddingRight: 8,
  },
})
