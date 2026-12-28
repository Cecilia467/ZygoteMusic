import { Platform, ToastAndroid, BackHandler, Linking, Dimensions, Appearance, AppState, StyleSheet, type ScaledSize, type ViewStyle, type TextStyle, type ImageStyle } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import { storageDataPrefix } from '@/config/constant'
import { gzipFile, readFile, temporaryDirectoryPath, unGzipFile, unlink, writeFile } from '@/utils/fs'
import { getSystemLocales, isIgnoringBatteryOptimization, isNotificationsEnabled, requestNotificationPermission, requestIgnoreBatteryOptimization, shareText } from '@/utils/nativeModules/utils'
import musicSdk from '@/utils/musicSdk'
import { getData, removeData, saveData } from '@/plugins/storage'
import BackgroundTimer from 'react-native-background-timer'
import { scaleSizeH, scaleSizeW, setSpText } from './pixelRatio'
import { toOldMusicInfo } from './index'
import { showAlert } from './alert'
import { stringMd5 } from 'react-native-quick-md5'
import { windowSizeTools } from '@/utils/windowSizeTools'
import { isHorizontalMode } from './layoutMode'


// https://stackoverflow.com/a/47349998
export const getDeviceLanguage = async(): Promise<string | null> => {
  const locale = await getSystemLocales()
  if (!locale) return locale
  const normalized = String(locale).trim().toLowerCase().replace(/-/g, '_')
  if (!normalized) return ''
  // The app ships zh_cn / zh_tw / en_us. Map the other Chinese system locales
  // to the closest available translation instead of falling back to English.
  if (normalized === 'zh' || normalized === 'zh_cn' || normalized === 'zh_sg' || normalized === 'zh_hans' || normalized.startsWith('zh_hans_')) return 'zh_cn'
  if (normalized === 'zh_tw' || normalized === 'zh_hk' || normalized === 'zh_mo' || normalized === 'zh_hant' || normalized.startsWith('zh_hant_')) return 'zh_tw'
  return normalized
}


export const isAndroid = Platform.OS === 'android'
// @ts-expect-error
export const osVer = Platform.constants.Release as string

export const isActive = () => AppState.currentState == 'active'

export const TEMP_FILE_PATH = temporaryDirectoryPath + '/tempFile'

/**
 * 显示toast
 * @param message 消息
 * @param duration 时长
 * @param position 位置
 */
export const toast = (message: string, duration: 'long' | 'short' = 'short', position: 'top' | 'center' | 'bottom' = 'bottom') => {
  let _duration
  switch (duration) {
    case 'long':
      _duration = ToastAndroid.LONG
      break
    case 'short':
    default:
      _duration = ToastAndroid.SHORT
      break
  }
  let _position
  let offset: number
  switch (position) {
    case 'top':
      _position = ToastAndroid.TOP
      offset = 120
      break
    case 'center':
      _position = ToastAndroid.CENTER
      offset = 0
      break
    case 'bottom':
    default:
      _position = ToastAndroid.BOTTOM
      offset = 120
      break
  }
  ToastAndroid.showWithGravityAndOffset(message, _duration, _position, 0, offset)
}

export const openUrl = async(url: string): Promise<void> => {
  if (!await Linking.canOpenURL(url)) return
  await Linking.openURL(url)
}

const builtinApiSourceIds: string[] = (musicSdk as unknown as { sources?: Array<{ id: string }> }).sources?.map(item => item.id) ?? []

/**
 * 是否为内置音源（kw/kg/tx/wy/mg）。内置 SDK 的 getMusicUrl 由各源自身实现提供。
 */
export const isBuiltinApiSource = (source: LX.Source): boolean => {
  if (source == 'local') return true
  return builtinApiSourceIds.includes(source) && typeof (musicSdk as unknown as Record<string, { getMusicUrl?: unknown } | undefined>)[source]?.getMusicUrl == 'function'
}

/**
 * 当前选中的音源 API 是否支持播放该来源的歌曲。
 *
 * - 自定义音源：由脚本 init 声明的 sources 写入 `global.lx.qualityList`，按 key 判断；
 * - 内置音源：即使 `qualityList` 尚未填充（例如启动/切换的瞬间），内置 SDK 自身也提供
 *   getMusicUrl，因此按内置源判断，保证跨源回退与“我的列表”支持状态不会误判。
 */
export const isApiSourceSupported = (source: LX.Source): boolean => {
  if (source == 'local') return true
  if (global.lx.qualityList?.[source] != null) return true
  return isBuiltinApiSource(source)
}

export const assertApiSupport = (source: LX.Source): boolean => {
  return isApiSourceSupported(source)
}

export const exitApp = () => {
  BackHandler.exitApp()
}

export const handleSaveFile = async(path: string, data: any) => {
  // Unique temp name: two overlapping exports/imports must never share tempFile.json.
  const tempFilePath = `${temporaryDirectoryPath}/tempFile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
  try {
    await writeFile(tempFilePath, JSON.stringify(data))
    await gzipFile(tempFilePath, path)
  } finally {
    await unlink(tempFilePath).catch(() => {})
  }
}
const parseBackupJson = (text: string): unknown => {
  // UTF-8 BOM (common on Windows editors) is rejected by JSON.parse.
  return JSON.parse(String(text ?? '').replace(/^\uFEFF/, ''))
}
const decodeBackupData = (text: string): unknown => {
  let data = parseBackupJson(text)

  // 修复PC v1.14.0出现的导出数据被序列化两次的问题
  if (typeof data != 'object') {
    try {
      data = parseBackupJson(data as string)
    } catch (err) {
      return data
    }
  }
  return data
}
export const handleReadFile = async<T = unknown>(path: string, isJSON?: boolean): Promise<T> => {
  const lowerPath = path.toLowerCase()
  // The system picker matches extensions case-insensitively, so an uppercase
  // `.JSON` file must be read as plain JSON too instead of being ungzipped.
  const knownJSON = lowerPath.endsWith('.json')
  const knownGzip = lowerPath.endsWith('.lxmc') || lowerPath.endsWith('.bin') || lowerPath.endsWith('.gz')
  const readPlain = async(): Promise<unknown> => decodeBackupData(await readFile(path))
  const readGzip = async(): Promise<unknown> => {
    const tempFilePath = `${temporaryDirectoryPath}/tempFile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
    try {
      await unGzipFile(path, tempFilePath)
      return decodeBackupData(await readFile(tempFilePath))
    } finally {
      await unlink(tempFilePath).catch(() => {})
    }
  }
  if (isJSON === true) return await readPlain() as T
  if (isJSON === false) return await readGzip() as T
  // `content://`/SAF URIs often have no usable extension, and renamed files
  // may not match their content. Prefer the extension when known and fall
  // back to the other format; this fixes `.json` backups behind content://
  // being sent to unGzipFile and vice versa.
  const preferPlain = knownJSON || !knownGzip
  try {
    return await (preferPlain ? readPlain() : readGzip()) as T
  } catch (err) {
    try {
      return await (preferPlain ? readGzip() : readPlain()) as T
    } catch {
      throw err
    }
  }
}

export const confirmDialog = async({
  title = '',
  message = '',
  cancelButtonText = global.i18n.t('dialog_cancel'),
  confirmButtonText = global.i18n.t('dialog_confirm'),
  bgClose = true,
  onBusy,
}: {
  title?: string
  message?: string
  cancelButtonText?: string
  confirmButtonText?: string
  bgClose?: boolean
  /** Called when another alert was already open and this one was skipped. */
  onBusy?: () => void
}) => {
  const result = await showAlert({
    title,
    message,
    bgClose,
    cancelValue: 'cancel',
    busyValue: 'busy',
    actions: [
      { text: cancelButtonText, variant: 'outline', value: 'cancel' },
      { text: confirmButtonText, variant: 'default', value: 'confirm' },
    ],
  })
  if (result === 'busy') {
    onBusy?.()
    return false
  }
  return result === 'confirm'
}

export const tipDialog = async({
  title = '',
  message = '',
  btnText = global.i18n.t('dialog_confirm'),
  bgClose = true,
}) => {
  return await showAlert({
    title,
    message,
    bgClose,
    cancelValue: 'confirm',
    busyValue: 'busy',
    actions: [
      { text: btnText, variant: 'default', value: 'confirm' },
    ],
  })
}

export const clipboardWriteText = (str: string) => {
  Clipboard.setString(str)
}


export const checkNotificationPermission = async() => {
  const isHide = await getData(storageDataPrefix.notificationTipEnable)
  if (isHide != null) return
  const enabled = await isNotificationsEnabled()
  if (enabled) return
  const result = await showAlert({
    title: global.i18n.t('notifications_check_title'),
    message: global.i18n.t('notifications_check_tip'),
    cancelValue: 'decline',
    busyValue: 'busy',
    actions: [
      { text: global.i18n.t('never_show'), variant: 'ghost', value: 'never' },
      { text: global.i18n.t('disagree'), variant: 'outline', value: 'decline' },
      { text: global.i18n.t('agree_go'), variant: 'default', value: 'accept' },
    ],
  })
  switch (result) {
    case 'busy':
      return
    case 'never':
      await saveData(storageDataPrefix.notificationTipEnable, '1')
      toast(global.i18n.t('disagree_tip'))
      return
    case 'accept': {
      await new Promise<void>(resolve => { requestAnimationFrame(() => { resolve() }) })
      const granted = await requestNotificationPermission()
      if (!granted) toast(global.i18n.t('disagree_tip'))
      return
    }
    default:
      toast(global.i18n.t('disagree_tip'))
  }
}


export const checkIgnoringBatteryOptimization = async() => {
  const isHide = await getData(storageDataPrefix.ignoringBatteryOptimizationTipEnable)
  if (isHide != null) return
  const enabled = await isIgnoringBatteryOptimization()
  if (enabled) return
  const result = await showAlert({
    title: global.i18n.t('ignoring_battery_optimization_check_title'),
    message: global.i18n.t('ignoring_battery_optimization_check_tip'),
    cancelValue: 'decline',
    busyValue: 'busy',
    actions: [
      { text: global.i18n.t('never_show'), variant: 'ghost', value: 'never' },
      { text: global.i18n.t('disagree'), variant: 'outline', value: 'decline' },
      { text: global.i18n.t('agree_to'), variant: 'default', value: 'accept' },
    ],
  })
  switch (result) {
    case 'busy':
      return
    case 'never':
      await saveData(storageDataPrefix.ignoringBatteryOptimizationTipEnable, '1')
      toast(global.i18n.t('disagree_tip'))
      return
    case 'accept': {
      await new Promise<void>(resolve => { requestAnimationFrame(() => { resolve() }) })
      const granted = await requestIgnoreBatteryOptimization()
      if (!granted) toast(global.i18n.t('disagree_tip'))
      return
    }
    default:
      toast(global.i18n.t('disagree_tip'))
  }
}
export const resetNotificationPermissionCheck = async() => {
  return removeData(storageDataPrefix.notificationTipEnable)
}
export const resetIgnoringBatteryOptimizationCheck = async() => {
  return removeData(storageDataPrefix.ignoringBatteryOptimizationTipEnable)
}

export const formatMusicName = (format: string, name: string, singer: string) => {
  // Use a function replacer so `$&`/`$'`/`$$` inside a song/singer name are
  // kept literally, and replace all placeholders in a single pass so a value
  // containing the other placeholder (e.g. singer "歌名...") is not rewritten.
  const values: Record<string, string> = {
    歌手: String(singer ?? ''),
    歌名: String(name ?? ''),
  }
  return String(format ?? '').replace(/歌手|歌名/g, token => values[token] ?? token)
}

export const shareMusic = (shareType: LX.ShareType, downloadFileName: LX.AppSetting['download.fileName'], musicInfo: LX.Music.MusicInfo) => {
  const name = musicInfo.name
  const singer = musicInfo.singer
  // `musicSdk.xm` exists but has no detail-page method; optional chaining on
  // the SDK object alone does not guard a missing method.
  const sdk = musicInfo.source == 'local'
    ? null
    : musicSdk[musicInfo.source] as { getMusicDetailPageUrl?: (info: any) => string } | undefined
  const detailUrl = typeof sdk?.getMusicDetailPageUrl === 'function'
    ? sdk.getMusicDetailPageUrl(toOldMusicInfo(musicInfo)) ?? ''
    : ''
  const musicTitle = formatMusicName(downloadFileName, name, singer)
  switch (shareType) {
    case 'system':
      void shareText(global.i18n.t('share_card_title_music', { name }), global.i18n.t('share_title_music'), `${musicTitle.replace(/\s/g, '')}${detailUrl ? '\n' + detailUrl : ''}`)
      break
    case 'clipboard':
      clipboardWriteText(`${musicTitle}${detailUrl ? '\n' + detailUrl : ''}`)
      toast(global.i18n.t('copy_name_tip'))
      break
  }
}

export const onDimensionChange = (handler: (info: { window: ScaledSize, screen: ScaledSize }) => void) => {
  return Dimensions.addEventListener('change', handler)
}


export const getAppearance = () => {
  return Appearance.getColorScheme() ?? 'light'
}

export const onAppearanceChange = (callback: (colorScheme: Parameters<Parameters<typeof Appearance['addChangeListener']>[0]>[0]['colorScheme']) => void) => {
  return Appearance.addChangeListener(({ colorScheme }) => {
    callback(colorScheme)
  })
}

let isSupportedAutoTheme: boolean | null = null
export const getIsSupportedAutoTheme = () => {
  if (isSupportedAutoTheme == null) {
    const osVerNum = parseInt(osVer)
    isSupportedAutoTheme = isAndroid
      ? osVerNum >= 5
      : osVerNum >= 13
  }
  return isSupportedAutoTheme
}


export const showImportTip = (type: string) => {
  let message
  switch (type) {
    case 'defautlList':
    case 'playList':
    case 'playList_v2':
      message = global.i18n.t('list_import_tip__playlist')
      break
    case 'setting':
    case 'setting_v2':
      message = global.i18n.t('list_import_tip__setting')
      break
    case 'allData':
    case 'allData_v2':
      message = global.i18n.t('list_import_tip__alldata')
      break
    case 'playListPart':
    case 'playListPart_v2':
      message = global.i18n.t('list_import_tip__playlist_part')
      break

    default:
      message = global.i18n.t('list_import_tip__unknown')
      break
  }
  void tipDialog({
    title: global.i18n.t('list_import_tip__failed'),
    message,
    btnText: global.i18n.t('ok'),
  })
}


/**
 * 生成节流函数
 * @param fn 回调
 * @param delay 延迟
 * @returns
 */
export function throttleBackgroundTimer<Args extends any[]>(fn: (...args: Args) => void | Promise<void>, delay = 100) {
  let timer: number | null = null
  let _args: Args
  return (...args: Args) => {
    _args = args
    if (timer) return
    timer = BackgroundTimer.setTimeout(() => {
      timer = null
      void Promise.resolve().then(async() => fn(..._args)).catch((err) => {
        console.warn('background throttled callback failed', err)
      })
    }, delay)
  }
}

/**
 * 生成防抖函数
 * @param fn 回调
 * @param delay 延迟
 * @returns
 */
export function debounceBackgroundTimer<Args extends any[]>(fn: (...args: Args) => void | Promise<void>, delay = 100) {
  let timer: number | null = null
  let _args: Args
  return (...args: Args) => {
    _args = args
    if (timer) BackgroundTimer.clearTimeout(timer)
    timer = BackgroundTimer.setTimeout(() => {
      timer = null
      void Promise.resolve().then(async() => fn(..._args)).catch((err) => {
        console.warn('background debounced callback failed', err)
      })
    }, delay)
  }
}

type Style = ViewStyle & TextStyle & ImageStyle
const trasformeProps: Array<keyof Style> = [
  'fontSize',
  'lineHeight',
  // 'margin',
  // 'marginLeft',
  // 'marginRight',
  // 'marginTop',
  // 'marginBottom',
  // 'padding',
  // 'paddingLeft',
  // 'paddingRight',
  // 'paddingTop',
  // 'paddingBottom',
  'left',
  'right',
  'top',
  'bottom',
]
type NativeStyle = ViewStyle | TextStyle | ImageStyle

export const trasformeStyle = <T extends NativeStyle>(styles: T): T => {
  const newStyle: Record<string, unknown> = { ...styles }

  for (const [p, v] of Object.entries(newStyle)) {
    if (typeof v != 'number') continue
    switch (p) {
      case 'height':
      case 'minHeight':
      case 'marginTop':
      case 'marginBottom':
      case 'paddingTop':
      case 'paddingBottom':
      case 'paddingVertical':
        newStyle[p] = scaleSizeH(v)
        break
      case 'width':
      case 'minWidth':
      case 'marginLeft':
      case 'marginRight':
      case 'paddingLeft':
      case 'paddingRight':
      case 'paddingHorizontal':
      case 'gap':
        newStyle[p] = scaleSizeW(v)
        break
      case 'padding':
        newStyle.paddingRight = newStyle.paddingLeft = scaleSizeW(v)
        newStyle.paddingBottom = newStyle.paddingTop = scaleSizeH(v)
        break
      case 'margin':
        newStyle.marginRight = newStyle.marginLeft = scaleSizeW(v)
        newStyle.marginBottom = newStyle.marginTop = scaleSizeH(v)
        break
      default:
        if (trasformeProps.includes(p as keyof Style)) newStyle[p] = setSpText(v)
        break
    }
  }
  return newStyle as T
}

export const createStyle = <T extends Record<string, NativeStyle>>(styles: T): T => {
  const newStyle: Record<string, NativeStyle> = { ...styles }
  for (const name in newStyle) {
    newStyle[name] = trasformeStyle(newStyle[name])
  }
  return StyleSheet.create(newStyle) as T
}

export { isHorizontalMode, isWideLayout } from './layoutMode'


export interface RowInfo {
  rowNum: number | undefined
  rowWidth: `${number}%`
}

export type RowInfoType = 'full' | 'medium'

export const getRowInfo = (type: RowInfoType = 'full'): RowInfo => {
  const win = windowSizeTools.getSize()
  let isMultiRow = isHorizontalMode(win.width, win.height)
  if (type == 'medium' && win.width / win.height < 1.8) isMultiRow = false
  return {
    rowNum: isMultiRow ? 2 : undefined,
    rowWidth: isMultiRow ? '50%' : '100%',
  }
}

export const toMD5 = stringMd5

/**
 * Position for a popup menu anchored to a button.
 *
 * Uses the button's DOM rect when available. Some WebViews (EdgeHTML) do not
 * deliver react-native-web's async `measure()` callback reliably, which made
 * every "more" / dropdown menu silently fail to open; the press event
 * coordinates are a safe fallback so the menu always appears.
 */
export const getMenuPosition = (event?: any, ref?: any): { x: number, y: number, w: number, h: number } => {
  const node = ref?.current ?? ref
  let rect: { left: number, top: number, width: number, height: number } | null = null
  try {
    if (node && typeof node.getBoundingClientRect === 'function') rect = node.getBoundingClientRect()
  } catch {}
  if (rect && (rect.width > 0 || rect.height > 0)) {
    return { x: Math.ceil(rect.left), y: Math.ceil(rect.top), w: Math.ceil(rect.width), h: Math.ceil(rect.height) }
  }
  const native = event?.nativeEvent ?? event
  let px = Number(native?.pageX)
  let py = Number(native?.pageY)
  if (!Number.isFinite(px) || !Number.isFinite(py)) {
    px = Number(native?.clientX)
    py = Number(native?.clientY)
  }
  if (!Number.isFinite(px) || !Number.isFinite(py)) {
    px = 0
    py = 0
  }
  return { x: Math.ceil(px), y: Math.ceil(py), w: 1, h: 1 }
}

export const remoteLyricTip = async() => {
  const isRead = await getData<boolean>(storageDataPrefix.remoteLyricTip)
  if (isRead) return

  return tipDialog({
    title: '安全提示',
    message: '若在驾驶过程中使用远程歌词功能，请遵守交通法规并注意行车安全。',
    btnText: '我知道了',
    bgClose: true,
  }).then((result) => {
    // Do not mark the safety tip as read when the alert was skipped because
    // another alert was already open (busy).
    if (result === 'confirm') void saveData(storageDataPrefix.remoteLyricTip, true)
  })
}
