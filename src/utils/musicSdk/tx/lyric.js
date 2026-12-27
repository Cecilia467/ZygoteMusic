import { httpFetch } from '../../request'
import getMusicInfo from './musicInfo'
import { decodeQrc } from './qrcDecode'
import { decodeName } from '../../index'

const songIdMap = new Map()
const promises = new Map()
export const decodeLyric = async(lrc, tlrc, rlrc) => ({
  lyric: await decodeQrc(lrc),
  tlyric: await decodeQrc(tlrc),
  rlyric: await decodeQrc(rlrc),
})


const parseTools = {
  rxps: {
    info: /^{"/,
    lineTime: /^\[(\d+),\d+\]/,
    lineTime2: /^\[([\d:.]+)\]/,
    wordTimeAll: /(\(\d+,\d+\))/g,
    timeLabelFixRxp: /(?:\.0+|0+)$/,
  },
  msFormat(timeMs) {
    if (Number.isNaN(timeMs)) return ''
    let ms = timeMs % 1000
    timeMs /= 1000
    let m = parseInt(timeMs / 60).toString().padStart(2, '0')
    timeMs %= 60
    let s = parseInt(timeMs).toString().padStart(2, '0')
    return `[${m}:${s}.${String(ms).padStart(3, '0')}]`
  },
  parseLyric(lrc) {
    lrc = lrc.trim()
    lrc = lrc.replace(/\r/g, '')
    if (!lrc) return ''
    const lines = lrc.split('\n')

    const lrcLines = []

    for (let line of lines) {
      line = line.trim()
      let result = this.rxps.lineTime.exec(line)
      if (!result) {
        if (line.startsWith('[offset')) lrcLines.push(line)
        if (this.rxps.lineTime2.test(line)) lrcLines.push(line)
        continue
      }

      const startMsTime = parseInt(result[1])
      const startTimeStr = this.msFormat(startMsTime)
      if (!startTimeStr) continue

      let words = line.replace(this.rxps.lineTime, '')

      lrcLines.push(`${startTimeStr}${words.replace(this.rxps.wordTimeAll, '')}`)
    }
    return lrcLines.join('\n')
  },
  parseRlyric(lrc) {
    lrc = lrc.trim()
    lrc = lrc.replace(/\r/g, '')
    if (!lrc) return ''
    const lines = lrc.split('\n')

    const lrcLines = []

    for (let line of lines) {
      line = line.trim()
      let result = this.rxps.lineTime.exec(line)
      if (!result) continue

      const startMsTime = parseInt(result[1])
      const startTimeStr = this.msFormat(startMsTime)
      if (!startTimeStr) continue

      let words = line.replace(this.rxps.lineTime, '')

      lrcLines.push(`${startTimeStr}${words.replace(this.rxps.wordTimeAll, '')}`)
    }
    return lrcLines.join('\n')
  },
  removeTag(str) {
    return str.replace(/^[\S\s]*?LyricContent="/, '').replace(/"\/>[\S\s]*?$/, '')
  },
  getIntv(interval) {
    if (!interval) return 0
    // Normalise the fractional part before comparing: QRC times carry 3
    // decimals, plain LRC (legacy endpoint) only 2, and the old code padded
    // only one side, so translations never matched their lyric lines.
    const parts = String(interval).split(':')
    const secParts = (parts.pop() || '0').split('.')
    const fraction = (secParts[1] || '').padEnd(3, '0').slice(0, 3)
    let ms = parseFloat(`${secParts[0] || '0'}.${fraction}`) * 1000
    let unit = 60
    while (parts.length) {
      ms += parseInt(parts.pop() || '0') * unit * 1000
      unit *= 60
    }
    return Math.round(ms)
  },
  fixRlrcTimeTag(rlrc, lrc) {
    // console.log(lrc)
    // console.log(rlrc)
    const rlrcLines = rlrc.split('\n')
    let lrcLines = lrc.split('\n')
    // let temp = []
    let newLrc = []
    rlrcLines.forEach((line) => {
      const result = this.rxps.lineTime2.exec(line)
      if (!result) return
      const words = line.replace(this.rxps.lineTime2, '')
      if (!words.trim()) return
      const t1 = this.getIntv(result[1])

      while (lrcLines.length) {
        const lrcLine = lrcLines.shift()
        const lrcLineResult = this.rxps.lineTime2.exec(lrcLine)
        if (!lrcLineResult) continue
        const t2 = this.getIntv(lrcLineResult[1])
        if (Math.abs(t1 - t2) < 100) {
          newLrc.push(line.replace(this.rxps.lineTime2, lrcLineResult[0]))
          break
        }
        // temp.push(line)
      }
      // lrcLines = [...temp, ...lrcLines]
      // temp = []
    })
    return newLrc.join('\n')
  },
  fixTlrcTimeTag(tlrc, lrc) {
    // console.log(lrc)
    // console.log(tlrc)
    const tlrcLines = tlrc.split('\n')
    let lrcLines = lrc.split('\n')
    // let temp = []
    let newLrc = []
    tlrcLines.forEach((line) => {
      const result = this.rxps.lineTime2.exec(line)
      if (!result) return
      const words = line.replace(this.rxps.lineTime2, '')
      if (!words.trim()) return
      let time = result[1]
      if (time.includes('.')) {
        time += ''.padStart(3 - time.split('.')[1].length, '0')
      }
      const t1 = this.getIntv(time)

      while (lrcLines.length) {
        const lrcLine = lrcLines.shift()
        const lrcLineResult = this.rxps.lineTime2.exec(lrcLine)
        if (!lrcLineResult) continue
        const t2 = this.getIntv(lrcLineResult[1])
        if (Math.abs(t1 - t2) < 100) {
          newLrc.push(line.replace(this.rxps.lineTime2, lrcLineResult[0]))
          break
        }
        // temp.push(line)
      }
      // lrcLines = [...temp, ...lrcLines]
      // temp = []
    })
    return newLrc.join('\n')
  },
  parse(lrc, tlrc, rlrc) {
    const info = {
      lyric: '',
      tlyric: '',
      rlyric: '',
    }
    if (lrc) {
      info.lyric = this.parseLyric(this.removeTag(lrc))
    }
    if (rlrc) info.rlyric = this.fixRlrcTimeTag(this.parseRlyric(this.removeTag(rlrc)), info.lyric)
    if (tlrc) info.tlyric = this.fixTlrcTimeTag(tlrc, info.lyric)

    return info
  },
}

const lyricTimeExp = /\[\d{1,2}:.*\d{1,4}\]/

/**
 * Resolve with the first attempt that produces a usable lyric. Rejects only
 * after every attempt failed, so a single broken/blocked endpoint (for example
 * QQ's `GetPlayLyricInfo` answering `{code:500001}`) never hides the others.
 */
const firstUsableLyric = (tasks) => new Promise((resolve, reject) => {
  let pending = tasks.length
  let firstError = null
  if (!pending) {
    reject(new Error('Get lyric failed'))
    return
  }
  for (const task of tasks) {
    Promise.resolve().then(task).then((info) => {
      if (info && lyricTimeExp.test(info.lyric ?? '')) {
        resolve(info)
        return
      }
      throw new Error('Get lyric failed')
    }).catch((err) => {
      if (!firstError) firstError = err
      pending--
      if (!pending) reject(firstError ?? new Error('Get lyric failed'))
    })
  }
})


export default {
  successCode: 0,
  async getSongId({ songId, songmid }) {
    if (songId) return songId
    if (songIdMap.has(songmid)) return songIdMap.get(songmid)
    if (promises.has(songmid)) return (await promises.get(songmid)).songId
    const promise = getMusicInfo(songmid)
    promises.set(promise)
    const info = await promise
    songIdMap.set(songmid, info.songId)
    promises.delete(songmid)
    return info.songId
  },
  async parseLyric(lrc, tlrc, rlrc) {
    const { lyric, tlyric, rlyric } = await decodeLyric(lrc, tlrc, rlrc)
    // return {

    // }
    // console.log('lyric', lyric)
    // console.log('tlyric', tlyric)
    // console.log('rlyric', rlyric)
    return parseTools.parse(lyric, tlyric, rlyric)
  },
  getLyric(mInfo) {
    const songmid = mInfo?.songmid ?? (typeof mInfo?.songId === 'string' && /^[0-9A-Za-z]+$/.test(mInfo.songId) ? mInfo.songId : '')
    // New QRC endpoint: keeps translation/roma data when it is reachable.
    const newApiTask = async() => {
      const songId = await this.getSongId(mInfo)
      const { body } = await httpFetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'post',
        headers: {
          referer: 'https://y.qq.com',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36',
        },
        body: {
          comm: {
            ct: '19',
            cv: '1859',
            uin: '0',
          },
          req: {
            method: 'GetPlayLyricInfo',
            module: 'music.musichallSong.PlayLyricInfo',
            param: {
              format: 'json',
              crypt: 1,
              ct: 19,
              cv: 1873,
              interval: 0,
              lrc_t: 0,
              qrc: 1,
              qrc_t: 0,
              roma: 1,
              roma_t: 0,
              songID: songId,
              trans: 1,
              trans_t: 0,
              type: -1,
            },
          },
        },
      }).promise
      if (!body || body.code != this.successCode || !body.req || body.req.code != this.successCode) {
        throw new Error('Get lyric failed')
      }
      const data = body.req.data ?? {}
      return this.parseLyric(data.lyric, data.trans, data.roma)
    }
    // Legacy endpoint: plain base64 LRC keyed by songmid. It still works when
    // the newer musicu endpoint is rejected, and it does not need the numeric
    // song id (which is missing on some old saved QQ tracks).
    const legacyApiTask = async() => {
      if (!songmid) throw new Error('Get lyric failed')
      const { body } = await httpFetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}&g_tk=5381&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&platform=yqq&needNewCode=0`, {
        headers: {
          referer: 'https://y.qq.com/portal/player.html',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36',
        },
      }).promise
      if (!body || body.retcode !== 0 || !body.lyric) throw new Error('Get lyric failed')
      const lyric = decodeName(Buffer.from(body.lyric, 'base64').toString('utf8'))
      const tlyric = body.trans ? decodeName(Buffer.from(body.trans, 'base64').toString('utf8')) : ''
      return parseTools.parse(lyric, tlyric, '')
    }
    return {
      cancelHttp() {

      },
      promise: firstUsableLyric([newApiTask, legacyApiTask]),
    }
  },
}

// export default {
//   regexps: {
//     matchLrc: /.+"lyric":"([\w=+/]*)".+/,
//   },
//   getLyric(songmid) {
//     const requestObj = httpFetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${songmid}&g_tk=5381&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&platform=yqq`, {
//       headers: {
//         Referer: 'https://y.qq.com/portal/player.html',
//       },
//     })
//     requestObj.promise = requestObj.promise.then(({ body }) => {
//       if (body.code != 0 || !body.lyric) return Promise.reject(new Error('Get lyric failed'))
//       return {
//         lyric: decodeName(b64DecodeUnicode(body.lyric)),
//         tlyric: decodeName(b64DecodeUnicode(body.trans)),
//       }
//     })
//     return requestObj
//   },
// }
