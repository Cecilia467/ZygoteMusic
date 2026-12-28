import { httpFetch } from '../../request'

export default {
  requestObj: null,
  cancelTipSearch() {
    if (this.requestObj && this.requestObj.cancelHttp) this.requestObj.cancelHttp()
  },
  tipSearchBySong(str) {
    this.cancelTipSearch()
    this.requestObj = httpFetch(`https://music.migu.cn/v3/api/search/suggest?keyword=${encodeURIComponent(str)}`, {
      headers: {
        referer: 'https://music.migu.cn/v3',
      },
    })
    return this.requestObj.promise.then(({ statusCode, body }) => {
      if (statusCode !== 200 || !body || typeof body !== 'object') return []
      if (body.code != null && body.code !== '000000') return []
      const data = body.data && typeof body.data === 'object' ? body.data : body
      return Array.isArray(data.songs) ? data.songs : []
    }).catch(() => [])
  },
  handleResult(rawData) {
    return rawData.map(info => `${info.name} - ${info.singerName}`)
  },
  async search(str) {
    return this.tipSearchBySong(str).then(result => this.handleResult(result))
  },
}
