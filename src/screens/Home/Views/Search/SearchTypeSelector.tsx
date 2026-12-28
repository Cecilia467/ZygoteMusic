import { useMemo } from 'react'
import DorpDownMenu from '@/components/common/DorpDownMenu'
import DropdownLabel from '@/components/common/DropdownLabel'
import { type SearchType } from '@/store/search/state'
import { useI18n } from '@/lang'

const SEARCH_TYPES = ['music', 'songlist'] as const
const BILI_SEARCH_TYPES = ['music', 'up'] as const

export default function SearchTypeSelector({ type, source, onTypeChange }: {
  type: SearchType | null
  source: LX.OnlineSource
  onTypeChange: (type: SearchType) => void
}) {
  const t = useI18n()
  const menus = useMemo(() => {
    const types = source === 'bili' ? BILI_SEARCH_TYPES : SEARCH_TYPES
    return types.map(action => ({ label: t(`search_type_${action}`), action }))
  }, [t, source])
  const types: readonly SearchType[] = source === 'bili' ? BILI_SEARCH_TYPES : SEARCH_TYPES
  const activeType: SearchType = type && types.includes(type) ? type : 'music'

  return (
    <DorpDownMenu menus={type ? menus : []} activeId={activeType} onPress={({ action }) => { onTypeChange(action) }}>
      <DropdownLabel label={t(`search_type_${activeType}`)} />
    </DorpDownMenu>
  )
}
