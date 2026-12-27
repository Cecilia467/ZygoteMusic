import { forwardRef, useImperativeHandle } from 'react'

import { LXM_FILE_EXT_RXP } from '@/config/constant'
import { useSystemPicker } from '@/utils/hooks/useSystemPicker'
import { handleExportList, handleImportList } from './actions'

export interface ListImportExportType {
  import: () => void
  export: () => void
}

export default forwardRef<ListImportExportType, {}>((props, ref) => {
  const pick = useSystemPicker()

  useImperativeHandle(ref, () => ({
    import() {
      void pick({ extensions: LXM_FILE_EXT_RXP, mimeTypes: ['*/*'] }).then(path => {
        if (path) void handleImportList(path)
      })
    },
    export() {
      void pick({ directory: true }).then(path => {
        if (path) handleExportList(path)
      })
    },
  }), [pick])

  return null
})
