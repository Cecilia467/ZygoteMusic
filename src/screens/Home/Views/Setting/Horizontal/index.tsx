import { useRef } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'

import { Separator } from '@/components/ui/separator'
import NavList from './NavList'
import Main, { type MainType } from '../Main'

export default () => {
  const mainRef = useRef<MainType>(null)

  return (
    <View className="flex-1 flex-row bg-background">
      <View className="w-[22%] min-w-[120px] max-w-[220px]">
        <NavList onChangeId={(id) => mainRef.current?.setActiveId(id)} />
      </View>
      <Separator orientation="vertical" className="bg-border" />
      <ScrollView keyboardShouldPersistTaps="always" contentContainerStyle={styles.content}>
        <Main ref={mainRef} />
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  content: { padding: 16 },
})
