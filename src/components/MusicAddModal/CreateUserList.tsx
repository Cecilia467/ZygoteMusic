import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { confirmDialog } from '@/utils/tools'
import { useI18n } from '@/lang'
import { createUserList } from '@/core/list'
import listState from '@/store/list/state'

export default function CreateUserList() {
  const [name, setName] = useState<string | null>(null)
  const t = useI18n()

  const handleBlur = async() => {
    const value = name?.trim()
    setName(null)
    if (!value || (listState.userList.some(l => l.name === value) && !(await confirmDialog({
      title: t('list_create'),
      message: t('list_duplicate_tip'),
    })))) return
    void createUserList(listState.userList.length, [{ id: `userlist_${Date.now()}`, name: value, locationUpdateTime: null }])
  }

  return name == null
    ? <Button variant="outline" size="sm" onPress={() => { setName('') }}>{t('list_create')}</Button>
    : (
        <Input
          autoFocus
          submitBehavior="blurAndSubmit"
          placeholder={t('list_create_input_placeholder')}
          value={name}
          onChangeText={setName}
          onBlur={handleBlur}
          className="h-9 text-center"
        />
      )
}
