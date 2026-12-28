import { type InitParams, onScriptAction, sendAction, type ResponseParams, type UpdateInfoParams, type RequestParams } from '@/utils/nativeModules/userApi'
import { log, setUserApiList, setUserApiStatus } from '@/core/userApi'
import settingState from '@/store/setting/state'
import BackgroundTimer from 'react-native-background-timer'
import { fetchData } from './request'
import { getUserApiList } from '@/utils/data'
import { confirmDialog, openUrl, tipDialog } from '@/utils/tools'


export default async(setting: LX.AppSetting) => {
  const userApiRequestMap = new Map<string, { resolve: (value: ResponseParams['result']) => void, reject: (error: Error) => void, timeout: number }>()
  const scriptRequestMap = new Map<string, { request: Promise<any>, abort: () => void, state: { aborted: boolean } }>()

  const cancelRequest = (requestKey: string, message: string) => {
    const target = scriptRequestMap.get(requestKey)
    if (!target) return
    target.state.aborted = true
    scriptRequestMap.delete(requestKey)
    target.abort()
    // Tell the script why the request ended (the raw abort error would just be
    // "Aborted"), and make sure the aborted fetch does not send a second,
    // differently-worded response for the same key.
    sendAction('response', {
      error: message || 'request canceled',
      requestKey,
      response: null,
    })
  }
  const sendScriptRequest = (requestKey: string, url: string, options: RequestParams['options']) => {
    const state = { aborted: false }
    const req = fetchData(url, options)
    const entry = { request: req.request, abort: () => { req.abort() }, state }
    req.request.then(response => {
      if (state.aborted) return
      // 脚本还可能检查更新、探测或切换线路。单次 HTTP 响应不是音源最终解析结果。
      if (response.statusCode >= 400) log.info(`音源子请求 HTTP ${response.statusCode}`)
      sendAction('response', {
        error: null,
        requestKey,
        response,
      })
    }).catch(err => {
      if (state.aborted) return
      sendAction('response', {
        error: err.message,
        requestKey,
        response: null,
      })
    }).finally(() => {
      if (scriptRequestMap.get(requestKey) === entry) scriptRequestMap.delete(requestKey)
    })
    scriptRequestMap.set(requestKey, entry)
  }
  const sendUserApiRequest = async(data: LX.UserApi.UserApiRequestParams) => {
    const handleApiUpdate = () => {
      const target = userApiRequestMap.get(data.requestKey)
      if (!target) return
      userApiRequestMap.delete(data.requestKey)
      BackgroundTimer.clearTimeout(target.timeout)
      target.reject(new Error('request failed'))
    }
    const requestPromise = new Promise<ResponseParams['result']>((resolve, reject) => {
      userApiRequestMap.set(data.requestKey, {
        resolve,
        reject,
        timeout: BackgroundTimer.setTimeout(() => {
          const target = userApiRequestMap.get(data.requestKey)
          if (!target) return
          userApiRequestMap.delete(data.requestKey)
          target.reject(new Error('request timeout'))
        }, 20_000),
      })
      try {
        sendAction('request', data)
      } catch (err) {
        reject(err)
      }
    }).finally(() => {
      const target = userApiRequestMap.get(data.requestKey)
      if (target) {
        BackgroundTimer.clearTimeout(target.timeout)
        userApiRequestMap.delete(data.requestKey)
      }
      global.state_event.off('apiSourceUpdated', handleApiUpdate)
    })
    global.state_event.on('apiSourceUpdated', handleApiUpdate)
    return requestPromise
  }
  const handleUserApiResponse = ({ status, result, requestKey, errorMessage }: ResponseParams) => {
    const target = userApiRequestMap.get(requestKey)
    if (!target) return
    userApiRequestMap.delete(requestKey)
    BackgroundTimer.clearTimeout(target.timeout)
    if (status) target.resolve(result)
    else {
      const message = errorMessage?.trim() ? errorMessage.trim() : '音源解析失败：脚本未返回音频链接'
      log.error(message)
      target.reject(new Error(message))
    }
  }
  const handleStateChange = ({ status, errorMessage, info }: InitParams) => {
    // console.log(status, message, info)
    // A late init event from a previously selected source must not overwrite
    // the status text of the source that is active now.
    if (!info) {
      setUserApiStatus(status, errorMessage)
      return
    }
    if (info.id !== settingState.setting['common.apiSource']) return
    // 旧脚本迟到的失败事件没有 script id（preload 侧失败事件不带 id），会被
    // nativeModules 补成当前源。若当前源已经结算成功，直接忽略，避免把成功
    // 状态改成失败并弹出错误框。
    if (!status && global.lx.apiInitPromise[1]) return
    setUserApiStatus(status, errorMessage)
    let failed = !status
    let failureMessage = errorMessage
    if (status) {
      let apis: Record<string, { getMusicUrl?: (...args: any[]) => any, getLyric?: (...args: any[]) => any, getPic?: (...args: any[]) => any }> = {}
      let qualitys: LX.QualityList = {}
      if (info.sources) {
        for (const [source, { actions, type, qualitys: sourceQualitys }] of Object.entries(info.sources)) {
          if (type != 'music') continue
          apis[source as LX.Source] = {}
          for (const action of actions) {
            switch (action) {
              case 'musicUrl':
                apis[source].getMusicUrl = (songInfo: LX.Music.MusicInfo, type: LX.Quality) => {
                  const requestKey = `request__${Math.random().toString().substring(2)}`
                  return {
                    canceleFn() {
                      // userApiRequestCancel(requestKey)
                    },
                    promise: sendUserApiRequest({
                      requestKey,
                      data: {
                        source,
                        action: 'musicUrl',
                        info: {
                          type,
                          musicInfo: songInfo,
                        },
                      },
                      // eslint-disable-next-line @typescript-eslint/promise-function-async
                    }).then(res => {
                      // console.log(res)
                      return { type, url: res.data.url }
                    }).catch(err => {
                      console.log(err.message)
                      throw err
                    }),
                  }
                }
                break
              case 'lyric':
                apis[source].getLyric = (songInfo: LX.Music.MusicInfo) => {
                  const requestKey = `request__${Math.random().toString().substring(2)}`
                  return {
                    canceleFn() {
                      // userApiRequestCancel(requestKey)
                    },
                    promise: sendUserApiRequest({
                      requestKey,
                      data: {
                        source,
                        action: 'lyric',
                        info: {
                          type,
                          musicInfo: songInfo,
                        },
                      },
                      // eslint-disable-next-line @typescript-eslint/promise-function-async
                    }).then(res => {
                      // console.log(res)
                      return res.data
                    }).catch(async err => {
                      console.log(err.message)
                      return Promise.reject(err)
                    }),
                  }
                }
                break
              case 'pic':
                apis[source].getPic = (songInfo: LX.Music.MusicInfo) => {
                  const requestKey = `request__${Math.random().toString().substring(2)}`
                  return {
                    canceleFn() {
                      // userApiRequestCancel(requestKey)
                    },
                    promise: sendUserApiRequest({
                      requestKey,
                      data: {
                        source,
                        action: 'pic',
                        info: {
                          type,
                          musicInfo: songInfo,
                        },
                      },
                      // eslint-disable-next-line @typescript-eslint/promise-function-async
                    }).then(res => {
                      // console.log(res)
                      return res.data
                    }).catch(async err => {
                      console.log(err.message)
                      return Promise.reject(err)
                    }),
                  }
                }
                break
              default:
                break
            }
          }
          qualitys[source as LX.Source] = sourceQualitys
        }
      }
      // 脚本 init 成功但未声明任何可播放 source 时不能把 apiInitPromise 结算为
      // true：否则后续播放会拿不到 apis[source].getMusicUrl，只能抛 TypeError。
      if (Object.values(apis).some(api => typeof api.getMusicUrl === 'function')) {
        global.lx.qualityList = qualitys
        global.lx.apis = apis
        // NOTE: do not emit apiSourceUpdated here. The source switch already
        // emitted it (core/apiSource.ts) to abort in-flight requests; emitting
        // again after init would reject requests started after init resolved.
      } else {
        failed = true
        failureMessage ||= 'No usable music source declared'
      }
    }
    if (failed) {
      setUserApiStatus(false, failureMessage)
      if (failureMessage) {
        void tipDialog({
          title: global.i18n.t('dialog_title_source_init_failed'),
          message: `${global.i18n.t('user_api__init_failed_alert', { name: info.name })}\n${failureMessage}`,
          // selection: true,
          btnText: global.i18n.t('ok'),
        })
      }
      // 失败后与超时路径一致回退到可用内置源。必须在结算 apiInitPromise 前
      // 调用：内置源分支会复用同一个 pending Promise 并把它结算为 true，
      // 这样正在等待音源就绪的播放请求可以直接继续，而不是收到 false。
      try {
        const fallback = (global.lx as unknown as { fallbackToBuiltinApiSource?: () => void }).fallbackToBuiltinApiSource
        if (typeof fallback === 'function') fallback()
      } catch (err) {
        console.warn('fallback to builtin api source failed', err)
      }
    }
    if (!global.lx.apiInitPromise[1]) global.lx.apiInitPromise[2](!failed)
  }
  const showUpdateAlert = ({ name, log, updateUrl }: UpdateInfoParams) => {
    if (updateUrl) {
      void confirmDialog({
        title: global.i18n.t('dialog_title_source_update'),
        message: `${global.i18n.t('user_api_update_alert', { name })}\n${log}`,
        // selection: true,
        // showCancel: true,
        confirmButtonText: global.i18n.t('user_api_update_alert_open_url'),
        cancelButtonText: global.i18n.t('close'),
      }).then(confirm => {
        if (!confirm) return
        setTimeout(() => {
          void openUrl(updateUrl)
        }, 300)
      })
    } else {
      void tipDialog({
        title: global.i18n.t('dialog_title_source_update'),
        message: `${global.i18n.t('user_api_update_alert', { name })}\n${log}`,
        // selection: true,
        btnText: global.i18n.t('ok'),
      })
    }
  }

  onScriptAction((event) => {
    // console.log('script actuon: ', event)
    switch (event.action) {
      case 'init':
        if ((event as unknown as { errorMessage?: string }).errorMessage) event.data.errorMessage = (event as unknown as { errorMessage: string }).errorMessage
        handleStateChange(event.data)
        break
      case 'response':
        handleUserApiResponse(event.data)
        break
      case 'request':
        sendScriptRequest(event.data.requestKey, event.data.url, event.data.options)
        break
      case 'cancelRequest':
        cancelRequest(event.data, 'request canceled')
        break
      case 'showUpdateAlert':
        showUpdateAlert(event.data)
        break
      case 'log':
        switch ((event as unknown as { type: keyof typeof log }).type) {
          case 'log':
          case 'info':
            log.info((event as unknown as { log: string }).log)
            break
          case 'error':
            log.error((event as unknown as { log: string }).log)
            break
          case 'warn':
            log.warn((event as unknown as { log: string }).log)
            break
          default:
            break
        }
        break
      default:
        break
    }
  })

  const list = await getUserApiList()
  // 已有音源但未选择时，自动选中第一个可用音源
  if (!setting['common.apiSource'] && list.length) setting['common.apiSource'] = list[0].id
  setUserApiList(list)
}
