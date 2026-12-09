import { log } from '@/utils/log'

/**
 * 全局 JS 异常记录。
 * 不再引入 react-native-exception-handler：它会用原生 QUIT / RELAUNCH 页面
 * 接管所有异常，既与界面风格不一致，也会掩盖真正的错误来源。
 * 这里只记录错误日志，便于在“设置-错误日志”中排查。
 */
const handleError = (e: Error, isFatal?: boolean) => {
  try {
    log.error(`${isFatal ? 'Fatal: ' : ''}${e?.stack ?? e?.message ?? String(e)}`)
  } catch {}
  console.error(e)
}

if (process.env.NODE_ENV !== 'development') {
  const errorUtils = (global as any).ErrorUtils
  if (errorUtils?.setGlobalHandler) {
    errorUtils.setGlobalHandler((e: Error, isFatal?: boolean) => {
      handleError(e, isFatal)
    })
  }
}
