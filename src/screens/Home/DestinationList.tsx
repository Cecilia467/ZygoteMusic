import { ScrollView } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { type NAV_ID_Type } from '@/config/constant'
import { setNavActiveId } from '@/core/common'
import { useI18n } from '@/lang'

export default function DestinationList({ destinations }: { destinations: readonly NAV_ID_Type[] }) {
  const t = useI18n()
  return (
    <ScrollView overScrollMode="never" bounces={false} className="flex-1" contentContainerClassName="gap-2 p-4" contentContainerStyle={styles.content}>
      {destinations.map(id => (
        <Button key={id} variant="outline" className="h-auto min-h-12 justify-start" onPress={() => { setNavActiveId(id) }}>
          <Text className="shrink font-medium">{t(id)}</Text>
        </Button>
      ))}
    </ScrollView>
  )
}

const styles = {
  content: { maxWidth: 760, width: '100%' as const, alignSelf: 'center' as const },
}
