import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import OnlineList, { type OnlineListType, type OnlineListProps } from '@/components/OnlineList'
import { cancelPendingSearch, search } from '@/core/search/music'
import searchMusicState, { type Source } from '@/store/search/music/state'

export interface MusicListType {
  loadList: (text: string, source: Source) => void
}

export default forwardRef<MusicListType, {}>((props, ref) => {
  const listRef = useRef<OnlineListType>(null)
  const searchInfoRef = useRef<{ text: string, source: Source }>({ text: '', source: 'kw' })
  const isUnmountedRef = useRef(false)
  // 每次加载/刷新/加载更多都递增。core 层对过期请求会返回 []，组件层必须同样丢弃
  // 过期回包，否则切关键词/切源后旧请求的 [] 会清空新结果，或把旧源的分页结果追加进新列表。
  const requestSeqRef = useRef(0)
  const isLatest = (seq: number) => !isUnmountedRef.current && seq === requestSeqRef.current

  useImperativeHandle(ref, () => ({
    async loadList(text, source) {
      const seq = ++requestSeqRef.current
      searchInfoRef.current = { text, source }
      listRef.current?.setList([])
      const cached = searchMusicState.listInfos[source]!
      if (searchMusicState.searchText == text && searchMusicState.source == source && cached.list.length) {
        // 命中 UI 缓存时不会调用 core.search，必须显式作废在途请求：否则旧关键词
        // 的迟到回包仍会被 core 当作最新结果写入 store，而界面展示的是缓存结果，
        // 之后加载更多会把两个关键词的列表拼在一起。
        cancelPendingSearch?.()
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          listRef.current?.setList(cached.list)
          listRef.current?.setStatus(cached.page >= cached.maxPage ? 'end' : 'idle')
        })
        return
      }
      listRef.current?.setStatus('loading')
      const page = 1
      return search(text, page, source).then((list) => {
        if (!isLatest(seq)) return
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          listRef.current?.setList(list)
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
    search(text, page, source, true).then((list) => {
      if (!isLatest(seq)) return
      listRef.current?.setList(list)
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
      if (!isLatest(seq)) return
      // store 被清空（例如刷新失败）后重试时 page 会回落到 1，此时必须替换而不是追加，
      // 否则第 1 页会重复出现在旧列表后面。
      listRef.current?.setList(list, info?.list.length > 0)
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
