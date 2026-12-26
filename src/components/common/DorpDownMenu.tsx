import { useRef } from 'react'
// import { View } from 'react-native'

import Menu, { type MenuType, type MenuProps, type Menus } from './Menu'
import { Button, type ButtonRef, type ButtonProps } from '@/components/ui/button'
import { getMenuPosition } from '@/utils/tools'
// import { useLayout } from '@/utils/hooks'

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
    menuRef.current?.show(pos, pos.w > 1 ? { width: pos.w, height: pos.h } : undefined)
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
