import { useRef } from 'react'

import Menu, { type MenuType, type MenuProps, type Menus } from './Menu'
import { Button, type ButtonRef, type ButtonProps } from '@/components/ui/button'
import { getMenuPosition } from '@/utils/tools'

export interface DorpDownMenuProps<T extends Menus> extends Omit<MenuProps<T>, 'width'> {
  children: React.ReactNode
  btnStyle?: ButtonProps['style']
  variant?: ButtonProps['variant']
  size?: ButtonProps['size']
}

export default <T extends Menus>({
  menus,
  onPress,
  height,
  fontSize,
  center,
  children,
  activeId,
  btnStyle,
  variant = 'ghost',
  size = null,
}: DorpDownMenuProps<T>) => {
  const buttonRef = useRef<ButtonRef>(null)
  const menuRef = useRef<MenuType>(null)

  const showMenu = (event?: any) => {
    const pos = getMenuPosition(event, buttonRef)
    // 只把触发按钮宽度作为菜单最小宽度；项高始终使用主题的 s-menu-item。
    menuRef.current?.show(pos, pos.w > 1 ? { width: pos.w } : undefined)
  }

  return (
    <>
      <Button variant={variant} size={size} style={btnStyle} ref={buttonRef} disabled={!menus.length} onPress={showMenu}>
        {children}
      </Button>
      <Menu
        ref={menuRef}
        menus={menus}
        center={center}
        onPress={onPress}
        fontSize={fontSize}
        height={height}
        activeId={activeId}
      />
    </>
  )
}
