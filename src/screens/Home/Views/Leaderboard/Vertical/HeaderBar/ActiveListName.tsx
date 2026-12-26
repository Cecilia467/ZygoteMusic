import { forwardRef, useImperativeHandle, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'

export interface ActiveListNameProps {
  onShowBound: () => void
}
export interface ActiveListNameType {
  setBound: (id: string, name: string) => void
}

export default forwardRef<ActiveListNameType, ActiveListNameProps>(({ onShowBound }, ref) => {
  let [currentListName, setCurrentListName] = useState('')

  useImperativeHandle(ref, () => ({
    setBound(id, name) {
      setCurrentListName(name)
    },
  }), [])

  return (
    <Button variant="ghost" size={null} onPress={onShowBound} className="h-11 min-w-0 flex-1 justify-start px-2">
      <Text size={14} className="shrink font-semibold" numberOfLines={1}>{currentListName}</Text>
    </Button>
  )
})
