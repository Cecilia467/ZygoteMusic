import { useCallback, useRef } from 'react'
import { Text } from '@/components/ui/text'
import { Row } from '@/components/ui/row'
import { Button, type ButtonRef } from '@/components/ui/button'
import { scaleSizeH } from '@/utils/pixelRatio'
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
  const itemHeight = scaleSizeH(44)
  const buttonRef = useRef<ButtonRef>(null)

  const setPosition = useCallback(() => {
    if (buttonRef.current?.measure) {
      buttonRef.current.measure((fx, fy, width, height, px, py) => {
        // console.log(fx, fy, width, height, px, py)
        onShowMenu(item.id, item.name, index, { x: Math.ceil(px), y: Math.ceil(py), w: Math.ceil(width), h: Math.ceil(height) })
      })
    }
  }, [index, item, onShowMenu])

  const active = activeId == item.id

  return (
    <Row selected={active || index === longPressIndex} style={{ height: itemHeight }}>
      <Button
        ref={buttonRef}
        variant="plain"
        className="flex-1 justify-center px-4"
        accessibilityState={{ selected: active }}
        onLongPress={setPosition}
        onPress={() => { onBoundChange(item) }}
      >
        <Text className={active ? 'font-semibold' : undefined} size={14} numberOfLines={1}>{item.name}</Text>
      </Button>
    </Row>
  )
}
