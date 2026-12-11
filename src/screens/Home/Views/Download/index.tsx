import { useCallback, useMemo, useRef, useState, type ComponentRef } from 'react'
import { FlatList, ScrollView, View, type TouchableOpacity, type FlatListProps } from 'react-native'

import ArtworkVisibility, { useArtworkVisibility } from '@/components/OnlineList/ArtworkVisibility'
import { ListEmpty, ListIcon, ListRowAction, ListText } from '@/components/OnlineList/ListPresentation'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/lang'
import { useDownloadList } from '@/store/download/hook'
import { usePlayMusicInfo } from '@/store/player/hook'
import { createStyle, confirmDialog, toast } from '@/utils/tools'
import { LIST_IDS, HEADER_HEIGHT, LIST_ITEM_HEIGHT } from '@/config/constant'
import { scaleSizeH } from '@/utils/pixelRatio'
import { playList } from '@/core/player/player'
import {
  pauseDownloadTasks,
  removeCompletedTasks,
  removeDownloadTasks,
  retryDownloadTasks,
  startDownloadTasks,
} from '@/core/download'
import TaskItem from './TaskItem'
import TaskMenu, { type TaskMenuType } from './TaskMenu'
import BatchMenu, { type BatchMenuType } from './BatchMenu'
import type { Position } from '@/components/common/Menu'

type Filter = 'all' | 'running' | 'completed' | 'error' | 'paused'
type TaskListProps = FlatListProps<LX.Download.ListItem>

const getItemLayout: TaskListProps['getItemLayout'] = (data, index) => {
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)
  return { length: itemHeight, offset: itemHeight * index, index }
}

const FILTERS: Filter[] = ['all', 'running', 'completed', 'error', 'paused']

const getFilterLabel = (filter: Filter) => {
  switch (filter) {
    case 'running':
      return 'download_filter_running'
    case 'completed':
      return 'download_filter_completed'
    case 'error':
      return 'download_filter_error'
    case 'paused':
      return 'download_filter_paused'
    case 'all':
    default:
      return 'download_filter_all'
  }
}

export default () => {
  const t = useI18n()
  const downloadList = useDownloadList()
  const playMusicInfo = usePlayMusicInfo()
  const artworkVisibility = useArtworkVisibility()
  const [filter, setFilter] = useState<Filter>('all')
  const batchButtonRef = useRef<ComponentRef<typeof TouchableOpacity>>(null)
  const batchMenuRef = useRef<BatchMenuType>(null)
  const taskMenuRef = useRef<TaskMenuType>(null)

  const filteredList = useMemo(() => {
    switch (filter) {
      case 'running':
        return downloadList.filter(item => item.status == 'run' || item.status == 'waiting')
      case 'completed':
        return downloadList.filter(item => item.status == 'completed' || item.isComplate)
      case 'error':
        return downloadList.filter(item => item.status == 'error')
      case 'paused':
        return downloadList.filter(item => item.status == 'pause')
      case 'all':
      default:
        return downloadList
    }
  }, [downloadList, filter])

  const currentPlayId = useMemo(() => {
    return playMusicInfo.listId == LIST_IDS.DOWNLOAD ? playMusicInfo.musicInfo?.id : null
  }, [playMusicInfo])

  const runningCount = useMemo(() => downloadList.filter(item => item.status == 'run').length, [downloadList])
  const completedCount = useMemo(() => downloadList.filter(item => item.status == 'completed' || item.isComplate).length, [downloadList])
  const canStartAll = useMemo(() => downloadList.some(item => item.status == 'pause' || item.status == 'error'), [downloadList])
  const canPauseAll = useMemo(() => downloadList.some(item => item.status == 'run' || item.status == 'waiting'), [downloadList])

  const handlePlay = useCallback((item: LX.Download.ListItem) => {
    const index = downloadList.findIndex(task => task.id == item.id)
    if (index < 0) return
    void playList(LIST_IDS.DOWNLOAD, index)
  }, [downloadList])

  const handleStart = useCallback((item: LX.Download.ListItem) => {
    startDownloadTasks([item])
  }, [])

  const handlePause = useCallback((item: LX.Download.ListItem) => {
    pauseDownloadTasks([item])
  }, [])

  const handleRetry = useCallback((item: LX.Download.ListItem) => {
    retryDownloadTasks([item])
  }, [])

  const handleRemove = useCallback((item: LX.Download.ListItem) => {
    void confirmDialog({
      title: t('dialog_title_remove_download'),
      message: t('download_remove_task_tip', { name: item.metadata.musicInfo.name }),
      confirmButtonText: t('download_task_remove'),
    }).then((isConfirm) => {
      if (!isConfirm) return
      removeDownloadTasks([item.id])
    })
  }, [t])

  const handleStartAll = useCallback(() => {
    const targets = downloadList.filter(item => item.status == 'pause' || item.status == 'error')
    if (!targets.length) return
    startDownloadTasks(targets)
    toast(t('download_task_all_started'))
  }, [downloadList, t])

  const handlePauseAll = useCallback(() => {
    const targets = downloadList.filter(item => item.status == 'run' || item.status == 'waiting')
    if (!targets.length) return
    pauseDownloadTasks(targets)
    toast(t('download_task_all_paused'))
  }, [downloadList, t])

  const handleClearCompleted = useCallback(() => {
    if (!completedCount) return
    void confirmDialog({ title: t('dialog_title_clear_download'), message: t('download_clear_completed_tip') }).then((isConfirm) => {
      if (!isConfirm) return
      removeCompletedTasks()
    })
  }, [completedCount, t])

  const handleClearAll = useCallback(() => {
    if (!downloadList.length) return
    void confirmDialog({ title: t('dialog_title_clear_download'), message: t('download_clear_all_tip') }).then((isConfirm) => {
      if (!isConfirm) return
      removeDownloadTasks(downloadList.map(item => item.id))
    })
  }, [downloadList, t])

  const handleShowTaskMenu = useCallback((item: LX.Download.ListItem, position: Position) => {
    taskMenuRef.current?.show(item, position)
  }, [])

  const handleShowBatchMenu = useCallback(() => {
    if (batchButtonRef.current?.measure) {
      batchButtonRef.current.measure((fx, fy, width, height, px, py) => {
        batchMenuRef.current?.show({ x: Math.ceil(px), y: Math.ceil(py), w: Math.ceil(width), h: Math.ceil(height) })
      })
    }
  }, [])

  const renderItem: TaskListProps['renderItem'] = ({ item }) => (
    <TaskItem
      item={item}
      isPlaying={item.id == currentPlayId}
      onPlay={handlePlay}
      onShowMenu={handleShowTaskMenu}
    />
  )
  const keyExtractor: TaskListProps['keyExtractor'] = item => item.id

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View className="flex-row items-center border-b border-border/20 pl-4" style={{ height: scaleSizeH(HEADER_HEIGHT) }}>
          <ListIcon style={styles.summaryIcon} name="download-2" size={16} />
          <ListText className="min-w-0 flex-1 pr-2 font-semibold" size={12} numberOfLines={1}>
            {t('download_task_total', { num: downloadList.length })}
            {runningCount ? ` · ${t('download_task_running_count', { num: runningCount })}` : ''}
          </ListText>
          <ListRowAction onPress={handleShowBatchMenu} ref={batchButtonRef} />
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="grow-0 shrink-0 border-b border-border/20"
          contentContainerClassName="items-center gap-1 px-3 py-1"
          keyboardShouldPersistTaps={'always'}
        >
          {
            FILTERS.map(item => {
              const active = filter == item
              return (
                <Button key={item} variant={active ? 'default' : 'ghost'} size="sm" className="rounded-none shadow-none" accessibilityState={{ selected: active }} onPress={() => { setFilter(item) }}>
                  <ListText size={12} numberOfLines={1}>{t(getFilterLabel(item))}</ListText>
                </Button>
              )
            })
          }
        </ScrollView>
      </View>
      <ArtworkVisibility.Provider value={artworkVisibility}>
        <FlatList
          className="bg-background"
          style={styles.list}
          data={filteredList}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          getItemLayout={getItemLayout}
          onViewableItemsChanged={artworkVisibility.onViewableItemsChanged}
          viewabilityConfig={artworkVisibility.viewabilityConfig}
          initialNumToRender={10}
          maxToRenderPerBatch={6}
          updateCellsBatchingPeriod={32}
          windowSize={5}
          {...artworkVisibility.scrollHandlers}
          removeClippedSubviews={true}
          contentContainerStyle={filteredList.length ? undefined : styles.emptyContent}
          ListEmptyComponent={<ListEmpty label={t('download_list_empty')} icon="download-2" />}
        />
      </ArtworkVisibility.Provider>
      <TaskMenu
        ref={taskMenuRef}
        onPlay={handlePlay}
        onStart={handleStart}
        onPause={handlePause}
        onRetry={handleRetry}
        onRemove={handleRemove}
      />
      <BatchMenu
        ref={batchMenuRef}
        canStartAll={canStartAll}
        canPauseAll={canPauseAll}
        canClearCompleted={!!completedCount}
        canClearAll={!!downloadList.length}
        onStartAll={handleStartAll}
        onPauseAll={handlePauseAll}
        onClearCompleted={handleClearCompleted}
        onClearAll={handleClearAll}
      />
    </View>
  )
}

const styles = createStyle({
  container: {
    flex: 1,
  },
  header: {
    flexGrow: 0,
    flexShrink: 0,
    zIndex: 2,
  },
  summaryIcon: {
    marginRight: 8,
  },
  list: {
    flex: 1,
  },
  emptyContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
})
