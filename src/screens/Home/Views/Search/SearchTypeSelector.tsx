import { useEffect, useMemo, useState } from 'react'
import { ScrollView } from 'react-native'
import { Button } from '@/components/ui/button'
import Text from '@/components/common/Text'
import { createStyle } from '@/utils/tools'
import { type SearchType } from '@/store/search/state'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { getSearchSetting } from '@/utils/data'

const SEARCH_TYPE_LIST = ['music', 'songlist'] as const

export default () => {
  const t = useI18n()
  const theme = useTheme()
  const [type, setType] = useState<SearchType>('music')

  useEffect(() => {
    void getSearchSetting().then(info => {
      setType(info.type)
    })
  }, [])

  const list = useMemo(() => {
    return SEARCH_TYPE_LIST.map(type => ({ label: t(`search_type_${type}`), id: type }))
  }, [t])

  const handleTypeChange = (type: SearchType) => {
    setType(type)
    global.app_event.searchTypeChanged(type)
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.tabs} keyboardShouldPersistTaps="always" horizontal showsHorizontalScrollIndicator={false}>
      {list.map(({ id, label }) => {
        const selected = type == id
        return (
          <Button
            key={id}
            variant="ghost"
            role="tab"
            accessibilityState={{ selected }}
            className="h-10 rounded-none border-b-2 px-3 py-0 shadow-none"
            style={{ borderBottomColor: selected ? theme['c-font'] : 'transparent' }}
            onPress={() => { handleTypeChange(id) }}
          >
            <Text style={selected ? styles.selected : undefined} size={14} color={theme['c-font']}>{label}</Text>
          </Button>
        )
      })}
    </ScrollView>
  )
}

const styles = createStyle({
  container: { flexGrow: 0, flexShrink: 0, height: 40 },
  tabs: { alignItems: 'stretch' },
  selected: { fontWeight: '600' },
})
