import { useRef, forwardRef, useImperativeHandle } from 'react'
import { View } from 'react-native'
import SourceSelector, {
  type SourceSelectorType as _SourceSelectorType,
  type SourceSelectorProps as _SourceSelectorProps,
} from '@/components/SourceSelector'
import SearchInput, { type SearchInputType, type SearchInputProps } from './SearchInput'
import { useTheme } from '@/store/theme/hook'
import { Icon } from '@/components/common/Icon'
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

export default forwardRef<HeaderBarType, HeaderBarProps>(({ searchType, onTypeChange, onSourceChange, onTipSearch, onSearch, onHideTipList, onShowTipList }, ref) => {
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
        <SearchTypeSelector type={searchType} onTypeChange={onTypeChange} />
      </DiscoveryHeader>
      <View className="mx-4 mb-2 mt-2 min-h-[54px] flex-row items-center border border-border bg-background px-2">
        <Icon name="search-2" size={19} color={theme['c-font-label']} />
        <SearchInput ref={searchInputRef} onChangeText={onTipSearch} onSubmit={onSearch} onBlur={onHideTipList} onTouchStart={onShowTipList} />
      </View>
    </View>
  )
})
