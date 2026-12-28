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

      // Every pick gets its own directory: reusing one fixed temp path made a
      // second pick overwrite a file that the first pick's caller was still
      // reading (same display name -> same destination path).
      const pickDir = `${TEMP_FILE_PATH}/pick-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const removePickDir = async() => {
        await unlink(pickDir).catch(() => {})
      }
      const file = await selectFile({
        extTypes: options.extensions,
        mimeTypes: options.mimeTypes,
        toPath: pickDir,
      })
      if (!file) return null

      const matchesExtension = options.extensions.some(ext => file.data.toLowerCase().endsWith(`.${ext}`))
      if (isUnmounted.current || !matchesExtension) {
        if (!isUnmounted.current) toast(global.i18n.t('storage_file_no_match'), 'long')
        await unlink(file.data).catch(() => {})
        await removePickDir()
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
