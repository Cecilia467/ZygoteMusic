import bigInt from 'big-integer'

// Migu's MRC lyric payload is encrypted with a 64-bit TEA variant. The
// original implementation used BigInt literals, which are not available in
// EdgeHTML 15 (Windows 10 Mobile 1703) and cannot be transpiled to ES2015.
// This version performs the same signed 64-bit arithmetic with big-integer so
// it runs on Android/Hermes, desktop browsers and the UWP WebView alike.
const b = bigInt
const DELTA = b(2654435769)
const MIN_LENGTH = 32
const TWO64 = b(1).shiftLeft(64)
const SIGN_BIT = b(1).shiftLeft(63)
const MAX = b('9223372036854775807')
const MIN = b('-9223372036854775808')

// const key = 'karakal@123Qcomyidongtiantianhaoting'
const keyArr = [
  '27303562373562475',
  '18014862372307051',
  '22799692160172081',
  '34058940340699235',
  '30962724186095721',
  '27303523720101991',
  '27303523720101998',
  '31244139033526382',
  '28992395054481524',
].map(value => b(value))

const wrap64 = (num) => {
  let n = num.mod(TWO64)
  if (n.isNegative()) n = n.plus(TWO64)
  if (n.geq(SIGN_BIT)) n = n.minus(TWO64)
  return n
}

const toLong = (value) => {
  if (typeof value === 'string') return wrap64(b(value, 16))
  return wrap64(value)
}

const teaDecrypt = (data, key) => {
  const length = data.length
  if (length >= 1) {
    let j2 = data[0]
    let j3 = toLong(b(6).add(b(52).divide(b(length))).multiply(DELTA))
    while (true) {
      let j4 = j3
      if (j4.equals(0)) break
      let j5 = toLong(b(3).and(toLong(j4.shiftRight(2))))
      let j6 = length
      while (true) {
        j6--
        if (j6 > 0) {
          let j7 = data[j6 - 1]
          let i = j6
          j2 = toLong(data[i].minus(toLong(toLong(j2.xor(j4)).add(toLong(j7.xor(key[toLong(toLong(b(3).and(b(j6))).xor(j5)).toJSNumber()]))).xor(toLong(toLong(toLong(j7.shiftRight(5)).xor(toLong(j2.shiftLeft(2)))).add(toLong(toLong(j2.shiftRight(3)).xor(toLong(j7.shiftLeft(4))))))))))
          data[i] = j2
        } else break
      }
      let j8 = data[length - 1]
      j2 = toLong(data[0].minus(toLong(toLong(toLong(key[toLong(toLong(b(j6).and(b(3))).xor(j5)).toJSNumber()].xor(j8)).add(toLong(j2.xor(j4)))).xor(toLong(toLong(toLong(j8.shiftRight(5)).xor(toLong(j2.shiftLeft(2)))).add(toLong(toLong(j2.shiftRight(3)).xor(toLong(j8.shiftLeft(4))))))))))
      data[0] = j2
      j3 = toLong(j4.minus(DELTA))
    }
  }
  return data
}

// Equivalent to Buffer.alloc(8) + writing each byte + toString('utf16le').
const longToString = (value) => {
  let l = value
  let result = ''
  for (let i = 0; i < 4; i++) {
    result += String.fromCharCode(l.and(0xFFFF).toJSNumber())
    l = l.shiftRight(16)
  }
  return result
}

const longArrToString = (data) => {
  const arrayList = []
  for (const j of data) arrayList.push(longToString(j))
  return arrayList.join('')
}

const toBigintArray = (data) => {
  const length = Math.floor(data.length / 16)
  const jArr = Array(length)
  for (let i = 0; i < length; i++) {
    jArr[i] = toLong(data.substring(i * 16, (i * 16) + 16))
  }
  return jArr
}

export const decrypt = (data) => {
  return (data == null || data.length < MIN_LENGTH)
    ? data
    : longArrToString(teaDecrypt(toBigintArray(data), keyArr))
}

export { MAX, MIN }
