import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import OnlineList, { type OnlineListType, type OnlineListProps } from '@/components/OnlineList'
import { clearListDetail, getListDetail, setListDetail, setListDetailInfo } from '@/core/songlist'
import songlistState from '@/store/songlist/state'
import Header, { type HeaderType } from './Header'
import { useListInfo } from './state'

export interface MusicListProps {
  componentId: string
}

export interface MusicListType {
  loadList: (source: LX.OnlineSource, listId: string) => void
}

export default forwardRef<MusicListType, MusicListProps>(({ componentId }, ref) => {
  const listRef = useRef<OnlineListType>(null)
  const headerRef = useRef<HeaderType>(null)
  const isUnmountedRef = useRef(false)
  const requestSeqRef = useRef(0)
  const info = useListInfo()
  const isLatest = (seq: number) => !isUnmountedRef.current && seq === requestSeqRef.current

  const updateHeader = () => {
    const detailInfo = songlistState.listDetailInfo.info
    headerRef.current?.setInfo({
      name: (info.name || detailInfo.name) ?? '',
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
      desc: detailInfo.desc || info.desc || '',
      playCount: (info.play_count ?? detailInfo.play_count) ?? '',
      imgUrl: info.img ?? detailInfo.img,
    })
  }

  useImperativeHandle(ref, () => ({
    async loadList(source, id) {
      const seq = ++requestSeqRef.current
      const listDetailInfo = songlistState.listDetailInfo
      listRef.current?.setList([])
      // Check the cache BEFORE clearing it; the previous implementation cleared
      // first and then checked the same (now empty) object, so this branch was
      // dead and every open refetched/cleared shared detail state.
      if (listDetailInfo.id == id && listDetailInfo.source == source && listDetailInfo.list.length) {
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          listRef.current?.setList(listDetailInfo.list)
          listRef.current?.setStatus(listDetailInfo.maxPage <= 1 ? 'end' : 'idle')
          updateHeader()
        })
        return
      }
      listRef.current?.setStatus('loading')
      const page = 1
      setListDetailInfo(info.source, info.id)
      updateHeader()
      return getListDetail(id, source, page).then((listDetail) => {
        if (!isLatest(seq)) return
        if (!listDetail || !Array.isArray(listDetail.list)) throw new Error('Invalid songlist detail')
        requestAnimationFrame(() => {
          if (!isLatest(seq)) return
          const result = setListDetail(listDetail, id, page)
          updateHeader()
          listRef.current?.setList(result.list)
          listRef.current?.setStatus(songlistState.listDetailInfo.maxPage <= page ? 'end' : 'idle')
        })
      }).catch(() => {
        if (!isLatest(seq)) return
        if (songlistState.listDetailInfo.list.length && page == 1) clearListDetail()
        listRef.current?.setStatus('error')
      })
    },
  }))

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])


  const handleRefresh: OnlineListProps['onRefresh'] = () => {
    const page = 1
    const seq = ++requestSeqRef.current
    listRef.current?.setStatus('refreshing')
    getListDetail(songlistState.listDetailInfo.id, songlistState.listDetailInfo.source, page, true).then((listDetail) => {
      if (!isLatest(seq)) return
      if (!listDetail || !Array.isArray(listDetail.list)) throw new Error('Invalid songlist detail')
      const result = setListDetail(listDetail, songlistState.listDetailInfo.id, page)
      if (!isLatest(seq)) return
      listRef.current?.setList(result.list)
      listRef.current?.setStatus(songlistState.listDetailInfo.maxPage <= page ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      if (songlistState.listDetailInfo.list.length && page == 1) clearListDetail()
      listRef.current?.setStatus('error')
    })
  }
  const handleLoadMore: OnlineListProps['onLoadMore'] = () => {
    const seq = ++requestSeqRef.current
    listRef.current?.setStatus('loading')
    const page = songlistState.listDetailInfo.list.length ? songlistState.listDetailInfo.page + 1 : 1
    getListDetail(songlistState.listDetailInfo.id, songlistState.listDetailInfo.source, page).then((listDetail) => {
      if (!isLatest(seq)) return
      if (!listDetail || !Array.isArray(listDetail.list)) throw new Error('Invalid songlist detail')
      const result = setListDetail(listDetail, songlistState.listDetailInfo.id, page)
      if (!isLatest(seq)) return
      listRef.current?.setList(result.list, true)
      listRef.current?.setStatus(songlistState.listDetailInfo.maxPage <= page ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      if (songlistState.listDetailInfo.list.length && page == 1) clearListDetail()
      listRef.current?.setStatus('error')
    })
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const header = useMemo(() => <Header ref={headerRef} componentId={componentId} />, [])

  return <OnlineList
    ref={listRef}
    resetTrialListOnPlay
    onRefresh={handleRefresh}
    onLoadMore={handleLoadMore}
    ListHeaderComponent={header}
    // Empty/loading/error states are owned by the list footer. Passing an
    // unconditional ListEmptyComponent showed "no item" alongside loading and
    // error states (and duplicated it when the list actually ended empty).
    // progressViewOffset={}
   />
})
