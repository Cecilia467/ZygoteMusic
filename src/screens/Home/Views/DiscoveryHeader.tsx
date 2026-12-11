import { type ReactNode } from 'react'
import { View } from 'react-native'

export default function DiscoveryHeader({ children }: { children: ReactNode }) {
  return (
    <View className="z-10 min-h-[38px] shrink-0 flex-row border-b border-border/20 bg-background">
      {children}
    </View>
  )
}
