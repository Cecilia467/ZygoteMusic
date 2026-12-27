import { readMetadata } from '@/utils/localMediaMetadata'
import { handleImportLxmcFile } from '@/screens/Home/Views/Setting/settings/Backup/actions'
import { handleImportLocalFile } from '@/screens/Home/Views/Setting/settings/Basic/UserApiEditModal/action'
import { type FileType } from '@/utils/fs'
import { confirmDialog } from '@/utils/tools'
import playerState from '@/store/player/state'
import { addTempPlayList } from '@/core/player/tempPlayList'
import { LIST_IDS } from '@/config/constant'
import { playNext } from '@/core/player/player'
import { buildLocalMusicInfo, buildLocalMusicInfoByFilePath } from '@/screens/Home/Views/Mylist/MyList/listAction'


export const handleFileLXMCAction = async(file: FileType) => {
  // The file type decides the flow: an "all data" backup restores lists +
  // settings + custom sources; list backups use the list import flow; each
  // flow shows its own overwrite confirmation. Read/parse/apply failures are
  // thrown so the caller can show an error dialog.
  await handleImportLxmcFile(file.path, file.name)
}

export const handleFileMusicAction = async(file: FileType) => {
  const info = await readMetadata(file.path)
  const isPlaying = !!playerState.playMusicInfo.musicInfo
  const musicInfo = info ? buildLocalMusicInfo(file.path, info) : buildLocalMusicInfoByFilePath(file)
  console.log(musicInfo)
  addTempPlayList([{ listId: LIST_IDS.PLAY_LATER, musicInfo, isTop: true }])
  if (isPlaying) void playNext()
}

export const handleFileJSAction = async(file: FileType) => {
  if (!(await confirmDialog({
    title: global.i18n.t('dialog_title_import_file'),
    message: global.i18n.t('deep_link_file_js_confirm_tip', { name: file.name }),
  }))) return

  handleImportLocalFile(file.path)
}
