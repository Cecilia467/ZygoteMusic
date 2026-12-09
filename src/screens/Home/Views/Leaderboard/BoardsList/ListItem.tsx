import { useCallback, useRef } from 'react'
import { ListText } from '@/components/OnlineList/ListPresentation'
import Button, { type BtnType } from '@/components/common/Button'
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
  const buttonRef = useRef<BtnType>(null)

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
    <Button
      ref={buttonRef}
      className={`flex-row items-center rounded-none border-b border-border/20 px-4 ${active || index === longPressIndex ? 'bg-foreground/10' : ''}`}
      style={{ height: itemHeight }}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      key={item.id} onLongPress={setPosition}
      onPress={() => { onBoundChange(item) }}
    >
      <ListText className={`min-w-0 flex-1 ${active ? 'font-semibold' : ''}`} size={14} numberOfLines={1}>{item.name}</ListText>
    </Button>
  )
}
