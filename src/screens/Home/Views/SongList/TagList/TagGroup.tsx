import { View } from 'react-native'

import { Button } from '@/components/ui/button'
import { type TagInfoItem } from '@/store/songlist/state'
import { Text } from '@/components/ui/text'

export interface TagGroupProps {
  name: string
  list: TagInfoItem[]
  onTagChange: (name: string, id: string) => void
  activeId: string
}

export default ({ name, list, onTagChange, activeId }: TagGroupProps) => {
  return (
    <View>
      {name ? <Text className="mb-2.5 mt-4 text-muted-foreground" size={12}>{name}</Text> : null}
      <View className="mb-2 flex-row flex-wrap gap-2">
        {list.map(item => {
          const selected = activeId === item.id
          return (
            <Button
              key={item.id}
              size="sm"
              variant={selected ? 'default' : 'outline'}
              accessibilityState={{ selected }}
              onPress={() => { if (!selected) onTagChange(item.name, item.id) }}
            >
              <Text size={13}>{item.name}</Text>
            </Button>
          )
        })}
      </View>
    </View>
  )
}
