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
import { Text } from '@/components/ui/text'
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
      <View className="mb-2 flex-row items-center justify-between">
        <Text className="text-[9px] tracking-[2px] text-muted-foreground">FIND YOUR SOUND</Text>
        <View style={styles.selector}>
          <SourceSelector ref={sourceSelectorRef} onSourceChange={onSourceChange} center />
        </View>
      </View>
      <View style={{ ...styles.inputFrame, borderColor: theme['c-border-background'], backgroundColor: theme['c-primary-background'] }}>
        <Icon name="search-2" size={19} color={theme['c-font-label']} />
        <SearchInput ref={searchInputRef} onChangeText={onTipSearch} onSubmit={onSearch} onBlur={onHideTipList} onTouchStart={onShowTipList} />
      </View>
    </View>
  )
})

const styles = createStyle({
  searchBar: {
    minHeight: 92,
    zIndex: 2,
    paddingHorizontal: 20,
    paddingBottom: 10,
  },
  selector: { height: 36, justifyContent: 'center' },
  inputFrame: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 54,
    borderWidth: 1,
    borderRadius: 0,
    paddingHorizontal: 8,
  },
})
