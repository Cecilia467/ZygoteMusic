import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import Songlist, { type SonglistProps, type SonglistType } from './components/Songlist'
import { clearList, getList, setList, setListInfo } from '@/core/songlist'
import songlistState from '@/store/songlist/state'
import { type Source } from '@/store/songlist/state'


export interface ListType {
  loadList: (source: Source, sortId: string, tagId: string) => void
}

export default forwardRef<ListType, {}>((props, ref) => {
  const listRef = useRef<SonglistType>(null)
  const isUnmountedRef = useRef(false)
  const requestSeqRef = useRef(0)
  const isLatest = (seq: number) => !isUnmountedRef.current && seq === requestSeqRef.current
  useImperativeHandle(ref, () => ({
    async loadList(source, sortId, tagId) {
      const seq = ++requestSeqRef.current
      const listInfo = songlistState.listInfo
      listRef.current?.setList([])
      if (listInfo.tagId == tagId && listInfo.sortId == sortId && listInfo.source == source && listInfo.list.length) {
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          listRef.current?.setList(listInfo.list)
          // 缓存命中时也要恢复分页状态：否则会沿用上一个列表的 end/loading，
          // 导致“加载更多”被拦截或一直显示加载中。
          listRef.current?.setStatus(listInfo.maxPage <= listInfo.page ? 'end' : 'idle')
        })
      } else {
        listRef.current?.setStatus('loading')
        setListInfo(source, tagId, sortId)
        const page = 1
        return getList(source, tagId, sortId, page).then((info) => {
          if (!isLatest(seq)) return
          const result = setList(info, tagId, sortId, page)
          requestAnimationFrame(() => {
            if (!isLatest(seq)) return
            listRef.current?.setList(result.list)
            listRef.current?.setStatus(songlistState.listInfo.maxPage <= page ? 'end' : 'idle')
          })
        }).catch(() => {
          if (!isLatest(seq)) return
          if (songlistState.listInfo.list.length && page == 1) clearList()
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


  const handleRefresh: SonglistProps['onRefresh'] = () => {
    const page = 1
    const seq = ++requestSeqRef.current
    const { source, tagId, sortId } = songlistState.listInfo
    listRef.current?.setStatus('refreshing')
    getList(source, tagId, sortId, page, true).then((info) => {
      if (!isLatest(seq)) return
      const result = setList(info, tagId, sortId, page)
      listRef.current?.setList(result.list)
      listRef.current?.setStatus(songlistState.listInfo.maxPage <= page ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      // 刷新失败保留 store 与 UI 的旧列表，错误重试会重新走刷新；不再清空 store，
      // 避免 store 与界面短暂不一致、后续操作误判。
      listRef.current?.setStatus('error')
    })
  }
  const handleLoadMore: SonglistProps['onLoadMore'] = () => {
    const seq = ++requestSeqRef.current
    listRef.current?.setStatus('loading')
    const { source, tagId, sortId } = songlistState.listInfo
    const page = songlistState.listInfo.list.length ? songlistState.listInfo.page + 1 : 1
    getList(source, tagId, sortId, page).then((info) => {
      if (!isLatest(seq)) return
      const result = setList(info, tagId, sortId, page)
      listRef.current?.setList(result.list)
      listRef.current?.setStatus(songlistState.listInfo.maxPage <= page ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      if (songlistState.listInfo.list.length && page == 1) clearList()
      listRef.current?.setStatus('error')
    })
  }

  return <Songlist
    ref={listRef}
    onRefresh={handleRefresh}
    onLoadMore={handleLoadMore}
   />
})
