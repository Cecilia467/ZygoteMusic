import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'

import { cancelPendingSearch, search } from '@/core/search/songlist'
import Songlist, { type SonglistProps, type SonglistType } from '@/screens/Home/Views/SongList/components/Songlist'
import searchSonglistState, { type Source } from '@/store/search/songlist/state'

export interface MusicListType {
  loadList: (text: string, source: Source) => void
}

export default forwardRef<MusicListType, {}>((props, ref) => {
  const listRef = useRef<SonglistType>(null)
  const searchInfoRef = useRef<{ text: string, source: Source }>({ text: '', source: 'kw' })
  const isUnmountedRef = useRef(false)
  // 同 MusicList：只有最新一次加载/刷新/加载更多的回包才能更新列表。
  const requestSeqRef = useRef(0)
  const isLatest = (seq: number) => !isUnmountedRef.current && seq === requestSeqRef.current
  const isEnd = (source: Source, page: number) => {
    const maxPage = searchSonglistState.maxPages[source]
    return typeof maxPage == 'number' && maxPage > 0 && page >= maxPage
  }

  useImperativeHandle(ref, () => ({
    async loadList(text, source) {
      const seq = ++requestSeqRef.current
      searchInfoRef.current = { text, source }
      listRef.current?.setList([])
      const cached = searchSonglistState.listInfos[source]!
      if (searchSonglistState.searchText == text && searchSonglistState.source == source && cached.list.length) {
        // 同 MusicList：缓存命中不会走 core.search，需作废在途请求，避免迟到回包
        // 覆盖 store 后与新关键词的加载更多混在一起。
        cancelPendingSearch?.()
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          listRef.current?.setList(cached.list)
          listRef.current?.setStatus(isEnd(source, cached.page) ? 'end' : 'idle')
        })
      } else {
        listRef.current?.setStatus('loading')
        const page = 1
        return search(text, page, source).then((list) => {
          if (!isLatest(seq)) return
          requestAnimationFrame(() => {
            if (!isLatest(seq)) return
            listRef.current?.setList(list)
            listRef.current?.setStatus(isEnd(source, page) ? 'end' : 'idle')
          })
        }).catch(() => {
          if (!isLatest(seq)) return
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
    const { text, source } = searchInfoRef.current
    const seq = ++requestSeqRef.current
    listRef.current?.setStatus('refreshing')
    search(text, page, source, true).then((list) => {
      if (!isLatest(seq)) return
      listRef.current?.setList(list)
      listRef.current?.setStatus(isEnd(source, page) ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      listRef.current?.setStatus('error')
    })
  }
  const handleLoadMore: SonglistProps['onLoadMore'] = () => {
    const { text, source } = searchInfoRef.current
    const seq = ++requestSeqRef.current
    listRef.current?.setStatus('loading')
    const info = searchSonglistState.listInfos[source]!
    const page = info.list.length ? info.page + 1 : 1
    search(text, page, source).then((list) => {
      if (!isLatest(seq)) return
      listRef.current?.setList(list)
      listRef.current?.setStatus(isEnd(source, page) ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      listRef.current?.setStatus('error')
    })
  }

  return <Songlist
    ref={listRef}
    onRefresh={handleRefresh}
    onLoadMore={handleLoadMore}
  />
})
