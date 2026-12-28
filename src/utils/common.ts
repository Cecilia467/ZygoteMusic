// 非业务工具方法

/**
 * 获取两个数之间的随机整数，大于等于min，小于max
 * @param {*} min
 * @param {*} max
 */
export const getRandom = (min: number, max: number): number => Math.floor(Math.random() * (max - min)) + min


export const sizeFormate = (size: number): string => {
  // https://gist.github.com/thomseddon/3511330
  if (!Number.isFinite(size) || size <= 0) return '0 B'
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB']
  let number = Math.floor(Math.log(size) / Math.log(1024))
  if (number < 0) number = 0
  if (number >= units.length) number = units.length - 1
  return `${(size / Math.pow(1024, Math.floor(number))).toFixed(2)} ${units[number]}`
}

/**
 * 将字符串、时间戳等格式转成时间对象
 * @param date 时间
 * @returns 时间对象或空字符串
 */
export const toDateObj = (date?: number | string | Date): Date | '' => {
  if (!date) return ''
  switch (typeof date) {
    case 'string': {
      const trimmed = date.trim()
      if (!trimmed) return ''
      // API fields sometimes carry millisecond timestamps as numeric strings.
      // `new Date('1700000000000')` is Invalid Date in JS; parse those as a
      // number instead of rendering "NaN-NaN-NaN".
      if (/^\d{10,}$/.test(trimmed)) {
        const timestamp = Number(trimmed)
        // 10-digit values are Unix seconds (some providers return publishTime
        // as a seconds string); longer values are already milliseconds.
        date = new Date(trimmed.length === 10 ? timestamp * 1000 : timestamp)
        break
      }
      if (!trimmed.includes('T')) date = trimmed.split('.')[0].replace(/-/g, '/')
      date = new Date(date)
      break
    }
    case 'number':
      date = new Date(date)
      break
    case 'object':
      break
    default: return ''
  }
  // Avoid `instanceof Date`: it fails for Date objects created in another JS
  // realm (e.g. VM/test harnesses), which are still valid dates.
  if (typeof date.getTime !== 'function' || Number.isNaN(date.getTime())) return ''
  return date
}

const numFix = (n: number): string => n < 10 ? (`0${n}`) : n.toString()
/**
 * 时间格式化
 * @param _date 时间
 * @param format Y-M-D h:m:s Y年 M月 D日 h时 m分 s秒
 */
export const dateFormat = (_date: number | string | Date, format = 'Y-M-D h:m:s') => {
  const date = toDateObj(_date)
  if (!date) return ''
  const tokens: Record<string, string> = {
    Y: date.getFullYear().toString(),
    M: numFix(date.getMonth() + 1),
    D: numFix(date.getDate()),
    h: numFix(date.getHours()),
    m: numFix(date.getMinutes()),
    s: numFix(date.getSeconds()),
  }
  // Replace every placeholder in one pass. Repeated tokens (e.g. YYYY-MM-DD)
  // must all be expanded, and already-substituted digits must not be re-scanned.
  // Collapse repeated placeholders (YYYY/MM/DD/...) to one value; replacing
  // character-by-character would turn YYYY into four copies of the year.
  return format.replace(/Y+|M+|D+|h+|m+|s+/g, token => tokens[token[0]] ?? token)
}


export const formatPlayTime = (time: number) => {
  const value = Number(time)
  if (!Number.isFinite(value) || value < 0) return '--/--'
  let m = Math.trunc(value / 60)
  let s = Math.trunc(value % 60)
  return m == 0 && s == 0 ? '--/--' : numFix(m) + ':' + numFix(s)
}

export const formatPlayTime2 = (time: number) => {
  const value = Number(time)
  if (!Number.isFinite(value) || value < 0) return '00:00'
  let m = Math.trunc(value / 60)
  let s = Math.trunc(value % 60)
  return numFix(m) + ':' + numFix(s)
}


export const isUrl = (path: string) => /https?:\/\//.test(path)

// 解析URL参数为对象
export const parseUrlParams = (str: string): Record<string, string> => {
  const params: Record<string, string> = {}
  if (typeof str !== 'string') return params
  const paramsArr = str.split('&')
  for (const param of paramsArr) {
    if (!param) continue
    const separatorIndex = param.indexOf('=')
    // 没有 `=` 时值为空字符串；值里的 `=` 保留（例如 base64 参数）
    const key = separatorIndex < 0 ? param : param.slice(0, separatorIndex)
    params[key] = separatorIndex < 0 ? '' : param.slice(separatorIndex + 1)
  }
  return params
}

/**
 * 生成节流函数
 * @param fn 回调
 * @param delay 延迟
 * @returns
 */
interface PendingThrottle {
  run: () => void | Promise<void>
}
// 所有仍在等待节流定时器的回调，用于退出应用前立即 flush
const pendingThrottles = new Set<PendingThrottle>()

export function throttle<Args extends any[]>(fn: (...args: Args) => void | Promise<void>, delay = 100) {
  let timer: NodeJS.Timeout | null = null
  let _args: Args
  const entry: PendingThrottle = {
    run: async() => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      await fn(..._args)
    },
  }
  return (...args: Args) => {
    _args = args
    if (timer) return
    pendingThrottles.add(entry)
    timer = setTimeout(() => {
      timer = null
      pendingThrottles.delete(entry)
      void Promise.resolve().then(async() => fn(..._args)).catch((err) => {
        console.warn('throttled callback failed', err)
      })
    }, delay)
  }
}

/**
 * 立即执行所有仍在等待节流定时器的回调（使用各自最后一次的参数），并等待它们返回的 Promise 完成。
 * 用于退出应用前把还在节流窗口内的设置、下载列表、搜索历史等写入落盘。
 */
export const flushThrottled = async(): Promise<void> => {
  const entries = [...pendingThrottles]
  pendingThrottles.clear()
  await Promise.all(entries.map(async(entry) => {
    try {
      await entry.run()
    } catch (err) {
      console.warn('flush throttled callback failed', err)
    }
  }))
}

/**
 * 生成防抖函数
 * @param fn 回调
 * @param delay 延迟
 * @returns
 */
export function debounce<Args extends any[]>(fn: (...args: Args) => void | Promise<void>, delay = 100) {
  let timer: NodeJS.Timeout | null = null
  let _args: Args
  return (...args: Args) => {
    _args = args
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void Promise.resolve().then(async() => fn(..._args)).catch((err) => {
        console.warn('debounced callback failed', err)
      })
    }, delay)
  }
}

const fileNameRxp = /[\\/:*?#"<>|]/g
export const filterFileName = (name: string): string => name.replace(fileNameRxp, '')


// https://blog.csdn.net/xcxy2015/article/details/77164126#comments
/**
 *
 * @param a
 * @param b
 */
export const similar = (a: string, b: string) => {
  if (!a || !b) return 0
  if (a.length > b.length) { // 保证 a <= b
    let t = b
    b = a
    a = t
  }
  let al = a.length
  let bl = b.length
  let mp = [] // 一个表
  let i, j, ai, lt, tmp // ai：字符串a的第i个字符。 lt：左上角的值。 tmp：暂存新的值。
  for (i = 0; i <= bl; i++) mp[i] = i
  for (i = 1; i <= al; i++) {
    ai = a.charAt(i - 1)
    lt = mp[0]
    mp[0] = mp[0] + 1
    for (j = 1; j <= bl; j++) {
      tmp = Math.min(mp[j] + 1, mp[j - 1] + 1, lt + (ai == b.charAt(j - 1) ? 0 : 1))
      lt = mp[j]
      mp[j] = tmp
    }
  }
  return 1 - (mp[bl] / bl)
}

/**
 * 排序字符串
 * @param arr
 * @param data
 */
export const sortInsert = <T>(arr: Array<{ num: number, data: T }>, data: { num: number, data: T }) => {
  let key = data.num
  let left = 0
  let right = arr.length - 1

  while (left <= right) {
    let middle = Math.trunc((left + right) / 2)
    if (key == arr[middle].num) {
      left = middle
      break
    } else if (key < arr[middle].num) {
      right = middle - 1
    } else {
      left = middle + 1
    }
  }
  while (left > 0) {
    if (arr[left - 1].num != key) break
    left--
  }

  arr.splice(left, 0, data)
}


export const arrPush = <T>(list: T[], newList: T[]) => {
  for (let i = 0; i * 1000 < newList.length; i++) {
    list.push(...newList.slice(i * 1000, (i + 1) * 1000))
  }
  return list
}

export const arrUnshift = <T>(list: T[], newList: T[]) => {
  for (let i = 0; i * 1000 < newList.length; i++) {
    list.splice(i * 1000, 0, ...newList.slice(i * 1000, (i + 1) * 1000))
  }
  return list
}

export const arrPushByPosition = <T>(list: T[], newList: T[], position: number) => {
  for (let i = 0; i * 1000 < newList.length; i++) {
    list.splice(position + i * 1000, 0, ...newList.slice(i * 1000, (i + 1) * 1000))
  }
  return list
}


// https://stackoverflow.com/a/2450976
export const arrShuffle = <T>(array: T[]) => {
  let currentIndex = array.length
  let randomIndex

  // While there remain elements to shuffle.
  while (currentIndex != 0) {
    // Pick a remaining element.
    randomIndex = Math.floor(Math.random() * currentIndex)
    currentIndex--;

    // And swap it with the current element.
    [array[currentIndex], array[randomIndex]] = [
      array[randomIndex], array[currentIndex]]
  }

  return array
}


export const b64DecodeUnicode = (str: string) => {
  // Going backwards: from bytestream, to percent-encoding, to original string.
  return Buffer.from(str, 'base64').toString()
}
