import { useImperativeHandle, forwardRef, useMemo, useRef, useState, type Ref, type JSX } from 'react'
import { ScrollView } from 'react-native'
import { useWindowSize } from '@/utils/hooks'

import Modal, { type ModalType } from './Modal'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Row } from '@/components/ui/row'
import { Icon } from '@/components/ui/icon'
import { useTheme } from '@/store/theme/hook'

import { createStyle } from '@/utils/tools'
import { Text } from '@/components/ui/text'
import { scaleSizeW, setSpText } from '@/utils/pixelRatio'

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

export interface Position { w: number, h: number, x: number, y: number }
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
  fontSize,
  center = false,
}: Props) => {
  const windowSize = useWindowSize()
  const theme = useTheme()
  const textSize = fontSize ?? theme['s-menu-font']
  const itemHeight = theme['s-menu-item']
  const itemPaddingX = theme['s-menu-px']

  const menuItemStyle = useMemo(() => {
    const maxWidth = windowSize.width > 0 ? windowSize.width - scaleSizeW(16) : Number.MAX_SAFE_INTEGER
    const scaledTextSize = setSpText(textSize)
    let textWidth = 0
    for (const menu of menus) {
      const labelWidth = getTextWidth(menu.label, scaledTextSize)
      if (labelWidth > textWidth) textWidth = labelWidth
    }
    // 内容所需宽度 = 最长文案 + 左右内边距 + 选中勾选图标与少量余量
    const contentWidth = Math.ceil(textWidth) + scaleSizeW(itemPaddingX) * 2 + scaleSizeW(theme['b-menu-check'] ? 28 : 8)
    const baseWidth = width ?? menuSize.width ?? defaultMenuItemWidth
    return {
      width: Math.min(Math.max(baseWidth, contentWidth), maxWidth),
      // menuSize.height 来自触发按钮高度，不能当作菜单项高度（紧凑按钮会得到 <44px 的行）。
      height: height ?? itemHeight,
    }
  }, [menus, textSize, itemHeight, itemPaddingX, menuSize, width, height, windowSize.width, theme])

  const menuStyle = useMemo(() => {
    let menuHeight = menus.length * menuItemStyle.height + 2
    const topHeight = buttonPosition.y - 20
    const bottomHeight = windowSize.height - buttonPosition.y - buttonPosition.h - 20
    if (menuHeight > topHeight && menuHeight > bottomHeight) menuHeight = Math.max(topHeight, bottomHeight)

    const menuWidth = menuItemStyle.width
    const showInBottom = bottomHeight >= menuHeight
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
    onPress(menu)
    onHide()
  }

  return (
    <Card floating variant="menu" className="absolute overflow-hidden" style={menuStyle} onStartShouldSetResponder={() => true}>
      <ScrollView overScrollMode="never" bounces={false} keyboardShouldPersistTaps={'always'}>
        {menus.map(menu => {
          const active = menu.action == activeId
          return (
            <Row key={menu.action} divider={false} style={{ height: menuItemStyle.height, backgroundColor: active ? theme['c-menu-active-bg'] : undefined }}>
              <Button variant="plain" className="flex-1 flex-row items-center justify-between gap-2" style={{ ...styles.menuItem, paddingHorizontal: itemPaddingX }} disabled={menu.disabled}
                accessibilityState={{ selected: active }} onPress={() => { menuPress(menu) }}>
                <Text className={active && theme['b-menu-check'] === 0 ? 'font-semibold' : undefined} color={active ? theme['c-menu-active-fg'] : undefined} style={{ textAlign: center ? 'center' : 'left', flexShrink: 1 }} size={textSize} numberOfLines={1}>{menu.label}</Text>
                {active && theme['b-menu-check'] === 1 ? <Icon name="check" rawSize={18} color={theme['c-menu-active-fg']} /> : null}
              </Button>
            </Row>
          )
        })}
      </ScrollView>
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
  const modalRef = useRef<ModalType>(null)
  const [position, setPosition] = useState<Position>({ w: 0, h: 0, x: 0, y: 0 })
  const [menuSize, setMenuSize] = useState<MenuSize>({ })
  const hide = () => {
    modalRef.current?.setVisible(false)
  }
  useImperativeHandle(ref, () => ({
    show(newPosition, nextMenuSize) {
      setPosition(newPosition)
      setMenuSize(nextMenuSize ?? {})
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

export default forwardRef(Component) as <M extends Menus>(p: MenuProps<M> & { ref?: Ref<MenuType> }) => JSX.Element | null
