import { useRef, useState, useEffect, useImperativeHandle, type Ref } from 'react'
import { StyleSheet, View, Animated, FlatList, type FlatListProps } from 'react-native'
import { useTheme } from '@/store/theme/hook'
import { Backdrop } from '@/components/ui/backdrop'

type TipListKeys = 'renderItem' | 'maxToRenderPerBatch' | 'windowSize' | 'initialNumToRender' | 'keyExtractor' | 'getItemLayout' | 'keyboardShouldPersistTaps'

export interface SearchTipListProps<T> extends Pick<FlatListProps<T>, TipListKeys> {
  onPressBg?: () => void
  ref?: Ref<SearchTipListType<T>>
}
export interface SearchTipListType<T> {
  setList: (list: T[]) => void
  setHeight: (height: number) => void
}

export default function SearchTipList<T>({ ref, onPressBg, ...props }: SearchTipListProps<T>) {
  const theme = useTheme()
  const progress = useRef(new Animated.Value(0)).current
  const [items, setItems] = useState<T[]>([])
  const [closing, setClosing] = useState(false)
  const [height, setHeight] = useState(0)
  const visible = items.length > 0 && height > 0

  useImperativeHandle(ref, () => ({
    setList(list) {
      setClosing(!list.length)
      if (list.length) setItems(list)
    },
    setHeight,
  }), [])

  useEffect(() => {
    if (!visible) return
    const animation = Animated.timing(progress, {
      toValue: closing ? 0 : 1,
      duration: 300,
      useNativeDriver: true,
    })
    animation.start(({ finished }) => {
      if (finished && closing) setItems([])
    })
    return () => { animation.stop() }
  }, [closing, progress, visible])

  if (!visible) return null
  return (
    <View style={styles.overlay} pointerEvents={closing ? 'none' : 'auto'}>
      <Backdrop opacity={progress} onDismiss={onPressBg} />
      <Animated.View style={[styles.container, {
        transformOrigin: 'top',
        transform: [{ scaleY: progress }],
        backgroundColor: theme['c-menu'],
        borderBottomColor: theme['c-menu-border'],
        borderBottomWidth: theme['c-menu-border'] === 'transparent' ? 0 : 1,
        borderBottomLeftRadius: theme['r-menu'],
        borderBottomRightRadius: theme['r-menu'],
        ...(theme['e-menu'] > 0 ? { elevation: theme['e-menu'] } : {}),
      }]}>
        <FlatList
          removeClippedSubviews
          keyboardShouldPersistTaps="always"
          {...props}
          overScrollMode="never"
          bounces={false}
          data={items}
        />
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 10,
  },
  container: {
    flex: 0,
    borderBottomWidth: 1,
    maxHeight: '80%',
  },
})
