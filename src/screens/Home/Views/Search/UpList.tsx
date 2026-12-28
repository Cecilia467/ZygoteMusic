import { forwardRef, memo, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { FlatList, Platform, View, type FlatListProps } from 'react-native'

import Image from '@/components/common/Image'
import { ListStatusFooter, useListRefresh } from '@/components/OnlineList/ListPresentation'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Row } from '@/components/ui/row'
import { Text } from '@/components/ui/text'
import { cancelPendingUpSearch, searchUp } from '@/core/search/up'
import { useI18n } from '@/lang'
import searchUpState, { type UpItem } from '@/store/search/up/state'
import { useTheme } from '@/store/theme/hook'
import { formatPlayCount } from '@/utils'
import { scaleSizeH } from '@/utils/pixelRatio'
import { createStyle } from '@/utils/tools'

type Status = 'loading' | 'refreshing' | 'end' | 'error' | 'idle'

export interface UpListType {
  loadList: (text: string, source: LX.OnlineSource) => void
}

interface UpListProps {
  onOpenUp: (up: UpItem) => void
}

const UpRow = memo(({ item, onPress }: { item: UpItem, onPress: (up: UpItem) => void }) => {
  const t = useI18n()
  const theme = useTheme()
  return (
    <Row style={{ minHeight: scaleSizeH(72) }}>
      <Button
        variant="plain"
        className="flex-1 flex-row items-center gap-3 px-2 py-2"
        accessibilityLabel={`${item.name}${item.verified ? ` ${t('search_up_official')}` : ''}`}
        onPress={() => { onPress(item) }}
      >
        <Image url={item.face} style={styles.avatar} />
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-center gap-1.5">
            <Text
              size={theme['s-list-title']}
              style={{ fontWeight: String(theme['w-list-title']) as any }}
              numberOfLines={1}
            >{item.name}</Text>
            {item.verified ? <Badge>{t('search_up_official')}</Badge> : null}
          </View>
          {item.sign ? (
            <Text size={theme['s-list-meta']} color={theme['c-font-label']} numberOfLines={1}>{item.sign}</Text>
          ) : null}
          <Text size={theme['s-list-meta']} color={theme['c-font-label']} numberOfLines={1}>
            {t('search_up_stats', { fans: formatPlayCount(item.fans), videos: item.videos })}
          </Text>
        </View>
        <Icon name="chevron-right" size={16} />
      </Button>
    </Row>
  )
})

export default forwardRef<UpListType, UpListProps>(({ onOpenUp }, ref) => {
  const listRef = useRef<FlatList<UpItem>>(null)
  const [list, setList] = useState<UpItem[]>([])
  const [status, setStatus] = useState<Status>('idle')
  const statusRef = useRef<Status>('idle')
  const retryRef = useRef<'more' | 'refresh'>('more')
  const searchInfoRef = useRef({ text: '', source: 'bili' as LX.OnlineSource })
  const requestSeqRef = useRef(0)
  const isUnmountedRef = useRef(false)
  const isLatest = (seq: number) => !isUnmountedRef.current && seq === requestSeqRef.current

  const updateStatus = (value: Status) => {
    statusRef.current = value
    setStatus(value)
  }

  useImperativeHandle(ref, () => ({
    async loadList(text, source) {
      const seq = ++requestSeqRef.current
      searchInfoRef.current = { text, source }
      setList([])
      const cached = searchUpState.listInfo
      if (searchUpState.searchText === text && cached.key === `1__${text}` && cached.list.length) {
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          setList(cached.list)
          updateStatus(cached.page >= cached.maxPage ? 'end' : 'idle')
        })
        return
      }
      updateStatus('loading')
      return searchUp(text, 1).then(data => {
        if (!isLatest(seq)) return
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          setList(data)
          updateStatus(searchUpState.listInfo.maxPage <= 1 ? 'end' : 'idle')
        })
      }).catch(() => {
        if (!isLatest(seq)) return
        updateStatus('error')
      })
    },
  }), [])

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
      cancelPendingUpSearch()
    }
  }, [])

  const handleRefresh = () => {
    const { text } = searchInfoRef.current
    const seq = ++requestSeqRef.current
    retryRef.current = 'refresh'
    updateStatus('refreshing')
    searchUp(text, 1, true).then(data => {
      if (!isLatest(seq)) return
      setList(data)
      updateStatus(searchUpState.listInfo.maxPage <= 1 ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      updateStatus('error')
    })
  }

  const handleLoadMore = () => {
    if (statusRef.current !== 'idle') return
    const { text } = searchInfoRef.current
    const seq = ++requestSeqRef.current
    const info = searchUpState.listInfo
    const page = info.list.length ? info.page + 1 : 1
    retryRef.current = 'more'
    updateStatus('loading')
    searchUp(text, page).then(data => {
      if (!isLatest(seq)) return
      setList(data)
      updateStatus(searchUpState.listInfo.maxPage <= page ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      updateStatus('error')
    })
  }

  const handleRetry = () => {
    if (retryRef.current === 'refresh') handleRefresh()
    else {
      statusRef.current = 'idle'
      handleLoadMore()
    }
  }

  const renderItem: FlatListProps<UpItem>['renderItem'] = ({ item }) => <UpRow item={item} onPress={onOpenUp} />
  const refreshProps = useListRefresh(status, handleRefresh)
  const webFullRender = Platform.OS === 'web' && list.length > 0 && list.length <= 80

  return (
    <View style={styles.container}>
      <FlatList
        ref={listRef}
        {...refreshProps}
        overScrollMode="never"
        bounces={false}
        style={styles.list}
        data={list}
        disableVirtualization={webFullRender}
        maxToRenderPerBatch={webFullRender ? list.length : 8}
        windowSize={8}
        removeClippedSubviews={!webFullRender}
        initialNumToRender={webFullRender ? list.length : undefined}
        renderItem={renderItem}
        keyExtractor={item => item.mid}
        onEndReachedThreshold={0.6}
        onEndReached={handleLoadMore}
        ListFooterComponent={<ListStatusFooter status={status} empty={!list.length} onRetry={handleRetry} />}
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
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
})
