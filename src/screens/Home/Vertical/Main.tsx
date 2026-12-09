import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { View } from 'react-native'
import PagerView, { type PageScrollStateChangedNativeEvent, type PagerViewOnPageSelectedEvent } from 'react-native-pager-view'
import Search from '../Views/Search'
import SongList from '../Views/SongList'
import Mylist from '../Views/Mylist'
import Leaderboard from '../Views/Leaderboard'
import Download from '../Views/Download'
import Setting from '../Views/Setting'
import commonState from '@/store/common/state'
import { useNavActiveId } from '@/store/common/hook'
import { useSettingValue } from '@/store/setting/hook'
import { setNavActiveId } from '@/core/common'

const pages = [
  { id: 'nav_search', Component: Search },
  { id: 'nav_songlist', Component: SongList },
  { id: 'nav_top', Component: Leaderboard },
  { id: 'nav_love', Component: Mylist },
  { id: 'download', Component: Download },
  { id: 'nav_setting', Component: Setting },
] as const

export default () => {
  const id = useNavActiveId()
  const scrollEnabled = useSettingValue('common.homePageScroll')
  const pager = useRef<ComponentRef<typeof PagerView>>(null)
  const activeIndex = useRef(pages.findIndex(page => page.id === commonState.navActiveId))
  const [visited, setVisited] = useState<Set<string>>(() => new Set([commonState.navActiveId]))

  useEffect(() => {
    setVisited(current => current.has(id) ? current : new Set([...current, id]))
    const index = pages.findIndex(page => page.id === id)
    if (index !== activeIndex.current) {
      activeIndex.current = index
      pager.current?.setPage(index)
    }
  }, [id])

  useEffect(() => () => { global.lx.homePagerIdle = true }, [])

  const onPageSelected = ({ nativeEvent }: PagerViewOnPageSelectedEvent) => {
    activeIndex.current = nativeEvent.position
    const page = pages[nativeEvent.position]
    if (page.id !== commonState.navActiveId) setNavActiveId(page.id)
  }
  const onPageScrollStateChanged = ({ nativeEvent }: PageScrollStateChangedNativeEvent) => {
    global.lx.homePagerIdle = nativeEvent.pageScrollState === 'idle'
  }

  return (
    <PagerView ref={pager} style={{ flex: 1 }} initialPage={activeIndex.current} offscreenPageLimit={1} scrollEnabled={scrollEnabled} onPageSelected={onPageSelected} onPageScrollStateChanged={onPageScrollStateChanged}>
      {pages.map(({ id: pageId, Component }) => (
        <View key={pageId} collapsable={false} style={{ flex: 1 }} accessibilityElementsHidden={id !== pageId} importantForAccessibility={id === pageId ? 'auto' : 'no-hide-descendants'}>
          {visited.has(pageId) ? <Component /> : null}
        </View>
      ))}
    </PagerView>
  )
}
