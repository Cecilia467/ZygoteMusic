import { httpFetch } from '../../request'
import { decodeLyric } from './util'
import { decodeName } from '../../index'

const headExp = /^.*\[id:\$\w+\]\n/

const parseLyric = str => {
  str = str.replace(/\r/g, '')
  if (headExp.test(str)) str = str.replace(headExp, '')
  let trans = str.match(/\[language:([\w=\\/+]+)\]/)
  let lyric
  let rlyric
  let tlyric
  if (trans) {
    str = str.replace(/\[language:[\w=\\/+]+\]\n/, '')
    let json = JSON.parse(Buffer.from(trans[1], 'base64').toString())
    for (const item of json.content) {
      switch (item.type) {
        case 0:
          rlyric = item.lyricContent
          break
        case 1:
          tlyric = item.lyricContent
          break
      }
    }
  }
  let i = 0
  lyric = str.replace(/\[((\d+),\d+)\](.*)/g, (line, tag, start, words) => {
    let time = parseInt(start)
    let ms = (time % 1000).toString().padStart(3, '0')
    time /= 1000
    let m = parseInt(time / 60).toString().padStart(2, '0')
    time %= 60
    let s = parseInt(time).toString().padStart(2, '0')
    time = `${m}:${s}.${ms}`
    if (rlyric) rlyric[i] = `[${time}]${rlyric[i]?.join('') ?? ''}`
    if (tlyric) tlyric[i] = `[${time}]${tlyric[i]?.join('') ?? ''}`
    i++
    return `[${time}]${words.replace(/<-?\d+,-?\d+(?:,-?\d+)?>/g, '')}`
  })
  rlyric = rlyric ? rlyric.join('\n') : ''
  tlyric = tlyric ? tlyric.join('\n') : ''
  lyric = decodeName(lyric)
  rlyric = decodeName(rlyric)
  tlyric = decodeName(tlyric)
  return {
    lyric,
    tlyric,
    rlyric,
  }
}

export default {
  getIntv(interval) {
    if (!interval) return 0
    const intvArr = String(interval).trim().split(':')
    if (intvArr.length < 2 || intvArr.some(part => !/^\d+$/.test(part))) return 0
    let intv = 0
    let unit = 1
    while (intvArr.length) {
      intv += parseInt(intvArr.pop(), 10) * unit
      unit *= 60
    }
    // `interval` is `mm:ss`; Kugou's lyric search expects `timelength` in
    // milliseconds (same unit as `_interval` from search results).
    return parseInt(intv) * 1000
  },
  searchLyric(name, hash, time, tryNum = 0) {
    let requestObj = httpFetch(`http://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(name)}&hash=${hash}&timelength=${time}&lrctxt=1`, {
      headers: {
        'KG-RC': 1,
        'KG-THash': 'expand_search_manager.cpp:852736169:451',
        'User-Agent': 'KuGou2012-9020-ExpandSearchManager',
      },
    })
    requestObj.promise = requestObj.promise.then(({ body, statusCode }) => {
      if (statusCode !== 200) {
        if (tryNum > 5) return Promise.reject(new Error('歌词获取失败'))
        let tryRequestObj = this.searchLyric(name, hash, time, ++tryNum)
        requestObj.cancelHttp = tryRequestObj.cancelHttp.bind(tryRequestObj)
        return tryRequestObj.promise
      }
      if (Array.isArray(body?.candidates) && body.candidates.length) {
        let info = body.candidates[0]
        return { id: info.id, accessKey: info.accesskey, fmt: (info.krctype == 1 && info.contenttype != 1) ? 'krc' : 'lrc' }
      }
      return null
    })
    return requestObj
  },
  getLyricDownload(id, accessKey, fmt, tryNum = 0) {
    let requestObj = httpFetch(`http://lyrics.kugou.com/download?ver=1&client=pc&id=${id}&accesskey=${accessKey}&fmt=${fmt}&charset=utf8`, {
      headers: {
        'KG-RC': 1,
        'KG-THash': 'expand_search_manager.cpp:852736169:451',
        'User-Agent': 'KuGou2012-9020-ExpandSearchManager',
      },
    })
    requestObj.promise = requestObj.promise.then(({ body, statusCode }) => {
      if (statusCode !== 200) {
        if (tryNum > 5) return Promise.reject(new Error('歌词获取失败'))
        let tryRequestObj = this.getLyricDownload(id, accessKey, fmt, ++tryNum)
        requestObj.cancelHttp = tryRequestObj.cancelHttp.bind(tryRequestObj)
        return tryRequestObj.promise
      }

      switch (body.fmt) {
        case 'krc':
          return decodeLyric(body.content).then(result => parseLyric(result))
        case 'lrc':
          return {
            lyric: Buffer.from(body.content, 'base64').toString('utf-8'),
            tlyric: '',
            rlyric: '',
          }
        default:
          return Promise.reject(new Error(`未知歌词格式: ${body.fmt}`))
      }
    })

    return requestObj
  },
  getTime(songInfo) {
    const raw = Number(songInfo._interval)
    // New search results carry milliseconds; old saved/deeplink data may carry
    // seconds. Prefer the interval string whenever the raw value looks like
    // seconds, and never emit NaN.
    if (Number.isFinite(raw) && raw >= 10000) return raw
    const fromInterval = this.getIntv(songInfo.interval)
    if (fromInterval) return fromInterval
    return Number.isFinite(raw) && raw > 0 ? raw : 0
  },
  getLyric(songInfo, tryNum = 0) {
    let requestObj = this.searchLyric(songInfo.name, songInfo.hash, this.getTime(songInfo))

    requestObj.promise = requestObj.promise.then(result => {
      if (!result) return Promise.reject(new Error('Get lyric failed'))

      let requestObj2 = this.getLyricDownload(result.id, result.accessKey, result.fmt)

      requestObj.cancelHttp = requestObj2.cancelHttp.bind(requestObj2)

      return requestObj2.promise
    })
    return requestObj
  },
}
