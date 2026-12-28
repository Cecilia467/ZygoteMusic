import { useRef, useImperativeHandle, forwardRef, useState, useCallback, memo, useEffect } from 'react'
import { Text } from '@/components/ui/text'
import { Row } from '@/components/ui/row'
import { createStyle, toast } from '@/utils/tools'
import Dialog, { type DialogType } from '@/components/common/Dialog'
import { FlatList, View, type FlatListProps as _FlatListProps } from 'react-native'
import { scaleSizeH } from '@/utils/pixelRatio'
import { useTheme } from '@/store/theme/hook'
import { type DuplicateMusicItem, filterDuplicateMusic } from './utils'
import { getListMusics, removeListMusics } from '@/core/list'
import { Icon } from '@/components/ui/icon'
import { useUnmounted } from '@/utils/hooks'
import { playList } from '@/core/player/player'
import { useI18n } from '@/lang'
import { handleRemove } from '../MusicList/listAction'
import { Button } from '@/components/ui/button'

type FlatListProps = _FlatListProps<DuplicateMusicItem>
const ITEM_HEIGHT = scaleSizeH(56)

const Title = ({ title }: {
  title: string
}) => {
  return (
    <Text style={styles.title} size={16}>
      {title}
    </Text>
  )
}

const Empty = () => {
  const theme = useTheme()
  const t = useI18n()

  return (
    <View style={styles.noitem}>
      <Text color={theme['c-font-label']}>{t('no_item')}</Text>
    </View>
  )
}

const ListItem = memo(({ info, index, onRemove, onPlay, selectedList, onPress }: {
  info: DuplicateMusicItem
  index: number
  selectedList: DuplicateMusicItem[]
  onPlay: (info: DuplicateMusicItem) => void
  onRemove: (idx: number) => void
  onPress: (info: DuplicateMusicItem) => void
}) => {
  const theme = useTheme()
  const t = useI18n()
  const isSelected = selectedList.includes(info)

  return (
    <Row selected={isSelected} className="flex-row items-center px-2" style={{ height: ITEM_HEIGHT }} onStartShouldSetResponder={() => true}>
      <Button variant="plain" className="min-w-0 flex-1 pr-1" accessibilityState={{ selected: isSelected }} onPress={() => { onPress(info) }}>
        <Text size={14} numberOfLines={1}>{info.musicInfo.name}</Text>
        <View style={styles.listItemAlbum}>
          <Text size={12} numberOfLines={1}>
            {info.musicInfo.singer}
            {
              info.musicInfo.meta.albumName ? (
                <Text color={theme['c-font-label']} size={12} numberOfLines={1}> ({info.musicInfo.meta.albumName})</Text>
              ) : null
            }
          </Text>
        </View>
      </Button>
      <View style={styles.listItemLabel}>
        <Text style={styles.listItemLabelText} size={12} color={theme['c-font-label']}>{ info.musicInfo.source }</Text>
        <Text style={styles.listItemLabelText} size={12} color={theme['c-font-label']}>{info.musicInfo.interval}</Text>
      </View>
      <View style={styles.listItemBtns}>
        <Button variant="ghost" size="icon" className="size-8" accessibilityLabel={t('play')} onPress={() => { onPlay(info) }}>
          <Icon name="play-outline" color={theme['c-font-label']} size={16} />
        </Button>
        <Button variant="ghost" size="icon" className="size-8" accessibilityLabel={t('list_remove')} onPress={() => { onRemove(index) }}>
          <Icon name="remove" color={theme['c-font-label']} size={16} />
        </Button>
      </View>
    </Row>
  )
}, (prevProps, nextProps) => {
  return prevProps.info === nextProps.info &&
  prevProps.index === nextProps.index &&
  nextProps.selectedList.includes(nextProps.info) == prevProps.selectedList.includes(nextProps.info)
})

const handleRemoveList = (list: DuplicateMusicItem[], index: number) => {
  let prev = list[index - 1]
  let cur = list[index]
  let next = list[index + 1]
  let count = 1
  if (prev?.group != cur.group) {
    if (next?.group == cur.group && list[index + 2]?.group != cur.group) {
      count = 2
    }
  } else if (next?.group != cur.group) {
    if (prev?.group == cur.group && list[index - 2]?.group != cur.group) {
      index -= 1
      count = 2
    }
  }

  return list.splice(index, count)
}
const List = ({ listId }: { listId: string }) => {
  const [list, setList] = useState<DuplicateMusicItem[]>([])
  const [selectedList, setSelectedList] = useState<DuplicateMusicItem[]>([])
  const dataRef = useRef<[DuplicateMusicItem[], DuplicateMusicItem[]]>([[], []])
  const isUnmountedRef = useUnmounted()

  const handleFilterList = useCallback(() => {
    if (isUnmountedRef.current) return
    void getListMusics(listId).then((list) => {
      if (isUnmountedRef.current) return
      void filterDuplicateMusic(list).then((l) => {
        if (isUnmountedRef.current) return
        setSelectedList(dataRef.current[1] = [])
        setList(dataRef.current[0] = l)
      })
    })
  }, [isUnmountedRef, listId])
  const handlePlay = useCallback((info: DuplicateMusicItem) => {
    const { musicInfo } = info
    void getListMusics(listId).then((list) => {
      const idx = list.findIndex(m => m.id == musicInfo.id)
      if (idx < 0) return
      void playList(listId, idx)
    })
  }, [listId])
  const handleRemovePress = useCallback((index: number) => {
    const selectedList = dataRef.current[1]
    const list = dataRef.current[0]
    if (selectedList.length) {
      // 成对重复项中只选了一项时，handleRemoveList 会把另一项也一并从弹窗移除（它不再是重复项）；
      // 计算这些“连带移除”的 id，持久化时与 UI 保持一致，避免弹窗显示已删除而列表里仍残留。
      const preview = [...list]
      const extraIds: string[] = []
      for (const item of selectedList) {
        const idx = preview.indexOf(item)
        if (idx < 0) continue
        for (const removed of handleRemoveList(preview, idx)) {
          if (!selectedList.includes(removed)) extraIds.push(removed.musicInfo.id)
        }
      }
      handleRemove(listId, list[index].musicInfo, selectedList.map(m => m.musicInfo), () => {
        let newList = [...list]
        for (const item of selectedList) {
          let idx = newList.indexOf(item)
          if (idx < 0) continue
          handleRemoveList(newList, idx)
        }
        setList(dataRef.current[0] = newList)
        setSelectedList(dataRef.current[1] = [])
      }, extraIds)
      return
    }
    let newList = [...list]
    const rmItem = handleRemoveList(newList, index)
    let newSelectList = [...selectedList]
    for (const item of rmItem) {
      let idx = newSelectList.indexOf(item)
      if (idx < 0) continue
      newSelectList.splice(idx, 1)
    }
    // rmItem 是本次从重复弹窗移除的全部条目（成对重复项会同时移除两项），持久化必须删同一批 id。
    // 持久化成功后再更新界面；失败时保留界面并提示，避免下次打开重复项又出现。
    void removeListMusics(listId, rmItem.map(item => item.musicInfo.id)).then(() => {
      setSelectedList(dataRef.current[1] = newSelectList)
      setList(dataRef.current[0] = newList)
    }).catch((err: any) => {
      toast(global.i18n.t('list_remove_cache_fail_tip', { msg: err?.message ?? '' }))
    })
  }, [listId])
  const handleSelect = useCallback((info: DuplicateMusicItem) => {
    setSelectedList(selectedList => {
      let nList = [...selectedList]
      let idx = nList.indexOf(info)
      if (idx < 0) nList.push(info)
      else nList.splice(idx, 1)
      dataRef.current[1] = nList
      return nList
    })
  }, [])

  useEffect(handleFilterList, [handleFilterList])

  const renderItem = useCallback(({ item, index }: { item: DuplicateMusicItem, index: number }) => {
    return <ListItem info={item} index={index} onPlay={handlePlay} onRemove={handleRemovePress} selectedList={selectedList} onPress={handleSelect} />
  }, [handlePlay, handleRemovePress, handleSelect, selectedList])
  const getkey = useCallback<NonNullable<FlatListProps['keyExtractor']>>(item => item.id, [])
  const getItemLayout = useCallback<NonNullable<FlatListProps['getItemLayout']>>((data, index) => {
    return { length: ITEM_HEIGHT, offset: ITEM_HEIGHT * index, index }
  }, [])

  return (
    list.length ? (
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
    ) : (
      <Empty />
    )
  )
}

export interface ModalType {
  show: (info: LX.List.MyListInfo) => void
}
const initInfo = {}

const Modal = forwardRef<ModalType, {}>((props, ref) => {
  const [info, setInfo] = useState<LX.List.MyListInfo>(initInfo as LX.List.MyListInfo)
  const dialogRef = useRef<DialogType>(null)
  useImperativeHandle(ref, () => ({
    show(info) {
      setInfo(info)

      requestAnimationFrame(() => {
        dialogRef.current?.setVisible(true)
      })
    },
  }))
  const handleHide = () => {
    requestAnimationFrame(() => {
      const ninfo = { ...info, name: '' }
      setInfo(ninfo as LX.List.MyListInfo)
    })
  }

  return (
    <Dialog ref={dialogRef} onHide={handleHide} title={global.i18n.t('dialog_title_duplicate_song')}>
      {
        info.name
          ? (<>
              <Title title={info.name} />
              <List listId={info.id} />
            </>)
          : null
      }
    </Dialog>
  )
})

export interface DuplicateMusicType {
  show: (info: LX.List.MyListInfo) => void
}

export default forwardRef<DuplicateMusicType, {}>((props, ref) => {
  const musicAddModalRef = useRef<ModalType>(null)
  const [visible, setVisible] = useState(false)

  useImperativeHandle(ref, () => ({
    show(listInfo) {
      if (visible) musicAddModalRef.current?.show(listInfo)
      else {
        setVisible(true)
        requestAnimationFrame(() => {
          musicAddModalRef.current?.show(listInfo)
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
  title: {
    textAlign: 'center',
    paddingVertical: 15,
  },
  list: {
    flexGrow: 0,
  },
  listItemAlbum: {
    flexDirection: 'row',
    marginTop: 3,
  },
  listItemLabel: {
    flex: 0,
  },
  listItemLabelText: {
    paddingHorizontal: 5,
  },
  listItemBtns: {
    flex: 0,
    flexDirection: 'row',
    gap: 8,
  },
  noitem: {
    paddingVertical: 35,
    alignItems: 'center',
  },
})
