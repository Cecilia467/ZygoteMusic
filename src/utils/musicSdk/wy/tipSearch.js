import { httpFetch } from '../../request'
import { formatSingerName } from '../utils'

export default {
  requestObj: null,
  cancelTipSearch() {
    if (this.requestObj && this.requestObj.cancelHttp) this.requestObj.cancelHttp()
  },
  tipSearchBySong(str) {
    this.cancelTipSearch()
    // /weapi/search/suggest/web now answers with an empty body; the public
    // web-player endpoint accepts the same plain `s` form field.
    this.requestObj = httpFetch('https://music.163.com/api/search/suggest/web', {
      method: 'POST',
      headers: {
        Referer: 'https://music.163.com/',
        origin: 'https://music.163.com/',
      },
      form: {
        s: str,
      },
    })
    return this.requestObj.promise.then(({ statusCode, body }) => {
      if (statusCode != 200 || !body || body.code != 200) return Promise.reject(new Error('请求失败'))
      return body.result?.songs ?? []
    })
  },
  handleResult(rawData) {
    return rawData.map(info => `${info.name} - ${formatSingerName(info.artists, 'name')}`)
  },
  async search(str) {
    return this.tipSearchBySong(str).then(result => this.handleResult(result))
  },
}
