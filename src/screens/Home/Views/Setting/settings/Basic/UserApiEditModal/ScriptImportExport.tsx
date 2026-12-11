import { forwardRef, useImperativeHandle } from 'react'

import { USER_API_SOURCE_FILE_EXT_RXP } from '@/config/constant'
import { useSystemPicker } from '@/utils/hooks/useSystemPicker'
import { handleImportLocalFile } from './action'

export interface ScriptImportExportType {
  import: () => void
}

export default forwardRef<ScriptImportExportType, {}>((props, ref) => {
  const pick = useSystemPicker()

  useImperativeHandle(ref, () => ({
    import() {
      // Document providers can report JavaScript files with different MIME types.
      void pick({ extensions: USER_API_SOURCE_FILE_EXT_RXP, mimeTypes: ['*/*'] }).then(path => {
        if (path) handleImportLocalFile(path)
      })
    },
  }), [pick])

  return null
})
