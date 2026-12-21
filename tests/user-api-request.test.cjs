'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const babel = require('@babel/core')

const requestFile = path.resolve(__dirname, '..', 'src', 'core', 'init', 'userApi', 'request.js')
const compiled = babel.transformSync(fs.readFileSync(requestFile, 'utf8'), {
  filename: requestFile,
  babelrc: false,
  configFile: false,
  plugins: ['@babel/plugin-transform-modules-commonjs'],
}).code

// react-native-background-timer 在 RN 里是原生定时器，测试里用 node 定时器替代
const backgroundTimer = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id),
}

const loadRequestModule = () => {
  const m = new Module(requestFile, module)
  m.filename = requestFile
  m.paths = Module._nodeModulePaths(path.dirname(requestFile))
  const originalLoad = Module._load
  Module._load = function (request) {
    if (request === 'react-native-background-timer') return backgroundTimer
    return originalLoad.apply(this, arguments)
  }
  try {
    m._compile(compiled, requestFile)
  } finally {
    Module._load = originalLoad
  }
  return m.exports
}

const { fetchData } = loadRequestModule()

test('音源子请求 410 原样交给脚本，不提前报警；最终解析失败仍报错', async () => {
  const ts = require('typescript')
  const code = ts.transpileModule(fs.readFileSync(path.join(path.dirname(requestFile), 'index.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: false },
  }).outputText
  const warnings = []
  const errors = []
  const messages = []
  const setting = { 'common.apiSource': 'fixture' }
  const runtime = { lx: { apiInitPromise: [null, true] }, state_event: { apiSourceUpdated() {}, on() {}, off() {} } }
  let dispatch
  const modules = {
    '@/utils/nativeModules/userApi': { onScriptAction: fn => { dispatch = fn }, sendAction: (action, data) => messages.push({ action, data }) },
    '@/core/userApi': { log: { info() {}, warn: msg => warnings.push(msg), error: msg => errors.push(msg) }, setUserApiStatus() {}, setUserApiList() {} },
    '@/store/setting/state': { default: { setting } },
    'react-native-background-timer': { default: backgroundTimer },
    './request': { fetchData },
    '@/utils/data': { getUserApiList: async () => [] },
    '@/utils/tools': {},
  }
  const api = {}
  require('node:vm').runInNewContext(code, { exports: api, require: id => modules[id], global: runtime })
  await api.default(setting)
  dispatch({ action: 'init', data: { status: true, info: { id: 'fixture', sources: { wy: { actions: ['musicUrl'], type: 'music', qualitys: ['128k'] } } } } })
  const resolveUrl = () => runtime.lx.apis.wy.getMusicUrl({}, '128k').promise
  const pending = resolveUrl()
  const requestKey = messages[0].data.requestKey
  installFetch(() => makeResponse({ status: 410, statusText: 'Gone', text: 'old route' }))
  dispatch({ action: 'request', data: { requestKey: 'probe', url: 'https://example.com/probe', options: {} } })
  await new Promise(resolve => setImmediate(resolve))
  const response = messages[1].data.response
  assert.equal(response.statusCode, 410)
  assert.equal(response.ok, false)
  assert.equal(response.body, 'old route')
  dispatch({ action: 'response', data: { requestKey, status: true, result: { data: { url: 'https://example.com/song' } } } })
  assert.equal((await pending).url, 'https://example.com/song')
  assert.deepEqual(warnings, [])
  assert.deepEqual(errors, [])
  const failed = resolveUrl()
  dispatch({ action: 'response', data: { requestKey: messages.at(-1).data.requestKey, status: false, errorMessage: 'HTTP 410' } })
  await assert.rejects(failed, /HTTP 410/)
  assert.deepEqual(errors, ['HTTP 410'])
})

// —— 全局环境 mock（request.js 通过 global.* 访问 RN 运行时能力） ——
class MockAbortController {
  constructor () {
    const listeners = []
    this.signal = {
      aborted: false,
      addEventListener (type, listener) { if (type === 'abort') listeners.push(listener) },
    }
    this.signal._listeners = listeners
  }

  abort () {
    if (this.signal.aborted) return
    this.signal.aborted = true
    for (const listener of this.signal._listeners) listener()
  }
}

class MockFormData {
  constructor () {
    this.entries = []
  }

  append (key, value) {
    this.entries.push([key, String(value)])
  }
}

const installEnv = () => {
  global.AbortController = MockAbortController
  global.FormData = MockFormData
}

const makeResponse = ({
  status = 200,
  statusText = 'OK',
  url = 'https://example.com/',
  headers = { map: {} },
  text = '',
  blob = null,
} = {}) => ({
  status,
  statusText,
  url,
  ok: status >= 200 && status < 300,
  headers,
  text: async () => text,
  blob: async () => blob ?? { __base64: Buffer.from(text).toString('base64') },
})

// 捕获 fetch 调用参数，并让 fetch 与 AbortSignal 联动
let captured
const installFetch = (handler) => {
  captured = null
  global.fetch = (url, options) => new Promise((resolve, reject) => {
    captured = { url, options }
    let settled = false
    const fail = (err) => { if (!settled) { settled = true; reject(err) } }
    if (options.signal) {
      if (options.signal.aborted) return fail(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
      options.signal.addEventListener('abort', () => fail(Object.assign(new Error('Aborted'), { name: 'AbortError' })))
    }
    Promise.resolve()
      .then(() => handler(url, options))
      .then(resp => { if (!settled) { settled = true; resolve(resp) } }, fail)
  })
}

const restoreEnv = () => {
  delete global.fetch
  delete global.AbortController
  delete global.FormData
  delete global.FileReader
  delete global.FileReader
}

test.beforeEach(() => {
  installEnv()
})

test.afterEach(() => {
  restoreEnv()
})

test('formData 请求: 构造 FormData 而不是遍历 undefined 的 options.form', async () => {
  installFetch(() => Promise.resolve(makeResponse({ text: '{}' })))
  const result = await fetchData('https://example.com/api', {
    method: 'post',
    formData: { a: 1, b: 'x', list: ['y', 'z'] },
    timeout: 1_000,
  }).request

  assert.equal(captured.url, 'https://example.com/api')
  assert.ok(captured.options.body instanceof MockFormData)
  assert.deepEqual(captured.options.body.entries, [
    ['a', '1'],
    ['b', 'x'],
    ['list', 'y'],
    ['list', 'z'],
  ])
  // multipart boundary 必须交给 RN 自己生成，不能手动设置 Content-Type
  assert.equal(captured.options.headers['content-type'], undefined)
  assert.equal(result.statusCode, 200)
})

test('form 请求: 保持 application/x-www-form-urlencoded', async () => {
  installFetch(() => Promise.resolve(makeResponse({ text: '{}' })))
  await fetchData('https://example.com/api', {
    method: 'post',
    form: { a: 1, b: 'x y' },
    timeout: 1_000,
  }).request

  assert.equal(captured.options.body, 'a=1&b=x%20y')
  assert.equal(captured.options.headers['content-type'], 'application/x-www-form-urlencoded')
})

test('body 优先于 form/formData, 与桌面版 lx.request 行为一致', async () => {
  installFetch(() => Promise.resolve(makeResponse({ text: '{}' })))
  await fetchData('https://example.com/api', {
    method: 'post',
    body: { a: 1 },
    formData: { b: 2 },
    timeout: 1_000,
  }).request

  assert.equal(captured.options.body, '{"a":1}')
  assert.equal(captured.options.headers['content-type'], 'application/json')
})

test('header 大小写不敏感: 脚本的 user-agent 覆盖默认 UA 且不产生重复头', async () => {
  installFetch(() => Promise.resolve(makeResponse({ text: '{}' })))
  await fetchData('https://example.com/api', {
    method: 'post',
    headers: {
      'user-agent': 'lx-music/mobile ver 2.0.0',
      'content-type': 'application/json',
    },
    body: { a: 1 },
    timeout: 1_000,
  }).request

  const headers = captured.options.headers
  assert.equal(headers['user-agent'], 'lx-music/mobile ver 2.0.0')
  assert.equal(headers['User-Agent'], undefined)
  assert.equal(headers.accept, 'application/json')
  assert.equal(captured.options.body, '{"a":1}')
})

test('响应头: whatwg-fetch 的 map / forEach / 普通对象三种形态都归一化为小写', async () => {
  const cases = [
    { headers: { map: { 'Content-Type': 'text/plain', 'Set-Cookie': 'a=b' } }, expected: { 'content-type': 'text/plain', 'set-cookie': 'a=b' } },
    {
      headers: { forEach: (cb) => { cb('text/plain', 'Content-Type'); cb('a=b', 'Set-Cookie') } },
      expected: { 'content-type': 'text/plain', 'set-cookie': 'a=b' },
    },
    { headers: { 'Content-Type': 'text/plain', 'Set-Cookie': 'a=b' }, expected: { 'content-type': 'text/plain', 'set-cookie': 'a=b' } },
  ]

  for (const { headers, expected } of cases) {
    installFetch(() => Promise.resolve(makeResponse({ headers, text: 'ok' })))
    const result = await fetchData('https://example.com/', { timeout: 1_000 }).request
    assert.deepEqual(result.headers, expected)
    assert.equal(result.body, 'ok')
  }
})

test('响应: 非 binary 时 JSON body 被解析, 非 JSON 保持字符串', async () => {
  installFetch(() => Promise.resolve(makeResponse({ text: '{"code":200,"msg":"ok"}' })))
  let result = await fetchData('https://example.com/', { timeout: 1_000 }).request
  assert.deepEqual(result.body, { code: 200, msg: 'ok' })

  installFetch(() => Promise.resolve(makeResponse({ status: 404, statusText: 'Not Found', text: 'Not Found' })))
  result = await fetchData('https://example.com/', { timeout: 1_000 }).request
  assert.equal(result.body, 'Not Found')
  assert.equal(result.statusCode, 404)
  assert.equal(result.ok, false)
})

test('binary 响应: blob + FileReader 转 Buffer', async () => {
  global.FileReader = class {
    readAsDataURL (blob) {
      this.result = 'data:application/octet-stream;base64,' + blob.__base64
      this.onload()
    }
  }
  const payload = 'hello'
  installFetch(() => Promise.resolve(makeResponse({ text: payload, blob: { __base64: Buffer.from(payload).toString('base64') } })))
  const result = await fetchData('https://example.com/file', { binary: true, timeout: 1_000 }).request
  assert.ok(Buffer.isBuffer(result.body))
  assert.equal(result.body.toString(), payload)
})

test('超时: 覆盖 body 读取阶段, 必须以 request timeout reject 而不是悬挂', async () => {
  installFetch(() => Promise.resolve({
    ...makeResponse({ text: '' }),
    text: () => new Promise(() => {}),
  }))

  const startedAt = Date.now()
  await assert.rejects(
    fetchData('https://example.com/slow-body', { timeout: 100 }).request,
    /request timeout/,
  )
  assert.ok(Date.now() - startedAt < 2_000)
  assert.equal(captured.options.signal.aborted, true)
})

test('手动 abort(): 以 AbortError reject, 并清理超时定时器', async () => {
  installFetch(() => Promise.resolve(makeResponse({ text: 'ok' })))
  const request = fetchData('https://example.com/', { timeout: 1_000 })
  request.abort()
  await assert.rejects(request.request, err => err.name === 'AbortError')
})

test('正常响应结构: 保留上游 lx.request 协议字段', async () => {
  installFetch(() => Promise.resolve(makeResponse({
    status: 200,
    statusText: 'OK',
    url: 'https://example.com/api',
    headers: { map: { 'content-type': 'application/json' } },
    text: '{"ok":true}',
  })))
  const result = await fetchData('https://example.com/api', { timeout: 1_000 }).request
  assert.deepEqual(Object.keys(result).sort(), ['body', 'headers', 'ok', 'statusCode', 'statusMessage', 'url'].sort())
  assert.equal(result.url, 'https://example.com/api')
  assert.equal(result.statusMessage, 'OK')
})
