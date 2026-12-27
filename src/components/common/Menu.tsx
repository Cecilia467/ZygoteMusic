import { useImperativeHandle, forwardRef, useMemo, useRef, useState, type Ref, type JSX } from 'react'
import { Animated } from 'react-native'
import { useWindowSize } from '@/utils/hooks'

import Modal, { type ModalType } from './Modal'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Row } from '@/components/ui/row'

import { createStyle } from '@/utils/tools'
import { Text } from '@/components/ui/text'
import { scaleSizeH, scaleSizeW, setSpText } from '@/utils/pixelRatio'

// Never shrink a menu row below a 44px touch target on narrow mobile/UWP
// layouts (scaleSizeH(44) is ~37px at 320px wide).
const menuItemHeight = Math.max(44, scaleSizeH(44))
const defaultMenuItemWidth = scaleSizeW(100)

// 估算文本宽度，避免菜单项因宽度不足而显示“...”
const getTextWidth = (text: string, fontSize: number) => {
  let width = 0
  for (const char of text) {
    if (char === ' ') width += fontSize * 0.3
    else if (char.charCodeAt(0) < 0x2e80) width += fontSize * (/[A-Z]/.test(char) ? 0.7 : 0.6)
    else width += fontSize
  }
  return width
}

export interface Position { w: number, h: number, x: number, y: number, menuWidth?: number, menuHeight?: number }
export interface MenuSize { width?: number, height?: number }
export type Menus = Readonly<Array<{ action: string, label: string, disabled?: boolean }>>

const styles = createStyle({
  menuItem: {
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
})

interface Props<M extends Menus = Menus> {
  menus: Readonly<M>
  onPress?: (menu: M[number]) => void
  buttonPosition: Position
  menuSize: MenuSize
  onHide: () => void
  width?: number
  height?: number
  fontSize?: number
  center?: boolean
  activeId?: M[number]['action'] | null
}

const Menu = ({
  buttonPosition,
  menuSize,
  menus,
  width,
  height,
  onPress = () => {},
  onHide,
  activeId,
  fontSize = 14,
  center = false,
}: Props) => {
  const windowSize = useWindowSize()
  // const fadeAnim = useRef(new Animated.Value(0)).current
  // console.log(buttonPosition)

  const menuItemStyle = useMemo(() => {
    const maxWidth = windowSize.width > 0 ? windowSize.width - scaleSizeW(16) : Number.MAX_SAFE_INTEGER
    const textSize = setSpText(fontSize)
    let textWidth = 0
    for (const menu of menus) {
      const labelWidth = getTextWidth(menu.label, textSize)
      if (labelWidth > textWidth) textWidth = labelWidth
    }
    // 内容所需宽度 = 最长文案 + 左右内边距 + 边框与少量余量
    const contentWidth = Math.ceil(textWidth) + scaleSizeW(12) * 2 + scaleSizeW(8)
    const baseWidth = width ?? menuSize.width ?? defaultMenuItemWidth
    return {
      width: Math.min(Math.max(baseWidth, contentWidth), maxWidth),
      height: height ?? menuSize.height ?? menuItemHeight,
    }
  }, [menus, fontSize, menuSize, width, height, windowSize.width])

  const menuStyle = useMemo(() => {
    let menuHeight = menus.length * menuItemStyle.height + 2
    const topHeight = buttonPosition.y - 20
    const bottomHeight = windowSize.height - buttonPosition.y - buttonPosition.h - 20
    if (menuHeight > topHeight && menuHeight > bottomHeight) menuHeight = Math.max(topHeight, bottomHeight)

    const menuWidth = menuItemStyle.width
    const bottomSpace = windowSize.height - buttonPosition.y - buttonPosition.h - 20
    const showInBottom = bottomSpace >= menuHeight
    let top = showInBottom ? buttonPosition.y + buttonPosition.h : buttonPosition.y - menuHeight
    top = Math.max(0, Math.min(top, windowSize.height - menuHeight))
    let left = buttonPosition.x
    if (left + menuWidth > windowSize.width) left = windowSize.width - menuWidth
    left = Math.max(0, left)
    return {
      height: menuHeight,
      top,
      width: menuWidth,
      left,
    }
  }, [menus.length, menuItemStyle, buttonPosition, windowSize])

  const menuPress = (menu: Menus[number]) => {
    // if (menu.disabled) return
    onPress(menu)
    onHide()
  }

  // console.log('render menu')
  // console.log(activeId)
  // console.log(menuStyle)
  // console.log(menuItemStyle)
  return (
    <Card floating className="absolute overflow-hidden" style={menuStyle} onStartShouldSetResponder={() => true}>
      <Animated.ScrollView overScrollMode="never" bounces={false} keyboardShouldPersistTaps={'always'}>
        {menus.map(menu => {
          const active = menu.action == activeId
          return (
            <Row key={menu.action} selected={active} style={{ height: menuItemStyle.height }}>
              <Button variant="plain" className="flex-1" style={styles.menuItem} disabled={menu.disabled}
                accessibilityState={{ selected: active }} onPress={active ? undefined : () => { menuPress(menu) }}>
                <Text className={active ? 'font-semibold' : undefined} style={{ textAlign: center ? 'center' : 'left' }} size={fontSize} numberOfLines={1}>{menu.label}</Text>
              </Button>
            </Row>
          )
        })}
      </Animated.ScrollView>
    </Card>
  )
}

export interface MenuProps<M extends Menus = Menus> {
  menus: M
  onPress: (menu: M[number]) => void
  onHide?: () => void
  width?: number
  height?: number
  fontSize?: number
  center?: boolean
  activeId?: M[number]['action'] | null
}

export interface MenuType {
  show: (position: Position, menuSize?: MenuSize) => void
  hide: () => void
}

const Component = <M extends Menus>({ menus, width, height, activeId, onHide, onPress, fontSize, center }: MenuProps<M>, ref: Ref<MenuType>) => {
  // console.log(visible)
  const modalRef = useRef<ModalType>(null)
  const [position, setPosition] = useState<Position>({ w: 0, h: 0, x: 0, y: 0 })
  const [menuSize, setMenuSize] = useState<MenuSize>({ })
  const hide = () => {
    modalRef.current?.setVisible(false)
  }
  useImperativeHandle(ref, () => ({
    show(newPosition, menuSize) {
      setPosition(newPosition)
      if (menuSize) setMenuSize(menuSize)
      // 以触发按钮的中心作为缩放中心，保证菜单从按钮处展开、收回按钮处，
      // 不依赖触摸点缓存（长按等场景触摸点可能已过期）
      modalRef.current?.setVisible(true, {
        x: newPosition.x + newPosition.w / 2,
        y: newPosition.y + newPosition.h / 2,
      })
    },
    hide() {
      hide()
    },
  }))

  return (
    <Modal onHide={onHide} animationType="scale" alertHost={false} ref={modalRef}>
      <Menu menus={menus} width={width} height={height} activeId={activeId} buttonPosition={position} menuSize={menuSize} onPress={onPress} onHide={hide} fontSize={fontSize} center={center} />
    </Modal>
  )
}

// export default forwardRef(Component) as ForwardRefFn<MenuType>
export default forwardRef(Component) as <M extends Menus>(p: MenuProps<M> & { ref?: Ref<MenuType> }) => JSX.Element | null
