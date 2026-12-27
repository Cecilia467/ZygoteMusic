import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import OnlineList, { type OnlineListType, type OnlineListProps } from '@/components/OnlineList'
import { search } from '@/core/search/music'
import searchMusicState, { type Source } from '@/store/search/music/state'

// export type MusicListProps = Pick<OnlineListProps,
// 'onLoadMore'
// | 'onPlayList'
// | 'onRefresh'
// >

export interface MusicListType {
  loadList: (text: string, source: Source) => void
}

export default forwardRef<MusicListType, {}>((props, ref) => {
  const listRef = useRef<OnlineListType>(null)
  const searchInfoRef = useRef<{ text: string, source: Source }>({ text: '', source: 'kw' })
  const isUnmountedRef = useRef(false)
  // 每次加载/刷新/加载更多都递增。core 层对过期请求会返回 []，组件层必须同样丢弃
  // 过期回包，否则切关键词/切源后旧请求的 [] 会清空新结果，或把旧源的分页结果追加进新列表（F-03）。
  const requestSeqRef = useRef(0)
  const isLatest = (seq: number) => !isUnmountedRef.current && seq === requestSeqRef.current

  useImperativeHandle(ref, () => ({
    async loadList(text, source) {
      // const listDetailInfo = searchMusicState.listDetailInfo
      const seq = ++requestSeqRef.current
      searchInfoRef.current = { text, source }
      listRef.current?.setList([], false, source == 'all')
      const cached = searchMusicState.listInfos[source]!
      if (searchMusicState.searchText == text && searchMusicState.source == source && cached.list.length) {
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          listRef.current?.setList(cached.list, false, source == 'all')
          listRef.current?.setStatus(cached.page >= cached.maxPage ? 'end' : 'idle')
        })
        return
      }
      listRef.current?.setStatus('loading')
      const page = 1
      return search(text, page, source, (partial) => {
        if (!isLatest(seq)) return
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          listRef.current?.setList(partial, false, source == 'all')
          listRef.current?.setStatus(partial.length ? 'idle' : 'loading')
        })
      }).then((list) => {
        // const result = setListInfo(listDetail, id, page)
        if (!isLatest(seq)) return
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          listRef.current?.setList(list, false, source == 'all')
          listRef.current?.setStatus(searchMusicState.listInfos[source]!.maxPage <= page ? 'end' : 'idle')
        })
      }).catch(() => {
        if (!isLatest(seq)) return
        listRef.current?.setStatus('error')
      })
    },
  }), [])

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])


  const handleRefresh: OnlineListProps['onRefresh'] = () => {
    const page = 1
    const { text, source } = searchInfoRef.current
    const seq = ++requestSeqRef.current
    listRef.current?.setStatus('refreshing')
    search(text, page, source, undefined, true).then((list) => {
      // const result = setListInfo(listDetail, searchMusicState.listDetailInfo.id, page)
      if (!isLatest(seq)) return
      listRef.current?.setList(list, false, source == 'all')
      listRef.current?.setStatus(searchMusicState.listInfos[source]!.maxPage <= page ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      listRef.current?.setStatus('error')
    })
  }
  const handleLoadMore: OnlineListProps['onLoadMore'] = () => {
    const { text, source } = searchInfoRef.current
    const seq = ++requestSeqRef.current
    listRef.current?.setStatus('loading')
    const info = searchMusicState.listInfos[source]!
    const page = info?.list.length ? info.page + 1 : 1
    search(text, page, source).then((list) => {
      // const result = setListInfo(listDetail, searchMusicState.listDetailInfo.id, page)
      if (!isLatest(seq)) return
      listRef.current?.setList(list, true, source == 'all')
      listRef.current?.setStatus(searchMusicState.listInfos[source]!.maxPage <= page ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      listRef.current?.setStatus('error')
    })
  }

  return <OnlineList
    ref={listRef}
    onRefresh={handleRefresh}
    onLoadMore={handleLoadMore}
  />
})
