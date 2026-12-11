import { forwardRef, type Ref, useImperativeHandle, useMemo, useState, type JSX } from 'react'
import { type ViewStyle } from 'react-native'

import DorpDownMenu from '@/components/common/DorpDownMenu'
import DropdownLabel from '@/components/common/DropdownLabel'
import { useI18n } from '@/lang'

type Sources = Readonly<Array<LX.OnlineSource | 'all'>>

export interface SourceSelectorProps<S extends Sources> {
  onSourceChange: (source: S[number]) => void
  maxWidth?: ViewStyle['maxWidth']
}

export interface SourceSelectorType<S extends Sources> {
  setSourceList: (list: S, activeSource: S[number]) => void
}

export const useSourceListI18n = <S extends Sources[number]>(list: readonly S[]) => {
  const t = useI18n()
  return useMemo(() => {
    return list.map(s => ({ label: t(`source_real_${s}`), action: s }))
  }, [list, t])
}

const Component = <S extends Sources>({ onSourceChange, maxWidth = '100%' }: SourceSelectorProps<S>, ref: Ref<SourceSelectorType<S>>) => {
  const [list, setList] = useState<ReadonlyArray<S[number]>>([])
  const [source, setSource] = useState<S[number]>('kw')
  const t = useI18n()

  useImperativeHandle(ref, () => ({
    setSourceList(list, activeSource) {
      setList(list)
      setSource(activeSource)
    },
  }), [])

  const menus = useSourceListI18n(list)

  return (
    <DorpDownMenu
      menus={menus}
      onPress={({ action }) => {
        onSourceChange(action)
        setSource(action)
      }}
      activeId={source}
      btnStyle={{ maxWidth }}
    >
      <DropdownLabel label={t(`source_real_${source}`)} />
    </DorpDownMenu>
  )
}

export default forwardRef(Component) as <S extends Sources>(p: SourceSelectorProps<S> & { ref?: Ref<SourceSelectorType<S>> }) => JSX.Element | null
