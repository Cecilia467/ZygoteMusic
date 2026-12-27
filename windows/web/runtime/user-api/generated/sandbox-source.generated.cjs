/* AUTO-GENERATED FILE - DO NOT EDIT.
 * Built by windows/web/runtime/user-api/assemble.mjs from:
 *   vendor/lx-user-api-preload.js  (copy of android/app/src/main/assets/script/user-api-preload.js, EdgeHTML-15 compat applied)
 *   worker/crypto.cjs
 *   worker/sandbox.cjs
 * Run `node windows/web/runtime/user-api/assemble.mjs` after changing those files.
 */
(function () {
'use strict';
var __LX_PRELOAD_SOURCE__ = "'use strict'\n\nglobalThis.lx_setup = (key, id, name, description, version, author, homepage, rawScript) => {\n  delete globalThis.lx_setup\n  const _nativeCall = globalThis.__lx_native_call__\n  delete globalThis.__lx_native_call__\n  const checkLength = (str, length = 1048576) => {\n    if (typeof str == 'string' && str.length > length) throw new Error('Input too long')\n    return str\n  }\n  const nativeFuncNames = [\n    '__lx_native_call__set_timeout',\n    '__lx_native_call__utils_str2b64',\n    '__lx_native_call__utils_b642buf',\n    '__lx_native_call__utils_str2md5',\n    '__lx_native_call__utils_aes_encrypt',\n    '__lx_native_call__utils_rsa_encrypt',\n  ]\n  const nativeFuncs = {}\n  for (const name of nativeFuncNames) {\n    const nativeFunc = globalThis[name]\n    delete globalThis[name]\n    nativeFuncs[name.replace('__lx_native_call__', '')] = (...args) => {\n      for (const arg of args) checkLength(arg)\n      return nativeFunc(...args)\n    }\n  }\n  // const set_timeout = globalThis.__lx_native_call__set_timeout\n  // delete globalThis.__lx_native_call__set_timeout\n  // const utils_str2b64 = globalThis.__lx_native_call__utils_str2b64\n  // delete globalThis.__lx_native_call__utils_str2b64\n  // const utils_b642buf = globalThis.__lx_native_call__utils_b642buf\n  // delete globalThis.__lx_native_call__utils_b642buf\n  // const utils_str2md5 = globalThis.__lx_native_call__utils_str2md5\n  // delete globalThis.__lx_native_call__utils_str2md5\n  // const utils_aes_encrypt = globalThis.__lx_native_call__utils_aes_encrypt\n  // delete globalThis.__lx_native_call__utils_aes_encrypt\n  // const utils_rsa_encrypt = globalThis.__lx_native_call__utils_rsa_encrypt\n  // delete globalThis.__lx_native_call__utils_rsa_encrypt\n  const KEY_PREFIX = {\n    publicKeyStart: '-----BEGIN PUBLIC KEY-----',\n    publicKeyEnd: '-----END PUBLIC KEY-----',\n    privateKeyStart: '-----BEGIN PRIVATE KEY-----',\n    privateKeyEnd: '-----END PRIVATE KEY-----',\n  }\n  const RSA_PADDING = {\n    OAEPWithSHA1AndMGF1Padding: 'RSA/ECB/OAEPWithSHA1AndMGF1Padding',\n    NoPadding: 'RSA/ECB/NoPadding',\n  }\n  const AES_MODE = {\n    CBC_128_PKCS7Padding: 'AES/CBC/PKCS7Padding',\n    ECB_128_NoPadding: 'AES',\n  }\n  const nativeCall = (action, data) => {\n    data = JSON.stringify(data)\n    // console.log('nativeCall', action, data)\n    checkLength(data, 2097152)\n    _nativeCall(key, action, data)\n  }\n\n  const callbacks = new Map()\n  let timeoutId = 0\n  const _setTimeout = (callback, timeout = 0, ...params) => {\n    if (typeof callback !== 'function') throw new Error('callback required a function')\n    if (typeof timeout !== 'number' || timeout < 0) throw new Error('timeout required a number')\n    if (timeoutId > 90000000000) throw new Error('max timeout')\n    const id = timeoutId++\n    callbacks.set(id, {\n      callback(...args) {\n        // eslint-disable-next-line n/no-callback-literal\n        callback(...args)\n      },\n      params,\n    })\n    nativeFuncs.set_timeout(id, parseInt(timeout))\n    return id\n  }\n  const _clearTimeout = (id) => {\n    const tagret = callbacks.get(id)\n    if (!tagret) return\n    callbacks.delete(id)\n  }\n  const handleSetTimeout = (id) => {\n    const tagret = callbacks.get(id)\n    if (!tagret) return\n    callbacks.delete(id)\n    tagret.callback(...tagret.params)\n  }\n\n  // 将字节数组解码为字符串（UTF-8）\n  function bytesToString(bytes) {\n    let result = ''\n    let i = 0\n    while (i < bytes.length) {\n      const byte = bytes[i]\n      if (byte < 128) {\n        result += String.fromCharCode(byte)\n        i++\n      } else if (byte >= 192 && byte < 224) {\n        result += String.fromCharCode(((byte & 31) << 6) | (bytes[i + 1] & 63))\n        i += 2\n      } else {\n        result += String.fromCharCode(((byte & 15) << 12) | ((bytes[i + 1] & 63) << 6) | (bytes[i + 2] & 63))\n        i += 3\n      }\n    }\n    return result\n  }\n  // 将字符串编码为字节数组（UTF-8）\n  function stringToBytes(inputString) {\n    const bytes = []\n    for (let i = 0; i < inputString.length; i++) {\n      const charCode = inputString.charCodeAt(i)\n      if (charCode < 128) {\n        bytes.push(charCode)\n      } else if (charCode < 2048) {\n        bytes.push((charCode >> 6) | 192)\n        bytes.push((charCode & 63) | 128)\n      } else {\n        bytes.push((charCode >> 12) | 224)\n        bytes.push(((charCode >> 6) & 63) | 128)\n        bytes.push((charCode & 63) | 128)\n      }\n    }\n    return bytes\n  }\n\n  const NATIVE_EVENTS_NAMES = {\n    init: 'init',\n    showUpdateAlert: 'showUpdateAlert',\n    request: 'request',\n    cancelRequest: 'cancelRequest',\n    response: 'response',\n    // 'utils.crypto.aesEncrypt': 'utils.crypto.aesEncrypt',\n    // 'utils.crypto.rsaEncrypt': 'utils.crypto.rsaEncrypt',\n    // 'utils.crypto.randomBytes': 'utils.crypto.randomBytes',\n    // 'utils.crypto.md5': 'utils.crypto.md5',\n    // 'utils.buffer.from': 'utils.buffer.from',\n    // 'utils.buffer.bufToString': 'utils.buffer.bufToString',\n    // 'utils.zlib.inflate': 'utils.zlib.inflate',\n    // 'utils.zlib.deflate': 'utils.zlib.deflate',\n  }\n  const EVENT_NAMES = {\n    request: 'request',\n    inited: 'inited',\n    updateAlert: 'updateAlert',\n  }\n  const eventNames = Object.values(EVENT_NAMES)\n  const events = {\n    request: null,\n  }\n  const allSources = ['kw', 'kg', 'tx', 'wy', 'mg', 'local']\n  const supportQualitys = {\n    kw: ['128k', '320k', 'flac', 'flac24bit'],\n    kg: ['128k', '320k', 'flac', 'flac24bit'],\n    tx: ['128k', '320k', 'flac', 'flac24bit'],\n    wy: ['128k', '320k', 'flac', 'flac24bit'],\n    mg: ['128k', '320k', 'flac', 'flac24bit'],\n    local: [],\n  }\n  const supportActions = {\n    kw: ['musicUrl'],\n    kg: ['musicUrl'],\n    tx: ['musicUrl'],\n    wy: ['musicUrl'],\n    mg: ['musicUrl'],\n    xm: ['musicUrl'],\n    local: ['musicUrl', 'lyric', 'pic'],\n  }\n\n  const verifyLyricInfo = (info) => {\n    if (typeof info != 'object' || typeof info.lyric != 'string') throw new Error('failed')\n    if (info.lyric.length > 51200) throw new Error('failed')\n    return {\n      lyric: info.lyric,\n      tlyric: (typeof info.tlyric == 'string' && info.tlyric.length < 5120) ? info.tlyric : null,\n      rlyric: (typeof info.rlyric == 'string' && info.rlyric.length < 5120) ? info.rlyric : null,\n      lxlyric: (typeof info.lxlyric == 'string' && info.lxlyric.length < 8192) ? info.lxlyric : null,\n    }\n  }\n\n  const requestQueue = new Map()\n  let isInitedApi = false\n  let isShowedUpdateAlert = false\n\n  const sendNativeRequest = (url, options, callback) => {\n    const requestKey = Math.random().toString()\n    const requestInfo = {\n      aborted: false,\n      abort: () => {\n        nativeCall(NATIVE_EVENTS_NAMES.cancelRequest, requestKey)\n      },\n    }\n    requestQueue.set(requestKey, {\n      callback,\n      // timeout: setTimeout(() => {\n      //   const req = requestQueue.get(requestKey)\n      //   if (req) req.timeout = null\n      //   nativeCall(NATIVE_EVENTS_NAMES.cancelRequest, requestKey)\n      // }, 30000),\n      requestInfo,\n    })\n\n    nativeCall(NATIVE_EVENTS_NAMES.request, { requestKey, url, options })\n    return requestInfo\n  }\n  const handleNativeResponse = ({ requestKey, error, response }) => {\n    const targetRequest = requestQueue.get(requestKey)\n    if (!targetRequest) return\n    requestQueue.delete(requestKey)\n    targetRequest.requestInfo.aborted = true\n    // if (targetRequest.timeout) clearTimeout(targetRequest.timeout)\n    if (error == null) targetRequest.callback(null, response)\n    else targetRequest.callback(new Error(error), null)\n  }\n\n  const handleRequest = ({ requestKey, data }) => {\n    // console.log(data)\n    if (!events.request) return nativeCall(NATIVE_EVENTS_NAMES.response, { requestKey, status: false, errorMessage: 'Request event is not defined' })\n    try {\n      events.request.call(globalThis.lx, { source: data.source, action: data.action, info: data.info }).then(response => {\n        let result\n        switch (data.action) {\n          case 'musicUrl':\n            if (typeof response != 'string' || response.length > 2048 || !/^https?:/.test(response)) throw new Error('failed')\n            result = {\n              source: data.source,\n              action: data.action,\n              data: {\n                type: data.info.type,\n                url: response,\n              },\n            }\n            break\n          case 'lyric':\n            result = {\n              source: data.source,\n              action: data.action,\n              data: verifyLyricInfo(response),\n            }\n            break\n          case 'pic':\n            if (typeof response != 'string' || response.length > 2048 || !/^https?:/.test(response)) throw new Error('failed')\n            result = {\n              source: data.source,\n              action: data.action,\n              data: response,\n            }\n            break\n        }\n        nativeCall(NATIVE_EVENTS_NAMES.response, { requestKey, status: true, result })\n      }).catch(err => {\n        // console.log('handleRequest err', err)\n        nativeCall(NATIVE_EVENTS_NAMES.response, { requestKey, status: false, errorMessage: err.message })\n      })\n    } catch (err) {\n      // console.log('handleRequest call err', err)\n      nativeCall(NATIVE_EVENTS_NAMES.response, { requestKey, status: false, errorMessage: err.message })\n    }\n  }\n\n  const jsCall = (action, data) => {\n    // console.log('jsCall', action, data)\n    switch (action) {\n      case '__run_error__':\n        if (!isInitedApi) isInitedApi = true\n        return\n      case '__set_timeout__':\n        handleSetTimeout(data)\n        return\n      case 'request':\n        handleRequest(data)\n        return\n      case 'response':\n        handleNativeResponse(data)\n        return\n    }\n    return 'Unknown action: ' + action\n  }\n\n  Object.defineProperty(globalThis, '__lx_native__', {\n    enumerable: false,\n    configurable: false,\n    writable: false,\n    value: (_key, action, data) => {\n      if (key != _key) return 'Invalid key'\n      return data == null ? jsCall(action) : jsCall(action, JSON.parse(data))\n    },\n  })\n\n\n  /**\n   *\n   * @param {*} info {\n   *                    sources: {\n   *                         kw: ['128k', '320k', 'flac', 'flac24bit'],\n   *                         kg: ['128k', '320k', 'flac', 'flac24bit'],\n   *                         tx: ['128k', '320k', 'flac', 'flac24bit'],\n   *                         wy: ['128k', '320k', 'flac', 'flac24bit'],\n   *                         mg: ['128k', '320k', 'flac', 'flac24bit'],\n   *                     }\n   *                 }\n   */\n  const handleInit = (info) => {\n    if (!info) {\n      nativeCall(NATIVE_EVENTS_NAMES.init, { info: null, status: false, errorMessage: 'Missing required parameter init info' })\n      // sendMessage(NATIVE_EVENTS_NAMES.init, false, null, typeof info.message === 'string' ? info.message.substring(0, 100) : '')\n      return\n    }\n    // if (!info.status) {\n    //   nativeCall(NATIVE_EVENTS_NAMES.init, { info: null, status: false, errorMessage: 'Init failed' })\n    //   // sendMessage(NATIVE_EVENTS_NAMES.init, false, null, typeof info.message === 'string' ? info.message.substring(0, 100) : '')\n    //   return\n    // }\n    const sourceInfo = {\n      sources: {},\n    }\n    try {\n      for (const source of allSources) {\n        const userSource = info.sources[source]\n        if (!userSource || userSource.type !== 'music') continue\n        const qualitys = supportQualitys[source]\n        const actions = supportActions[source]\n        sourceInfo.sources[source] = {\n          type: 'music',\n          actions: actions.filter(a => userSource.actions.includes(a)),\n          qualitys: qualitys.filter(q => userSource.qualitys.includes(q)),\n        }\n      }\n    } catch (error) {\n      // console.log(error)\n      nativeCall(NATIVE_EVENTS_NAMES.init, { info: null, status: false, errorMessage: error.message })\n      return\n    }\n    nativeCall(NATIVE_EVENTS_NAMES.init, { info: sourceInfo, status: true })\n  }\n  const handleShowUpdateAlert = (data, resolve, reject) => {\n    if (!data || typeof data != 'object') return reject(new Error('parameter format error.'))\n    if (!data.log || typeof data.log != 'string') return reject(new Error('log is required.'))\n    if (data.updateUrl && !/^https?:\\/\\/[^\\s$.?#].[^\\s]*$/.test(data.updateUrl) && data.updateUrl.length > 1024) delete data.updateUrl\n    if (data.log.length > 1024) data.log = data.log.substring(0, 1024) + '...'\n    nativeCall(NATIVE_EVENTS_NAMES.showUpdateAlert, { log: data.log, updateUrl: data.updateUrl, name })\n    resolve()\n  }\n\n  const dataToB64 = (data) => {\n    if (typeof data === 'string') return nativeFuncs.utils_str2b64(data)\n    else if (Array.isArray(data) || ArrayBuffer.isView(data)) return utils.buffer.bufToString(data, 'base64')\n    throw new Error('data type error: ' + typeof data + ' raw data: ' + data)\n  }\n  const utils = {\n    crypto: {\n      aesEncrypt(buffer, mode, key, iv) {\n        // console.log('aesEncrypt', buffer, mode, key, iv)\n        switch (mode) {\n          case 'aes-128-cbc':\n            return utils.buffer.from(nativeFuncs.utils_aes_encrypt(dataToB64(buffer), dataToB64(key), dataToB64(iv), AES_MODE.CBC_128_PKCS7Padding), 'base64')\n          case 'aes-128-ecb':\n            return utils.buffer.from(nativeFuncs.utils_aes_encrypt(dataToB64(buffer), dataToB64(key), '', AES_MODE.ECB_128_NoPadding), 'base64')\n          default:\n            throw new Error('Binary encoding is not supported for input strings')\n        }\n      },\n      rsaEncrypt(buffer, key) {\n        // console.log('rsaEncrypt', buffer, key)\n        if (typeof key !== 'string') throw new Error('Invalid RSA key')\n        key = key.replace(KEY_PREFIX.publicKeyStart, '')\n          .replace(KEY_PREFIX.publicKeyEnd, '')\n        return utils.buffer.from(nativeFuncs.utils_rsa_encrypt(dataToB64(buffer), key, RSA_PADDING.NoPadding), 'base64')\n      },\n      randomBytes(size) {\n        const byteArray = new Uint8Array(size)\n        for (let i = 0; i < size; i++) {\n          byteArray[i] = Math.floor(Math.random() * 256) // 随机生成一个字节的值（0-255）\n        }\n        return byteArray\n      },\n      md5(str) {\n        if (typeof str !== 'string') throw new Error('param required a string')\n        const md5 = nativeFuncs.utils_str2md5(encodeURIComponent(str))\n        // console.log('md5', str, md5)\n        return md5\n      },\n    },\n    buffer: {\n      from(input, encoding) {\n        // console.log('buffer.from', input, encoding)\n        if (typeof input === 'string') {\n          switch (encoding) {\n            case 'binary':\n              throw new Error('Binary encoding is not supported for input strings')\n            case 'base64':\n              return new Uint8Array(JSON.parse(nativeFuncs.utils_b642buf(input)))\n            case 'hex':\n              return new Uint8Array(input.match(/.{1,2}/g).map(byte => parseInt(byte, 16)))\n            default:\n              return new Uint8Array(stringToBytes(input))\n          }\n        } else if (Array.isArray(input)) {\n          return new Uint8Array(input)\n        } else {\n          throw new Error('Unsupported input type: ' + input + ' encoding: ' + encoding)\n        }\n      },\n      bufToString(buf, format) {\n        // console.log('buffer.bufToString', buf, format)\n        if (Array.isArray(buf) || ArrayBuffer.isView(buf)) {\n          switch (format) {\n            case 'binary':\n              // return new TextDecoder('latin1').decode(new Uint8Array(buf))\n              return buf\n            case 'hex':\n              return new Uint8Array(buf).reduce((str, byte) => str + byte.toString(16).padStart(2, '0'), '')\n            case 'base64':\n              return nativeFuncs.utils_str2b64(bytesToString(Array.from(buf)))\n            case 'utf8':\n            case 'utf-8':\n            default:\n              return bytesToString(Array.from(buf))\n          }\n        } else {\n          throw new Error('Input is not a valid buffer: ' + buf + ' format: ' + format)\n        }\n      },\n    },\n    // zlib: {\n    //   inflate(buf) {\n    //     return new Promise((resolve, reject) => {\n    //       zlib.inflate(buf, (err, data) => {\n    //         if (err) reject(new Error(err.message))\n    //         else resolve(data)\n    //       })\n    //     })\n    //   },\n    //   deflate(data) {\n    //     return new Promise((resolve, reject) => {\n    //       zlib.deflate(data, (err, buf) => {\n    //         if (err) reject(new Error(err.message))\n    //         else resolve(buf)\n    //       })\n    //     })\n    //   },\n    // }),\n  }\n\n  globalThis.lx = {\n    EVENT_NAMES,\n    request(url, { method = 'get', timeout, headers, body, form, formData, binary }, callback) {\n      let options = { headers, binary: binary === true }\n      // let data\n      // if (body) {\n      //   data = body\n      // } else if (form) {\n      //   data = form\n      //   // data.content_type = 'application/x-www-form-urlencoded'\n      //   options.json = false\n      // } else if (formData) {\n      //   data = formData\n      //   // data.content_type = 'multipart/form-data'\n      //   options.json = false\n      // }\n      if (timeout && typeof timeout == 'number' && timeout > 0) options.timeout = Math.min(timeout, 60000)\n\n      let request = sendNativeRequest(url, Object.assign({ method: method, body: body, form: form, formData: formData }, options), (err, resp) => {\n        if (err) {\n          callback(err, null, null)\n        } else {\n          callback(err, {\n            statusCode: resp.statusCode,\n            statusMessage: resp.statusMessage,\n            headers: resp.headers,\n            // bytes: resp.bytes,\n            // raw: resp.raw,\n            body: resp.body,\n          }, resp.body)\n        }\n      })\n\n      return () => {\n        if (!request.aborted) request.abort()\n        request = null\n      }\n    },\n    send(eventName, data) {\n      return new Promise((resolve, reject) => {\n        if (!eventNames.includes(eventName)) return reject(new Error('The event is not supported: ' + eventName))\n        switch (eventName) {\n          case EVENT_NAMES.inited:\n            if (isInitedApi) return reject(new Error('Script is inited'))\n            isInitedApi = true\n            handleInit(data)\n            resolve()\n            break\n          case EVENT_NAMES.updateAlert:\n            if (isShowedUpdateAlert) return reject(new Error('The update alert can only be called once.'))\n            isShowedUpdateAlert = true\n            handleShowUpdateAlert(data, resolve, reject)\n            break\n          default:\n            reject(new Error('Unknown event name: ' + eventName))\n        }\n      })\n    },\n    on(eventName, handler) {\n      if (!eventNames.includes(eventName)) return Promise.reject(new Error('The event is not supported: ' + eventName))\n      switch (eventName) {\n        case EVENT_NAMES.request:\n          events.request = handler\n          break\n        default: return Promise.reject(new Error('The event is not supported: ' + eventName))\n      }\n      return Promise.resolve()\n    },\n    utils,\n    currentScriptInfo: {\n      name,\n      description,\n      version,\n      author,\n      homepage,\n      rawScript,\n    },\n    version: '2.0.0',\n    env: 'mobile',\n  }\n\n  globalThis.setTimeout = _setTimeout\n  globalThis.clearTimeout = _clearTimeout\n\n  const freezeObject = (obj) => {\n    if (typeof obj != 'object') return\n    Object.freeze(obj)\n    for (const subObj of Object.values(obj)) freezeObject(subObj)\n  }\n  freezeObject(globalThis.lx)\n\n  const _toString = Function.prototype.toString\n  // eslint-disable-next-line no-extend-native\n  Function.prototype.toString = function() {\n    return Object.getOwnPropertyDescriptors(this).name.configurable\n      ? _toString.apply(this)\n      : `function ${this.name}() { [native code] }`\n  }\n  // eslint-disable-next-line no-eval\n  globalThis.eval = function() {\n    throw new Error('eval is not available')\n  }\n  const proxyFunctionConstructor = new Proxy(Function.prototype.constructor, {\n    apply() {\n      throw new Error('Dynamic code execution is not allowed.')\n    },\n    construct() {\n      throw new Error('Dynamic code execution is not allowed.')\n    },\n  })\n  // eslint-disable-next-line no-extend-native\n  Object.defineProperty(Function.prototype, 'constructor', {\n    value: proxyFunctionConstructor,\n    writable: false,\n    configurable: false,\n    enumerable: false,\n  })\n  globalThis.Function = proxyFunctionConstructor\n  // globalThis.Function = function() {\n  //   throw new Error('Function is not available')\n  // }\n\n  const excludes = [\n    Function.prototype.toString,\n    Function.prototype.toLocaleString,\n    Object.prototype.toString,\n  ]\n  const freezeObjectProperty = (obj, freezedObj = new Set()) => {\n    if (obj == null) return\n    switch (typeof obj) {\n      case 'object':\n      case 'function':\n        if (freezedObj.has(obj)) return\n        // Object.freeze(obj)\n        freezedObj.add(obj)\n        for (const [name, __lx_descriptor] of Object.entries(Object.getOwnPropertyDescriptors(obj))) {\n          const config = Object.assign({}, __lx_descriptor)\n          if (!excludes.includes(config.value)) {\n            if (config.writable) config.writable = false\n            if (config.configurable) config.configurable = false\n            Object.defineProperty(obj, name, config)\n          }\n          freezeObjectProperty(config.value, freezedObj)\n        }\n    }\n  }\n  freezeObjectProperty(globalThis)\n\n  console.log('Preload finished.')\n}\n";
/*
 * Pure-JavaScript crypto primitives for the LX user-script sandbox.
 *
 * This file is concatenated (as text) into the sandbox bootstrap by
 * ../assemble.mjs and is ALSO require()-able from Node for tests, hence the
 * small UMD wrapper. It must stay parseable on EdgeHTML 15: ES5 syntax only,
 * no BigInt, no optional chaining, no TextEncoder.
 *
 * It mirrors the Android implementation the user scripts were written against:
 *   - android/.../userApi/QuickJS.java  (native util functions)
 *   - android/.../crypto/AES.java       (AES/CBC/PKCS7Padding, and the "AES"
 *                                        provider default = AES/ECB/PKCS5Padding)
 *   - android/.../crypto/RSA.java       (X.509 SPKI key, RSA/ECB/NoPadding raw)
 *
 * All byte arrays are plain JS arrays of 0..255 (or Uint8Array, accepted by
 * helpers that call toBytes()).
 */
;(function (root, factory) {
  var api = factory()
  if (typeof module === 'object' && module && module.exports) module.exports = api
  else if (root) root.__LXCrypto = api
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict'

  // ---------------------------------------------------------------------------
  // UTF-8
  // ---------------------------------------------------------------------------
  function utf8Encode(str) {
    str = String(str)
    var out = []
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i)
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
        var next = str.charCodeAt(i + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
          i++
        }
      }
      if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd // lone surrogate -> U+FFFD
      if (code < 0x80) out.push(code)
      else if (code < 0x800) {
        out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
      } else if (code < 0x10000) {
        out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
      } else {
        out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
      }
    }
    return out
  }

  function utf8Decode(bytes) {
    var out = ''
    var i = 0
    var len = bytes.length
    while (i < len) {
      var c = bytes[i++]
      var cp
      if (c < 0x80) cp = c
      else if (c >= 0xc0 && c < 0xe0 && i < len) {
        cp = ((c & 0x1f) << 6) | (bytes[i++] & 0x3f)
      } else if (c >= 0xe0 && c < 0xf0 && i + 1 < len) {
        cp = ((c & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)
      } else if (c >= 0xf0 && i + 2 < len) {
        cp = (((c & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)) - 0x10000
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff))
        continue
      } else cp = 0xfffd
      out += String.fromCharCode(cp)
    }
    return out
  }

  // ---------------------------------------------------------------------------
  // Base64 (standard alphabet, like Android Base64.NO_WRAP / Base64.DEFAULT)
  // ---------------------------------------------------------------------------
  var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  var B64_LOOKUP = (function () {
    var table = []
    for (var i = 0; i < 128; i++) table[i] = -1
    for (var j = 0; j < B64_CHARS.length; j++) table[B64_CHARS.charCodeAt(j)] = j
    return table
  })()

  function bytesToBase64(input) {
    var bytes = toBytes(input)
    var out = ''
    var len = bytes.length
    var i = 0
    for (; i + 2 < len; i += 3) {
      var n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
      out += B64_CHARS.charAt((n >>> 18) & 63) + B64_CHARS.charAt((n >>> 12) & 63) + B64_CHARS.charAt((n >>> 6) & 63) + B64_CHARS.charAt(n & 63)
    }
    if (i < len) {
      var n2 = bytes[i] << 16
      if (i + 1 < len) n2 |= bytes[i + 1] << 8
      out += B64_CHARS.charAt((n2 >>> 18) & 63) + B64_CHARS.charAt((n2 >>> 12) & 63)
      out += (i + 1 < len) ? B64_CHARS.charAt((n2 >>> 6) & 63) + '=' : '=='
    }
    return out
  }

  function base64ToBytes(input) {
    var s = String(input == null ? '' : input).replace(/[\t\n\f\r ]+/g, '')
    if (s.length === 0) return []
    var clean = s.replace(/=+$/, '')
    if (clean.length % 4 === 1) throw new Error('Invalid base64 input')
    var out = []
    var buffer = 0
    var bits = 0
    for (var i = 0; i < clean.length; i++) {
      var code = clean.charCodeAt(i)
      var v = code < 128 ? B64_LOOKUP[code] : -1
      if (v < 0) throw new Error('Invalid base64 character')
      buffer = (buffer << 6) | v
      bits += 6
      if (bits >= 8) {
        bits -= 8
        out.push((buffer >> bits) & 0xff)
      }
    }
    return out
  }

  // ---------------------------------------------------------------------------
  // MD5 (RFC 1321) over a byte array -> lowercase hex
  // ---------------------------------------------------------------------------
  var MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ]
  var MD5_K = (function () {
    var k = []
    for (var i = 0; i < 64; i++) k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0
    return k
  })()

  function rotl32(x, c) {
    return ((x << c) | (x >>> (32 - c))) >>> 0
  }

  function md5Hex(input) {
    var bytes = toBytes(input)
    var msg = []
    for (var b = 0; b < bytes.length; b++) msg.push(bytes[b])
    var origLen = msg.length
    msg.push(0x80)
    while (msg.length % 64 !== 56) msg.push(0)
    var bitLen = origLen * 8
    var lo = bitLen >>> 0
    var hi = Math.floor(bitLen / 4294967296) >>> 0
    msg.push(lo & 255, (lo >>> 8) & 255, (lo >>> 16) & 255, (lo >>> 24) & 255, hi & 255, (hi >>> 8) & 255, (hi >>> 16) & 255, (hi >>> 24) & 255)
    var a0 = 0x67452301
    var b0 = 0xefcdab89
    var c0 = 0x98badcfe
    var d0 = 0x10325476
    var M = new Array(16)
    for (var off = 0; off < msg.length; off += 64) {
      for (var j = 0; j < 16; j++) {
        M[j] = (msg[off + 4 * j] | (msg[off + 4 * j + 1] << 8) | (msg[off + 4 * j + 2] << 16) | (msg[off + 4 * j + 3] << 24)) >>> 0
      }
      var A = a0
      var B = b0
      var C = c0
      var D = d0
      for (var k = 0; k < 64; k++) {
        var F, g
        if (k < 16) {
          F = (B & C) | (~B & D)
          g = k
        } else if (k < 32) {
          F = (D & B) | (~D & C)
          g = (5 * k + 1) % 16
        } else if (k < 48) {
          F = B ^ C ^ D
          g = (3 * k + 5) % 16
        } else {
          F = C ^ (B | ~D)
          g = (7 * k) % 16
        }
        F = (F + A + MD5_K[k] + M[g]) >>> 0
        A = D
        D = C
        C = B
        B = (B + rotl32(F, MD5_S[k])) >>> 0
      }
      a0 = (a0 + A) >>> 0
      b0 = (b0 + B) >>> 0
      c0 = (c0 + C) >>> 0
      d0 = (d0 + D) >>> 0
    }
    return wordToHexLE(a0) + wordToHexLE(b0) + wordToHexLE(c0) + wordToHexLE(d0)
  }

  function wordToHexLE(w) {
    var out = ''
    for (var i = 0; i < 4; i++) {
      var byte = (w >>> (8 * i)) & 0xff
      out += (byte < 16 ? '0' : '') + byte.toString(16)
    }
    return out
  }

  // ---------------------------------------------------------------------------
  // java.net.URLDecoder.decode(str, "UTF-8") semantics, returned as bytes.
  // The preload calls utils_str2md5(encodeURIComponent(str)); Android decodes
  // that and hashes the UTF-8 bytes, so for valid input this equals the UTF-8
  // bytes of the original string.
  // ---------------------------------------------------------------------------
  function urlDecodeBytes(input) {
    var str = String(input == null ? '' : input)
    var out = []
    for (var i = 0; i < str.length; i++) {
      var ch = str.charAt(i)
      if (ch === '+') {
        out.push(0x20)
        continue
      }
      if (ch === '%') {
        var hex = str.substr(i + 1, 2)
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new Error('URLDecoder: Illegal hex characters in escape (%) pattern')
        out.push(parseInt(hex, 16))
        i += 2
        continue
      }
      var code = str.charCodeAt(i)
      if (code < 0x80) {
        out.push(code)
        continue
      }
      var cp = code
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
        var next = str.charCodeAt(i + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
          i++
        }
      }
      if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd
      if (cp < 0x800) {
        out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f))
      } else if (cp < 0x10000) {
        out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
      } else {
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
      }
    }
    return out
  }

  // ---------------------------------------------------------------------------
  // AES-128/192/256 encryption, ECB + CBC, PKCS#7 padding (and ECB NoPadding).
  // ---------------------------------------------------------------------------
  var AES_SBOX = [
    0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
    0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
    0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
    0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
    0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
    0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
    0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
    0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
    0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
    0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
    0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
    0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
    0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
    0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
    0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
    0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
  ]
  var AES_RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]

  function aesKeyExpansion(key) {
    var Nk = key.length / 4
    var Nr = Nk + 6
    var w = new Array(4 * (Nr + 1))
    for (var i = 0; i < Nk; i++) w[i] = [key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]]
    for (var i2 = Nk; i2 < 4 * (Nr + 1); i2++) {
      var temp = w[i2 - 1].slice()
      if (i2 % Nk === 0) {
        temp = [AES_SBOX[temp[1]] ^ AES_RCON[i2 / Nk], AES_SBOX[temp[2]], AES_SBOX[temp[3]], AES_SBOX[temp[0]]]
      } else if (Nk > 6 && i2 % Nk === 4) {
        temp = [AES_SBOX[temp[0]], AES_SBOX[temp[1]], AES_SBOX[temp[2]], AES_SBOX[temp[3]]]
      }
      w[i2] = [w[i2 - Nk][0] ^ temp[0], w[i2 - Nk][1] ^ temp[1], w[i2 - Nk][2] ^ temp[2], w[i2 - Nk][3] ^ temp[3]]
    }
    return { w: w, Nr: Nr }
  }

  function aesAddRoundKey(s, rk, round) {
    for (var c = 0; c < 4; c++) {
      var w = rk[4 * round + c]
      s[4 * c] ^= w[0]
      s[4 * c + 1] ^= w[1]
      s[4 * c + 2] ^= w[2]
      s[4 * c + 3] ^= w[3]
    }
  }

  function aesSubBytes(s) {
    for (var i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]]
  }

  function aesShiftRows(s) {
    var t = s.slice()
    for (var r = 0; r < 4; r++) {
      for (var c = 0; c < 4; c++) s[4 * c + r] = t[4 * ((c + r) % 4) + r]
    }
  }

  function aesXtime(a) {
    return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff
  }

  function aesMixColumns(s) {
    for (var c = 0; c < 4; c++) {
      var i = 4 * c
      var a0 = s[i]
      var a1 = s[i + 1]
      var a2 = s[i + 2]
      var a3 = s[i + 3]
      var x0 = aesXtime(a0)
      var x1 = aesXtime(a1)
      var x2 = aesXtime(a2)
      var x3 = aesXtime(a3)
      s[i] = x0 ^ x1 ^ a1 ^ a2 ^ a3
      s[i + 1] = a0 ^ x1 ^ x2 ^ a2 ^ a3
      s[i + 2] = a0 ^ a1 ^ x2 ^ x3 ^ a3
      s[i + 3] = x0 ^ a0 ^ a1 ^ a2 ^ x3
    }
  }

  function aesEncryptBlock(input, rk, Nr) {
    var s = input.slice()
    aesAddRoundKey(s, rk, 0)
    for (var round = 1; round < Nr; round++) {
      aesSubBytes(s)
      aesShiftRows(s)
      aesMixColumns(s)
      aesAddRoundKey(s, rk, round)
    }
    aesSubBytes(s)
    aesShiftRows(s)
    aesAddRoundKey(s, rk, Nr)
    return s
  }

  function pkcs7Pad(bytes) {
    var pad = 16 - (bytes.length % 16)
    var out = bytes.slice()
    for (var i = 0; i < pad; i++) out.push(pad)
    return out
  }

  /*
   * mode follows the Android Cipher names the preload passes:
   *   'AES'                         -> AES/ECB/PKCS5Padding (provider default)
   *   'AES/CBC/PKCS7Padding'        -> CBC + PKCS#7
   *   'AES/ECB/PKCS7Padding'        -> ECB + PKCS#7
   *   'AES/ECB/NoPadding'           -> ECB, input must be block aligned
   * Returns ciphertext bytes. Throws on invalid key/mode.
   */
  function aesEncryptBytes(data, key, iv, mode) {
    var keyBytes = toBytes(key)
    if (keyBytes.length !== 16 && keyBytes.length !== 24 && keyBytes.length !== 32) throw new Error('Invalid AES key length: ' + keyBytes.length)
    var dataBytes = toBytes(data)
    var m = String(mode == null ? '' : mode).toUpperCase()
    var isCbc = false
    var noPad = false
    if (m === 'AES') {
      isCbc = false
    } else if (m === 'AES/CBC/PKCS7PADDING' || m === 'AES/CBC/PKCS5PADDING') {
      isCbc = true
    } else if (m === 'AES/ECB/PKCS7PADDING' || m === 'AES/ECB/PKCS5PADDING') {
      isCbc = false
    } else if (m === 'AES/ECB/NOPADDING') {
      isCbc = false
      noPad = true
    } else {
      throw new Error('Unsupported AES mode: ' + mode)
    }
    var blocks
    if (noPad) {
      if (dataBytes.length % 16 !== 0) throw new Error('AES/ECB/NoPadding input length must be a multiple of 16')
      blocks = dataBytes.slice()
    } else {
      blocks = pkcs7Pad(dataBytes)
    }
    var rk = aesKeyExpansion(keyBytes)
    var prev = null
    if (isCbc) {
      var ivBytes = toBytes(iv)
      prev = new Array(16)
      // Android copies min(iv.length, 16) into a zero-filled 16-byte buffer.
      for (var z = 0; z < 16; z++) prev[z] = z < ivBytes.length ? ivBytes[z] : 0
    }
    var out = new Array(blocks.length)
    for (var off = 0; off < blocks.length; off += 16) {
      var block = blocks.slice(off, off + 16)
      if (isCbc) {
        for (var j = 0; j < 16; j++) block[j] ^= prev[j]
      }
      var enc = aesEncryptBlock(block, rk.w, rk.Nr)
      if (isCbc) prev = enc
      for (var k = 0; k < 16; k++) out[off + k] = enc[k]
    }
    return out
  }

  // ---------------------------------------------------------------------------
  // Big unsigned integers for raw RSA: little-endian limbs of 26 bits in
  // doubles (products stay exact: 26+26 = 52 < 53 bits). No BigInt needed.
  // ---------------------------------------------------------------------------
  var BN_BASE = 67108864 // 2^26
  var BN_MASK = 67108863 // 2^26 - 1

  function bnNormalize(a) {
    var n = a.length
    while (n > 0 && a[n - 1] === 0) n--
    a.length = n
    return a
  }

  function bnBitLength(a) {
    if (!a.length) return 0
    return 26 * (a.length - 1) + (32 - Math.clz32(a[a.length - 1]))
  }

  function bnGetBits(a, offset, count) {
    var li = Math.floor(offset / 26)
    var off = offset % 26
    var v = (a[li] || 0) >>> off
    if (off + count > 26) {
      var extra = off + count - 26
      v |= ((a[li + 1] || 0) & ((1 << extra) - 1)) << (26 - off)
    }
    return v & ((1 << count) - 1)
  }

  function bnFromBytesBE(bytes) {
    var limbs = []
    for (var i = 0; i < bytes.length; i++) {
      var carry = bytes[i]
      for (var j = 0; j < limbs.length; j++) {
        var cur = limbs[j] * 256 + carry
        limbs[j] = cur & BN_MASK
        carry = Math.floor(cur / BN_BASE)
      }
      while (carry > 0) {
        limbs.push(carry & BN_MASK)
        carry = Math.floor(carry / BN_BASE)
      }
    }
    return bnNormalize(limbs)
  }

  function bnToBytesBE(a, len) {
    if (bnBitLength(a) > len * 8) throw new Error('Integer does not fit in ' + len + ' bytes')
    var out = new Array(len)
    for (var i = 0; i < len; i++) out[i] = bnGetBits(a, 8 * (len - 1 - i), 8)
    return out
  }

  function bnCmp(a, b) {
    if (a.length !== b.length) return a.length > b.length ? 1 : -1
    for (var i = a.length - 1; i >= 0; i--) {
      if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1
    }
    return 0
  }

  function bnSub(a, b) {
    var out = new Array(a.length)
    var borrow = 0
    for (var i = 0; i < a.length; i++) {
      var cur = a[i] - (b[i] || 0) - borrow
      if (cur < 0) {
        cur += BN_BASE
        borrow = 1
      } else borrow = 0
      out[i] = cur
    }
    return bnNormalize(out)
  }

  function bnMul(a, b) {
    if (!a.length || !b.length) return []
    var res = new Array(a.length + b.length + 1)
    for (var z = 0; z < res.length; z++) res[z] = 0
    for (var i = 0; i < a.length; i++) {
      var ai = a[i]
      if (ai === 0) continue
      var carry = 0
      for (var j = 0; j < b.length; j++) {
        var cur = res[i + j] + ai * b[j] + carry
        res[i + j] = cur & BN_MASK
        carry = Math.floor(cur / BN_BASE)
      }
      var k = i + b.length
      while (carry > 0) {
        var s = res[k] + carry
        res[k] = s & BN_MASK
        carry = Math.floor(s / BN_BASE)
        k++
      }
    }
    return bnNormalize(res)
  }

  // rem <- (rem * 2 + bit) mod mod, where 0 <= rem < mod.
  function bnModDouble(rem, bit, mod) {
    var out = new Array(rem.length + 1)
    var carry = bit
    for (var i = 0; i < rem.length; i++) {
      var cur = (rem[i] << 1) | carry
      out[i] = cur & BN_MASK
      carry = (cur >>> 26) & 1
    }
    out[rem.length] = carry
    bnNormalize(out)
    if (bnCmp(out, mod) >= 0) out = bnSub(out, mod)
    return out
  }

  function bnMod(a, mod) {
    var rem = []
    for (var p = bnBitLength(a) - 1; p >= 0; p--) rem = bnModDouble(rem, bnGetBits(a, p, 1), mod)
    return rem
  }

  function bnModMul(a, b, mod) {
    var product = bnMul(a, b)
    var rem = []
    for (var i = product.length - 1; i >= 0; i--) {
      var limb = product[i]
      for (var bit = 25; bit >= 0; bit--) rem = bnModDouble(rem, (limb >>> bit) & 1, mod)
    }
    return rem
  }

  function bnModPow(base, exp, mod) {
    if (!mod.length) throw new Error('RSA modulus is zero')
    if (bnCmp(mod, [1]) === 0) return []
    var b = bnMod(base, mod)
    var result = [1]
    var top = bnBitLength(exp) - 1
    for (var p = top; p >= 0; p--) {
      result = bnModMul(result, result, mod)
      if (bnGetBits(exp, p, 1)) result = bnModMul(result, b, mod)
    }
    return result
  }

  // ---------------------------------------------------------------------------
  // DER / X.509 SubjectPublicKeyInfo RSA public key parsing
  // ---------------------------------------------------------------------------
  var RSA_OID = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]

  function derRead(der, pos) {
    if (pos + 2 > der.length) throw new Error('Invalid DER: truncated')
    var tag = der[pos]
    var b = der[pos + 1]
    var len
    var off
    if (b < 0x80) {
      len = b
      off = pos + 2
    } else {
      var n = b & 0x7f
      if (n === 0 || n > 4 || pos + 2 + n > der.length) throw new Error('Invalid DER: bad length')
      len = 0
      for (var i = 0; i < n; i++) len = len * 256 + der[pos + 2 + i]
      off = pos + 2 + n
    }
    if (off + len > der.length) throw new Error('Invalid DER: truncated value')
    return { tag: tag, start: off, end: off + len, next: off + len }
  }

  function stripLeadingZeros(bytes) {
    var i = 0
    while (i < bytes.length - 1 && bytes[i] === 0) i++
    return bytes.slice(i)
  }

  function parseRsaPublicKey(publicKeyBase64) {
    var der = base64ToBytes(publicKeyBase64)
    var outer = derRead(der, 0)
    if (outer.tag !== 0x30 || outer.next !== der.length) throw new Error('Invalid RSA public key: not a DER SEQUENCE')
    var alg = derRead(der, outer.start)
    if (alg.tag !== 0x30) throw new Error('Invalid RSA public key: missing algorithm identifier')
    var oid = derRead(der, alg.start)
    if (oid.tag !== 0x06 || oid.end - oid.start !== RSA_OID.length) throw new Error('Invalid RSA public key: unsupported algorithm')
    for (var i = 0; i < RSA_OID.length; i++) {
      if (der[oid.start + i] !== RSA_OID[i]) throw new Error('Invalid RSA public key: not rsaEncryption')
    }
    var bitStr = derRead(der, alg.next)
    if (bitStr.tag !== 0x03 || bitStr.end - bitStr.start < 2 || der[bitStr.start] !== 0) throw new Error('Invalid RSA public key: bad BIT STRING')
    var seq = derRead(der, bitStr.start + 1)
    if (seq.tag !== 0x30 || seq.next !== bitStr.end) throw new Error('Invalid RSA public key: bad RSAPublicKey')
    var nInt = derRead(der, seq.start)
    if (nInt.tag !== 0x02) throw new Error('Invalid RSA public key: missing modulus')
    var eInt = derRead(der, nInt.next)
    if (eInt.tag !== 0x02 || eInt.next !== seq.end) throw new Error('Invalid RSA public key: missing exponent')
    var n = bnFromBytesBE(stripLeadingZeros(der.slice(nInt.start, nInt.end)))
    var e = bnFromBytesBE(stripLeadingZeros(der.slice(eInt.start, eInt.end)))
    if (!n.length || !e.length) throw new Error('Invalid RSA public key: empty modulus or exponent')
    return { n: n, e: e }
  }

  // ---------------------------------------------------------------------------
  // High level helpers mirroring the __lx_native_call__* functions in QuickJS
  // ---------------------------------------------------------------------------
  function toBytes(input) {
    if (input == null) return []
    if (typeof input === 'string') return utf8Encode(input)
    var out = []
    for (var i = 0; i < input.length; i++) out.push(input[i] & 0xff)
    return out
  }

  // __lx_native_call__utils_str2b64: Base64.encode(str.getBytes(UTF_8), NO_WRAP)
  function str2b64(str) {
    return bytesToBase64(utf8Encode(String(str)))
  }

  // __lx_native_call__utils_b642buf: Base64.decode(...) -> JSON array of bytes.
  // Android emits signed Java bytes; Uint8Array(JSON.parse(...)) makes the
  // signedness irrelevant, so we emit unsigned values 0..255.
  function b642buf(str) {
    var bytes = base64ToBytes(String(str))
    var parts = new Array(bytes.length)
    for (var i = 0; i < bytes.length; i++) parts[i] = String(bytes[i])
    return '[' + parts.join(',') + ']'
  }

  // __lx_native_call__utils_str2md5: URLDecoder.decode(str, UTF-8) then MD5 hex
  function str2md5(str) {
    return md5Hex(urlDecodeBytes(String(str)))
  }

  // __lx_native_call__utils_aes_encrypt(dataB64, keyB64, ivB64, mode) -> base64
  // Empty iv selects the Android ECB overload (preload passes '' for ecb).
  function aesEncrypt(dataBase64, keyBase64, ivBase64, mode) {
    var data = base64ToBytes(String(dataBase64 == null ? '' : dataBase64))
    var key = base64ToBytes(String(keyBase64 == null ? '' : keyBase64))
    var iv = String(ivBase64 == null ? '' : ivBase64)
    var m = String(mode == null ? '' : mode)
    if (iv === '') {
      if (/CBC/i.test(m)) throw new Error('AES CBC requires an IV')
      return bytesToBase64(aesEncryptBytes(data, key, [], m))
    }
    return bytesToBase64(aesEncryptBytes(data, key, base64ToBytes(iv), m))
  }

  // __lx_native_call__utils_rsa_encrypt(dataB64, key, padding) -> base64
  // Only RSA/ECB/NoPadding (raw RSA) is used by the preload; the Android
  // public-key overload takes an X.509 SPKI DER key in base64.
  function rsaEncrypt(dataBase64, publicKeyBase64, padding) {
    var pad = String(padding == null ? '' : padding).toUpperCase()
    if (pad !== 'RSA/ECB/NOPADDING') throw new Error('Unsupported RSA padding: ' + padding)
    var data = base64ToBytes(String(dataBase64 == null ? '' : dataBase64))
    var key = parseRsaPublicKey(String(publicKeyBase64 == null ? '' : publicKeyBase64))
    var k = Math.ceil(bnBitLength(key.n) / 8)
    if (data.length > k) throw new Error('RSA input too long for modulus')
    var padded = []
    for (var i = 0; i < k - data.length; i++) padded.push(0)
    for (var j = 0; j < data.length; j++) padded.push(data[j])
    var m = bnFromBytesBE(padded)
    var c = bnModPow(m, key.e, key.n)
    return bytesToBase64(bnToBytesBE(c, k))
  }

  return {
    utf8Encode: utf8Encode,
    utf8Decode: utf8Decode,
    bytesToBase64: bytesToBase64,
    base64ToBytes: base64ToBytes,
    md5Hex: md5Hex,
    urlDecodeBytes: urlDecodeBytes,
    aesEncryptBytes: aesEncryptBytes,
    aesEncrypt: aesEncrypt,
    parseRsaPublicKey: parseRsaPublicKey,
    rsaEncrypt: rsaEncrypt,
    str2b64: str2b64,
    b642buf: b642buf,
    str2md5: str2md5,
  }
})

/*
 * LX user API sandbox bootstrap.
 *
 * This file is NOT a module: ../assemble.mjs concatenates
 *   crypto.cjs + this file
 * inside one IIFE, with `var __LX_PRELOAD_SOURCE__ = "<compat preload>"` and
 * the raw user script arriving later over postMessage. It is named .cjs only
 * so the repository ESLint glob (--ext .js,.jsx,.ts,.tsx) leaves it alone.
 *
 * It must parse and run on EdgeHTML 15 (Windows 10 Mobile 1703): ES5 syntax
 * only, no BigInt, no TextEncoder, no optional chaining, no globalThis
 * assumption. `self` is the global object in both a Worker and an iframe.
 *
 * Protocol with the parent (controller.mjs):
 *   sandbox -> parent  { __lx: 1, token, kind: 'ready' }
 *                      { __lx: 1, token, kind: 'action', action, data }
 *                      { __lx: 1, token, kind: 'log', type, log }
 *                      { __lx: 1, token, kind: 'fatal', errorMessage }
 *   parent  -> sandbox { __lx: 1, kind: 'load', payload: scriptInfo }
 *                      { __lx: 1, kind: 'action', action, data }
 * The token is generated here and never placed in parent->sandbox messages,
 * so a script running in the iframe fallback cannot forge sandbox->parent
 * events by calling parent.postMessage directly. In the Worker transport the
 * script cannot reach the parent's postMessage at all (we shadow it below).
 */
/* global __LX_PRELOAD_SOURCE__ */
var __lxRoot = self
var __lxCrypto = __lxRoot.__LXCrypto
try { delete __lxRoot.__LXCrypto } catch (__lxErr0) {}
if (!__lxCrypto) throw new Error('LX user API sandbox: crypto library missing')

// The sandbox runs in its own Worker/iframe realm and does not inherit the
// window polyfills. Community LX sources rely on these ES2019+ built-ins
// (e.g. Promise.any to race API mirrors), which EdgeHTML 15/18 lack.
if (typeof Promise.any !== 'function') {
  Promise.any = function (items) {
    return new Promise(function (resolve, reject) {
      var list = typeof Array.from === 'function' ? Array.from(items) : Array.prototype.slice.call(items)
      var errors = new Array(list.length)
      var remaining = list.length
      var settled = false
      if (!remaining) {
        reject(new Error('All promises were rejected'))
        return
      }
      list.forEach(function (item, index) {
        Promise.resolve(item).then(function (value) {
          if (settled) return
          settled = true
          resolve(value)
        }, function (err) {
          errors[index] = err
          remaining--
          if (remaining === 0 && !settled) {
            var agg = new Error('All promises were rejected')
            agg.name = 'AggregateError'
            agg.errors = errors
            reject(agg)
          }
        })
      })
    })
  }
}
if (typeof Promise.allSettled !== 'function') {
  Promise.allSettled = function (items) {
    var list = typeof Array.from === 'function' ? Array.from(items) : Array.prototype.slice.call(items)
    return Promise.all(list.map(function (item) {
      return Promise.resolve(item).then(function (value) {
        return { status: 'fulfilled', value: value }
      }, function (reason) {
        return { status: 'rejected', reason: reason }
      })
    }))
  }
}
if (typeof Array.prototype.at !== 'function') {
  Array.prototype.at = function (n) {
    n = Math.trunc(Number(n)) || 0
    if (n < 0) n += this.length
    return n < 0 || n >= this.length ? undefined : this[n]
  }
}
if (typeof String.prototype.at !== 'function') {
  String.prototype.at = function (n) {
    n = Math.trunc(Number(n)) || 0
    if (n < 0) n += this.length
    return n < 0 || n >= this.length ? undefined : this.charAt(n)
  }
}
if (typeof String.prototype.replaceAll !== 'function') {
  String.prototype.replaceAll = function (search, replacement) {
    if (search instanceof RegExp) return this.replace(search, replacement)
    return this.split(String(search)).join(String(replacement))
  }
}
if (typeof Object.fromEntries !== 'function') {
  Object.fromEntries = function (entries) {
    var out = {}
    Array.prototype.forEach.call(entries, function (pair) { out[pair[0]] = pair[1] })
    return out
  }
}
var __lxIsIframe = false
try { __lxIsIframe = typeof __lxRoot.document !== 'undefined' && !!__lxRoot.parent && __lxRoot.parent !== __lxRoot } catch (__lxErr1) {}

// Capture real host functions before the preload replaces any global.
var __lxRawEval = eval
var __lxRealSetTimeout = typeof __lxRoot.setTimeout === 'function' ? __lxRoot.setTimeout.bind(__lxRoot) : null
var __lxOriginalPost = null
var __lxSendRaw
if (__lxIsIframe) {
  __lxSendRaw = function (msg) { __lxRoot.parent.postMessage(msg, '*') }
} else {
  __lxOriginalPost = __lxRoot.postMessage
  __lxSendRaw = function (msg) { __lxOriginalPost.call(__lxRoot, msg) }
}

var __lxToken = ''
var __lxState = 'idle' // idle | booting | running | failed
var __lxInited = false // mirrors QuickJS.inited: set by the first 'init' native call
var __lxSessionKey = ''
var __lxActiveTimers = {}
var __lxLogLimit = 8192

function __lxRandomToken() {
  var hex = ''
  var i
  try {
    var c = __lxRoot.crypto || __lxRoot.msCrypto
    if (c && typeof c.getRandomValues === 'function') {
      var arr = new Uint8Array(16)
      c.getRandomValues(arr)
      for (i = 0; i < arr.length; i++) hex += (arr[i] < 16 ? '0' : '') + arr[i].toString(16)
      return hex
    }
  } catch (__lxErr2) {}
  for (i = 0; i < 4; i++) hex += ('00000000' + Math.floor(Math.random() * 4294967296).toString(16)).slice(-8)
  hex += ('00000000' + (Date.now() & 0xffffffff).toString(16)).slice(-8)
  return hex
}

__lxToken = __lxRandomToken()
__lxSessionKey = __lxRandomToken() + __lxRandomToken()

function __lxErrorMessage(err) {
  if (err === null || err === undefined) return 'Unknown error'
  if (typeof err === 'string') return err
  try {
    if (err.message !== undefined && err.message !== null) return String(err.message)
    return String(err)
  } catch (__lxErr3) {
    return 'Unknown error'
  }
}

function __lxTruncate(text, limit) {
  var s = text === null || text === undefined ? '' : String(text)
  if (s.length > limit) s = s.substring(0, limit) + '...'
  return s
}

// Build the outgoing envelope with Object.defineProperty so that accessors a
// hostile script may have planted on Object.prototype (e.g. a `token` setter
// trying to steal the per-instance token) are never invoked, and the token is
// always an own data property. Object/Object.defineProperty are frozen by the
// preload before user code runs.
function __lxSend(msg) {
  var envelope = {}
  Object.defineProperty(envelope, '__lx', { value: 1, enumerable: true, writable: true, configurable: true })
  Object.defineProperty(envelope, 'token', { value: __lxToken, enumerable: true, writable: true, configurable: true })
  var keys = Object.keys(msg)
  for (var i = 0; i < keys.length; i++) {
    Object.defineProperty(envelope, keys[i], { value: msg[keys[i]], enumerable: true, writable: true, configurable: true })
  }
  try {
    __lxSendRaw(envelope)
  } catch (__lxErr4) {}
}

function __lxLog(type, text) {
  __lxSend({ kind: 'log', type: type, log: __lxTruncate(text, __lxLogLimit) })
}

function __lxAction(action, data) {
  __lxSend({ kind: 'action', action: action, data: data === null || data === undefined ? null : String(data) })
}

function __lxFormatArgs(args) {
  var parts = []
  for (var i = 0; i < args.length; i++) {
    var a = args[i]
    var s
    if (typeof a === 'string') s = a
    else if (a === undefined) s = 'undefined'
    else if (a === null) s = 'null'
    else if (typeof a === 'object') {
      if (a instanceof Error) {
        s = String(a.stack || a.message || a)
      } else {
        try {
          s = JSON.stringify(a)
          if (s === undefined) s = String(a)
        } catch (__lxErr5) {
          try { s = String(a) } catch (__lxErr6) { s = '[object]' }
        }
      }
    } else {
      try { s = String(a) } catch (__lxErr7) { s = '[value]' }
    }
    parts.push(s)
  }
  return parts.join(' ')
}

// The object the preload sees as `globalThis`.
//  - Worker: the real worker global (globalThis === self). Preload's
//    freezeObjectProperty(globalThis) then locks down the worker's globals,
//    exactly as it does on Android/QuickJS.
//  - iframe fallback: a plain object, so the preload's deep freeze never walks
//    the browser's DOM globals (which may be non-configurable host objects).
//    `window.globalThis` points at it; after lx_setup the public handles
//    (lx, setTimeout, clearTimeout, eval, Function) are mirrored onto window
//    so bare identifiers in user scripts behave the same.
var __lxGlobal = __lxRoot
var __lxConsole = {
  log: function () { __lxLog('log', __lxFormatArgs(arguments)) },
  info: function () { __lxLog('info', __lxFormatArgs(arguments)) },
  warn: function () { __lxLog('warn', __lxFormatArgs(arguments)) },
  error: function () { __lxLog('error', __lxFormatArgs(arguments)) },
  debug: function () { __lxLog('log', __lxFormatArgs(arguments)) },
  trace: function () { __lxLog('log', __lxFormatArgs(arguments)) },
}

function __lxDefineHidden(root, name, value) {
  try {
    Object.defineProperty(root, name, { value: value, writable: false, configurable: false, enumerable: false })
  } catch (__lxErr8) {
    try { root[name] = value } catch (__lxErr9) {}
  }
}

function __lxBlocked(name) {
  return function () { throw new Error(name + ' is not available to user scripts') }
}

function __lxLockdown() {
  var root = __lxRoot
  // 1. console -> bridge log events
  try { root.console = __lxConsole } catch (__lxErr10) {
    try { Object.defineProperty(root, 'console', { value: __lxConsole, writable: false, configurable: false }) } catch (__lxErr11) {}
  }
  // 2. network / storage / nested-worker APIs: LX scripts must go through
  //    lx.request so the app's request pipeline (CORS-free native fetch, proxy,
  //    timeouts, cancellation) is the only way out of the sandbox.
  var blocked = [
    'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'webkitIndexedDB',
    'caches', 'BroadcastChannel', 'SharedWorker', 'Worker', 'openDatabase', 'applicationCache',
    'localStorage', 'sessionStorage', 'webkitRequestFileSystem', 'webkitResolveLocalFileSystemURL',
    // Node/harness globals: absent in a browser Worker, hidden here so the
    // sandbox behaves identically when tests host it in worker_threads.
    'process', 'require', 'module', 'exports', 'Buffer', 'global',
  ]
  for (var i = 0; i < blocked.length; i++) __lxDefineHidden(root, blocked[i], undefined)
  // 3. raw postMessage: the script may only talk to the parent through the
  //    lx API. In the iframe fallback parent.postMessage still exists but the
  //    per-instance token (never sent to the script) makes forged events fail.
  __lxDefineHidden(root, 'postMessage', __lxBlocked('postMessage'))
}

if (__lxIsIframe) {
  __lxGlobal = {}
  var __lxSafeGlobals = [
    'Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'Date', 'RegExp', 'Error', 'TypeError', 'RangeError',
    'SyntaxError', 'ReferenceError', 'EvalError', 'URIError', 'Math', 'JSON', 'Map', 'Set', 'WeakMap', 'WeakSet',
    'Promise', 'Proxy', 'Reflect', 'Uint8Array', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array',
    'Float32Array', 'Float64Array', 'ArrayBuffer', 'DataView', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
    'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'atob', 'btoa',
  ]
  for (var __lxGi = 0; __lxGi < __lxSafeGlobals.length; __lxGi++) {
    try {
      var __lxGname = __lxSafeGlobals[__lxGi]
      if (typeof __lxRoot[__lxGname] !== 'undefined') __lxGlobal[__lxGname] = __lxRoot[__lxGname]
    } catch (__lxErr12) {}
  }
}

__lxLockdown()
if (__lxIsIframe) {
  __lxGlobal.console = __lxRoot.console
  try { __lxRoot.globalThis = __lxGlobal } catch (__lxErr13) {}
} else if (typeof __lxRoot.globalThis === 'undefined') {
  __lxRoot.globalThis = __lxRoot
}

// ---------------------------------------------------------------------------
// __lx_native_call__* implementations (the sync native functions the preload
// captures and deletes in lx_setup).
// ---------------------------------------------------------------------------
function __lxWrapNative(fn) {
  return function (a, b, c, d) {
    try {
      return fn(a, b, c, d)
    } catch (__lxErr14) {
      return '' // Android: QuickJS native util wrappers catch and return ""
    }
  }
}

function __lxNativeSetTimeout(callbackId, ms) {
  if (!__lxRealSetTimeout) return null
  var delay = Number(ms)
  if (!isFinite(delay) || delay < 0) delay = 0
  if (delay > 2147483647) delay = 2147483647
  var key = String(callbackId)
  var handle = __lxRealSetTimeout(function () {
    delete __lxActiveTimers[key]
    __lxCallJS('__set_timeout__', [key])
  }, delay)
  __lxActiveTimers[key] = handle
  return null
}

function __lxOnNativeCall(key, action, data) {
  if (key !== __lxSessionKey) return null
  var name = action === null || action === undefined ? '' : String(action)
  if (name === 'init') {
    if (__lxInited) return null // QuickJS.callNative drops duplicate init events
    __lxInited = true
  }
  __lxAction(name, data)
  return null
}

// Mirrors QuickJS.callJS(key, action, ...args): calls the preload's
// __lx_native__(key, action, ...) and turns thrown errors into log / fatal
// events exactly like QuickJS.java + JsHandler.java do.
function __lxCallJS(action, args) {
  var fn = __lxGlobal.__lx_native__
  if (typeof fn !== 'function') {
    var missing = '__lx_native__ is not available'
    __lxLog('error', 'Call script error: ' + missing)
    if (!__lxInited) {
      __lxInited = true
      __lxState = 'failed'
      __lxSend({ kind: 'fatal', errorMessage: missing })
    }
    return null
  }
  try {
    var params = [__lxSessionKey, action]
    if (args && args.length) {
      for (var i = 0; i < args.length; i++) params.push(args[i])
    }
    return fn.apply(null, params)
  } catch (err) {
    var msg = __lxErrorMessage(err)
    __lxLog('error', 'Call script error: ' + __lxTruncate(msg, 1024))
    if (!__lxInited) {
      __lxInited = true
      __lxState = 'failed'
      __lxSend({ kind: 'fatal', errorMessage: __lxTruncate(msg, 1024) })
    }
    return null
  }
}

// ---------------------------------------------------------------------------
// Boot: preload -> lx_setup -> user script (same order as QuickJS.createJSEnv
// + QuickJS.loadScript).
// ---------------------------------------------------------------------------
function __lxStartScript(info) {
  info = info || {}
  var script = typeof info.script === 'string' ? info.script : ''
  var id = info.id === null || info.id === undefined ? '' : String(info.id)
  var name = info.name === null || info.name === undefined ? 'Unknown' : String(info.name)
  var description = info.description === null || info.description === undefined ? '' : String(info.description)
  var version = info.version === null || info.version === undefined ? '' : String(info.version)
  var author = info.author === null || info.author === undefined ? '' : String(info.author)
  var homepage = info.homepage === null || info.homepage === undefined ? '' : String(info.homepage)

  __lxGlobal.__lx_native_call__ = __lxOnNativeCall
  __lxGlobal.__lx_native_call__set_timeout = __lxNativeSetTimeout
  __lxGlobal.__lx_native_call__utils_str2b64 = __lxWrapNative(__lxCrypto.str2b64)
  __lxGlobal.__lx_native_call__utils_b642buf = __lxWrapNative(__lxCrypto.b642buf)
  __lxGlobal.__lx_native_call__utils_str2md5 = __lxWrapNative(__lxCrypto.str2md5)
  __lxGlobal.__lx_native_call__utils_aes_encrypt = __lxWrapNative(__lxCrypto.aesEncrypt)
  __lxGlobal.__lx_native_call__utils_rsa_encrypt = __lxWrapNative(__lxCrypto.rsaEncrypt)

  try {
    ;(0, __lxRawEval)(__LX_PRELOAD_SOURCE__)
  } catch (err) {
    __lxState = 'failed'
    __lxSend({ kind: 'fatal', errorMessage: 'Create JavaScript Env Failed: ' + __lxErrorMessage(err) })
    return
  }
  try {
    if (typeof __lxGlobal.lx_setup !== 'function') throw new Error('lx_setup is not defined')
    __lxGlobal.lx_setup(__lxSessionKey, id, name, description, version, author, homepage, script)
  } catch (err2) {
    __lxState = 'failed'
    __lxSend({ kind: 'fatal', errorMessage: 'Create JavaScript Env Failed: ' + __lxErrorMessage(err2) })
    return
  }
  if (__lxIsIframe) {
    // Mirror the preload-installed handles onto the real window so bare
    // identifiers in user scripts resolve to them (globalThis stays the
    // plain sandbox object set above).
    try { __lxRoot.lx = __lxGlobal.lx } catch (__lxErr15) {}
    try { __lxRoot.setTimeout = __lxGlobal.setTimeout } catch (__lxErr16) {}
    try { __lxRoot.clearTimeout = __lxGlobal.clearTimeout } catch (__lxErr17) {}
    try { __lxRoot.eval = __lxGlobal.eval } catch (__lxErr18) {}
    try { __lxRoot.Function = __lxGlobal.Function } catch (__lxErr19) {}
  }
  var sourceName = 'lx-user-script-' + encodeURIComponent(name || 'script').replace(/%/g, '_') + '.js'
  try {
    ;(0, __lxRawEval)(script + '\n//# sourceURL=' + sourceName)
  } catch (err3) {
    // QuickJS.loadScript: __run_error__ marks the preload as inited; if the
    // script already emitted init, Android treats the load as successful.
    __lxCallJS('__run_error__', [])
    var evalMsg = __lxErrorMessage(err3)
    if (__lxInited) {
      __lxState = 'running'
      __lxLog('error', 'Uncaught ' + __lxTruncate(evalMsg, 1024))
    } else {
      __lxState = 'failed'
      __lxSend({ kind: 'fatal', errorMessage: __lxTruncate(evalMsg, 1024) })
    }
    return
  }
  __lxState = 'running'
}

function __lxOnParentMessage(msg) {
  if (!msg || msg.__lx !== 1) return
  if (msg.kind === 'load') {
    if (__lxState !== 'idle') return
    __lxState = 'booting'
    __lxStartScript(msg.payload || {})
    return
  }
  if (msg.kind === 'action') {
    if (__lxState !== 'running') return
    var action = msg.action === null || msg.action === undefined ? '' : String(msg.action)
    __lxCallJS(action, msg.data === null || msg.data === undefined ? [] : [msg.data])
  }
}

if (__lxIsIframe) {
  __lxRoot.addEventListener('message', function (ev) {
    if (!ev || ev.source !== __lxRoot.parent) return
    __lxOnParentMessage(ev.data)
  })
} else {
  __lxRoot.addEventListener('message', function (ev) {
    __lxOnParentMessage(ev && ev.data)
  })
}

// Errors escaping user code outside __lxCallJS (e.g. native setInterval
// callbacks, event handlers) are reported as error logs; timers created with
// the preload's setTimeout are routed through __lxCallJS and handled there.
try {
  __lxRoot.addEventListener('error', function (ev) {
    if (__lxState === 'failed') return
    var msg = 'Unknown script error'
    try {
      if (ev && ev.error) msg = __lxErrorMessage(ev.error)
      else if (ev && ev.message) msg = String(ev.message)
    } catch (__lxErr20) {}
    __lxLog('error', 'Uncaught ' + __lxTruncate(msg, 1024))
  })
} catch (__lxErr21) {}
try {
  __lxRoot.addEventListener('unhandledrejection', function (ev) {
    if (__lxState === 'failed') return
    var reason = ev && ev.reason
    __lxLog('error', 'Unhandled promise rejection: ' + __lxTruncate(__lxErrorMessage(reason), 1024))
  })
} catch (__lxErr22) {}

__lxSend({ kind: 'ready' })

})();
