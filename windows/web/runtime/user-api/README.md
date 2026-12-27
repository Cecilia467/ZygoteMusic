# LX user-API runtime (web / UWP port)

Browser/EdgeHTML-15-compatible replacement for the Android QuickJS host that runs
user-imported LX music source scripts (`src/core/init/userApi/*` + the
`user-api-preload.js` protocol).

- **Primary transport:** dedicated Web Worker created from a Blob URL. No DOM, no
  `localStorage`, no app globals, no network APIs; the script can only reach the
  app through `lx.send` / `lx.request`.
- **Fallback transport:** `sandbox="allow-scripts"` iframe with a blob-URL `src`
  (opaque origin, no `allow-same-origin`). Used automatically only if the Worker
  cannot be constructed / errors before handshake / does not handshake in time.
- **Same preload as Android:** the vendored `user-api-preload.js` is the real
  Android asset, byte-identical in this working tree, with three build-time
  syntax fixes for EdgeHTML 15 (see [EdgeHTML 15 compatibility](#edgehtml-15-compatibility)).
- **Same event contract as Android:** `emit(payload)` yields the exact objects
  Android's `JsHandler` emits on `api-action`, so `src/core/init/userApi/index.ts`
  and `src/utils/nativeModules/userApi.ts` work unchanged.

Status: Node tests (43), real-browser tests in Edge/Chromium (34 checks) and the
full `windows/web/tests` suite (173 tests) pass. Real EdgeHTML 15 hardware/UWP
WebView was **not** available on the build machine; the EdgeHTML guarantees are
enforced statically (ES2017 parse via acorn, feature audit) and the browser
tests exercise the same code in Chromium. See [Known gaps](#known-gaps--deviations).

---

## Files

```
windows/web/runtime/user-api/
├── index.ts                         browser entry: imports the generated sandbox with ?raw,
│                                    exports createUserApiRuntime() + types
├── controller.mjs                   transport-agnostic controller (ESM, Node-testable):
│                                    loadScript/sendAction/destroy, handshake, token auth,
│                                    worker→iframe fallback, init-failed event shaping
├── assemble.mjs                     build script: compat preload + crypto + sandbox →
│                                    generated/sandbox-source.generated.cjs (run after edits)
├── preload-compat.mjs               the three documented EdgeHTML-15 preload rewrites
├── generated.d.ts                   type for the `*sandbox-source.generated.cjs?raw` import
├── generated/
│   └── sandbox-source.generated.cjs  committed, self-contained classic script (~65 KB)
├── vendor/
│   └── lx-user-api-preload.js       byte-identical copy of
│                                    android/app/src/main/assets/script/user-api-preload.js
└── worker/
    ├── crypto.cjs                   pure-JS md5/base64/AES/RSA + __lx_native_call__* wrappers
    └── sandbox.cjs                  sandbox bootstrap: hooks, lockdown, lx_setup, eval,
                                     postMessage protocol, console/log capture, timers
```

Tests (in `windows/web/tests/`):

| File | Purpose |
| --- | --- |
| `user-api-crypto.test.mjs` | crypto vectors vs Node/OpenSSL, Android wrapper semantics |
| `user-api-preload.test.mjs` | vendor identity, raw-preload-fails-ES2017, compat passes, generated freshness, ES2017-only worker sources |
| `user-api-runtime.test.mjs` | full protocol in a real `worker_threads` isolate: init, musicUrl round trip, errors, cancel, timers, update alert, destroy/reload, form/formData |
| `user-api-sandbox.test.mjs` | isolation probes, crypto through the real preload, init-failure shapes, no-`globalThis` EdgeHTML simulation (vm), token auth, timeouts, transport failures |
| `user-api-browser.mjs` + `user-api-browser-page.html` | real Edge/Chromium: Blob Worker flow, iframe flow, auto-fallback (throw + silent timeout), isolation, token-theft attempt, forged `parent.postMessage` |
| `user-api-test-helpers.mjs`, `user-api-worker-harness.mjs` | Node worker_threads/vm adapters and event log (helpers, not tests) |

Regenerate after editing `worker/*.cjs` or `preload-compat.mjs`:

```powershell
node windows/web/runtime/user-api/assemble.mjs
```

The generated file is committed and imported with Vite's `?raw`, so **no
`vite.config.ts` change and no extra plugin** is required. `user-api-preload.test.mjs`
fails if the generated file is stale or if the upstream Android preload changed
shape in a way the compat transform does not recognise.

---

## Integration API

`windows/web/shims/native/user-api-module.ts` (owned by the native agent) imports:

```ts
import { createUserApiRuntime, type UserApiRuntime } from '@web/runtime/user-api'
// (actual path used: ../../runtime/user-api/index.ts)

let runtime: UserApiRuntime | null = null
function getRuntime(): UserApiRuntime {
  if (!runtime) runtime = createUserApiRuntime({ emit: emitUserApiAction })
  return runtime
}
// NativeModules.UserApiModule:
//   loadScript(info)            -> getRuntime().loadScript(info)
//   sendAction(action, dataStr) -> runtime?.sendAction(action, dataStr)
//   destroy()                   -> runtime?.destroy(); runtime = null
```

Nothing is spawned at `createUserApiRuntime()` time; the sandbox is created on the
first `loadScript()`.

### Controller

`createUserApiRuntime(options)` returns:

| Method | Behaviour |
| --- | --- |
| `loadScript(info)` | Start or replace the sandbox. `info = { id, name, description?, version?, author?, homepage?, script }`. Never throws; failures arrive through `emit`. Mirrors Android defaults (`name: 'Unknown'`, others `''`). |
| `sendAction(action, dataString)` | Forward an app→script native call. `dataString` is the raw JSON string the preload expects. Used by the app for `response` and `request`. Ignored when no script is running (Android: `javaScriptThread == null`). |
| `destroy()` | Terminate the sandbox, cancel timers/iframes, revoke blob URLs, ignore late messages. Idempotent. |
| `getActiveTransport()` | `'worker' \| 'iframe' \| null` — diagnostics/tests only. |

`options`:

| Option | Default | Meaning |
| --- | --- | --- |
| `emit` | required | Receives `api-action` payloads (below). |
| `transport` | `'auto'` | `'auto'` = Worker first, iframe fallback. `'worker'` / `'iframe'` force one (tests). |
| `handshakeTimeoutMs` | `4000` | Wait for the sandbox `ready` handshake before treating the attempt as failed (and falling back in `auto`). |
| `createWorker` | — | Test seam: `(sandboxSource) => Worker-like` (`postMessage`, `terminate`, `addEventListener('message'\|'error')` or `.on`). |

`index.ts` injects `workerSource`/`sandboxSource` from the generated raw import;
Node tests import `controller.mjs` directly and pass them explicitly.

### Event contract (`emit(payload)`)

Payloads are **identical to what Android `JsHandler` sends on `api-action`**; the
native module forwards them unchanged to `DeviceEventEmitter.emit('api-action', payload)`.
`userApi.ts`'s `onScriptAction` then does its own `JSON.parse(event.data)` and
`loadScriptInfo` merge exactly as on Android.

| Source | Payload |
| --- | --- |
| Preload `nativeCall(action, data)` — `init`, `request`, `cancelRequest`, `response`, `showUpdateAlert` | `{ action, data }` where `data` is the **raw JSON string** produced by the preload (or `null` if absent). Exactly the keys `action` and `data`. |
| `console.log/info/warn/error/debug/trace` in the preload or user script | `{ action: 'log', type: 'log' \| 'info' \| 'warn' \| 'error', log: string }` — Android `Console`/`JsHandler.sendLogEvent` shape; no `data` key. |
| Script cannot be loaded (syntax/runtime error before `init`, preload/boot failure, transport failure, handshake timeout) | First `{ action: 'init', errorMessage: string, data: '{ "info": null, "status": false, "errorMessage": "Create JavaScript Env Failed" }' }`, then `{ action: 'log', type: 'error', log: errorMessage }` — identical to `JsHandler.sendInitFailedEvent` + `sendLogEvent`. `userApi.ts` parses `data`, `index.ts` copies the top-level `errorMessage` onto `event.data.errorMessage`. |

The preload's `console.log('Preload finished.')` runs on every load and is
emitted as a normal `log` event (Android does the same).

`src/core/init/userApi/index.ts` already handles all of these: `init` →
`handleStateChange`, `request` → `sendScriptRequest`, `cancelRequest` →
`cancelRequest`, `response` → `handleUserApiResponse`, `showUpdateAlert` →
`showUpdateAlert`, `log` → `log.info/error/warn`. The app answers `request`
actions with `sendAction('response', JSON.stringify({ requestKey, error, response }))`
and sends parse jobs with `sendAction('request', JSON.stringify({ requestKey, data }))`.

### Message protocol (parent ↔ sandbox)

```
sandbox -> parent   { __lx: 1, token, kind: 'ready' }
                    { __lx: 1, token, kind: 'action', action, data }   // nativeCall from preload
                    { __lx: 1, token, kind: 'log', type, log }
                    { __lx: 1, token, kind: 'fatal', errorMessage }   // boot/eval/callJS failure
parent  -> sandbox  { __lx: 1, kind: 'load', payload: scriptInfo }     // no token
                    { __lx: 1, kind: 'action', action, data }          // response / request from app
```

- The sandbox generates a random per-instance `token` (16 bytes via
  `crypto.getRandomValues`, fallback `Math.random`+time) and sends it in `ready`.
  The parent only accepts post-`ready` messages whose `token` matches; `ready`
  itself is accepted once per session. All other messages are ignored.
- Parent→sandbox messages never contain the token. In the Worker transport the
  script cannot reach `postMessage` at all (shadowed). In the iframe fallback the
  script can still call `parent.postMessage`, but without the token every forged
  message is dropped; incoming parent messages are additionally checked against
  `event.source === parent`.
- The sandbox builds its outgoing envelope with `Object.defineProperty`, so a
  hostile script that plants `Object.prototype.token` / `__lx` accessors cannot
  capture the token or tamper with envelopes (tested in `user-api-browser.mjs`).
- `loadScript`/`sendAction`/`destroy` calls are serialized by the controller;
  `destroy()` and replacing `loadScript()` mark the old session dead so late
  messages/timers are ignored.

---

## Execution model (Android parity)

`QuickJS.createJSEnv` + `QuickJS.loadScript` order is reproduced inside the
sandbox (`worker/sandbox.cjs`):

1. Bootstrap captures real host functions (`eval`, `setTimeout`, `postMessage`)
   and installs the lockdown + the `__lx_native_call__*` globals.
2. `eval(preload)` — the real preload (compat-transformed), in global scope.
3. `lx_setup(sessionKey, id, name, description, version, author, homepage, rawScript)`.
4. `eval(userScript + '\n//# sourceURL=lx-user-script-<name>.js')` in global scope
   (indirect eval through the captured original `eval`).
5. Sandbox state becomes `running`; queued app→script actions are delivered.

`globalThis` is installed by the sandbox when the host lacks it
(`globalThis === self` in the Worker; the iframe fallback sets `window.globalThis`
to a plain sandbox object). `lx.version === '2.0.0'`, `lx.env === 'mobile'`,
`lx.currentScriptInfo.rawScript === script` — all from the untouched preload.

### Native hooks installed before the preload

| Global (deleted by `lx_setup`) | Implementation |
| --- | --- |
| `__lx_native_call__(key, action, data)` | Checks the session key; forwards `{action, data}` to the parent. First `init` sets `inited` and is forwarded; later `init` calls are dropped (like `QuickJS.callNative`). |
| `__lx_native_call__set_timeout(id, ms)` | Real host timer; on fire calls `__lx_native__(key, '__set_timeout__', String(id))`. Delays clamped to `0..2147483647`; `parseInt`/invalid → 0. |
| `__lx_native_call__utils_str2b64(str)` | Base64 of UTF-8 bytes (`Base64.NO_WRAP`). |
| `__lx_native_call__utils_b642buf(str)` | Base64 decode → JSON array string (`[]` for empty). Unsigned values; `Uint8Array(JSON.parse(...))` yields the same bytes as Android's signed values. |
| `__lx_native_call__utils_str2md5(str)` | `URLDecoder.decode(str, 'UTF-8')` then MD5 hex (the preload passes `encodeURIComponent(str)`). |
| `__lx_native_call__utils_aes_encrypt(dataB64, keyB64, ivB64, mode)` | Base64 result, or `''` on error. |
| `__lx_native_call__utils_rsa_encrypt(dataB64, keyB64, padding)` | Base64 raw-RSA result, or `''` on error. |

All util wrappers catch and return `''` on failure, matching `QuickJS.java`.

### `callJS` and error semantics (parity with `QuickJS.callJS` + `JsHandler`)

`__lxCallJS(action, args)` invokes `__lx_native__(sessionKey, action, ...args)` and
handles thrown errors:

- Logs `{ action: 'log', type: 'error', log: 'Call script error: ' + msg }`
  (`msg` truncated to 1024 + `'...'`).
- If no `init` has been seen yet: sets `inited`, marks the sandbox failed, and
  sends `fatal` → parent emits the Android init-failed pair; the sandbox is
  terminated. This is the Android `INIT_FAILED` path (e.g. a `setTimeout`
  callback throwing before `lx.send('inited')`).
- If `init` was already emitted: only the error log; the runtime keeps running
  (e.g. a throwing timer callback or a callback invoked from `handleNativeResponse`).

`setTimeout` / `clearTimeout` are replaced by the preload with its own queue.
`clearTimeout(id)` only removes the callback; the host timer still fires and is
ignored (same as Android, which never cancels `timeoutHandler` posts). Timer
callbacks run via `callJS('__set_timeout__', id)` so their throws are handled as
above. Callback parameters (`setTimeout(fn, ms, a, b)`) work. `setInterval` is
not bridged; if used, native timer callbacks are outside `callJS` and their
uncaught errors are reported by the sandbox `error` listener as
`Uncaught <message>` error logs.

### Script evaluation errors

- Preload/lx_setup failure → `fatal` `'Create JavaScript Env Failed: <cause>'` →
  init-failed pair.
- User script throws during evaluation: the sandbox calls
  `__lx_native__(key, '__run_error__')` first (sets the preload's `isInitedApi`).
  - If `init` was already emitted (script sent `inited` then threw): the sandbox
    stays `running`; the parent receives `{ action: 'log', type: 'error', log: 'Uncaught <msg>' }`
    and the already-registered request handler keeps working. (Android treats the
    load as successful and silently drops the error; we add the log for visibility.)
  - Otherwise: `fatal` → init-failed pair; the sandbox is terminated and later
    actions are ignored.
- `lx.send('inited', null)` / malformed `sources` are handled by the preload
  itself and produce an `init` action with `status: false` and an `errorMessage`
  inside the JSON `data` — not a transport failure.

### `lx` surface (from the real preload)

- `lx.EVENT_NAMES = { request: 'request', inited: 'inited', updateAlert: 'updateAlert' }`.
- `lx.on('request', handler)` — only `request`; handler is called with
  `this === globalThis.lx` and `{ source, action, info }`, and must return a
  Promise (or value) resolving to an `https?:` URL (≤2048 chars) for `musicUrl`,
  a lyric-info object for `lyric`, or an `https?:` URL for `pic`. Invalid results
  become `response` with `status: false, errorMessage: 'failed'`; missing handler
  yields `'Request event is not defined'`.
- `lx.send('inited', info)` — once only (`Script is inited` afterwards); sources
  are filtered to `kw/kg/tx/wy/mg/local` with `type === 'music'`, allowed
  actions (`musicUrl`, plus `lyric`/`pic` for `local`) and allowed qualities
  (`128k/320k/flac/flac24bit`, `local: []`). `xm` is not in the preload's
  `allSources` and is dropped.
- `lx.send('updateAlert', { log, updateUrl? })` — once only; `log` is required
  and truncated to 1024 + `'...'`; `name` comes from the script info.
- `lx.request(url, { method, timeout, headers, body, form, formData, binary }, callback)`
  — emits `request` `{ requestKey, url, options }` with `method`, `binary: false`,
  `headers`, `timeout` capped at 60000, and any of `body`/`form`/`formData`
  (undefined ones are omitted by `JSON.stringify`); returns a cancel function
  that emits `cancelRequest` with the script-generated `requestKey`.
  Callback receives `(err, { statusCode, statusMessage, headers, body }, body)`.
- `lx.utils.crypto`, `lx.utils.buffer` — see below. `lx.utils.zlib` is
  `undefined` (the Android preload has it commented out).
- `lx` and its sub-objects are frozen by the preload; built-ins reachable from
  `globalThis` are made non-writable/non-configurable; `eval` and `Function`
  (including `fn.constructor`) throw `eval is not available` /
  `Dynamic code execution is not allowed.`; the `__lx_native__` function only
  accepts the session key (`'Invalid key'` otherwise; the key is a closure
  variable, never exposed).

---

## Crypto / utils

All implemented in pure ES5 JavaScript in `worker/crypto.cjs` (no `crypto-js`,
no `node-forge`, no BigInt, no `TextEncoder`). Every primitive is tested against
Node's OpenSSL-backed `crypto` in `user-api-crypto.test.mjs`, and the full
`lx.utils.*` path through the real preload is tested in
`user-api-sandbox.test.mjs`.

| Preload API | Behaviour | Verified against |
| --- | --- | --- |
| `utils.crypto.md5(str)` | MD5 hex of UTF-8 bytes (preload sends `encodeURIComponent(str)`; native mirrors `URLDecoder.decode` then MD5). Non-string throws `param required a string`. | Node `createHash('md5')`, including CJK/emoji/space/`+`/`%` |
| `utils.crypto.aesEncrypt(buffer, mode, key, iv)` | `mode` is the **2nd** argument (preload signature). `'aes-128-cbc'` → AES-CBC + PKCS#7, IV zero-padded/truncated to 16 bytes; `'aes-128-ecb'` → AES-ECB + PKCS#7 (`iv` ignored/empty). Returns `Uint8Array`. Key lengths 16/24/32 accepted; other modes throw `Binary encoding is not supported for input strings`. | Node `createCipheriv('aes-128-cbc'/'aes-128-ecb')`, FIPS-197 ECB vector, short/long IVs, 192/256-bit keys |
| `utils.crypto.rsaEncrypt(buffer, key)` | Raw RSA (`RSA/ECB/NoPadding`): `c = m^e mod n`, output fixed modulus-length big-endian bytes as `Uint8Array`. `key` is an X.509 SPKI PEM/base64 public key (PEM markers stripped by the preload; whitespace tolerated); PKCS#1 `RSA PUBLIC KEY` and PKCS#8 private keys are rejected. Input shorter than the modulus is left-padded with zeros; input longer than the modulus throws in the preload's native wrapper → empty `Uint8Array` (Android returns `''`). | Node `publicEncrypt({ padding: RSA_NO_PADDING })` for 1024- and 2048-bit keys, full-length/short/empty inputs |
| `utils.crypto.randomBytes(size)` | `Uint8Array` filled with `Math.random()` — **exactly the preload's own implementation**; not cryptographically secure (Android parity). | shape/length only |
| `utils.buffer.from(input, encoding)` | string: `'base64'`, `'hex'`, default UTF-8 (preload's own `stringToBytes`); `'binary'` throws; arrays → `Uint8Array`. | preload + `b642buf` vectors |
| `utils.buffer.bufToString(buf, format)` | `'hex'`, `'base64'` (via preload `bytesToString` + `str2b64`), `'binary'` returns the input buffer, default/`'utf8'`/`'utf-8'` via preload `bytesToString`. Non-buffer throws. | preload + base64 vectors |

Notes / Android quirks preserved:

- `AES_MODE.ECB_128_NoPadding` in the preload is the string `'AES'`; Android's
  `Cipher.getInstance("AES")` is actually **AES/ECB/PKCS5(PKCS7) padding**, so the
  runtime implements ECB + PKCS#7 for `'AES'` (not raw NoPadding). This matches
  what LX scripts observe on Android and what LX desktop's node `aes-128-ecb`
  auto-padding produces. `RSA_PADDING.OAEPWithSHA1AndMGF1Padding` is declared by
  the preload but never used by `lx.utils.crypto.rsaEncrypt`; the native wrapper
  accepts only `RSA/ECB/NoPadding` (other paddings return `''`).
- AES is encryption-only in the preload; there is no `aesDecrypt` exposed.
- RSA: if the padded input value is `>= n`, the runtime reduces it mod `n`
  (`m^e mod n`). OpenSSL/Node rejects such inputs; normal use (short secrets or
  k-byte values below the modulus) matches exactly. The RSA implementation is
  bit-serial modular exponentiation with 26-bit limbs; measured in Node:
  1024-bit ≈ 12–15 ms, 2048-bit ≈ 22 ms per encryption — slower on a phone but
  acceptable for the occasional source that RSA-encrypts a request parameter.
- `bufToString(buf, 'base64')` inherits the preload's `bytesToString` (naive
  3-byte UTF-8 decoder) and re-encodes; arbitrary binary buffers can be mangled
  exactly as on Android. `buffer.from(str)` default UTF-8 also uses the
  preload's `stringToBytes` (UTF-16 code units, no surrogate-pair handling).
- Malformed inputs to native utils return `''` (matching `QuickJS.java` catch
  blocks); e.g. an invalid RSA key yields an empty `Uint8Array` from
  `rsaEncrypt`, and an invalid base64 string makes `buffer.from(..., 'base64')`
  throw a `JSON.parse` error inside the preload.

---

## Security / isolation model

Threat model: user-imported LX scripts are untrusted third-party code. They
must not read/write app data, app DOM, `localStorage`, the UWP bridge, or app
globals; they may only use the `lx` API, and must not be able to forge events to
the app or escalate through `eval`/`Function`.

### Worker transport (primary)

- Separate JS isolate, no DOM/document, no `window`/`parent`, no `localStorage`/
  `sessionStorage`, no `indexedDB`, no app globals, no `require`/`process`/bridge.
- Before the preload runs, the sandbox shadows with `undefined` (own,
  non-writable/non-configurable): `fetch`, `XMLHttpRequest`, `WebSocket`,
  `EventSource`, `importScripts`, `indexedDB`, `webkitIndexedDB`, `caches`,
  `BroadcastChannel`, `SharedWorker`, `Worker`, `openDatabase`,
  `applicationCache`, `localStorage`, `sessionStorage`,
  `webkitRequestFileSystem`, `webkitResolveLocalFileSystemURL` (plus Node/harness
  globals `process`, `require`, `module`, `exports`, `Buffer`, `global` so the
  worker_threads tests behave like a browser Worker).
- `postMessage` is shadowed with a function that throws
  (`postMessage is not available to user scripts`); the sandbox keeps the
  original in a closure. A script therefore cannot talk to the parent except
  through the `lx` API.
- The preload then freezes `lx` (deep) and makes existing globals/properties
  non-writable/non-configurable; `eval`, `Function`, and `fn.constructor` are
  blocked; `__lx_native__` requires the unexposed session key.
- Parent validates every sandbox→parent message against the per-instance token
  and the expected `kind`/shape.
- The script still runs in the same worker as the preload and can consume CPU
  or memory (no CPU quota); it can register its own `message` listener and
  observe the app↔script protocol traffic it is already party to. Neither gives
  access to app data.

### iframe fallback (degraded, only when Worker is unavailable)

- `<iframe sandbox="allow-scripts">` with **no** `allow-same-origin`, `allow-forms`,
  `allow-popups`, `allow-top-navigation`, `allow-modals`, etc. The document is a
  blob-URL HTML wrapper around the same sandbox source; the iframe is 1×1,
  offscreen, `aria-hidden`, `tabindex="-1"`. **Never add `allow-same-origin`** —
  it would defeat the opaque origin.
- Opaque origin: `parent.document`, `parent.lx`, `parent.__ZYGOTE_*`, app
  storage etc. throw `SecurityError`/are unreachable; `localStorage`/
  `sessionStorage` are shadowed to `undefined`; network APIs are shadowed to
  `undefined`; `window.postMessage` is shadowed to a thrower.
- The preload sees a plain sandbox object as `globalThis` (with a whitelist of
  standard built-ins + `console`), not the real window, so its deep freeze never
  walks DOM globals. `window.globalThis` points at that object; after `lx_setup`
  `lx`, `setTimeout`, `clearTimeout`, `eval` and `Function` are mirrored onto
  `window` so bare identifiers behave as in the Worker. `globalThis.document` is
  `undefined`.
- **Limitation:** the iframe still owns a throwaway, empty DOM: bare `document`,
  `window`, `parent` (cross-origin WindowProxy), `top` are reachable as globals,
  and the script can render into its own hidden iframe document. It cannot
  reach the app DOM or storage. `globalThis` is not `window` and lacks some
  `globalThis.*` built-ins (bare built-ins work normally).
- Forged `parent.postMessage` events are rejected by the parent's token check;
  the token never appears in parent→sandbox messages, and outgoing envelopes
  are built with `Object.defineProperty` so `Object.prototype` accessors planted
  by the script cannot steal it (covered by the browser test).
- Fallback is attempted only in `transport: 'auto'` when the Worker constructor
  throws, the Worker emits `error` before `ready`, or the handshake times out.
  With `transport: 'worker'` those conditions emit the init-failed pair instead.

### What the sandbox does not protect against

- CPU/memory exhaustion or infinite loops in a script (the handshake timeout
  only covers sandbox startup, not script execution or later requests). A
  runaway script can be stopped by the app calling `destroy()`/loading another
  source, or by the app's own 20 s request timeout in `userApi/index.ts`.
- Scripts are executed with the same privileges the `lx` protocol grants: they
  can ask the app to fetch arbitrary URLs (`lx.request`) and return arbitrary
  `https?:` URLs. That is the purpose of custom sources.
- On the iframe fallback, the throwaway-DOM caveat above.
- The app's own `emit` listener runs in the app realm; a listener exception
  propagates out of `emit` (native's `emitUserApiAction` guards its own path).

---

## EdgeHTML 15 compatibility

Target: Windows 10 Mobile 1703 (EdgeHTML 15) / desktop EdgeHTML WebView, with a
modern Chromium WebView as the other possible host.

### Preload syntax transform (the only change to the preload)

The raw Android preload is **not parseable by EdgeHTML 15**; acorn at
`ecmaVersion: 2017` rejects it. `preload-compat.mjs` rewrites exactly three
snippets (exact anchors; missing anchors fail the build/test):

| Raw (Android QuickJS) | Compat (EdgeHTML 15) | Why |
| --- | --- | --- |
| `Math.min(timeout, 60_000)` | `Math.min(timeout, 60000)` | numeric separator is ES2021 |
| `{ method, body, form, formData, ...options }` | `Object.assign({ method: method, body: body, form: form, formData: formData }, options)` | object spread is ES2018 |
| `for (const [name, { ...config }] of ...)` | `for (const [name, __lx_descriptor] of ...) { const config = Object.assign({}, __lx_descriptor)` | object rest is ES2018 |

Everything else in the preload is ES2015/ES2017 that EdgeHTML 15 supports
(`Proxy`, `Map`/`Set`, arrow functions, default/rest params, destructuring,
template literals, `Object.values/entries`, `Object.getOwnPropertyDescriptors`,
`String.padStart`, `Array#includes`, `Array.from`, `ArrayBuffer.isView`,
`globalThis` as an identifier after the sandbox installs it). The transform
preserves line count (+1 for the destructuring rewrite) and all protocol text;
tests assert both raw-fails-ES2017 and compat-parses-as-ES2017 and that the
generated sandbox embeds exactly the compat text. The vendored raw preload is
byte-identical to the Android asset in this working tree; the test tolerates a
git CRLF→LF normalization of the vendored copy only, and the transform
normalizes line endings to LF so generated output is stable across checkouts.

### Raw runtime code

`worker/crypto.cjs` and `worker/sandbox.cjs` are plain ES5-style classic scripts
(no `class`, no arrows, no `async`/`await`, no `BigInt`, no optional chaining/
nullish coalescing, no `TextEncoder`). They are concatenated with the compat
preload into one IIFE, embedded as a string and run as a classic Worker script
(module workers are not used). `user-api-preload.test.mjs` parses the assembled
sandbox and each worker file at `ecmaVersion: 2017` and greps for `BigInt(`,
`async function`, `await`, arrows and `class`.

`globalThis` is installed by the sandbox if missing (`globalThis === self` in
the Worker); `self` is used throughout the bootstrap instead of assuming
`globalThis`. `crypto.getRandomValues` is used when present, otherwise a
`Math.random`+time fallback; `Uint8Array`, `ArrayBuffer`, `Map`, `Set`, `Proxy`,
`Object.defineProperty`, `Object.keys`, `Object.isFrozen` etc. are all Edge 12–15
features. `Function.prototype.bind` is used once for the real timer.

### Transport support

- Web Workers: supported in EdgeHTML 12–18 (caniuse). Blob URLs: supported in
  Edge 12+ (Edge 15+ without the old iframe-src caveat). The primary transport is
  `new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })))`.
- `iframe srcdoc` is only *partial* in EdgeHTML 12–18 per caniuse (full from
  Edge 79), so it is **not** used. The fallback uses a blob-URL `src` on a
  `sandbox="allow-scripts"` iframe, which caniuse lists as supported from Edge 15.
- `MessageChannel`, `AbortController`, `TextEncoder`, `queueMicrotask`,
  `structuredClone` are not needed by the runtime.
- Unhandled promise rejections in user code: EdgeHTML 15 has no
  `unhandledrejection` event, so rejections that the script never handles (and
  that are not inside the preload's own `lx.request`/handler chains) may be
  silent. In Chromium/WebView2 the sandbox listens and emits
  `Unhandled promise rejection: ...` error logs.
- **User script syntax is the script's responsibility.** The preload is
  transformed, but imported user scripts are executed as-is. EdgeHTML 15
  supports `async`/`await`, `let`/`const`, arrow functions, classes, template
  literals, etc., but **not** optional chaining (`?.`), nullish coalescing
  (`??`), object spread/rest (`{...x}`), numeric separators, `BigInt`, optional
  catch binding, or class fields. An imported script using those parses fine on
  Android QuickJS but fails on EdgeHTML with a `SyntaxError` → normal init-failed
  event (`errorMessage` contains the parser message). On a Chromium WebView
  (desktop) such scripts work. If broad EdgeHTML support for modern-syntax
  scripts becomes a requirement, a build-time or runtime downlevel pass for user
  scripts would be needed; none is bundled (to avoid shipping a multi-MB
  transpiler into the WebView).

### Not executed on real EdgeHTML here

This machine has Chromium Edge only. EdgeHTML compatibility is therefore
validated by (a) ES2017 parsing of every raw runtime artifact, (b) feature
audit, and (c) running the identical generated sandbox in Chromium for both
transports. On-device/UWP WebView verification of the Blob Worker (and, if
ever needed, the blob-iframe fallback) is still recommended.

---

## Testing

```powershell
# Node runtime/crypto/preload tests (43 tests, ~3 s)
node --test windows/web/tests/user-api-crypto.test.mjs windows/web/tests/user-api-preload.test.mjs windows/web/tests/user-api-runtime.test.mjs windows/web/tests/user-api-sandbox.test.mjs

# Full web test suite (includes native shim tests + these)
node --test windows/web/tests

# Real-browser transports in installed Edge (Chromium), headless by default
node windows/web/tests/user-api-browser.mjs            # add --headed to watch
```

Latest results on this machine (2026-12-26):

- Node: **43/43 pass** (`user-api-*.test.mjs`).
- Browser: **34/34 checks pass** — worker flow, iframe flow, auto→worker,
  auto-fallback on constructor throw, auto-fallback on silent worker handshake
  timeout, worker isolation, iframe isolation + forgery/token-theft attempts,
  explicit worker-blocked failure shape, no page/console errors.
- Full `node --test windows/web/tests`: **173/173 pass** (with native's tests).
- `npx vite build --config windows/web/vite.config.ts --outDir <temp>` succeeds
  and the bundle contains the latest generated sandbox (verified to a temp
  output dir; `dist/` was not overwritten by this work).
- `npx tsc --noEmit`: **no errors in `windows/web/runtime/user-api/**`**. The
  repo-wide run still reports errors in other `windows/web/**` files owned by
  other agents (missing DOM lib / `window` types in root tsconfig), which is
  outside this runtime's scope.
- `eslint` could not run on this machine: the repo's `.eslintrc.cjs` references
  `@typescript-eslint/eslint-plugin`, which is not installed in `node_modules`
  (pre-existing environment issue, unrelated to this runtime).

The Node integration tests run the real preload + real crypto + real sandbox in
`worker_threads` (real async postMessage) via `user-api-worker-harness.mjs`; a
vm-based adapter additionally simulates EdgeHTML 15's missing `globalThis`
(verified: the sandbox installs it, timers and the full request flow work).
`user-api-preload.test.mjs` imports `acorn` (already present transitively via
ESLint) only for the ES2017 parse assertions.

### Regenerating / changing the runtime

1. Edit `worker/crypto.cjs`, `worker/sandbox.cjs` or `preload-compat.mjs`.
2. Run `node windows/web/runtime/user-api/assemble.mjs`.
3. Run the tests above; commit `generated/sandbox-source.generated.cjs` with the
   source change. The freshness test fails otherwise.
4. If the Android preload is ever updated: replace `vendor/lx-user-api-preload.js`
   with the new asset, re-run the tests; the compat anchors will fail loudly if
   the upstream rewrite targets moved, and `user-api-preload.test.mjs` checks
   the vendor against `android/app/src/main/assets/script/user-api-preload.js`.

---

## Known gaps / deviations

| Area | Status |
| --- | --- |
| `lx.utils.zlib` | Not provided — the Android preload has `zlib.inflate/deflate` commented out, so `lx.utils.zlib` is `undefined` on Android too (parity). `pako` is already a repo dependency if an additive `inflate`/`deflate` extension is wanted later; it would require changing the preload surface (and `lx` is frozen after setup). |
| AES decrypt | Not exposed by the preload; not implemented. |
| RSA OAEP | Not used by the preload (`rsaEncrypt` always passes NoPadding); only raw RSA is implemented in the sandbox. The app's separate `CryptoModule` shim (native agent) has its own RSA/OAEP implementation. |
| `lx.utils.crypto.randomBytes` | Uses `Math.random()` exactly like the preload; not a CSPRNG. |
| User script syntax | Must be parseable by the host JS engine; EdgeHTML 15 rejects optional chaining / nullish coalescing / object spread / numeric separators / BigInt (see above). Chromium hosts accept them. |
| Unhandled promise rejections | Reported in Chromium (via `unhandledrejection`); silent on EdgeHTML 15 (no such event). |
| `setInterval` / other timers | Not bridged through the preload queue; native worker/iframe timers exist and are killed on `destroy()`, errors are logged via the global error listener. Android QuickJS has no `setInterval` either. |
| `console` log size | Sandbox truncates each log to 8192 chars + `'...'` before posting (Android's `Console` does not truncate; `callJS` errors truncate at 1024 like Android). Prevents a runaway script from flooding the bridge; not expected to affect normal scripts. |
| Eval error after `inited` | Android silently treats the load as successful; we additionally emit a `log` error `Uncaught <message>` (no init-failure), keeping the handler alive. |
| RSA input ≥ modulus | Reduced mod `n` (`m^e mod n`) instead of OpenSSL's "data too large" error; shorter inputs are left-padded to modulus length. Normal usage matches Node/OpenSSL byte-for-byte. |
| RSA key formats | X.509 SPKI `PUBLIC KEY` only (what Android's `X509EncodedKeySpec` and the preload support). PKCS#1 `RSA PUBLIC KEY` is rejected → empty `Uint8Array`. |
| MD5 malformed escapes | `URLDecoder` semantics; malformed `%` → native wrapper returns `''`; the preload always passes `encodeURIComponent` output so this is not hit by `md5(str)` for normal strings. |
| iframe fallback | Degraded isolation vs Worker: own throwaway DOM, `globalThis !== window`, `globalThis.*` lacks some built-ins. Still opaque-origin and token-protected; only used if the Worker cannot run. |
| Real EdgeHTML/UWP device | Not exercised here (no EdgeHTML runtime on the build machine). Static ES2017 checks + Chromium browser tests only. |
| Performance on Windows 10 Mobile | Pure-JS RSA measured in Node at ~15 ms (1024-bit) / ~22 ms (2048-bit); on a low-end phone this may be a few hundred ms per call. MD5/AES/base64 are negligible. Script execution itself is synchronous inside the worker and does not block the app UI. |
| App-level request timeout / cancellation | Unchanged: `src/core/init/userApi/index.ts` applies a 20 s request timeout and handles `cancelRequest`; the runtime only forwards `request`/`cancelRequest`/`response` events. |

---

## 2026-12-27 — QuickJS engine on UWP (1.0.0.8)

UWP now runs user scripts in **QuickJS** (`quickjs-emscripten-core@0.27.0` + `@jitl/quickjs-wasmfile-release-sync@0.27.0`,
QuickJS 2024-02-14 pre-bulk-memory MVP wasm; 0.32's DataCount section is rejected by EdgeHTML 18). The wasm is inlined
as base64 in the sandbox worker (`worker/quickjs-entry.mjs` → `build-quickjs.mjs` → `generated/quickjs-runtime.generated.cjs`),
so no network is needed. The same Android preload (`vendor/lx-user-api-preload.js`) is loaded inside QuickJS, followed by
`lx_setup` and the user script; host functions implement `__lx_native_call__*` (init/request/cancelRequest/response/
showUpdateAlert, error semantics), `set_timeout`, the five crypto natives, console logs and a blocked `postMessage`.
`callJS` drains `executePendingJobs()` after every call so Promise continuations run. `ready.engine` reports
`'quickjs'` or `'eval'`.

Fallback (no WebAssembly, e.g. EdgeHTML 15, or QuickJS init failure): the existing eval sandbox is used with
`vendor/regenerator-runtime.js` (Babel IE11 async output) plus `Promise.any/allSettled`, `AggregateError`, `at`,
`replaceAll`, `Object.fromEntries` polyfills. `__lxScrubPrototypeChain` removes fetch/importScripts/indexedDB/etc. from
the whole Worker prototype chain; the iframe fallback carries a restrictive CSP (`connect-src 'none'; img-src 'none'`)
and also uses QuickJS on wasm hosts. `loadBabelStandalone` retries cleanly after a failed script load.

Real UWP Debug evidence (EdgeHTML 18.19045): imported 野花🌷 source initialised successfully
(`window.lx.apis=["kw","kg","tx","wy","mg"]`, `apiInitPromise=[true,true,function]`); its `lx.request` to the npm
registries and the musicUrl handler were observed in zygote.log. See `windows/web/.artifacts/uwp-quickjs-yehua-evidence/`
and `windows/package/evidence/round3-quickjs-evidence/`. `USER_API_INIT_TIMEOUT` in `src/core/apiSource.ts` is 15 s
(QuickJS boot + HTTP-first probe + bounded TLS fallback for the script's version check).
