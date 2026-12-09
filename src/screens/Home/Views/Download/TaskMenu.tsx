import { forwardRef, useImperativeHandle, useRef, useState } from 'react'

import Menu, { type Menus, type MenuType, type Position } from '@/components/common/Menu'
import { useI18n } from '@/lang'

export interface TaskMenuProps {
  onPlay: (item: LX.Download.ListItem) => void
  onStart: (item: LX.Download.ListItem) => void
  onPause: (item: LX.Download.ListItem) => void
  onRetry: (item: LX.Download.ListItem) => void
  onRemove: (item: LX.Download.ListItem) => void
}

export interface TaskMenuType {
  show: (item: LX.Download.ListItem, position: Position) => void
}

export default forwardRef<TaskMenuType, TaskMenuProps>((props, ref) => {
  const t = useI18n()
  const [visible, setVisible] = useState(false)
  const menuRef = useRef<MenuType>(null)
  const itemRef = useRef<LX.Download.ListItem | null>(null)
  const [menus, setMenus] = useState<Menus>([])

  const handleSetMenu = (item: LX.Download.ListItem) => {
    const menus: Array<{ action: string, label: string, disabled?: boolean }> = []
    switch (item.status) {
      case 'run':
      case 'waiting':
        menus.push({ action: 'pause', label: t('download_task_pause') })
        break
      case 'pause':
        menus.push({ action: 'start', label: t('download_task_continue') })
        break
      case 'error':
        menus.push({ action: 'retry', label: t('download_task_retry') })
        break
      case 'completed':
        menus.push({ action: 'play', label: t('download_play_task') })
        break
      default:
        if (item.isComplate) menus.push({ action: 'play', label: t('download_play_task') })
        break
    }
    menus.push({ action: 'remove', label: t('download_task_remove') })
    setMenus(menus)
  }

  useImperativeHandle(ref, () => ({
    show(item, position) {
      itemRef.current = item
      handleSetMenu(item)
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
    const item = itemRef.current
    if (!item) return
    switch (action) {
      case 'play':
        props.onPlay(item)
        break
      case 'start':
        props.onStart(item)
        break
      case 'pause':
        props.onPause(item)
        break
      case 'retry':
        props.onRetry(item)
        break
      case 'remove':
        props.onRemove(item)
        break
      default:
        break
    }
  }

  return visible
    ? <Menu ref={menuRef} menus={menus} onPress={handleMenuPress} />
    : null
})
