import { forwardRef, useImperativeHandle } from 'react'

import { LXM_FILE_EXT_RXP } from '@/config/constant'
import { useSystemPicker } from '@/utils/hooks/useSystemPicker'
import { handleExport, handleImport, handleImportMediaFile } from './listAction'

export interface ListImportExportType {
  import: (listInfo: LX.List.MyListInfo, index: number) => void
  export: (listInfo: LX.List.MyListInfo, index: number) => void
  selectFile: (listInfo: LX.List.MyListInfo, index: number) => void
}

export default forwardRef<ListImportExportType, {}>((props, ref) => {
  const pick = useSystemPicker()

  useImperativeHandle(ref, () => ({
    import(listInfo, index) {
      // Backup extensions such as .lxmc may lack a system MIME type.
      void pick({ extensions: LXM_FILE_EXT_RXP, mimeTypes: ['*/*'] }).then(path => {
        if (path) handleImport(path, index)
      })
    },
    export(listInfo) {
      void pick({ directory: true }).then(path => {
        if (path) handleExport(listInfo, path)
      })
    },
    selectFile(listInfo) {
      void pick({ directory: true }).then(async path => {
        if (path) await handleImportMediaFile(listInfo, path)
      })
    },
  }), [pick])

  return null
})
