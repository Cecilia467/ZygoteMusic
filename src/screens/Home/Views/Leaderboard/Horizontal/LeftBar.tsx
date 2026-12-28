import { forwardRef, useImperativeHandle, useRef } from 'react'
import { View } from 'react-native'

import SourceSelector, {
  type SourceSelectorType as _SourceSelectorType,
} from '@/components/SourceSelector'
import BoardsList, { type BoardsListType, type BoardsListProps } from '../BoardsList'
import { createStyle } from '@/utils/tools'
import { handleCollect, handlePlay } from '../listAction'
import boardState, { type InitState } from '@/store/leaderboard/state'
import { getBoardsList } from '@/core/leaderboard'
import DiscoveryHeader from '../../DiscoveryHeader'

type Sources = Readonly<InitState['sources']>
type SourceSelectorType = _SourceSelectorType<Sources>

export interface LeftBarProps {
  onChangeList: (source: LX.OnlineSource, id: string) => void
}
export interface LeftBarType {
  setBound: (source: LX.OnlineSource, id: string) => void
}

export default forwardRef<LeftBarType, LeftBarProps>(({ onChangeList }, ref) => {
  const sourceSelectorRef = useRef<SourceSelectorType>(null)
  const boardsListRef = useRef<BoardsListType>(null)
  const boundInfo = useRef<{ source: LX.OnlineSource, id: string | null }>({ source: 'kw', id: null })
  // 旧来源的 boards 响应不得覆盖新来源；用户点选/切换时递增。
  const sourceRequestSeqRef = useRef(0)

  const resetSourceSelector = () => {
    sourceSelectorRef.current?.setSourceList(boardState.sources, boundInfo.current.source)
  }

  useImperativeHandle(ref, () => ({
    setBound(source, listId) {
      boundInfo.current = { source, id: listId }
      sourceSelectorRef.current?.setSourceList(boardState.sources, source)
      const seq = ++sourceRequestSeqRef.current
      void getBoardsList(source).then(list => {
        if (seq !== sourceRequestSeqRef.current) return
        boardsListRef.current?.setList(list, listId)
      }).catch(() => {})
    },
  }), [])


  const onSourceChange = (source: LX.OnlineSource) => {
    const previousSource = boundInfo.current.source
    const seq = ++sourceRequestSeqRef.current
    // 成功前不更新 boundInfo.source，避免失败/用户点旧榜单时 source 与列表错配。
    void getBoardsList(source).then(list => {
      if (seq !== sourceRequestSeqRef.current) return
      const first = list[0]
      if (!first) {
        resetSourceSelector()
        return
      }
      const id = first.id
      boundInfo.current.source = source
      boundInfo.current.id = id
      requestAnimationFrame(() => {
        if (seq !== sourceRequestSeqRef.current) return
        boardsListRef.current?.setList(list, id)
        requestAnimationFrame(() => {
          if (seq !== sourceRequestSeqRef.current) return
          onChangeList(source, id)
        })
      })
    }).catch(() => {
      if (seq !== sourceRequestSeqRef.current) return
      // 失败回滚选择器；boundInfo 仍是旧来源。
      sourceSelectorRef.current?.setSourceList(boardState.sources, previousSource)
      resetSourceSelector()
    })
  }
  const onBoundChange: BoardsListProps['onBoundChange'] = (id) => {
    // 取消在途来源切换，避免旧来源响应稍后把用户刚选的榜单覆盖。
    sourceRequestSeqRef.current += 1
    boundInfo.current.id = id
    resetSourceSelector()
    onChangeList(boundInfo.current.source, id)
  }
  const onPlay: BoardsListProps['onPlay'] = (id) => {
    boundInfo.current.id = id
    void handlePlay(id)
  }
  const onCollect: BoardsListProps['onCollect'] = (id, name) => {
    boundInfo.current.id = id
    void handleCollect(id, name, boundInfo.current.source)
  }

  return (
    <View className="border-r border-border" style={styles.container}>
      <DiscoveryHeader>
        <SourceSelector ref={sourceSelectorRef} onSourceChange={onSourceChange} />
      </DiscoveryHeader>
      <BoardsList
        ref={boardsListRef}
        onBoundChange={onBoundChange}
        onPlay={onPlay}
        onCollect={onCollect}
      />
    </View>
  )
})

const styles = createStyle({
  container: {
    flexDirection: 'column',
    width: '26%',
    maxWidth: 200,
    minWidth: 110,
    flexGrow: 0,
    flexShrink: 0,
  },
})
