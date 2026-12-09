import { useCallback, useMemo, useRef, useState, type ComponentRef } from 'react'
import { FlatList, ScrollView, TouchableOpacity, View, type FlatListProps } from 'react-native'

import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { useI18n } from '@/lang'
import { useDownloadList } from '@/store/download/hook'
import { usePlayMusicInfo } from '@/store/player/hook'
import { useTheme } from '@/store/theme/hook'
import { createStyle, confirmDialog, toast } from '@/utils/tools'
import { BorderWidths } from '@/theme'
import { LIST_IDS, HEADER_HEIGHT } from '@/config/constant'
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
  const theme = useTheme()
  const downloadList = useDownloadList()
  const playMusicInfo = usePlayMusicInfo()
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

  const renderItem: FlatListProps<LX.Download.ListItem>['renderItem'] = ({ item, index }) => (
    <TaskItem
      item={item}
      index={index}
      isPlaying={item.id == currentPlayId}
      onPlay={handlePlay}
      onShowMenu={handleShowTaskMenu}
    />
  )
  const keyExtractor: FlatListProps<LX.Download.ListItem>['keyExtractor'] = item => item.id

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={{ ...styles.summaryBar, height: scaleSizeH(HEADER_HEIGHT), borderBottomColor: theme['c-border-background'] }}>
          <Icon style={styles.summaryIcon} color={theme['c-font-label']} name="download-2" size={16} />
          <Text style={styles.summaryText} size={12} color={theme['c-font-label']} numberOfLines={1}>
            {t('download_task_total', { num: downloadList.length })}
            {runningCount ? ` · ${t('download_task_running_count', { num: runningCount })}` : ''}
          </Text>
          <TouchableOpacity onPress={handleShowBatchMenu} ref={batchButtonRef} style={{ ...styles.menuBtn, width: scaleSizeH(HEADER_HEIGHT) }}>
            <Icon name="dots-vertical" color={theme['c-font-label']} size={16} />
          </TouchableOpacity>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ ...styles.filterBar, height: scaleSizeH(HEADER_HEIGHT), borderBottomColor: theme['c-border-background'] }}
          contentContainerStyle={{ ...styles.filterContent, height: scaleSizeH(HEADER_HEIGHT) }}
          keyboardShouldPersistTaps={'always'}
        >
          {
            FILTERS.map(item => {
              const active = filter == item
              return (
                <TouchableOpacity key={item} style={{ ...styles.filterBtn, height: scaleSizeH(HEADER_HEIGHT) }} onPress={() => { setFilter(item) }}>
                  <Text
                    style={{ ...styles.filterText, borderBottomColor: active ? theme['c-font'] : 'transparent', fontWeight: active ? '600' : '400' }}
                    size={14}
                    color={active ? theme['c-font'] : theme['c-font-label']}
                    numberOfLines={1}
                  >{t(getFilterLabel(item))}</Text>
                </TouchableOpacity>
              )
            })
          }
        </ScrollView>
      </View>
      <FlatList
        style={styles.list}
        data={filteredList}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        initialNumToRender={10}
        maxToRenderPerBatch={6}
        windowSize={8}
        removeClippedSubviews={true}
        contentContainerStyle={filteredList.length ? undefined : styles.emptyContent}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text size={14} color={theme['c-font-label']}>{t('download_list_empty')}</Text>
          </View>
        }
      />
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
  summaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 8,
    borderBottomWidth: BorderWidths.normal,
  },
  summaryIcon: {
    marginRight: 8,
  },
  summaryText: {
    flex: 1,
    paddingRight: 8,
  },
  menuBtn: {
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterBar: {
    flexGrow: 0,
    flexShrink: 0,
    borderBottomWidth: BorderWidths.normal,
  },
  filterContent: {
    paddingLeft: 0,
    paddingRight: 0,
    alignItems: 'stretch',
  },
  filterBtn: {
    paddingLeft: 8,
    paddingRight: 8,
    justifyContent: 'center',
  },
  filterText: {
    textAlign: 'center',
    paddingLeft: 2,
    paddingRight: 2,
    paddingTop: 3,
    paddingBottom: 3,
    borderBottomWidth: BorderWidths.normal3,
  },
  list: {
    flex: 1,
  },
  emptyContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  empty: {
    alignItems: 'center',
    paddingVertical: 40,
  },
})
