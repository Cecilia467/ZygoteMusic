import { useEffect, useRef } from 'react'
import { View } from 'react-native'
import { createStyle } from '@/utils/tools'

import MusicList, { type MusicListType } from '../MusicList'
import { getLeaderboardSetting, saveLeaderboardSetting } from '@/utils/data'
import DrawerLayoutFixed, { type DrawerLayoutFixedType } from '@/components/common/DrawerLayoutFixed'
import HeaderBar, { type HeaderBarType, type HeaderBarProps } from './HeaderBar'
import { scaleSizeW } from '@/utils/pixelRatio'
import BoardsList, { type BoardsListType, type BoardsListProps } from '../BoardsList'
import type { InitState as CommonState } from '@/store/common/state'
import { useSettingValue } from '@/store/setting/hook'
import leaderboardState from '@/store/leaderboard/state'
import { getBoardsList } from '@/core/leaderboard'
import { COMPONENT_IDS } from '@/config/constant'
import { handleCollect, handlePlay } from '../listAction'


const MAX_WIDTH = scaleSizeW(200)

export default () => {
  const drawer = useRef<DrawerLayoutFixedType>(null)
  const drawerLayoutPosition = useSettingValue('common.drawerLayoutPosition')
  const musicListRef = useRef<MusicListType>(null)
  const boardsListRef = useRef<BoardsListType>(null)
  const headerBarRef = useRef<HeaderBarType>(null)
  const boundInfo = useRef<{ source: LX.OnlineSource, id: string | null }>({ source: 'kw', id: null })
  const boardNameRef = useRef('')
  // 来源/榜单加载的请求序号：旧来源的迟到响应不得覆盖新来源，也不得覆盖用户刚选的榜单。
  const sourceRequestSeqRef = useRef(0)

  const handleBoundChange = (source: LX.OnlineSource, id: string) => {
    musicListRef.current?.loadList(source, id)
    void saveLeaderboardSetting({
      source,
      boardId: id,
    })
  }
  const resetHeaderToCurrent = () => {
    headerBarRef.current?.setBound(
      boundInfo.current.source,
      boundInfo.current.id ?? '',
      boardNameRef.current || 'Unknown',
    )
  }
  const onBoundChange: BoardsListProps['onBoundChange'] = (id) => {
    // 用户在当前榜单列表里点选，取消尚未完成的来源切换，避免旧来源响应稍后覆盖。
    sourceRequestSeqRef.current += 1
    boundInfo.current.id = id
    const source = boundInfo.current.source
    // 先按缓存的榜单列表取新榜单名称，避免头部短暂显示上一个榜单的名字。
    const cachedName = leaderboardState.boards[source]?.list.find(item => item.id == id)?.name ?? ''
    if (cachedName) boardNameRef.current = cachedName
    headerBarRef.current?.setBound(source, id, cachedName || 'Unknown')
    handleBoundChange(source, id)
    void getBoardsList(source).then(list => {
      if (boundInfo.current.source !== source || boundInfo.current.id !== id) return
      const bound = list.find(l => l.id == id)
      boardNameRef.current = bound?.name ?? ''
      headerBarRef.current?.setBound(source, id, bound?.name ?? 'Unknown')
    }).catch(() => {})
    requestAnimationFrame(() => {
      drawer.current?.closeDrawer()
    })
  }
  const onPlay: BoardsListProps['onPlay'] = (id) => {
    void handlePlay(id)
  }
  const onCollect: BoardsListProps['onCollect'] = (id, name) => {
    void handleCollect(id, name, boundInfo.current.source)
  }
  const onShowBound = () => {
    requestAnimationFrame(() => {
      drawer.current?.openDrawer()
    })
  }
  const onSourceChange: HeaderBarProps['onSourceChange'] = (source) => {
    const previousSource = boundInfo.current.source
    const seq = ++sourceRequestSeqRef.current
    // 在榜单列表/头部真正切换成功前不更新 boundInfo.source，失败或用户点旧榜单时仍保持一致。
    void getBoardsList(source).then(list => {
      if (seq !== sourceRequestSeqRef.current) return
      const first = list[0]
      if (!first) {
        resetHeaderToCurrent()
        return
      }
      const id = first.id
      const name = first.name ?? ''
      boundInfo.current.source = source
      boundInfo.current.id = id
      boardNameRef.current = name
      requestAnimationFrame(() => {
        if (seq !== sourceRequestSeqRef.current) return
        boardsListRef.current?.setList(list, id)
        headerBarRef.current?.setBound(source, id, name || 'Unknown')
        requestAnimationFrame(() => {
          if (seq !== sourceRequestSeqRef.current) return
          handleBoundChange(source, id)
        })
      })
    }).catch(() => {
      if (seq !== sourceRequestSeqRef.current) return
      // 拉取失败：回滚来源选择器到仍有效的旧来源/旧榜单，避免出现新来源配旧榜单的错配。
      headerBarRef.current?.setBound(
        previousSource,
        boundInfo.current.id ?? '',
        boardNameRef.current || 'Unknown',
      )
    })
  }

  const navigationView = () => {
    return (
      <BoardsList
        ref={boardsListRef}
        onBoundChange={onBoundChange}
        onCollect={onCollect}
        onPlay={onPlay}
      />
    )
  }

  useEffect(() => {
    const handleFixDrawer = (id: CommonState['navActiveId']) => {
      if (id == 'nav_top') drawer.current?.fixWidth()
    }
    global.state_event.on('navActiveIdUpdated', handleFixDrawer)

    const seq = ++sourceRequestSeqRef.current
    void getLeaderboardSetting().then(async({ source, boardId }) => {
      if (seq !== sourceRequestSeqRef.current) return
      boundInfo.current.source = source
      boundInfo.current.id = boardId
      try {
        const list = await getBoardsList(source)
        if (seq !== sourceRequestSeqRef.current) return
        const bound = list.find(l => l.id == boardId)
        boardNameRef.current = bound?.name ?? ''
        boardsListRef.current?.setList(list, boardId)
        headerBarRef.current?.setBound(source, boardId, bound?.name ?? 'Unknown')
      } catch {
        if (seq !== sourceRequestSeqRef.current) return
        headerBarRef.current?.setBound(source, boardId, 'Unknown')
      }
      if (seq !== sourceRequestSeqRef.current) return
      musicListRef.current?.loadList(source, boardId)
    }).catch(() => {})

    return () => {
      global.state_event.off('navActiveIdUpdated', handleFixDrawer)
    }
  }, [])


  return (
    <DrawerLayoutFixed
      ref={drawer}
      visibleNavNames={[COMPONENT_IDS.home]}
      widthPercentage={0.82}
      widthPercentageMax={MAX_WIDTH}
      drawerPosition={drawerLayoutPosition}
      renderNavigationView={navigationView}
    >
      <View style={styles.container}>
        <HeaderBar ref={headerBarRef} onShowBound={onShowBound} onSourceChange={onSourceChange} />
        <MusicList ref={musicListRef} />
      </View>
    </DrawerLayoutFixed>
  )
}

const styles = createStyle({
  container: {
    width: '100%',
    flex: 1,
    flexDirection: 'column',
  },
})
