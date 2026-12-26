// import BackgroundTimer from 'react-native-background-timer'
// import { httpGet, httpFetch } from '../../request'
import { toMD5 } from '../utils'
import { aesEncryptSync, aesDecryptSync, AES_MODE } from '@/utils/nativeModules/crypto'
export { default as decodeLyric } from './decodeLyric'

// const kw_token = {
//   token: null,
//   isGetingToken: false,
// }

// const translationMap = {
//   "{'": '{"',
//   "'}\n": '"}',
//   "'}": '"}',
//   "':'": '":"',
//   "','": '","',
//   "':{'": '":{"',
//   "':['": '":["',
//   "'}],'": '"}],"',
//   "':[{'": '":[{"',
//   "'},'": '"},"',
//   "'},{'": '"},{"',
//   "':[],'": '":[],"',
//   "':{},'": '":{},"',
//   "'}]}": '"}]}',
// }

// export const objStr2JSON = str => {
//   return JSON.parse(str.replace(/(^{'|'}\n$|'}$|':'|','|':\[{'|'}\],'|':{'|'},'|'},{'|':\['|':\[\],'|':{},'|'}]})/g, s => translationMap[s]))
// }

export const objStr2JSON = str => {
  // Kuwo returns JS-object-like text with single-quoted keys/values. Replace
  // the structural single quotes with double quotes using a forward-only
  // scanner: regex lookbehind is a SyntaxError in EdgeHTML 15 (Windows 10
  // Mobile 1703) and old Safari, and would make this whole module unloadable.
  let out = ''
  let lastNonSpace = ''
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    if (ch === "'") {
      const immediate = str[i + 1]
      let j = i + 1
      while (j < str.length && /\s/.test(str[j])) j++
      const nextNonSpace = str[j]
      let nextAfterComma = ''
      if (immediate === ',') {
        let k = i + 2
        while (k < str.length && /\s/.test(str[k])) k++
        nextAfterComma = str[k]
      }
      if (
        immediate === ':' ||
        immediate === '}' ||
        nextAfterComma === "'" ||
        lastNonSpace === ':' ||
        lastNonSpace === ',' ||
        lastNonSpace === '{' ||
        nextNonSpace === '}'
      ) {
        out += '"'
        lastNonSpace = '"'
        continue
      }
    }
    out += ch
    if (!/\s/.test(ch)) lastNonSpace = ch
  }
  return JSON.parse(out)
}


export const formatSinger = rawData => rawData.replace(/&/g, '、')

export const matchToken = headers => {
  try {
    return headers['set-cookie'].match(/kw_token=(\w+)/)[1]
  } catch (err) {
    return null
  }
}

// const wait = time => new Promise(resolve => setTimeout(() => resolve(), time))


// export const getToken = (retryNum = 0) => new Promise((resolve, reject) => {
//   if (retryNum > 2) return Promise.reject(new Error('try max num'))

//   if (kw_token.isGetingToken) return wait(1000).then(() => getToken(retryNum).then(token => resolve(token)))
//   if (kw_token.token) return resolve(kw_token.token)
//   kw_token.isGetingToken = true
//   httpGet('http://www.kuwo.cn/', (err, resp) => {
//     kw_token.isGetingToken = false
//     if (err) return getToken(++retryNum)
//     if (resp.statusCode != 200) return reject(new Error('获取失败'))
//     const token = kw_token.token = matchToken(resp.headers)
//     resolve(token)
//   })
// })

// export const tokenRequest = async(url, options = {}) => {
//   let token = kw_token.token
//   if (!token) token = await getToken()
//   if (!options.headers) {
//     options.headers = {
//       Referer: 'http://www.kuwo.cn/',
//       csrf: token,
//       cookie: 'kw_token=' + token,
//     }
//   }
//   const requestObj = httpFetch(url, options)
//   requestObj.promise = requestObj.promise.then(resp => {
//     // console.log(resp)
//     if (resp.statusCode == 200) {
//       kw_token.token = matchToken(resp.headers)
//     }
//     return resp
//   })
//   return requestObj
// }

export const lrcTools = {
  rxps: {
    tagLine: /\[(ver|ti|ar|al|offset|by|kuwo):\s*(\S+(?:\s+\S+)*)\s*\]/,
    wordTimeAll: /<(-?\d+),(-?\d+)(?:,-?\d+)?>/g,
  },
}


// const createAesEncrypt = (buffer, mode, key, iv) => {
//   const cipher = createCipheriv(mode, key, iv)
//   return Buffer.concat([cipher.update(buffer), cipher.final()])
// }

// const createAesDecrypt = (buffer, mode, key, iv) => {
//   const cipher = createDecipheriv(mode, key, iv)
//   return Buffer.concat([cipher.update(buffer), cipher.final()])
// }

export const wbdCrypto = {
  aesMode: 'aes-128-ecb',
  // aesKey: Buffer.from([112, 87, 39, 61, 199, 250, 41, 191, 57, 68, 45, 114, 221, 94, 140, 228], 'binary'),
  aesKey: 'cFcnPcf6Kb85RC1y3V6M5A==',
  aesIv: '',
  appId: 'y67sprxhhpws',
  decodeData(base64Result) {
    // const data = Buffer.from(decodeURIComponent(base64Result), 'base64')
    // return JSON.parse(createAesDecrypt(data, this.aesMode, this.aesKey, this.aesIv).toString())
    const data = decodeURIComponent(base64Result)
    return JSON.parse(aesDecryptSync(data, this.aesKey, this.aesIv, AES_MODE.ECB_128_NoPadding))
  },
  createSign(data, time) {
    const str = `${this.appId}${data}${time}`
    return toMD5(str).toUpperCase()
  },
  buildParam(jsonData) {
    // const data = Buffer.from(JSON.stringify(jsonData))
    // const time = Date.now()

    // const encodeData = createAesEncrypt(data, this.aesMode, this.aesKey, this.aesIv).toString('base64')
    const data = Buffer.from(JSON.stringify(jsonData)).toString('base64')
    const time = Date.now()

    const encodeData = aesEncryptSync(data, this.aesKey, this.aesIv, AES_MODE.ECB_128_NoPadding)
    const sign = this.createSign(encodeData, time)

    return `data=${encodeURIComponent(encodeData)}&time=${time}&appId=${this.appId}&sign=${sign}`
  },
}
