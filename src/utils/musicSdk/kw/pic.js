import { httpFetch } from '../../request'

export default {
  getPic({ songmid }) {
    const requestObj = httpFetch(`http://artistpicserver.kuwo.cn/pic.web?corp=kuwo&type=rid_pic&pictype=500&size=500&rid=${songmid}`)
    requestObj.promise = requestObj.promise.then(({ body }) => {
      if (typeof body != 'string' || !/^https?:\/\//.test(body)) return Promise.reject(new Error('Pic get failed'))
      return body
    })
    return requestObj.promise
  },
}
