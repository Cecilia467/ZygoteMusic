import { useEffect, useRef } from 'react'
import { filterList, getHotComment } from './utils'
import music from '@/utils/musicSdk'
import List, { type ListType } from './components/List'
const limit = 15

export default ({ musicInfo, onUpdateTotal }: {
  musicInfo: LX.Music.MusicInfoOnline
  onUpdateTotal: (total: number) => void
}) => {
  // const [isLoading, setIsLoading] = useState(false)
  const listRef = useRef<ListType>(null)
  const listInfo = useRef({ page: 1, total: 0, maxPage: 1, isEnd: false, isLoading: false, isLoadError: false })
  // 每次切歌/刷新/加载更多都会递增；只有最新一次请求的回包与定时器才能更新列表/总数/分页，
  // 避免上一首歌的慢请求回包覆盖新歌曲的评论（F-13）。
  const requestIdRef = useRef(0)
  const isUnmountedRef = useRef(false)
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([])
  const isLatest = (requestId: number) => !isUnmountedRef.current && requestId === requestIdRef.current
  const clearTimers = () => {
    for (const timer of timersRef.current) clearTimeout(timer)
    timersRef.current = []
  }
  const schedule = (callback: () => void, delay: number) => {
    const timer = setTimeout(() => {
      timersRef.current = timersRef.current.filter(item => item !== timer)
      callback()
    }, delay)
    timersRef.current.push(timer)
  }

  const handleGetComment = async(musicInfo: LX.Music.MusicInfoOnline, page: number, requestId: number) => {
    // setIsLoading(true)
    listInfo.current.isLoading = true
    return getHotComment(musicInfo, page, limit).then(commentInfo => {
      if (!isLatest(requestId)) return commentInfo
      listInfo.current.page = page
      listInfo.current.isLoading = false
      // setIsLoading(false)
      if (listInfo.current.isLoadError) {
        listInfo.current.isLoadError = false
      }
      return commentInfo
    }).catch(async err => {
      console.log(err)
      if (isLatest(requestId)) {
        listInfo.current.isLoading = false
        // “取消请求”不是加载失败：也要复位 isLoading，否则 updateStatus 会一直停在 loading。
        if (err.message != '取消请求') listInfo.current.isLoadError = true
      }
      throw err
    })
  }
  const updateStatus = () => {
    if (listInfo.current.isLoadError) {
      listRef.current?.setStatus('error')
    } else if (listInfo.current.isEnd) {
      listRef.current?.setStatus('end')
    } else if (!listInfo.current.isLoading) {
      listRef.current?.setStatus('idle')
    }
  }
  const handleListLoadMore = () => {
    if (listInfo.current.isLoading || listInfo.current.isEnd) return
    const list = listRef.current?.getList() ?? []
    const page = list.length ? listInfo.current.page + 1 : 1
    const requestId = ++requestIdRef.current
    listRef.current?.setStatus('loading')
    void handleGetComment(musicInfo, page, requestId).then(({ comments }) => {
      if (!isLatest(requestId)) return
      let isEnd = page >= listInfo.current.maxPage
      if (listInfo.current.isEnd != isEnd) listInfo.current.isEnd = isEnd
      listRef.current?.setList(filterList([...listRef.current.getList(), ...comments]))
    }).catch(() => {}).finally(() => {
      if (isLatest(requestId)) updateStatus()
    })
  }

  const handleListRefresh = () => {
    const requestId = ++requestIdRef.current
    listRef.current?.setStatus('refreshing')
    void handleGetComment(musicInfo, 1, requestId).then(({ comments, maxPage, total }) => {
      if (!isLatest(requestId)) return
      listInfo.current.total = total
      listInfo.current.maxPage = maxPage
      onUpdateTotal(total)
      let isEnd = maxPage === 1
      if (listInfo.current.isEnd != isEnd) listInfo.current.isEnd = isEnd
      listRef.current?.setList(filterList(comments))
    }).catch(() => {}).finally(() => {
      if (isLatest(requestId)) updateStatus()
    })
  }

  const handleShowComment = (musicInfo: LX.Music.MusicInfoOnline) => {
    // 先让旧歌曲的请求与定时器全部失效，再重置状态并发起新请求
    clearTimers()
    const requestId = ++requestIdRef.current
    // 切歌/刷新后先清空旧歌曲的评论计数，避免新歌无评论接口或请求失败时 tab 仍显示上一首的数量。
    onUpdateTotal(0)
    if (!musicInfo.id || !music[musicInfo.source]?.comment) {
      // 当前歌曲没有评论接口时也要清空上一首歌的评论，避免内容与歌曲不匹配
      listInfo.current.isLoading = false
      listInfo.current.isLoadError = false
      listInfo.current.isEnd = true
      listRef.current?.setList([])
      listRef.current?.setStatus('end')
      return
    }
    listInfo.current.page = 1
    listInfo.current.total = 0
    listInfo.current.maxPage = 1
    listInfo.current.isEnd = false
    listInfo.current.isLoading = false
    listInfo.current.isLoadError = false
    listRef.current?.setList([])
    listRef.current?.setStatus('loading')
    void handleGetComment(musicInfo, 1, requestId).then(({ comments, maxPage, total }) => {
      if (!isLatest(requestId)) return
      listInfo.current.total = total
      listInfo.current.maxPage = maxPage
      onUpdateTotal(total)
      let isEnd = maxPage === 1
      if (listInfo.current.isEnd != isEnd) listInfo.current.isEnd = isEnd
      schedule(() => {
        if (!isLatest(requestId)) return
        listRef.current?.setList(filterList(comments))
        schedule(() => {
          if (isLatest(requestId)) updateStatus()
        }, 300)
      }, 300)
    }).catch(() => {
      if (isLatest(requestId)) updateStatus()
    })
  }

  useEffect(() => {
    isUnmountedRef.current = false
    handleShowComment(musicInfo)
    return () => {
      // 切歌/卸载：让旧歌曲的请求回包与 300ms 定时器全部失效
      isUnmountedRef.current = true
      clearTimers()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [musicInfo.id])


  return (
    <List
      ref={listRef}
      onLoadMore={handleListLoadMore}
      onRefresh={handleListRefresh}
    />
  )
}
