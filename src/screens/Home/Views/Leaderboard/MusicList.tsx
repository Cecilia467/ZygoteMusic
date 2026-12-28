import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import OnlineList, { type OnlineListType, type OnlineListProps } from '@/components/OnlineList'
import { clearListDetail, getListDetail, setListDetail, setListDetailInfo } from '@/core/leaderboard'
import boardState from '@/store/leaderboard/state'
import { handlePlay } from './listAction'

export interface MusicListType {
  loadList: (source: LX.OnlineSource, listId: string) => void
}

export default forwardRef<MusicListType, {}>((props, ref) => {
  const listRef = useRef<OnlineListType>(null)
  const isUnmountedRef = useRef(false)
  const requestSeqRef = useRef(0)
  const isLatest = (seq: number) => !isUnmountedRef.current && seq === requestSeqRef.current
  useImperativeHandle(ref, () => ({
    async loadList(source, id) {
      const seq = ++requestSeqRef.current
      const listDetailInfo = boardState.listDetailInfo
      listRef.current?.setList([])
      if (listDetailInfo.id == id && listDetailInfo.source == source && listDetailInfo.list.length) {
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          listRef.current?.setList(listDetailInfo.list)
          // 缓存命中时恢复分页状态，避免沿用上一个榜单的 end/loading 导致无法加载更多。
          listRef.current?.setStatus(listDetailInfo.maxPage <= listDetailInfo.page ? 'end' : 'idle')
        })
      } else {
        listRef.current?.setStatus('loading')
        const page = 1
        setListDetailInfo(id)
        return getListDetail(id, page).then((listDetail) => {
          if (!isLatest(seq)) return
          const result = setListDetail(listDetail, id, page)
          requestAnimationFrame(() => {
            if (!isLatest(seq)) return
            listRef.current?.setList(result.list)
            listRef.current?.setStatus(boardState.listDetailInfo.maxPage <= page ? 'end' : 'idle')
          })
        }).catch(() => {
          if (!isLatest(seq)) return
          if (boardState.listDetailInfo.list.length && page == 1) clearListDetail()
          listRef.current?.setStatus('error')
        })
      }
    },
  }), [])

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])


  const handlePlayList: OnlineListProps['onPlayList'] = (index) => {
    const listDetailInfo = boardState.listDetailInfo
    void handlePlay(listDetailInfo.id, listDetailInfo.list, index)
  }
  const handleRefresh: OnlineListProps['onRefresh'] = () => {
    const page = 1
    const seq = ++requestSeqRef.current
    const id = boardState.listDetailInfo.id
    listRef.current?.setStatus('refreshing')
    getListDetail(id, page, true).then((listDetail) => {
      if (!isLatest(seq)) return
      const result = setListDetail(listDetail, id, page)
      listRef.current?.setList(result.list)
      listRef.current?.setStatus(boardState.listDetailInfo.maxPage <= page ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      // 刷新失败保留 store 中的 id/source 与旧列表，错误重试会重新走刷新；
      // 清空会让后续重试/加载更多用空 id 请求而永久失败。
      listRef.current?.setStatus('error')
    })
  }
  const handleLoadMore: OnlineListProps['onLoadMore'] = () => {
    const seq = ++requestSeqRef.current
    listRef.current?.setStatus('loading')
    const id = boardState.listDetailInfo.id
    const page = boardState.listDetailInfo.list.length ? boardState.listDetailInfo.page + 1 : 1
    getListDetail(id, page).then((listDetail) => {
      if (!isLatest(seq)) return
      const result = setListDetail(listDetail, id, page)
      listRef.current?.setList(result.list, true)
      listRef.current?.setStatus(boardState.listDetailInfo.maxPage <= page ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      if (boardState.listDetailInfo.list.length && page == 1) clearListDetail()
      listRef.current?.setStatus('error')
    })
  }

  return <OnlineList
    ref={listRef}
    onPlayList={handlePlayList}
    resetTrialListOnPlay
    onRefresh={handleRefresh}
    onLoadMore={handleLoadMore}
    rowType='medium'
   />
})
