import { httpFetch } from '../../request'
import { getMusicInfo } from './musicInfo'
import { decrypt } from './utils/mrc'
import getSongId from './songId'

const mrcTools = {
  rxps: {
    lineTime: /^\s*\[(\d+),\d+\]/,
    wordTimeAll: /\(\d+,\d+\)/g,
  },
  parseLyric(str) {
    str = str.replace(/\r/g, '')
    const lines = str.split('\n')
    const lrcLines = []

    for (const line of lines) {
      if (line.length < 6) continue
      let result = this.rxps.lineTime.exec(line)
      if (!result) continue

      const startTime = parseInt(result[1])
      let time = startTime
      let ms = (time % 1000).toString().padStart(3, '0')
      time /= 1000
      let m = parseInt(time / 60).toString().padStart(2, '0')
      time %= 60
      let s = parseInt(time).toString().padStart(2, '0')

      lrcLines.push(`[${m}:${s}.${ms}]${line.replace(this.rxps.lineTime, '').replace(this.rxps.wordTimeAll, '')}`)
    }
    return lrcLines.join('\n')
  },
  getText(url, tryNum = 0) {
    const requestObj = httpFetch(url, {
      headers: {
        Referer: 'https://app.c.nf.migu.cn/',
        'User-Agent': 'Mozilla/5.0 (Linux; Android 5.1.1; Nexus 6 Build/LYZ28E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/59.0.3071.115 Mobile Safari/537.36',
        channel: '0146921',
      },
    })
    return requestObj.promise.then(({ statusCode, body }) => {
      if (statusCode == 200) return body
      if (tryNum > 5 || statusCode == 404) return Promise.reject(new Error('歌词获取失败'))
      return this.getText(url, ++tryNum)
    })
  },
  getMrc(url) {
    return this.getText(url).then(text => ({ lyric: this.parseLyric(decrypt(text)) }))
  },
  getLrc(url) {
    return this.getText(url).then(text => ({ lyric: text }))
  },
  getTrc(url) {
    if (!url) return Promise.resolve('')
    return this.getText(url)
  },
  async resolveMusicInfo(songInfo) {
    if (!songInfo) throw new Error('获取歌词失败')
    // Any already available lyric URL is enough. Avoid a detail request that
    // may fail for legacy copyrightId-based songs or transient network errors.
    if (songInfo.mrcUrl != null || songInfo.lrcUrl) return songInfo
    let info = await getMusicInfo(songInfo.songmid).catch(() => null)
    if (!info) {
      const songId = await getSongId(songInfo).catch(() => null)
      if (songId && songId !== songInfo.songmid) info = await getMusicInfo(songId).catch(() => null)
    }
    if (!info) throw new Error('获取歌词失败')
    return info
  },
  async getMainLyric(info) {
    if (info.mrcUrl) {
      try {
        const mrcInfo = await this.getMrc(info.mrcUrl)
        if (mrcInfo?.lyric) return mrcInfo
      } catch (err) {
        console.log('migu mrc lyric failed, try lrc:', err?.message ?? err)
      }
    }
    if (info.lrcUrl) return this.getLrc(info.lrcUrl)
    throw new Error('获取歌词失败')
  },
  getLyric(songInfo) {
    return {
      promise: this.resolveMusicInfo(songInfo).then(async info => {
        const lrcInfo = await this.getMainLyric(info)
        // A broken translation URL must not hide a usable main lyric.
        const tlyric = await this.getTrc(info.trcUrl).catch(() => '')
        lrcInfo.tlyric = tlyric
        return lrcInfo
      }),
    }
  },
}

export default {
  getLyric(songInfo) {
    let requestObj = mrcTools.getLyric(songInfo)
    return requestObj
  },
}
