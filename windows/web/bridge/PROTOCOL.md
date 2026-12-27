# Zygote web ↔ UWP native bridge protocol (v1)

The React Native app ported to the web (`windows/web`, built with Vite) runs
inside a UWP `WebView` (`windows/ZygoteUwp`). Browsers cannot provide the
native capabilities the app needs (persistent storage, real files, tag
reading, native clipboard/share/notifications, un-CORS'd HTTP), so the shell
exposes a small JSON-RPC bridge.

This document is the contract between:

* **JS client**: `windows/web/bridge/**` (owned by the native-shim workstream)
* **C# host**: `windows/ZygoteUwp/Bridge/**` (owned by the UWP shell workstream)

Both sides must be changed together if a method or shape changes.

---

## 1. Transport

### Host detection

Before any page script runs, the shell injects a classic script that sets:

```js
window.__ZYGOTE_UWP__ = {
  version: 1,
  platform: 'uwp',          // or 'webview2'
  host: 'ZygoteUwp',
  isMobile: true,           // Windows.Mobile
  isDesktop: false,
  theme: 'dark',
  capabilities: ['app', 'window', 'system', 'device', 'locale', 'clipboard',
                 'share', 'notifications', 'storage', 'secure', 'files',
                 'http', 'download', 'audio', 'log']
}
```

The marker **must** be present before `<script type="module" src="./assets/app.js">`
executes (deferred module scripts run before `DOMContentLoaded`). Put it in
`<head>` of the copied `Assets/www/index.html` (e.g. `<script src="./zygote-uwp-host.js"></script>`)
or inline it. Without the marker the JS side treats the page as a plain
browser and uses its fallbacks.

`window.external.notify` is only used as the transport when the marker exists,
so a browser with a legacy `window.external` object is never mistaken for the
host. `window.chrome.webview` is used instead when the marker says
`platform: 'webview2'`.

### Messages

JS → native (`window.external.notify(JSON.stringify(msg))`):

```json
{ "id": 17, "method": "files.read", "params": { "path": "local:/a.json" } }
```

Native → JS (`window.__ZYGOTE_UWP_DISPATCH__(json)`; the argument may be a JSON
string or an already-decoded object; `window.__zygoteBridgeReceive` is an alias):

```json
{ "id": 17, "ok": true, "result": { "data": "..." } }
{ "id": 17, "ok": false, "error": { "code": "ENOENT", "message": "not found" } }
{ "event": "window.resized", "payload": { "width": 720, "height": 1280 } }
```

* `id` is a positive integer allocated by the client and **echoed unchanged**
  (numeric). Responses are matched by `id`; events have `event` and no `id`.
* Responses without a matching pending request are ignored.
* Events are delivered to `bridge.on(event, cb)` subscribers and to
  `bridge.onAny(cb)`.
* The client installs `window.__ZYGOTE_UWP_DISPATCH__` eagerly at app boot
  (`installNativeModules` → `getBridgeClient()`), so the shell may emit events
  as soon as the page has loaded.
* `bridge.ping` (`-> {pong:true,time,host,protocol}`) is available as a
  readiness probe.
* Client-side request timeout defaults to 30 s; file pickers use no timeout.
  A timeout rejects with `BridgeError{code:'TIMEOUT'}` but does not cancel the
  native operation.

### Transport fallback: outbox drain (when `window.external.notify` is unavailable)

EdgeHTML WebViews can expose `window.external` **without** a `notify` method
(observed on Windows 10 Mobile 1703 and on desktop when `ScriptNotify` is not
enabled), or calling `notify` can throw. The JS transport therefore falls back
to an outbox:

* `window.__ZYGOTE_UWP_OUTBOX__` — array of envelope JSON strings waiting for
  the shell.
* `window.__ZYGOTE_DRAIN_OUTBOX__()` (alias `window.__ZYGOTE_UWP_DRAIN_OUTBOX__()`)
  — returns the next envelope string and removes it; returns `''` when empty.
  Installed together with `window.__ZYGOTE_UWP_DISPATCH__` when the bridge
  client is created at app boot.
* `send()` uses `window.external.notify(json)` when it exists and does not
  throw; otherwise (or when `window.__ZYGOTE_UWP__.useOutbox === true`) it
  pushes `json` onto the outbox. Nothing is lost and no error is raised.

The shell runs a drain loop (recommended: every 25–40 ms while busy, 100–200 ms
when idle; harmless when direct notify is used because the outbox stays empty):

```csharp
string script = "(function(){try{var d=window.__ZYGOTE_DRAIN_OUTBOX__;return typeof d==='function'?d():''}catch(e){return ''}})()";
while (true) {
    string env = await AppWebView.InvokeScriptAsync("eval", new[] { script });
    if (string.IsNullOrEmpty(env)) break;
    _ = _bridge.HandleNotifyAsync(env);   // fire-and-forget; do not await sequentially
}
```

One envelope is returned per `InvokeScriptAsync` call, so the result stays
within the same size budget as a `ScriptNotify` message. Responses and events
still travel native → JS through `window.__ZYGOTE_UWP_DISPATCH__` (including the
`__zygoteChunk` splitting described below). The shell may set
`window.__ZYGOTE_UWP__.useOutbox = true` to force the outbox deterministically.

The client-side cost is one poll interval per request (the app boot issues
~10–20 sequential RPCs, so roughly +0.5–1 s on a 1703 device).

### Size limits / chunking

`ScriptNotify` / `InvokeScriptAsync` may cap strings at ~1 MB. The client keeps
each outgoing request well below that:

* Text files and storage values: one request (storage shards are ≤ 500 000
  chars; `storage.set` writes one key at a time).
* Binary file data: **never** sent whole. `files.read` / `files.write` are
  called with `offset`/`length` (or `offset` + base64 chunk), ≤ 384 KB of raw
  bytes per call (~512 KB base64 + JSON).
* Downloads: `files.download` streams directly to disk in C#; no bytes cross
  the bridge. Progress arrives as `download.progress` events.
* `http.fetch` responses are capped by the host (~24 MB); larger payloads must
  use `files.download`.

The host should reject oversized requests with `EINVAL` rather than crash.

### Error codes

`error.code` is a short string. The JS client normalises it to a `BridgeError`
code (see `windows/web/bridge/protocol.ts`):

| native code | BridgeError.code |
| --- | --- |
| `EINVAL` | `INVALID_ARGUMENT` |
| `ENOENT`, `ENOTFOUND` | `NOT_FOUND` |
| `EACCES`, `EPERM` | `PERMISSION_DENIED` |
| `ENOSUCHMETHOD`, `ENOTSUP` | `NOT_SUPPORTED` |
| `ECANCELED`, `ECANCELLED` | `CANCELLED` |
| `ETIMEDOUT` | `TIMEOUT` |
| `EIO` | `IO_ERROR` |
| `ENETWORK` | `NETWORK_ERROR` |
| `EINTERNAL` (and unknown codes) | `UNKNOWN` |
| (client) | `UNAVAILABLE` (no host), `ABORTED` (AbortSignal), `TIMEOUT` |

`EINVAL`/`EIO`/etc. are what `windows/ZygoteUwp/Bridge/BridgeException` uses.
Shims must not crash on `UNKNOWN`; they surface the message.

---

## 2. Paths (`files.*`)

Paths are **opaque strings** to JS. The host accepts:

* `temp:/rel/path` → `ApplicationData.Current.TemporaryFolder` (cache dir)
* `local:/rel/path` → `ApplicationData.Current.LocalFolder` (persistent docs)
* plain relative `foo/bar` → `local:foo/bar`
* `pick:<hexToken>:/sub/file` → a folder chosen via `files.pickFolder`
  (`<hexToken>` is the hex-encoded `FutureAccessList` token)
* a picked-file `id` (`pick:<hexToken>`) is accepted wherever an `id` or
  `path` is accepted, and as `from` in `files.copy` / `files.move`.

Duplicate slashes are normalised; `..` is clamped/rejected at the root.
`Dirs` in `react-native-file-system` map to
`CacheDir='temp:'`, `DocumentDir='local:'`, `MainBundleDir='local:'`,
`SDCardDir='local:'`, `DatabaseDir='local:'`; joining is plain string
concatenation (`'temp:' + '/download/x'` → `'temp:/download/x'`).

File info shape returned by `files.stat` / entries in `files.list` / picked
entries:

```json
{ "name": "song.mp3", "path": "local:/music/song.mp3", "size": 12345,
  "isFolder": false, "lastModified": 1700000000000, "mime": "audio/mpeg",
  "id": "pick:ab12…" }
```

`id` is only present for picked/saved items. `files.pickFile` entries also
carry `data` = destination path when `toPath` was supplied.

---

## 3. Methods

All params are named fields; all results are JSON-serialisable objects. `→`
shows the result. Optional fields are marked `?`.

### Diagnostics / logging

| method | params | result |
| --- | --- | --- |
| `bridge.ping` | — | `{pong:true, time, host, protocol}` |
| `debug.echo` | `{data}` | `{data, length}` |
| `log.write` | `{level?, message}` | `true` (Debug builds only: debug output + `local:/zygote.log`; Release no-op) |
| `log.read` | `{maxLines?}` | `{lines? / text?}` (host-defined; optional) |

### App / lifecycle

| method | params | result |
| --- | --- | --- |
| `app.info` | — | `{name, version, packageFamilyName, deviceFamily, isMobile, isDesktop, arch, osVersion, hostVersion, theme, locale}` |
| `app.exit` | — | `true` (process exits right after the response is posted) |
| `app.setKeepAwake` | `{enabled}` | `{enabled}` (`DisplayRequest`) |
| `app.setStatusBar` | `{visible?, color?, foreground?}` | `{supported, visible?, height?}` (mobile only; desktop `supported:false`) |

### Window

| method | params | result |
| --- | --- | --- |
| `window.getInfo` | — | `{width, height, scale, insets:{top,right,bottom,left}, fullscreen?, isMobile?}` |
| `window.setFullscreen` | `{fullscreen}` | `{fullscreen}` |
| `window.setSize` | `{width, height}` | `{width, height, applied}` (desktop only) |
| `window.setTitle` | `{title}` | `{title}` |
| `window.setOrientation` | `{orientation}` (`portrait`/`landscape`/`any`) | host-defined (optional, mobile) |

`window.getInfo` dimensions are **CSS pixels** (same unit as
`window.innerWidth/innerHeight`); `scale` is `window.devicePixelRatio`.
`insets` are CSS pixels. `UtilsModule.getWindowSize()` multiplies by `scale`
to reproduce Android's physical-pixel result (the app divides by
`Dimensions.get('window').scale`).

### Device / locale / system

| method | params | result |
| --- | --- | --- |
| `device.info` | — | `{name, manufacturer, model, deviceFamily, osVersion, arch, isMobile, isDesktop}` |
| `locale.get` | — | `{language, languages:[…], region?, calendar?, clock?, timeZone?}` |
| `system.openUrl` | `{url}` | `{opened:boolean}` (external browser; http/https/mailto only) |

### Clipboard / share / notifications

| method | params | result |
| --- | --- | --- |
| `clipboard.getText` | — | `{text}` |
| `clipboard.setText` | `{text}` | `true` |
| `share.text` (alias `share.show`) | `{title?, text?, url?}` | `{shown:true}` |
| `notifications.show` | `{id?, title, body?, silent?}` | `{shown:true, id?}` |
| `notifications.cancel` | `{id?}` | `{cancelled:true}` |
| `notifications.clear` | — | `true` |
| `notifications.schedule` | `{id, title, body?, deliverAt}` (unix ms) | `{scheduled:true}` |
| `notifications.cancelScheduled` | `{id}` | `true` |

### Storage (persistent key/value)

Arbitrary string keys and string values (values may be hundreds of KB; the
host stores them in app-local files, not `LocalSettings`' 8 KB values).

| method | params | result |
| --- | --- | --- |
| `storage.get` | `{key}` | `{value: string \| null}` |
| `storage.set` | `{key, value}` | `true` |
| `storage.remove` | `{key}` | `true` |
| `storage.keys` | — | `{keys:[…]}` |
| `storage.clear` | — | `true` |

No multi-key RPCs: the JS `AsyncStorage` shim fans `getMany`/`setMany`/
`removeMany` out with `Promise.all`. Values survive app restarts. The browser
fallback is IndexedDB (`zygote-kv`), with localStorage fallback if IDB is
unavailable.

`secure.*` (DPAPI-encrypted values; same shapes as `storage.*` with
`get/set/remove/keys/clear`) is exposed as `bridge.secure` but the app shims do
not require it.

### Files

| method | params | result |
| --- | --- | --- |
| `files.pickFile` | `{multiple?, types?: ['.mp3','.lrc'] \| ['*'], startIn?: 'music'\|'documents'\|'pictures'\|'downloads'\|'any', toPath?}` | `{files:[{id,name,path,size,lastModified,mime,data?}], cancelled?}`; cancel → `{files:[], cancelled:true}` |
| `files.pickFolder` | — | `{folder:{id,name,path} \| null}` |
| `files.saveFile` | `{suggestedName, types?, data?, encoding?:'utf8'\|'base64', folderId?}` | `{id,name,path,size} \| {cancelled:true}` |
| `files.read` | `{id?\|path?, offset?=0, length?=all, encoding?:'base64'\|'utf8'}` | `{data, encoding, size, offset, bytesRead, eof}` |
| `files.write` | `{id?\|path?, data, encoding?:'utf8'\|'base64', offset?, append?, folderId?}` | `{id?, path, size}` |
| `files.download` | `{url, path?, folderId?, suggestedName?, headers?, timeoutMs?, jobId?}` | `{statusCode, bytesWritten, path, name, jobId, cancelled?, error?}` |
| `files.cancelDownload` | `{jobId}` | `true` |
| `files.stat` | `{id?\|path?}` | file info (see §2) |
| `files.list` | `{id?\|path?}` | `{entries:[file info…]}` |
| `files.delete` | `{id?\|path?}` | `true` (recursive for folders) |
| `files.mkdir` | `{path}` | `{path}` (recursive; returned path usable as prefix) |
| `files.exists` | `{path}` | `{exists:boolean}` |
| `files.move` | `{from, to}` | `{path}` |
| `files.copy` | `{from, to}` | `{path}` |

Semantics:

* `files.read` base64: plain base64 (no data-URI prefix), `offset`/`length` in
  bytes; `eof` true when the end of file was reached; ≤ 384 KB raw per call.
* `files.write`: `offset` omitted or 0 truncates/creates then writes;
  `offset > 0` writes at that byte offset (creates/zero-fills gap); `append:true`
  appends. Each base64 chunk must be standalone valid base64. For binary data
  larger than ~500 KB, loop with `offset`.
* `files.download`: if `path` ends with `/` or is an existing folder the name
  is derived from `Content-Disposition`/URL/`suggestedName`; default
  `local:/downloads/<name>`. Emits `download.progress`
  `{jobId, bytesWritten, contentLength}` throttled (~400 ms) plus a final one.
  Non-2xx: no file written, `{statusCode:≥400, bytesWritten:0, path:null, error}`.
  Network error: `statusCode:0`. Cancel deletes the partial file.
  `jobId` is auto-generated when omitted and echoed in the result.
* `files.pickFile` with `toPath` copies each selected file to
  `toPath + '/' + name` (parents auto-created) and returns that as `data`.
* `files.mkdir` creates parents recursively.

### HTTP

| method | params | result |
| --- | --- | --- |
| `http.fetch` (alias `http.request`) | `{requestId?, url, method?='GET', headers?, body?, bodyEncoding?:'utf8'\|'base64'\|'none', responseType?:'auto'\|'text'\|'base64', timeoutMs?, followRedirects?}` | `{ok, status, statusText, url, headers:{lower-case:value}, body, bodyEncoding:'utf8'\|'base64', size?, contentType?}` |
| `http.abort` | `{requestId}` | `true` |

* Native `HttpClient` (shared cookie jar); not subject to CORS; http + https;
  custom headers.
* `responseType:'auto'` → utf8 for text/json/xml/js, base64 otherwise.
* Network errors and aborts **resolve** (never reject over RPC) as
  `{ok:false, status:0, statusText:'', headers:{}, body:'<message>', bodyEncoding:'utf8'}`;
  the JS fetch proxy turns these into `TypeError('Network request failed')`
  or `AbortError('Aborted')`.
* `http.abort` cancels an in-flight request; the pending `http.fetch` resolves
  with the status-0 aborted result.
* RPC errors only for bad params.

#### `window.fetch` proxy

`installFetchProxy()` (called from `installNativeModules`) replaces
`window.fetch` when the host advertises `http`. It supports string / URL /
Request-like inputs, `Headers`-like / array / object headers, and bodies of
type string, `URLSearchParams`, `FormData` (serialised as multipart bytes,
sent base64), `Blob`/`File`, `ArrayBuffer`/typed arrays. It returns a
fetch-compatible Response object: `ok, status, statusText, url, headers`
(`get/has/forEach/entries/keys/values/raw` plus `.map` for RN code),
`text()`, `json()`, `arrayBuffer()`, `blob()`, `clone()`.
Relative/data URLs fall through to the original fetch. `AbortController`
signals cancel via `http.abort` and reject with an `AbortError` whose message
is `'Aborted'` (the app maps that to its timeout message). Network failures
reject with `TypeError('Network request failed')` (the app maps that to "not
connected"). `globalThis.fetch` is patched to the same function.

This proxy is what makes NetEase/Kuwo/QQ/user-script requests work inside the
WebView. On desktop dev browsers without the bridge, native `fetch` is used.

### Media metadata

The app's `react-native-local-media-metadata` calls (`readMetadata`,
`writeMetadata`, `readPic`, `writePic`, `readLyric`, `writeLyric`) are
implemented in JS over `files.read`/`files.write` chunks (ID3v2 / FLAC /
Ogg Vorbis / MP4 parsing; MP3 ID3v2 tag writing best-effort). Native
`media.readMetadata` is therefore **optional** and not part of the required
capability set (`capabilities` has no `media`). If the host implements
`media.readMetadata`, it may be used as a faster path later.

---

## 4. Events

| event | payload | JS consumer |
| --- | --- | --- |
| `window.resized` | `{width, height, scale?, insets?:{top,right,bottom,left}}` | `UtilsModule` → `screen-size-changed` `{width,height}` + `system-bar-insets-changed` `{left,right,bottom,statusBarTop,stableStatusBarTop,cutoutTop}` |
| `window.visibility` | `{visible:boolean}` | `UtilsModule` → `screen-state` `{state:'ON'\|'OFF'}` |
| `back.pressed` | `{}` | `BackHandler` handlers (then `app.exit` if unhandled) |
| `theme.changed` | `{theme:'dark'\|'light'}` | `Appearance`/theme shim |
| `download.progress` | `{jobId, bytesWritten, contentLength}` | `react-native-fs` download progress callback |

`UtilsModule` maps native events onto the legacy Android event names because
`src/utils/nativeModules/utils.ts` listens with `new NativeEventEmitter(...)`
for `screen-state`, `screen-size-changed` and `system-bar-insets-changed`.
The bridge itself never emits those Android names; only the host events above.

---

## 5. Browser fallback matrix

`bridge.available` is false outside the UWP shell. Each shim chooses a
browser fallback:

| capability | browser fallback |
| --- | --- |
| storage | IndexedDB `zygote-kv` (localStorage if IDB unavailable) |
| files | in-page virtual FS rooted at `temp:`/`local:`; persisted to IndexedDB where possible; imports via `<input type=file>`; exports via download; audio playback via object URLs |
| clipboard | `navigator.clipboard` / `document.execCommand('copy')` |
| share | `navigator.share` if present, else copy-to-clipboard / no-op |
| notifications | Web Notifications API if granted, else in-page no-op |
| device/locale | `navigator.userAgent`, `navigator.language(s)` |
| HTTP | native `fetch`/XHR (subject to CORS) |
| app.exit / keep awake / status bar / insets | no-op / `window.close()` best effort |
| metadata | JS tag parser over the virtual FS / imported files (limited) |
| crypto / md5 / base64 | pure JS on both hosts (no native dependency) |

---

## 6. Windows 10 Mobile 1703 (EdgeHTML 15) notes

* No `crypto.subtle`, no `BigInt`, no `TextEncoder/TextDecoder`; AES/RSA/SHA-1/
  MD5/base64 are pure JS (`windows/web/shims/native/crypto/**`,
  `bridge/codec.ts`). `generateRsaKey` (WebCrypto-only) rejects on EdgeHTML —
  the app only calls it from commented self-tests.
* No `AbortController` natively; `windows/web/polyfills.ts` supplies one and
  the fetch proxy honours its `signal`.
* `window.external.notify` is available in the UWP WebView; the shell must
  subscribe to `ScriptNotify` (and allow it in WebView settings where needed).
* Build target is ES2015 (`vite.config.ts`); avoid APIs missing in EdgeHTML 15
  in new code.

---

## Native audio (UWP, capability `audio`)

Hosts advertising `audio` expose `audio.load {url}`, `audio.play`, `audio.pause`, `audio.stop`,
`audio.seek {positionMs}`, `audio.configure {volume?, rate?}` and `audio.getState`, and emit
`audio.state {state, positionMs, durationMs, bufferedMs, rate, volume, error, seeked?}`. The web player
uses `window.__ZYGOTE_CREATE_AUDIO__` (installed by `shims/native/index.ts` when the capability is present)
to create an HTMLAudioElement-compatible adapter backed by the shell's `MediaPlayer`. While
`window.__ZYGOTE_NATIVE_AUDIO_ACTIVE__` is true, `playable-url.ts` returns raw URLs/paths unchanged so the
shell can resolve `http(s)`/`local:`/`temp:`/`cache:`/`pick:` sources itself. A native open failure makes
the engine fall back once to `HTMLAudioElement` and re-enable the blob resolver.
