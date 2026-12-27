import { useRef, useImperativeHandle, forwardRef, useState } from 'react'
import ConfirmAlert, { type ConfirmAlertType } from '@/components/common/ConfirmAlert'
import { Text } from '@/components/ui/text'
import { View } from 'react-native'
import { createStyle } from '@/utils/tools'
import { useI18n } from '@/lang'
import { CheckBox } from '@/components/ui/checkbox'
import { getListMusics, setFetchingListStatus, updateListMusicPosition } from '@/core/list'
import { sortListMusicInfo } from './utils'

const Title = ({ title }: {
  title: string
}) => {
  return (
    <Text style={styles.title} size={16}>
      {title}
    </Text>
  )
}

export interface FormType {
  reset: () => void
  getForm: () => ([FieldName | undefined, FieldType | undefined])
}
const fieldNames = ['name', 'singer', 'album', 'time', 'source'] as const
const fieldTypes = ['up', 'down', 'random'] as const
type FieldName = typeof fieldNames[number]
type FieldType = typeof fieldTypes[number]
const CheckBoxItem = <T extends FieldName | FieldType>({ id, isActive, disabled, change }: {
  id: T
  isActive: boolean
  disabled?: boolean
  change: (id: T) => void
}) => {
  const t = useI18n()
  return (
    <CheckBox
      marginBottom={3}
      disabled={disabled}
      check={isActive}
      label={t(`list_sort_modal_by_${id}`)}
      onChange={() => { change(id) }} need />
  )
}
const Form = forwardRef<FormType, {}>((props, ref) => {
  const t = useI18n()
  const [name, setName] = useState<FieldName>()
  const [type, setType] = useState<FieldType>()
  useImperativeHandle(ref, () => ({
    reset() {
      setName(undefined)
      setType(undefined)
    },
    getForm() {
      return [name, type]
    },
  }))

  return (
    <View>
      <View style={styles.formSection}>
        <Text>{t('list_sort_modal_by_field')}</Text>
        <View style={styles.formList}>
          {fieldNames.map(n => <CheckBoxItem key={n} id={n} isActive={name == n} change={setName} disabled={type == 'random'} />)}
        </View>
      </View>
      <View style={styles.formSection}>
        <Text>{t('list_sort_modal_by_type')}</Text>
        <View style={styles.formList}>
          {fieldTypes.map(n => <CheckBoxItem key={n} id={n} isActive={type == n} change={setType} />)}
        </View>
      </View>
    </View>
  )
})

export interface ListMusicSortType {
  show: (listInfo: LX.List.MyListInfo) => void
}
const initSelectInfo = {}

interface IdleDeadline {
  didTimeout: boolean
  timeRemaining: () => number
}
type IdleCallback = (deadline: IdleDeadline) => void

/**
 * 在浏览器空闲时执行排序任务。
 * `requestIdleCallback` 是 Web-only API（仅 UWP 侧有 polyfill），Android RN/Hermes 上不存在，
 * 直接调用会抛 ReferenceError 导致排序不执行、fetching 状态永久不复位；这里统一做安全降级。
 */
const runWhenIdle = (callback: () => void) => {
  const requestIdle = (globalThis as {
    requestIdleCallback?: (cb: IdleCallback, options?: { timeout: number }) => number
  }).requestIdleCallback
  if (typeof requestIdle == 'function') {
    requestIdle(callback, { timeout: 1000 })
    return
  }
  setTimeout(callback, 0)
}

// const getName = (id: string, name: string) => {
//   switch (id) {
//     case LIST_IDS.DEFAULT:
//       return global.i18n.t(name)
//     case LIST_IDS.LOVE:
//       return global.i18n.t(name)
//     default:
//       return name
//   }
// }

export default forwardRef<ListMusicSortType, {}>((props, ref) => {
  const alertRef = useRef<ConfirmAlertType>(null)
  const [title, setTitle] = useState('')
  const selectedListInfo = useRef<LX.List.MyListInfo>(initSelectInfo as LX.List.MyListInfo)
  const formTypeRef = useRef<FormType>(null)
  const [visible, setVisible] = useState(false)

  const handleShow = () => {
    alertRef.current?.setVisible(true)
  }
  useImperativeHandle(ref, () => ({
    show(listInfo) {
      setTitle(listInfo.name)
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

  const handleSort = async() => {
    const [name, type] = formTypeRef.current!.getForm()
    // console.log(type, name)
    if (!type || (!name && type != 'random')) return
    const id = selectedListInfo.current.id
    alertRef.current?.setVisible(false)
    setFetchingListStatus(id, true)
    try {
      let list = [...(await getListMusics(id))]
      await new Promise<void>(resolve => {
        requestAnimationFrame(() => {
          runWhenIdle(() => {
            try {
              list = sortListMusicInfo(list, type, name!, global.i18n.locale)
              void updateListMusicPosition(id, 0, list.map(m => m.id)).catch((err: any) => {
                console.error('sort list music failed', err)
              }).finally(resolve)
            } catch (err) {
              console.error('sort list music failed', err)
              resolve()
            }
          })
        })
      })
    } catch (err) {
      console.error('sort list music failed', err)
    } finally {
      // 无论排序/写入成功、失败还是中途异常，都要复位 fetching 状态，
      // 否则列表会一直显示 Loading，且导入/同步/清空菜单被永久禁用（F-02）。
      setFetchingListStatus(id, false)
    }
  }

  return (
    visible
      ? <ConfirmAlert
          ref={alertRef}
          title={global.i18n.t('list_sort')}
          onConfirm={handleSort}
        >
          <View style={styles.renameContent}>
            <Title title={title} />
            <Form ref={formTypeRef} />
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
  title: {
    textAlign: 'center',
    // paddingTop: 15,
    paddingBottom: 25,
  },
  formSection: {
    marginBottom: 15,
  },
  formList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
})

