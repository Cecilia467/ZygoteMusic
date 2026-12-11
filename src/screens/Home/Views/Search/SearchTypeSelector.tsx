import { useMemo } from 'react'
import DorpDownMenu from '@/components/common/DorpDownMenu'
import DropdownLabel from '@/components/common/DropdownLabel'
import { type SearchType } from '@/store/search/state'
import { useI18n } from '@/lang'

const SEARCH_TYPES = ['music', 'songlist'] as const

export default function SearchTypeSelector({ type, onTypeChange }: { type: SearchType | null, onTypeChange: (type: SearchType) => void }) {
  const t = useI18n()
  const menus = useMemo(() => {
    return SEARCH_TYPES.map(action => ({ label: t(`search_type_${action}`), action }))
  }, [t])

  return (
    <DorpDownMenu menus={type ? menus : []} activeId={type} onPress={({ action }) => { onTypeChange(action) }}>
      <DropdownLabel label={t(`search_type_${type ?? 'music'}`)} />
    </DorpDownMenu>
  )
}
