import { forwardRef, useImperativeHandle, useRef } from 'react'
import SourceSelector, {
  type SourceSelectorType as CommonSourceSelectorType,
  type SourceSelectorProps as CommonSourceSelectorProps,
} from '@/components/SourceSelector'
import songlistState, { type Source, type InitState } from '@/store/songlist/state'

type Sources = Readonly<InitState['sources']>

export type SourceSelectorProps = CommonSourceSelectorProps<Sources>

export interface SourceSelectorType {
  setSource: (source: Source) => void
}

export default forwardRef<SourceSelectorType, SourceSelectorProps>(({ onSourceChange }, ref) => {
  const sourceSelectorRef = useRef<CommonSourceSelectorType<Sources>>(null)

  useImperativeHandle(ref, () => ({
    setSource(source) {
      sourceSelectorRef.current?.setSourceList(songlistState.sources, source)
    },
  }), [])

  return <SourceSelector ref={sourceSelectorRef} onSourceChange={onSourceChange} maxWidth="42%" />
})
