import { forwardRef, useImperativeHandle, useRef } from 'react'
import SourceSelector, {
  type SourceSelectorType as CommonSourceSelectorType,
  type SourceSelectorProps as CommonSourceSelectorProps,
} from '@/components/SourceSelector'
import leaderboardState, { type Source, type InitState } from '@/store/leaderboard/state'

type Sources = Readonly<InitState['sources']>

type SourceSelectorProps = CommonSourceSelectorProps<Sources>

export interface SourceSelectorType {
  setSource: (source: Source) => void
}

export default forwardRef<SourceSelectorType, SourceSelectorProps>(({ onSourceChange }, ref) => {
  const sourceSelectorRef = useRef<CommonSourceSelectorType<Sources>>(null)

  useImperativeHandle(ref, () => ({
    setSource(source) {
      sourceSelectorRef.current?.setSourceList(leaderboardState.sources, source)
    },
  }), [])

  return <SourceSelector ref={sourceSelectorRef} onSourceChange={onSourceChange} />
})
