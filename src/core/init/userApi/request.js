// import needle from 'needle'
// import progress from 'request-progress'
import BackgroundTimer from 'react-native-background-timer'

const defaultHeaders = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
}
// var proxyUrl = "http://" + user + ":" + password + "@" + host + ":" + port;
// var proxiedRequest = request.defaults({'proxy': proxyUrl});

// HTTP header 名称不区分大小写：统一转小写后再合并，避免脚本传 `user-agent` 时
// 和默认的 `User-Agent` 同时存在（RN 的 XHR 会把同名不同大小写的头用 ", " 拼接）。
const normalizeHeaders = (headers) => {
  const result = {}
  if (!headers) return result
  for (const [key, value] of Object.entries(headers)) {
    if (value == null) continue
    result[key.toLowerCase()] = value
  }
  return result
}

// 把响应头统一转成小写 key 的普通对象。
// RN 的 fetch 由 whatwg-fetch 提供，Headers 实例上带有 `map`；其它实现可能只有
// `forEach` / `entries`，最后再兜底按普通对象处理。
const responseHeadersToObject = (headers) => {
  if (!headers) return {}
  if (typeof headers.map === 'object' && headers.map != null) return normalizeHeaders(headers.map)
  if (typeof headers.forEach === 'function') {
    const result = {}
    headers.forEach((value, key) => {
      result[String(key).toLowerCase()] = value
    })
    return result
  }
  if (typeof headers.entries === 'function') {
    const result = {}
    for (const [key, value] of headers.entries()) {
      result[String(key).toLowerCase()] = value
    }
    return result
  }
  return normalizeHeaders(headers)
}

const encodeForm = (form) => {
  const formBody = []
  for (const [key, value] of Object.entries(form ?? {})) {
    formBody.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
  }
  return formBody.join('&')
}

// 与上游桌面版 lx.request 的 formData 语义保持一致：把普通对象转成 RN 的 FormData，
// 由 RN 自己生成 multipart boundary，不能手动写 Content-Type。
const toFormData = (formData) => {
  const FormDataCtor = typeof global.FormData === 'function' ? global.FormData : globalThis.FormData
  if (typeof FormDataCtor !== 'function') return formData
  const data = new FormDataCtor()
  for (const [key, value] of Object.entries(formData ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) data.append(key, item == null ? '' : item)
    } else {
      data.append(key, value == null ? '' : value)
    }
  }
  return data
}

const handleRequestData = async({
  method = 'get',
  headers = {},
  format = 'json',
  credentials = 'omit',
  cache = 'default',
  ...options
}) => {
  // console.log(url, options)
  const requestHeaders = normalizeHeaders(defaultHeaders)
  const userHeaders = normalizeHeaders(headers)
  // 脚本传入的头（大小写不敏感）覆盖默认头，和桌面版 needle 的行为一致
  Object.assign(requestHeaders, userHeaders)
  if (requestHeaders.accept == null) requestHeaders.accept = 'application/json'

  const contentType = requestHeaders['content-type']
  const isPost = String(method).toLowerCase() === 'post'

  if (isPost && !contentType) {
    if (options.body == null && options.form) {
      requestHeaders['content-type'] = 'application/x-www-form-urlencoded'
      options.body = encodeForm(options.form)
      delete options.form
    } else if (options.body == null && options.formData) {
      options.body = toFormData(options.formData)
      delete options.formData
    } else {
      requestHeaders['content-type'] = 'application/json'
    }
  }

  const finalContentType = requestHeaders['content-type']
  if (typeof finalContentType === 'string' && finalContentType.toLowerCase() === 'application/json' &&
    options.body != null && typeof options.body !== 'string') {
    options.body = JSON.stringify(options.body)
  }

  return {
    ...options,
    method,
    credentials,
    cache,
    headers: requestHeaders,
  }
}

// https://stackoverflow.com/a/64945178
const blobToBuffer = (blob) => {
  return new Promise((resolve, reject) => {
    const reader = new global.FileReader()
    reader.onerror = reject
    reader.onload = () => {
      const data = reader.result.slice(reader.result.indexOf('base64,') + 7)
      resolve(Buffer.from(data, 'base64'))
    }
    reader.readAsDataURL(blob)
  })
}

export const fetchData = (url, { timeout = 13_000, ...options }) => {
  // console.log('---start---', url)

  const controller = new global.AbortController()
  let timer = null

  const clearTimer = () => {
    if (timer == null) return
    BackgroundTimer.clearTimeout(timer)
    timer = null
  }
  const abort = () => {
    try {
      controller.abort()
    } catch (err) {}
  }

  const requestTask = handleRequestData(options).then(requestOptions => {
    return global.fetch(url, {
      ...requestOptions,
      signal: controller.signal,
    }).then(resp => {
      // 注意：body/blob 的读取也算在超时范围内，超时后由下面的 race reject
      return (requestOptions.binary ? resp.blob() : resp.text()).then(body => {
        return {
          headers: responseHeadersToObject(resp.headers),
          body,
          statusCode: resp.status,
          statusMessage: resp.statusText,
          url: resp.url,
          ok: resp.ok,
        }
      })
    }).then(resp => {
      if (requestOptions.binary) {
        return blobToBuffer(resp.body).then(buffer => {
          resp.body = buffer
          return resp
        })
      } else {
        try {
          resp.body = JSON.parse(resp.body)
        } catch {}
        return resp
      }
    })
  })

  // 超时必须以 reject 结束这次 request（包括 fetch 已返回、body 还在读的情况），
  // 只调用 AbortController.abort() 不足以保证上层 promise 结束。
  const timeoutTask = new Promise((resolve, reject) => {
    if (!(typeof timeout === 'number' && timeout > 0)) return
    timer = BackgroundTimer.setTimeout(() => {
      timer = null
      abort()
      reject(new Error('request timeout'))
    }, timeout)
  })

  return {
    request: Promise.race([requestTask, timeoutTask]).finally(clearTimer),
    abort() {
      abort()
    },
  }
}
