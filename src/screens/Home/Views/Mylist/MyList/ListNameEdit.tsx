import { useRef, useImperativeHandle, forwardRef, useState } from 'react'
import ConfirmAlert, { type ConfirmAlertType } from '@/components/common/ConfirmAlert'
import { View } from 'react-native'
import { Input, type InputType } from '@/components/ui/input'
import { createUserList, updateUserList } from '@/core/list'
import { confirmDialog, createStyle } from '@/utils/tools'
import listState from '@/store/list/state'

interface NameInputType {
  setName: (text: string) => void
  getText: () => string
  focus: () => void
}
const NameInput = forwardRef<NameInputType, {}>((props, ref) => {
  const [text, setText] = useState('')
  const [placeholder, setPlaceholder] = useState('')
  const inputRef = useRef<InputType>(null)

  useImperativeHandle(ref, () => ({
    getText() {
      return text.trim()
    },
    setName(text) {
      setText(text)
      setPlaceholder(text || global.i18n.t('list_create_input_placeholder'))
    },
    focus() {
      inputRef.current?.focus()
    },
  }))

  return (
    <Input
      ref={inputRef}
      placeholder={placeholder}
      value={text}
      onChangeText={setText}
      style={styles.input}
    />
  )
})


export interface ListNameEditType {
  showCreate: (position: number) => void
  show: (listInfo: LX.List.UserListInfo) => void
}
const initSelectInfo = {}


export default forwardRef<ListNameEditType, {}>((props, ref) => {
  const alertRef = useRef<ConfirmAlertType>(null)
  const nameInputRef = useRef<NameInputType>(null)
  const [position, setPosition] = useState(0)
  // 同步记录当前模式/位置，避免 visible 已为 true 时 handleShow 读到旧的 position 闭包
  const positionRef = useRef(0)
  const selectedListInfo = useRef<LX.List.UserListInfo>(initSelectInfo as LX.List.UserListInfo)
  const [visible, setVisible] = useState(false)

  const handleShow = () => {
    alertRef.current?.setVisible(true)
    // positionRef == -1 是重命名（预填当前列表名）；>= 0 是新建列表（始终为空，不能带入上次重命名的列表名）
    const name = positionRef.current == -1 ? (selectedListInfo.current.name ?? '') : ''
    requestAnimationFrame(() => {
      nameInputRef.current?.setName(name)
      setTimeout(() => {
        nameInputRef.current?.focus()
      }, 300)
    })
  }
  useImperativeHandle(ref, () => ({
    showCreate(position) {
      positionRef.current = position
      setPosition(position)
      if (visible) handleShow()
      else {
        setVisible(true)
        requestAnimationFrame(() => {
          handleShow()
        })
      }
    },
    show(listInfo) {
      positionRef.current = -1
      setPosition(-1)
      selectedListInfo.current = listInfo
      if (visible) handleShow()
      else {
        setVisible(true)
        requestAnimationFrame(() => {
          handleShow()
        })
      }
    },
  }))

  const handleRename = () => {
    let name = nameInputRef.current?.getText() ?? ''
    if (!name.length) return
    if (name.length > 100) name = name.substring(0, 100)
    if (positionRef.current == -1) {
      void updateUserList([{ ...selectedListInfo.current, name }])
    } else {
      void (listState.userList.some(l => l.name == name) ? confirmDialog({
        title: global.i18n.t('list_create'),
        message: global.i18n.t('list_duplicate_tip'),
      }) : Promise.resolve(true)).then(confirmed => {
        if (!confirmed) return
        const now = Date.now()
        void createUserList(positionRef.current, [{ id: `userlist_${now}`, name, locationUpdateTime: now }])
      })
    }
    alertRef.current?.setVisible(false)
  }

  return (
    visible
      ? <ConfirmAlert
          ref={alertRef}
          title={position == -1 ? global.i18n.t('list_rename_title') : global.i18n.t('list_create')}
          onConfirm={handleRename}
        >
          <View style={styles.renameContent}>
            <NameInput ref={nameInputRef} />
          </View>
        </ConfirmAlert>
      : null
  )
})


const styles = createStyle({
  renameContent: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'column',
  },
  input: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 290,
  },
})
