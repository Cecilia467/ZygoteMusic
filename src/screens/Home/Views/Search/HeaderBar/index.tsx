import { useRef, forwardRef, useImperativeHandle } from 'react'
import { View } from 'react-native'
import SourceSelector, {
  type SourceSelectorType as _SourceSelectorType,
  type SourceSelectorProps as _SourceSelectorProps,
} from '@/components/SourceSelector'
import SearchInput, { type SearchInputType, type SearchInputProps } from './SearchInput'
import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { Icon } from '@/components/common/Icon'
import SearchTypeSelector from '../SearchTypeSelector'
import { type Source as MusicSource } from '@/store/search/music/state'
import { type Source as SonglistSource } from '@/store/search/songlist/state'

type Sources = Readonly<Array<MusicSource | SonglistSource>>
type SourceSelectorProps = _SourceSelectorProps<Sources>
type SourceSelectorType = _SourceSelectorType<Sources>

export interface HeaderBarProps {
  onSourceChange: SourceSelectorProps['onSourceChange']
  onTipSearch: SearchInputProps['onChangeText']
  onSearch: SearchInputProps['onSubmit']
  onHideTipList: SearchInputProps['onBlur']
  onShowTipList: SearchInputProps['onTouchStart']
}
export interface HeaderBarType {
  setSourceList: SourceSelectorType['setSourceList']
  setText: SearchInputType['setText']
  blur: SearchInputType['blur']
}

export default forwardRef<HeaderBarType, HeaderBarProps>(({ onSourceChange, onTipSearch, onSearch, onHideTipList, onShowTipList }, ref) => {
  const sourceSelectorRef = useRef<SourceSelectorType>(null)
  const searchInputRef = useRef<SearchInputType>(null)
  const theme = useTheme()

  useImperativeHandle(ref, () => ({
    setSourceList(list, source) { sourceSelectorRef.current?.setSourceList(list, source) },
    setText(text) { searchInputRef.current?.setText(text) },
    blur() { searchInputRef.current?.blur() },
  }), [])

  return (
    <View style={styles.searchBar}>
      <View style={styles.inputRow}>
        <View style={{ ...styles.inputFrame, borderColor: theme['c-border-background'], backgroundColor: theme['c-primary-background'] }}>
          <Icon name="search-2" size={18} color={theme['c-font-label']} />
          <SearchInput ref={searchInputRef} onChangeText={onTipSearch} onSubmit={onSearch} onBlur={onHideTipList} onTouchStart={onShowTipList} />
        </View>
        <View style={styles.selector}>
          <SourceSelector ref={sourceSelectorRef} onSourceChange={onSourceChange} fontSize={14} center />
        </View>
      </View>
      <SearchTypeSelector />
    </View>
  )
})

const styles = createStyle({
  searchBar: {
    zIndex: 2,
    paddingHorizontal: 24,
    paddingBottom: 8,
    gap: 4,
  },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  selector: { height: 44, flexShrink: 0, justifyContent: 'center' },
  inputFrame: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderWidth: 1,
    borderRadius: 0,
    paddingHorizontal: 8,
  },
})
