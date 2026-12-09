import { forwardRef, useImperativeHandle, useRef, useState } from 'react'

import Menu, { type Menus, type MenuType, type Position } from '@/components/common/Menu'
import { useI18n } from '@/lang'
import { scaleSizeW } from '@/utils/pixelRatio'

export interface BatchMenuProps {
  canStartAll: boolean
  canPauseAll: boolean
  canClearCompleted: boolean
  canClearAll: boolean
  onStartAll: () => void
  onPauseAll: () => void
  onClearCompleted: () => void
  onClearAll: () => void
}

export interface BatchMenuType {
  show: (position: Position) => void
}

export default forwardRef<BatchMenuType, BatchMenuProps>((props, ref) => {
  const t = useI18n()
  const [visible, setVisible] = useState(false)
  const menuRef = useRef<MenuType>(null)
  const [menus, setMenus] = useState<Menus>([])

  const handleSetMenu = () => {
    setMenus([
      { action: 'startAll', label: t('download_start_all'), disabled: !props.canStartAll },
      { action: 'pauseAll', label: t('download_pause_all'), disabled: !props.canPauseAll },
      { action: 'clearCompleted', label: t('download_clear_completed'), disabled: !props.canClearCompleted },
      { action: 'clearAll', label: t('download_clear_all'), disabled: !props.canClearAll },
    ])
  }

  useImperativeHandle(ref, () => ({
    show(position) {
      handleSetMenu()
      if (visible) {
        menuRef.current?.show(position)
      } else {
        setVisible(true)
        requestAnimationFrame(() => {
          menuRef.current?.show(position)
        })
      }
    },
  }))

  const handleMenuPress = ({ action }: Menus[number]) => {
    switch (action) {
      case 'startAll':
        props.onStartAll()
        break
      case 'pauseAll':
        props.onPauseAll()
        break
      case 'clearCompleted':
        props.onClearCompleted()
        break
      case 'clearAll':
        props.onClearAll()
        break
      default:
        break
    }
  }

  return visible
    ? <Menu ref={menuRef} menus={menus} onPress={handleMenuPress} width={scaleSizeW(140)} />
    : null
})
