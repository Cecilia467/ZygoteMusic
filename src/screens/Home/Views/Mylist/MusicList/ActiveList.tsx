import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { useActiveListId, useListFetching, useMyList } from '@/store/list/hook'
import listState from '@/store/list/state'
import { getListPrevSelectId } from '@/utils/data'
import { setActiveList } from '@/core/list'
import { LIST_IDS } from '@/config/constant'
import Loading from '@/components/common/Loading'
import { HeaderIconButton, SecondaryHeader } from '@/components/common/SecondaryHeader'
import { useSettingValue } from '@/store/setting/hook'

export interface ActiveListProps {
  onShowSearchBar: () => void
  onScrollToTop: () => void
}
export interface ActiveListType {
  setVisibleBar: (visible: boolean) => void
}

export default forwardRef<ActiveListType, ActiveListProps>(({ onShowSearchBar, onScrollToTop }, ref) => {
  const currentListId = useActiveListId()
  const fetching = useListFetching(currentListId)
  const langId = useSettingValue('common.langId')
  const allList = useMyList()
  const currentListName = useMemo(() => {
    switch (currentListId) {
      case LIST_IDS.TEMP:
        return global.i18n.t('list_name_temp')
      case LIST_IDS.DEFAULT:
        return global.i18n.t('list_name_default')
      case LIST_IDS.LOVE:
        return global.i18n.t('list_name_love')
      default:
        return allList.find(l => l.id === currentListId)?.name ?? ''
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentListId, langId, allList])
  const [visibleBar, setVisibleBar] = useState(true)

  useImperativeHandle(ref, () => ({
    setVisibleBar(visible) {
      setVisibleBar(visible)
    },
  }))

  const showList = () => {
    global.app_event.changeLoveListVisible(true)
  }

  useEffect(() => {
    void getListPrevSelectId().then((id) => {
      // 初始读取是异步的；用户已经手动切过列表时不能再把 activeListId 切回上次保存的列表。
      if (listState.activeListId) return
      setActiveList(id)
    })
  }, [])

  return (
    <SecondaryHeader pointerEvents={visibleBar ? 'auto' : 'none'} style={{ opacity: visibleBar ? 1 : 0 }}>
      <Button variant="ghost" size={null} className="h-11 min-w-0 flex-1 justify-start px-2" onPress={showList} onLongPress={onScrollToTop}>
        <Icon name="chevron-right" rawSize={16} />
        {fetching ? <Loading /> : null}
        <Text size={14} className="flex-1 font-semibold" numberOfLines={1}>{currentListName}</Text>
      </Button>
      <HeaderIconButton icon="search-2" label={global.i18n.t('nav_search')} onPress={onShowSearchBar} />
    </SecondaryHeader>
  )
})
