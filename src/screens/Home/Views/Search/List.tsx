import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import type { InitState as SearchState } from '@/store/search/state'
import type { Source as MusicSource } from '@/store/search/music/state'
import type { Source as SongListSource } from '@/store/search/songlist/state'
import MusicList, { type MusicListType } from './MusicList'
import BlankView, { type BlankViewType } from './BlankView'
import SonglistList from './SonglistList'
import UpList, { type UpListType } from './UpList'
import { type UpItem } from '@/store/search/up/state'

interface ListProps {
  onSearch: (keyword: string) => void
  onOpenUp: (up: UpItem) => void
}
export interface ListType {
  loadList: (text: string, source: MusicSource | SongListSource, type: SearchState['searchType']) => void
}

export default forwardRef<ListType, ListProps>(({ onSearch, onOpenUp }, ref) => {
  const [listType, setListType] = useState<SearchState['searchType']>('music')
  const [showBlankView, setShowListView] = useState(true)
  const musicListRef = useRef<MusicListType>(null)
  const songlistListRef = useRef<MusicListType>(null)
  const upListRef = useRef<UpListType>(null)
  const blankViewRef = useRef<BlankViewType>(null)

  useImperativeHandle(ref, () => ({
    loadList(text, source, type) {
      if (text) {
        setShowListView(false)
        setListType(type)
        requestAnimationFrame(() => {
          if (type === 'up') upListRef.current?.loadList(text, source)
          else if (type === 'songlist') songlistListRef.current?.loadList(text, source)
          else musicListRef.current?.loadList(text, source)
        })
      } else {
        setShowListView(true)
        requestAnimationFrame(() => {
          blankViewRef.current?.show(source)
        })
      }
    },
  }), [])

  return (
    showBlankView
      ? <BlankView ref={blankViewRef} onSearch={onSearch} />
      : listType === 'up'
        ? <UpList ref={upListRef} onOpenUp={onOpenUp} />
        : listType == 'songlist'
          ? <SonglistList ref={songlistListRef} />
          : <MusicList ref={musicListRef} />
  )
})
