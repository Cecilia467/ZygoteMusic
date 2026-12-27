import { useCallback, useRef } from 'react'
import { Text } from '@/components/ui/text'
import { Row } from '@/components/ui/row'
import { Button, type ButtonRef } from '@/components/ui/button'
import { scaleSizeH } from '@/utils/pixelRatio'
import { getMenuPosition } from '@/utils/tools'
import { type BoardItem } from '@/store/leaderboard/state'

// index={index}
// longPressIndex={longPressIndex}
// activeId={activeId}
// showMenu={showMenu}
// onBoundChange={handleBoundChange}
export interface ListItemProps {
  item: BoardItem
  index: number
  longPressIndex: number
  activeId: string
  onShowMenu: (id: string, name: string, index: number, position: { x: number, y: number, w: number, h: number }) => void
  onBoundChange: (item: BoardItem) => void
}

export default ({ item, activeId, index, longPressIndex, onBoundChange, onShowMenu }: ListItemProps) => {
  // Keep category rows at a 44px touch target on narrow mobile/UWP windows
  // (scaleSizeH(44) is ~37px at 320px wide).
  const itemHeight = Math.max(44, scaleSizeH(44))
  const buttonRef = useRef<ButtonRef>(null)

  const setPosition = useCallback((event?: any) => {
    onShowMenu(item.id, item.name, index, getMenuPosition(event, buttonRef))
  }, [index, item, onShowMenu])

  const active = activeId == item.id

  return (
    <Row selected={active || index === longPressIndex} style={{ height: itemHeight }}>
      <Button
        ref={buttonRef}
        variant="plain"
        className="flex-1 justify-center px-3"
        accessibilityState={{ selected: active }}
        onLongPress={setPosition}
        onPress={() => { onBoundChange(item) }}
      >
        <Text className={active ? 'font-semibold' : undefined} size={14} numberOfLines={1}>{item.name}</Text>
      </Button>
    </Row>
  )
}
