import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Animated, StyleSheet, View } from 'react-native'
import { HeaderTab, HeaderTextButton, SECONDARY_HEADER_HEIGHT } from '@/components/common/SecondaryHeader'
import { cn } from '@/components/ui/utils'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'

export type SelectMode = 'single' | 'range'

export interface MultipleModeBarProps {
  placement?: 'top' | 'bottom'
  onSwitchMode: (mode: SelectMode) => void
  onSelectAll: (isAll: boolean) => void
  onExitSelectMode: () => void
}
export interface MultipleModeBarType {
  show: () => void
  setVisibleBar: (visible: boolean) => void
  setIsSelectAll: (isAll: boolean) => void
  setSwitchMode: (mode: SelectMode) => void
  exitSelectMode: () => void
}

export default forwardRef<MultipleModeBarType, MultipleModeBarProps>(({ placement = 'bottom', onSelectAll, onSwitchMode, onExitSelectMode }, ref) => {
  const t = useI18n()
  const theme = useTheme()
  const [visible, setVisible] = useState(false)
  const [closing, setClosing] = useState(false)
  const [visibleBar, setVisibleBar] = useState(true)
  const [selectMode, setSelectMode] = useState<SelectMode>('single')
  const [isSelectAll, setIsSelectAll] = useState(false)
  const progress = useRef(new Animated.Value(0)).current

  useImperativeHandle(ref, () => ({
    show() {
      setClosing(false)
      setVisible(true)
    },
    setVisibleBar,
    setIsSelectAll,
    setSwitchMode: setSelectMode,
    exitSelectMode() {
      setClosing(true)
    },
  }), [])

  useEffect(() => {
    if (!visible) return
    const animation = Animated.timing(progress, {
      toValue: closing ? 0 : 1,
      duration: 200,
      useNativeDriver: true,
    })
    animation.start(({ finished }) => {
      if (finished && closing) setVisible(false)
    })
    return () => { animation.stop() }
  }, [closing, progress, visible])

  const atTop = placement === 'top'
  if (!visible || !visibleBar) return null

  const handleSelectAll = () => {
    setIsSelectAll(!isSelectAll)
    onSelectAll(!isSelectAll)
  }
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [atTop ? -20 : 20, 0] })

  // 顶栏复用已隐藏的歌单标题区域，底栏独占布局空间，避免透出可滚动的列表行。
  return (
    <Animated.View
      pointerEvents={closing ? 'none' : 'auto'}
      className={cn('flex-row items-center px-2', atTop ? 'border-b' : 'border-t')}
      style={[
        atTop ? StyleSheet.absoluteFill : { height: SECONDARY_HEADER_HEIGHT, flexShrink: 0 },
        {
          opacity: progress,
          transform: [{ translateY }],
          backgroundColor: theme['c-appbar'],
          borderColor: theme['c-appbar-border'],
          borderTopWidth: atTop ? 0 : theme['b-header-border'],
          borderBottomWidth: atTop ? theme['b-header-border'] : 0,
        },
      ]}
    >
      <View className="flex-1 flex-row">
        {(['single', 'range'] as const).map(mode => (
          <HeaderTab
            key={mode}
            label={t(mode === 'single' ? 'list_select_single' : 'list_select_range')}
            selected={selectMode === mode}
            onPress={() => { onSwitchMode(mode) }}
          />
        ))}
      </View>
      <HeaderTextButton label={t(isSelectAll ? 'list_select_unall' : 'list_select_all')} onPress={handleSelectAll} />
      <HeaderTextButton label={t('list_select_cancel')} onPress={onExitSelectMode} />
    </Animated.View>
  )
})
