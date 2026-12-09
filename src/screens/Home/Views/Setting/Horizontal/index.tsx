import { useRef } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'

import { Separator } from '@/components/ui/separator'
import { useBgPic } from '@/store/common/hook'
import NavList from './NavList'
import Main, { type MainType } from '../Main'

export default () => {
  const bgPic = useBgPic()
  const mainRef = useRef<MainType>(null)

  return (
    <View className={bgPic ? 'flex-1 flex-row' : 'flex-1 flex-row bg-white dark:bg-black'}>
      <View className="w-[22%] min-w-[120px] max-w-[220px]">
        <NavList onChangeId={(id) => mainRef.current?.setActiveId(id)} />
      </View>
      <Separator orientation="vertical" className="bg-black/15 dark:bg-white/20" />
      <ScrollView keyboardShouldPersistTaps="always" contentContainerStyle={styles.content}>
        <Main ref={mainRef} />
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  content: { padding: 16 },
})
