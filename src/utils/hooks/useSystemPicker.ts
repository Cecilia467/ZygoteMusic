import { useCallback } from 'react'

import { selectFile, selectManagedFolder, unlink } from '@/utils/fs'
import { log } from '@/utils/log'
import { TEMP_FILE_PATH, toast } from '@/utils/tools'
import { useUnmounted } from './useUnmounted'

type PickerOptions =
  | { directory: true, persist?: boolean }
  | { directory?: false, extensions: string[], mimeTypes?: string[] }

export function useSystemPicker() {
  const isUnmounted = useUnmounted()

  return useCallback(async(options: PickerOptions): Promise<string | null> => {
    try {
      if (options.directory) {
        const dir = await selectManagedFolder(options.persist ?? true)
        return !isUnmounted.current && dir?.isDirectory ? dir.path : null
      }

      const file = await selectFile({
        extTypes: options.extensions,
        mimeTypes: options.mimeTypes,
        toPath: TEMP_FILE_PATH,
      })
      if (!file) return null

      const matchesExtension = options.extensions.some(ext => file.data.toLowerCase().endsWith(`.${ext}`))
      if (isUnmounted.current || !matchesExtension) {
        if (!isUnmounted.current) toast(global.i18n.t('storage_file_no_match'), 'long')
        await unlink(file.data).catch(() => {})
        return null
      }
      return file.data
    } catch (err) {
      if (!isUnmounted.current) {
        log.warn(`System picker failed: ${err instanceof Error ? err.message : String(err)}`)
        toast(global.i18n.t('storage_file_no_select_file_failed_tip'), 'long')
      }
      return null
    }
  }, [isUnmounted])
}
