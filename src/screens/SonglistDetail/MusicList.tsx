import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import OnlineList, { type OnlineListType, type OnlineListProps } from '@/components/OnlineList'
import { getListDetail, setListDetail, setListDetailInfo } from '@/core/songlist'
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
    const detail = songlistState.listDetailInfo
    // 全局 listDetailInfo 可能属于另一个详情页（若导航栈中同时存在多个详情页），
    // 只有 (source,id) 匹配时才使用其详情信息，否则回退到本页导航参数。
    const detailInfo = detail.id == info.id && detail.source == info.source ? detail.info : null
    headerRef.current?.setInfo({
      // 详情接口返回的最新信息优先于导航参数，否则刷新后头部仍显示进入时的旧名称/封面。
      name: detailInfo?.name ? detailInfo.name : (info.name ?? ''),
      desc: detailInfo?.desc ? detailInfo.desc : (info.desc ?? ''),
      playCount: detailInfo?.play_count ?? info.play_count ?? '',
      imgUrl: detailInfo?.img ?? info.img,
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
      setListDetailInfo(source, id)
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
    const { id, source } = info
    getListDetail(id, source, page, true).then((listDetail) => {
      if (!isLatest(seq)) return
      if (!listDetail || !Array.isArray(listDetail.list)) throw new Error('Invalid songlist detail')
      const result = setListDetail(listDetail, id, page)
      if (!isLatest(seq)) return
      // 刷新成功后同步更新头部（名称/简介/封面/播放量）。
      updateHeader()
      listRef.current?.setList(result.list)
      listRef.current?.setStatus(songlistState.listDetailInfo.maxPage <= page ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
      // 刷新失败保留 store 中的 id/source 与旧列表，错误重试会重新走刷新；
      // 清空 id 会让后续重试/加载更多/播放全部永久失败。
      listRef.current?.setStatus('error')
    })
  }
  const handleLoadMore: OnlineListProps['onLoadMore'] = () => {
    const seq = ++requestSeqRef.current
    listRef.current?.setStatus('loading')
    const { id, source } = info
    const detail = songlistState.listDetailInfo
    const isCurrent = detail.id == id && detail.source == source
    const page = isCurrent && detail.list.length ? detail.page + 1 : 1
    getListDetail(id, source, page).then((listDetail) => {
      if (!isLatest(seq)) return
      if (!listDetail || !Array.isArray(listDetail.list)) throw new Error('Invalid songlist detail')
      const result = setListDetail(listDetail, id, page)
      if (!isLatest(seq)) return
      listRef.current?.setList(result.list, true)
      listRef.current?.setStatus(songlistState.listDetailInfo.maxPage <= page ? 'end' : 'idle')
    }).catch(() => {
      if (!isLatest(seq)) return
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
