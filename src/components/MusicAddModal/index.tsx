import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import Dialog, { type DialogType } from '@/components/common/Dialog'
import { Text } from '@/components/ui/text'
import { addListMusics, moveListMusics } from '@/core/list'
import { useI18n } from '@/lang'
import settingState from '@/store/setting/state'
import { toast } from '@/utils/tools'
import List from './List'

type Selection = { listId: string, isMove: boolean } & (
  | { musicInfo: LX.Music.MusicInfo }
  | { selectedList: LX.Music.MusicInfo[] }
)

export interface MusicAddModalProps {
  onAdded?: () => void
}
export interface MusicAddModalType {
  show: (info: Selection) => void
}

export default forwardRef<MusicAddModalType, MusicAddModalProps>(({ onAdded }, ref) => {
  const t = useI18n()
  const dialogRef = useRef<DialogType>(null)
  const [selection, setSelection] = useState<Selection | null>(null)

  useImperativeHandle(ref, () => ({ show: setSelection }), [])
  useEffect(() => {
    if (selection) dialogRef.current?.setVisible(true)
  }, [selection])

  if (!selection) return null
  const { listId, isMove } = selection
  const multiple = 'selectedList' in selection
  const handleSelect = (list: LX.List.MyListInfo) => {
    dialogRef.current?.setVisible(false)
    const songs = multiple ? [...selection.selectedList] : [selection.musicInfo]
    const location = settingState.setting['list.addMusicLocationType']
    const action = isMove ? moveListMusics(listId, list.id, songs, location) : addListMusics(list.id, songs, location)
    void action.then(() => {
      onAdded?.()
      toast(t(isMove ? 'list_edit_action_tip_move_success' : 'list_edit_action_tip_add_success'))
    }).catch(() => {
      toast(t(isMove ? 'list_edit_action_tip_move_failed' : 'list_edit_action_tip_add_failed'))
    })
  }

  return (
    <Dialog ref={dialogRef} onHide={() => { setSelection(null) }} title={t(isMove ? 'dialog_title_move_music' : 'dialog_title_add_music')}>
      <Text className="px-4 py-4 text-center" size={16}>
        {multiple
          ? t(isMove ? 'list_multi_add_title_first_move' : 'list_multi_add_title_first_add')
          : t(isMove ? 'list_add_title_first_move' : 'list_add_title_first_add')}
        {' '}<Text size={16} className="font-semibold">{multiple ? selection.selectedList.length : selection.musicInfo.name}</Text>{' '}
        {t(multiple ? 'list_multi_add_title_last' : 'list_add_title_last')}
      </Text>
      <List musicInfo={multiple ? undefined : selection.musicInfo} excludeId={multiple ? listId : undefined} onPress={handleSelect} />
    </Dialog>
  )
})
