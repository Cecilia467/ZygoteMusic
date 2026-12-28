import { useRef, forwardRef, useImperativeHandle } from 'react'
import { View } from 'react-native'
import SourceSelector, {
  type SourceSelectorType as _SourceSelectorType,
  type SourceSelectorProps as _SourceSelectorProps,
} from '@/components/SourceSelector'
import SearchInput, { type SearchInputType, type SearchInputProps } from './SearchInput'
import { useTheme } from '@/store/theme/hook'
import { Icon } from '@/components/ui/icon'
import { type Source as MusicSource } from '@/store/search/music/state'
import { type Source as SonglistSource } from '@/store/search/songlist/state'
import { type SearchType } from '@/store/search/state'
import DiscoveryHeader from '../../DiscoveryHeader'
import SearchTypeSelector from '../SearchTypeSelector'

type Sources = Readonly<Array<MusicSource | SonglistSource>>
type SourceSelectorProps = _SourceSelectorProps<Sources>
type SourceSelectorType = _SourceSelectorType<Sources>

export interface HeaderBarProps {
  searchType: SearchType | null
  source: LX.OnlineSource
  onTypeChange: (type: SearchType) => void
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

export default forwardRef<HeaderBarType, HeaderBarProps>(({ searchType, source, onTypeChange, onSourceChange, onTipSearch, onSearch, onHideTipList, onShowTipList }, ref) => {
  const sourceSelectorRef = useRef<SourceSelectorType>(null)
  const searchInputRef = useRef<SearchInputType>(null)
  const theme = useTheme()

  useImperativeHandle(ref, () => ({
    setSourceList(list, source) { sourceSelectorRef.current?.setSourceList(list, source) },
    setText(text) { searchInputRef.current?.setText(text) },
    blur() { searchInputRef.current?.blur() },
  }), [])

  return (
    <View className="z-10">
      <DiscoveryHeader>
        <SourceSelector ref={sourceSelectorRef} onSourceChange={onSourceChange} />
        <SearchTypeSelector type={searchType} source={source} onTypeChange={onTypeChange} />
      </DiscoveryHeader>
      <View
        className="mx-3 my-1.5 flex-row items-center px-2"
        style={{
          minHeight: theme['s-search'],
          backgroundColor: theme['c-search'],
          borderColor: theme['c-search-border'],
          borderWidth: theme['b-search-border'],
          borderRadius: theme['r-search'],
        }}
      >
        <Icon name="search-2" size={19} color={theme['c-icon']} />
        <SearchInput ref={searchInputRef} onChangeText={onTipSearch} onSubmit={onSearch} onBlur={onHideTipList} onTouchStart={onShowTipList} />
      </View>
    </View>
  )
})
