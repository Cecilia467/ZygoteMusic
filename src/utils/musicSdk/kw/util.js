import { toMD5 } from '../utils'
import { aesEncryptSync, aesDecryptSync, AES_MODE } from '@/utils/nativeModules/crypto'
export { default as decodeLyric } from './decodeLyric'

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

export const lrcTools = {
  rxps: {
    tagLine: /\[(ver|ti|ar|al|offset|by|kuwo):\s*(\S+(?:\s+\S+)*)\s*\]/,
    wordTimeAll: /<(-?\d+),(-?\d+)(?:,-?\d+)?>/g,
  },
}


export const wbdCrypto = {
  aesKey: 'cFcnPcf6Kb85RC1y3V6M5A==',
  aesIv: '',
  appId: 'y67sprxhhpws',
  decodeData(base64Result) {
    const data = decodeURIComponent(base64Result)
    return JSON.parse(aesDecryptSync(data, this.aesKey, this.aesIv, AES_MODE.ECB_128_NoPadding))
  },
  createSign(data, time) {
    const str = `${this.appId}${data}${time}`
    return toMD5(str).toUpperCase()
  },
  buildParam(jsonData) {
    const data = Buffer.from(JSON.stringify(jsonData)).toString('base64')
    const time = Date.now()

    const encodeData = aesEncryptSync(data, this.aesKey, this.aesIv, AES_MODE.ECB_128_NoPadding)
    const sign = this.createSign(encodeData, time)

    return `data=${encodeURIComponent(encodeData)}&time=${time}&appId=${this.appId}&sign=${sign}`
  },
}
