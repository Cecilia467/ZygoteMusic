import { useRef, useImperativeHandle, forwardRef, useState, useCallback, memo, useEffect } from 'react'
import { Text } from '@/components/ui/text'
import { Row } from '@/components/ui/row'
import { createStyle } from '@/utils/tools'
import Dialog, { type DialogType } from '@/components/common/Dialog'
import { FlatList, ScrollView, View, type FlatListProps as _FlatListProps } from 'react-native'
import { scaleSizeH } from '@/utils/pixelRatio'
import { useTheme } from '@/store/theme/hook'
import { Icon } from '@/components/ui/icon'
import { useHorizontalMode, useUnmounted } from '@/utils/hooks'
import { useI18n } from '@/lang'
import { Button } from '@/components/ui/button'
import { useSourceListI18n } from '@/components/SourceSelector'
import { searchMusic } from '@/utils/musicSdk'
import { toNewMusicInfo } from '@/utils'
import { handleShowMusicSourceDetail, handleToggleSource } from './listAction'
import playerState from '@/store/player/state'
import { LIST_IDS } from '@/config/constant'
import { addTempPlayList } from '@/core/player/tempPlayList'
import { playNext } from '@/core/player/player'

type FlatListProps = _FlatListProps<LX.Music.MusicInfoOnline>
const ITEM_HEIGHT = scaleSizeH(44)


const Tabs = <T extends LX.OnlineSource>({ list, source, onChangeSource }: {
  list: T[]
  source: T | ''
  onChangeSource: (source: T) => void
}) => {
  const list_t = useSourceListI18n(list)

  return (
    <ScrollView overScrollMode="never" bounces={false} style={styles.tabContainer} contentContainerClassName="items-center gap-1" keyboardShouldPersistTaps={'always'} horizontal>
      {
        list_t.map(s => (
          <Button
            key={s.action}
            variant={source === s.action ? 'default' : 'ghost'}
            size="compact"
            role="tab"
            accessibilityState={{ selected: source === s.action }}
            onPress={() => { onChangeSource(s.action) }}
          >{s.label}</Button>
        ))
      }
    </ScrollView>
  )
}

const Empty = ({ loading, error, onReload }: { loading: boolean, error: boolean, onReload: () => void }) => {
  const theme = useTheme()
  const t = useI18n()
  const label = loading
    ? t('list_loading')
    : error
      ? t('list_error')
      : t('no_item')
  return (
    <View style={styles.noitem}>
      {
        error ? (
          <Button variant="outline" size="compact" onPress={() => { onReload() }}>{label}</Button>
        ) : (
          <Text color={theme['c-font-label']}>{label}</Text>
        )
      }
    </View>
  )
}

const ListItem = memo(({ info, onPlay, onOpenDetail }: {
  info: LX.Music.MusicInfoOnline
  onPlay: (info: LX.Music.MusicInfoOnline) => void
  onOpenDetail: (info: LX.Music.MusicInfoOnline) => void
}) => {
  const theme = useTheme()
  const t = useI18n()

  return (
    <Row className="flex-row items-center px-2" style={{ height: ITEM_HEIGHT }} onStartShouldSetResponder={() => true}>
      <View style={styles.listItemInfo}>
        <Text size={14} numberOfLines={1}>{info.name}</Text>
        <View style={styles.listItemAlbum}>
          <Text color={theme['c-font-label']} size={12} numberOfLines={1}>
            {info.singer}
            {
              info.meta.albumName ? (
                <Text color={theme['c-font-label']} size={12} numberOfLines={1}> ({info.meta.albumName})</Text>
              ) : null
            }
          </Text>
        </View>
      </View>
      <View style={styles.listItemLabel}>
        <Text style={styles.listItemLabelText} size={12} color={theme['c-font-label']}>{info.interval}</Text>
      </View>
      <View style={styles.listItemBtns}>
        <Button variant="ghost" size="icon" className="size-8" accessibilityLabel={t('music_source_detail')} onPress={() => { onOpenDetail(info) }}>
          <Icon name="share" color={theme['c-font-label']} size={16} />
        </Button>
        <Button variant="ghost" size="icon" className="size-8" accessibilityLabel={t('play')} onPress={() => { onPlay(info) }}>
          <Icon name="play" color={theme['c-font-label']} size={16} />
        </Button>
      </View>
    </Row>
  )
}, (prevProps, nextProps) => {
  return prevProps.info === nextProps.info
})

const List = ({ source, lists, onPlay }: {
  source: LX.OnlineSource | ''
  lists: Partial<Record<LX.OnlineSource, LX.Music.MusicInfoOnline[]>>
  onPlay: (info: LX.Music.MusicInfoOnline) => void
}) => {
  const [list, setList] = useState<LX.Music.MusicInfoOnline[]>([])
  const isFirstRef = useRef(true)
  useEffect(() => {
    if (isFirstRef.current) {
      setList(lists[source as LX.OnlineSource] ?? [])
      isFirstRef.current = false
      return
    }
    requestAnimationFrame(() => {
      setList(lists[source as LX.OnlineSource] ?? [])
    })
  }, [lists, source])

  const openDetail = useCallback((musicInfo: LX.Music.MusicInfoOnline) => {
    void handleShowMusicSourceDetail(musicInfo)
  }, [])

  const renderItem = useCallback(({ item }: { item: LX.Music.MusicInfoOnline, index: number }) => {
    return <ListItem info={item} onPlay={onPlay} onOpenDetail={openDetail} />
  }, [onPlay, openDetail])
  const getkey = useCallback<NonNullable<FlatListProps['keyExtractor']>>(item => item.id, [])
  const getItemLayout = useCallback<NonNullable<FlatListProps['getItemLayout']>>((data, index) => {
    return { length: ITEM_HEIGHT, offset: ITEM_HEIGHT * index, index }
  }, [])

  return (
    <FlatList
      overScrollMode="never"
      bounces={false}
      style={styles.list}
      maxToRenderPerBatch={4}
      windowSize={8}
      removeClippedSubviews={true}
      initialNumToRender={12}
      data={list}
      renderItem={renderItem}
      keyExtractor={getkey}
      getItemLayout={getItemLayout}
    />
  )
}

const SourceSummary = ({ info, horizontal }: { info: LX.Music.MusicInfo | LX.Music.MusicInfoOnline, horizontal: boolean }) => (
  <View className="min-w-0 shrink justify-center gap-1">
    <View className="flex-row gap-1">
      <Text className="shrink" size={horizontal ? 13 : 14} numberOfLines={2}>{info.name}</Text>
      <Text size={12}>{info.source}</Text>
      <Text size={12}>{info.interval}</Text>
    </View>
    <Text size={12} numberOfLines={1}>
      {info.singer}
      {info.meta.albumName ? <Text className="text-muted-foreground" size={12}> ({info.meta.albumName})</Text> : null}
    </Text>
  </View>
)

const SourceDetail = ({ info, onConfirm, toggleSource }: { info: LX.Music.MusicInfo, onConfirm: (info: LX.Music.MusicInfoOnline) => void, toggleSource: LX.Music.MusicInfoOnline | null }) => {
  const isHorizontalMode = useHorizontalMode()
  const t = useI18n()

  return (
    <View style={styles.detailContainer}>
      <View style={isHorizontalMode ? styles.detailContainerX : styles.detailContainerY}>
        <SourceSummary info={info} horizontal={isHorizontalMode} />
        {toggleSource ? (
          <>
            <Text>{isHorizontalMode ? '→' : '↓'}</Text>
            <SourceSummary info={toggleSource} horizontal={isHorizontalMode} />
          </>
        ) : null}
      </View>
      <Button
        size="compact"
        onPress={() => {
          if (toggleSource) onConfirm(toggleSource)
        }}
        disabled={!toggleSource || toggleSource.id == info.id}
      >{t('music_toggle__confirm')}</Button>
    </View>
  )
}


interface ModalType {
  show: (info: SelectInfo) => void
}
const initInfo = {}

const Modal = forwardRef<ModalType, {}>((props, ref) => {
  const infoRef = useRef<SelectInfo>(initInfo as SelectInfo)
  const [sourceInfo, setSourceInfo] = useState<{
    sourceInfo: LX.OnlineSource[]
    lists: Partial<Record<LX.OnlineSource, LX.Music.MusicInfoOnline[]>>
    loading: boolean
    error: boolean
  }>({ sourceInfo: [], lists: {}, loading: false, error: false })
  const [source, setSource] = useState<LX.OnlineSource | ''>('')
  const dialogRef = useRef<DialogType>(null)
  const isUnmountedRef = useUnmounted()
  const [toggleSource, setToggleSource] = useState<LX.Music.MusicInfoOnline | null>(null)
  const requestIdRef = useRef(0)

  const handlePlay = useCallback((musicInfo: LX.Music.MusicInfoOnline) => {
    setToggleSource(musicInfo)
    const isPlaying = !!playerState.playMusicInfo.musicInfo
    addTempPlayList([{ listId: LIST_IDS.PLAY_LATER, musicInfo, isTop: true }])
    if (isPlaying) void playNext()
  }, [])

  const loadData = useCallback((selectInfo: SelectInfo = infoRef.current) => {
    const requestId = ++requestIdRef.current
    setSourceInfo({ sourceInfo: [], lists: {}, loading: true, error: false })
    searchMusic({
      name: selectInfo.musicInfo.name,
      singer: selectInfo.musicInfo.singer,
      source: '',
    }).then((result: Array<{ source: LX.OnlineSource, list: LX.Music.MusicInfoOnline[] }>) => {
      if (isUnmountedRef.current || requestId !== requestIdRef.current) return
      const tags: LX.OnlineSource[] = []
      const lists: Partial<Record<LX.OnlineSource, LX.Music.MusicInfoOnline[]>> = {}
      for (const s of result) {
        tags.push(s.source)
        lists[s.source] = s.list.map(s => toNewMusicInfo(s) as LX.Music.MusicInfoOnline)
      }
      setSourceInfo({ sourceInfo: tags, lists, loading: false, error: false })
      if (tags.length) setSource(tags[0])
    }).catch(() => {
      if (isUnmountedRef.current || requestId !== requestIdRef.current) return
      setSourceInfo({ sourceInfo: [], lists: {}, loading: false, error: true })
    })
  }, [isUnmountedRef])
  useImperativeHandle(ref, () => ({
    show(info) {
      infoRef.current = info
      setSource('')
      setToggleSource(null)
      loadData(info)
      requestAnimationFrame(() => {
        dialogRef.current?.setVisible(true)
      })
    },
  }))

  const confirmToggleSource = useCallback(async(musicInfo: LX.Music.MusicInfoOnline) => {
    try {
      const isClose = await handleToggleSource(infoRef.current.listId, infoRef.current.musicInfo, musicInfo)
      if (isClose) dialogRef.current?.setVisible(false)
    } catch (err) {
      console.warn('toggle source failed', err)
    }
  }, [])

  return (
    <Dialog ref={dialogRef} title={global.i18n.t('toggle_source')}>
      <View style={styles.container}>
        {
          sourceInfo.sourceInfo.length
            ? (<>
                <Tabs
                  list={sourceInfo.sourceInfo}
                  source={source}
                  onChangeSource={setSource}
                />
                <List
                  source={source}
                  lists={sourceInfo.lists}
                  onPlay={handlePlay}
                />
              </>)
            : <Empty loading={sourceInfo.loading} error={sourceInfo.error} onReload={loadData} />
        }
        <SourceDetail info={infoRef.current.musicInfo} onConfirm={confirmToggleSource} toggleSource={toggleSource} />
      </View>
    </Dialog>
  )
})

export interface SelectInfo {
  musicInfo: LX.Music.MusicInfo
  listId: string
}
export interface MusicToggleModalType {
  show: (listInfo: SelectInfo) => void
}

export default forwardRef<MusicToggleModalType, {}>((props, ref) => {
  const musicAddModalRef = useRef<ModalType>(null)
  const [visible, setVisible] = useState(false)

  useImperativeHandle(ref, () => ({
    show(musicInfo) {
      if (visible) musicAddModalRef.current?.show(musicInfo)
      else {
        setVisible(true)
        requestAnimationFrame(() => {
          musicAddModalRef.current?.show(musicInfo)
        })
      }
    },
  }))

  return (
    visible
      ? <Modal ref={musicAddModalRef} />
      : null
  )
})


const styles = createStyle({
  container: {
    flexGrow: 1,
    flexShrink: 1,
    width: 600,
    maxWidth: '100%',
  },
  tabContainer: {
    flexGrow: 0,
    flexShrink: 0,
    paddingVertical: 6,
  },
  list: {
    flexGrow: 1,
    flexShrink: 1,
  },
  listItemInfo: {
    flexGrow: 1,
    flexShrink: 1,
    paddingLeft: 0,
    paddingRight: 8,
  },
  listItemAlbum: {
    flexDirection: 'row',
    marginTop: 3,
  },
  listItemLabel: {
    flex: 0,
  },
  listItemLabelText: {
    paddingLeft: 5,
    paddingRight: 5,
  },
  listItemBtns: {
    flex: 0,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 8,
  },

  detailContainer: {
    flexDirection: 'row',
    gap: 5,
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 12,
  },
  detailContainerY: {
    flexDirection: 'column',
    flexGrow: 1,
    flexShrink: 1,
    gap: 5,
  },
  detailContainerX: {
    flexDirection: 'row',
    flexGrow: 1,
    flexShrink: 1,
    gap: 5,
    alignItems: 'center',
  },
  noitem: {
    flexGrow: 1,
    flexShrink: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
