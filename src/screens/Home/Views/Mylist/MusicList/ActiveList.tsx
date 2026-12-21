import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Row } from '@/components/ui/row'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { useActiveListId, useListFetching } from '@/store/list/hook'
import listState from '@/store/list/state'
import { createStyle } from '@/utils/tools'
import { getListPrevSelectId } from '@/utils/data'
import { setActiveList } from '@/core/list'
import { LIST_IDS } from '@/config/constant'
import Loading from '@/components/common/Loading'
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
  const currentListName = useMemo(() => {
    switch (currentListId) {
      case LIST_IDS.TEMP:
        return global.i18n.t('list_name_temp')
      case LIST_IDS.DEFAULT:
        return global.i18n.t('list_name_default')
      case LIST_IDS.LOVE:
        return global.i18n.t('list_name_love')
      default:
        return listState.allList.find(l => l.id === currentListId)?.name ?? ''
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentListId, langId])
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
      setActiveList(id)
    })
  }, [])

  return (
    <Row className="flex-row items-center" pointerEvents={visibleBar ? 'auto' : 'none'} style={{ ...styles.currentList, opacity: visibleBar ? 1 : 0 }}>
      <Button variant="ghost" size={null} className="h-full min-w-0 flex-1 px-2" onPress={showList} onLongPress={onScrollToTop}>
        <Icon name="chevron-right" size={12} />
        {fetching ? <Loading /> : null}
        <Text size={14} className="flex-1 font-semibold" numberOfLines={1}>{currentListName}</Text>
      </Button>
      <Button variant="ghost" size="icon" className="h-full w-11" accessibilityLabel={global.i18n.t('nav_search')} onPress={onShowSearchBar}>
        <Icon name="search-2" />
      </Button>
    </Row>
  )
})


const styles = createStyle({
  currentList: {
    paddingRight: 2,
    height: 36,
  },
})
