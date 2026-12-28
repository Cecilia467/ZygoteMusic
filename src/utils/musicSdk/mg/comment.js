import { httpFetch } from '../../request'
import getSongId from './songId'
import { dateFormat2 } from '../../index'

const parseDateTime = value => {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value
  const text = String(value ?? '').trim()
  if (!text) return 0
  if (/^\d+$/.test(text)) {
    const n = Number(text)
    return n < 1e12 ? n * 1000 : n
  }
  // Migu returns `YYYY-MM-DD HH:mm` (no seconds); parse explicitly instead of
  // relying on implementation-defined Date.parse for non-ISO strings.
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/.exec(text)
  if (match) {
    return new Date(
      Number(match[1]), Number(match[2]) - 1, Number(match[3]),
      Number(match[4] ?? 0), Number(match[5] ?? 0), Number(match[6] ?? 0),
    ).getTime()
  }
  const parsed = Date.parse(text)
  return Number.isFinite(parsed) ? parsed : 0
}

export default {
  _requestObj: null,
  _requestObj2: null,
  _requestObj3: null,
  lastCommentIds: new Map(),
  async getComment(musicInfo, page = 1, limit = 20) {
    if (this._requestObj) this._requestObj.cancelHttp()
    if (!musicInfo.songId) {
      let id = await getSongId(musicInfo)
      if (!id) throw new Error('获取评论失败')
      musicInfo.songId = id
    }
    if (page === 1) this.lastCommentIds.clear()
    let lastCommentId = this.lastCommentIds.get(String(page)) || ''
    if (!lastCommentId && page > 1) {
      // Cursor is built from the previous page; fill it lazily so a direct
      // request for page N (e.g. restored UI state) still works.
      await this.getComment(musicInfo, page - 1, limit)
      lastCommentId = this.lastCommentIds.get(String(page)) || ''
    }
    if (!lastCommentId && page > 1) throw new Error('获取评论失败')
    this._requestObj = httpFetch(`https://app.c.nf.migu.cn/MIGUM3.0/user/comment/stack/v1.0?pageSize=${limit}&queryType=1&resourceId=${musicInfo.songId}&resourceType=2&commentId=${lastCommentId}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1',
      },
    })
    const { body, statusCode } = await this._requestObj.promise
    if (statusCode != 200 || body.code !== '000000') throw new Error('获取评论失败')
    const total = parseInt(body.data.commentNums)
    const list = this.filterComment(body.data.comments)
    this.lastCommentIds.set(String(page + 1), list.length ? list[list.length - 1].id : '')
    return { source: 'mg', comments: list, total, page, limit, maxPage: Math.ceil(total / limit) || 1 }
  },
  async getHotComment(musicInfo, page = 1, limit = 20) {
    if (this._requestObj2) this._requestObj2.cancelHttp()

    if (!musicInfo.songId) {
      let id = await getSongId(musicInfo)
      if (!id) throw new Error('获取评论失败')
      musicInfo.songId = id
    }

    this._requestObj2 = httpFetch(`https://app.c.nf.migu.cn/MIGUM3.0/user/comment/stack/v1.0?pageSize=${limit}&queryType=2&resourceId=${musicInfo.songId}&resourceType=2&hotCommentStart=${(page - 1) * limit}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1',
      },
    })
    const { body, statusCode } = await this._requestObj2.promise
    if (statusCode != 200 || body.code !== '000000') throw new Error('获取热门评论失败')
    const total = parseInt(body.data.cfgHotCount)
    return { source: 'mg', comments: this.filterComment(body.data.hotComments), total, page, limit, maxPage: Math.ceil(total / limit) || 1 }
  },
  async getReplyComment(musicInfo, replyId, page = 1, limit = 10) {
    if (this._requestObj3) this._requestObj3.cancelHttp()

    this._requestObj3 = httpFetch(`https://app.c.nf.migu.cn/MIGUM3.0/user/comment/stack/${replyId}/v1.0?pageSize=${limit}&queryType=2&resourceId=${musicInfo.songId}&resourceType=2&start=${(page - 1) * limit}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1',
      },
    })
    const { body, statusCode } = await this._requestObj3.promise
    if (statusCode != 200 || body.code !== '000000') throw new Error('获取回复评论失败')
    const total = parseInt(body.data.replyTotalCount)
    return { source: 'mg', comments: this.filterComment(body.data.mainCommentItem?.replyComments ?? []), total, page, limit, maxPage: Math.ceil(total / limit) || 1 }
  },
  filterComment(rawList) {
    return rawList.map(item => {
      const time = parseDateTime(item.commentTime)
      return {
        id: item.commentId,
        text: item.commentInfo,
        time: item.commentTime,
        timeStr: time ? dateFormat2(time) : '',
        userName: item.user.nickName,
        avatar: item.user.middleIcon || item.user.bigIcon || item.user.smallIcon,
        userId: item.user.userId,
        likedCount: item.opNumItem.thumbNum,
        replyNum: item.replyTotalCount,
        reply: (item.replyComments ?? []).map(c => {
          const replyTime = parseDateTime(c.replyTime)
          return {
            id: c.replyId,
            text: c.replyInfo,
            time: c.replyTime,
            timeStr: replyTime ? dateFormat2(replyTime) : '',
            userName: c.user.nickName,
            avatar: c.user.middleIcon || c.user.bigIcon || c.user.smallIcon,
            userId: c.user.userId,
            likedCount: null,
            replyNum: null,
          }
        }),
      }
    })
  },
}
