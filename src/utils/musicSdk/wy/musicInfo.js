// https://github.com/Binaryify/NeteaseCloudMusicApi/blob/master/module/song_detail.js
import { httpFetch } from '../../request'

export default songmid => {
  const requestObj = httpFetch('https://music.163.com/api/v3/song/detail', {
    method: 'post',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
      Referer: 'https://music.163.com/song?id=' + songmid,
    },
    form: {
      c: `[{"id":${songmid}}]`,
      ids: `[${songmid}]`,
    },
  })
  requestObj.promise = requestObj.promise.then(({ body }) => {
    // console.log(body)
    if (!body || body.code !== 200 || !body.songs?.length) return Promise.reject(new Error('获取歌曲信息失败'))
    return body.songs[0]
  })
  return requestObj
}
