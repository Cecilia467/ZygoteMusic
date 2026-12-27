# Zygote Music UWP — WebView ↔ Native bridge protocol

Version 1 · host `ZygoteUwp` · implemented in `windows/ZygoteUwp/Bridge/*` and consumed by the web bundle
through `windows/web/bridge/*` (`PROTOCOL.md` there is the JS-side companion document).

The shell hosts the ported web app in a standard in-process EdgeHTML `WebView` (`Windows.UI.Xaml.Controls.WebView`)
on both Windows 10 Mobile 1703+ and desktop Windows 10+. No WebView2, no `AddWebAllowedObject`, no remote
content in the WebView. The web bundle never talks to native code except through the JSON bridge below.

---

## 1. Transport

### 1.1 Host marker (native → JS, before any bundle script)

`windows/scripts/uwp/build.ps1` stages the web bundle into `windows/ZygoteUwp/Assets/www` and injects
`<script src="./zygote-uwp-host.js"></script>` as the **first script** in `<head>`. That classic script sets:

```js
window.__ZYGOTE_UWP__ = {
  version: 1,
  platform: "uwp",
  host: "ZygoteUwp",
  isMobile: false,            // Windows.Mobile detection on the native side
  isDesktop: true,
  theme: "dark",              // "dark" | "light"
  capabilities: ["app", "window", "system", "device", "locale", "clipboard", "share",
                 "notifications", "storage", "secure", "files", "http", "download", "audio", "log"]
}
window.__ZYGOTE_UWP_HOST__ = { version: 1 }
```

The script only installs the host marker, the outbox drain stub and (when exposed during parse) the
`window.external.notify` capture. It performs no console mirroring and keeps no debug error/log buffers.
After the page loads, the shell refreshes the authoritative `isMobile/isDesktop/theme/capabilities` fields with
`InvokeScriptAsync("eval", ...)`; a missing or stale marker therefore never blocks the bridge.

### 1.2 Requests: JS → native (outbox drain, primary)

**Why not `window.external.notify`?** On the EdgeHTML WebView builds we tested (Windows 10 19045 desktop and the
15063 contract), `window.external` exists as `[object External]` but `notify` is only exposed to scripts that run
**while the document is being parsed**; by the time deferred bundle scripts execute it is `undefined`, and
`ScriptNotify` is never raised. The placeholder page worked only because its inline `<script>` ran during parsing.

The bridge therefore uses a **polled outbox** as the default transport:

1. The JS transport (`windows/web/bridge/transport.ts`) serialises a request envelope to JSON and, when
   `window.external.notify` is unavailable or throws, pushes the string onto `window.__ZYGOTE_UWP_OUTBOX__`
   (an array). `window.__ZYGOTE_UWP__.useOutbox = true` forces this path.
2. The shell runs a drain loop (`MainPage.OutboxDrainLoopAsync`) for the whole session:
   `InvokeScriptAsync("__ZYGOTE_DRAIN_OUTBOX__", null)` returns the next envelope string, or `''` when empty.
   Envelopes are dispatched fire-and-forget, so a slow `http.fetch`/`files.download` never delays later RPCs.
   Idle poll interval: 30 ms (busy: immediate next call).
3. If `window.external.notify` does exist and works, the JS transport uses `ScriptNotify` directly; the shell's
   `OnScriptNotify` handles it with the same dispatcher. The drain loop keeps running harmlessly (`''`).
   `windows/ZygoteUwp/host/zygote-uwp-host.js` installs a stub `__ZYGOTE_DRAIN_OUTBOX__` so polling is safe even
   before the bundle's transport is installed; the bundle replaces it.

Request envelope (exactly the JS `PROTOCOL.md` shape):

```json
{ "id": 12, "method": "files.read", "params": { "path": "temp:/x.bin", "offset": 0, "length": 393216, "encoding": "base64" } }
```

`id` is echoed **unchanged** (numeric ids stay numeric; string ids are allowed for diagnostics). `params` is
always an object; omit it or pass `{}` for no parameters.

### 1.3 Responses and events: native → JS

The shell calls `window.__ZYGOTE_UWP_DISPATCH__(<json>)` through `InvokeScriptAsync("eval", ...)`; the argument is
injected as a JSON **object literal** (the JS handler accepts an object or a JSON string; `__zygoteBridgeReceive`
is an alias). The JS client installs the hook when the bridge client is first created at boot.

```json
{ "id": 12, "ok": true,  "result": { "...": "..." } }
{ "id": 12, "ok": false, "error": { "code": "ENOENT", "message": "File not found: temp:/x.bin" } }
{ "event": "window.resized", "payload": { "width": 1200, "height": 800, "scale": 1, "insets": { "top": 0, "right": 0, "bottom": 0, "left": 0 }, "orientation": "landscape", "fullscreen": false } }
```

Events are unsolicited messages with `event` + `payload`. Events produced before `NavigationCompleted` are
dropped (the web app reads current state through `app.info` / `window.getInfo`). Events are sent even if the
outbox transport is in use — responses/events always travel through `InvokeScriptAsync`.

**Outbound chunking.** Messages larger than 480 KiB are split by `MainPage.InvokeDispatchAsync` into 360 KiB
string chunks sent as `{ "__zygoteChunk": { "transfer": "<id>", "seq": 0, "total": 3, "data": "<substring>" } }`.
The JS dispatch handler reassembles by `transfer` and dispatches once complete. Keep individual JS→native
requests under ~600 KB (the largest outbound request is a `files.write` chunk: 360 KB raw → ~480 KB base64 + JSON).

### 1.4 Error codes

| Code | Meaning |
| --- | --- |
| `EINVAL` | Invalid / missing parameter, bad base64, unsupported scheme, path escapes root |
| `ENOENT` | File / folder / picked item not found (or picker token no longer accessible) |
| `EISDIR` / `ENOTDIR` | Path is a folder where a file is required / vice versa |
| `EEXIST` | `files.mkdir` target exists as a file |
| `EACCES` | Access denied (e.g. absolute path outside app-accessible locations) |
| `E2BIG` | Read/write chunk or single response exceeds the documented limit |
| `EIO` | Storage / copy / move failure |
| `EPICKER` | File/folder/save picker could not be opened |
| `ECLIPBOARD` | Clipboard access denied (UWP requires the app to be in the foreground) |
| `ESHARE` / `ENOTIFY` / `ESECURE` | Share UI / toast / DPAPI failure |
| `ENOSUCHMETHOD` | Unknown bridge method |
| `EINTERNAL` | Unexpected native exception (message included; full stack in `zygote.log` in Debug builds) |

`http.fetch` never rejects on network failure: it resolves `{ok:false,status:0,body:"<message>",...}`.

### 1.5 Diagnostics (Debug builds only)

Verbose diagnostics are compiled/gated as development tooling and are **off in Release**:

- Debug (`#if DEBUG`, `BridgeHost.DebugLoggingEnabled = true`):
  `%LOCALAPPDATA%\Packages\ZygoteMusic.UWP_mqjpkjh1qkpxa\LocalState\zygote.log` — rotating (512 KB) log:
  `shell:` lifecycle, `bridge: request <method> id=…`, `bridge: <method> -> ok (N chars)` / `-> error …`,
  `page[…]` probes, `http:` diagnostics and `selftest:` lines. `zygote.prev.log` is the rotated file;
  `zygote-crash.log` holds unhandled XAML exceptions (Debug only).
- Release: **no log files are created**. `AppendLog`, page probes, RPC traces, crash log, `log.read` and
  `log.write` are no-ops/empty. Startup removes `zygote.log`, `zygote.prev.log` and `zygote-crash.log`
  left by earlier Debug/older builds. The web runtime no longer keeps a console mirror
  (`__ZYGOTE_CONSOLE__`, `__ZYGOTE_HOST_LOGS__`, `__ZYGOTE_HOST_ERRORS__` were removed).
- Debug UI selftest: create `LocalState\selftest.flag` and launch a Debug build. The shell dispatches
  `mousedown → mouseup → click` to visible buttons (licence accept ×5, tabs, settings, checkbox, Music API
  dialog) and writes state/errors as `selftest:` lines to `zygote.log`. Not compiled into Release.
- Placeholder self-test: `build.ps1 -UsePlaceholder` stages `windows/ZygoteUwp/placeholder/index.html` and
  works in Debug builds (writes `selftest: PASS/FAIL …` and `PLACEHOLDER RESULT {…}` into `zygote.log`).

---

## 2. Methods

All parameters are named fields. Every result is JSON-serialisable. `params` may be omitted for methods with no
parameters. "id" below always means the opaque `pick:<hex>` handle returned by pickers (see §3), not the RPC id.

### 2.1 Diagnostics

| Method | Params | Result |
| --- | --- | --- |
| `bridge.ping` | — | `{pong:true, time:<unix ms>, host:"ZygoteUwp", protocol:1}` |
| `debug.echo` | `{data}` | `{data, length}` (diagnostic only; not in capabilities) |
| `log.write` | `{level?, message}` | `true` — Debug only: appends to `zygote.log` + debug output (message capped at 8 KB); Release no-op |
| `log.read` | — | `{text}` — Debug only: entire `zygote.log`; Release returns `{text:""}` |

### 2.2 App / lifecycle

| Method | Params | Result / notes |
| --- | --- | --- |
| `app.info` | — | `{name:"Zygote Music", version:"1.0.0.9", packageFamilyName, packageFullName, deviceFamily, isMobile, isDesktop, arch:"X64"\|"X86"\|"Arm", osVersion:"10.0.19045.7943", hostVersion, protocol:1, theme:"dark"\|"light", locale:{…}, launchArguments}` |
| `app.getLaunchInfo` | — | 冷/热启动的协议或文件激活信息 `{kind:"protocol"\|"file", uri, filePath?, handle?, name?, ext?}`；无则 `{kind:"none"}`。文件激活的 `handle` 为 `pick:<hex>`，可用于 `files.stat/read`。热激活同时发 `app.launch` 事件。 |
| `app.getSystemBarInsets` | — | `{supported, isMobile, statusBarTop, stableStatusBarTop, cutoutTop, left, right, bottom}`；桌面返回全 0。 |
| `media.update` | `{title, artist, album, artwork, duration, position, rate, state, hasPrev, hasNext}` | 更新 SMTC/锁屏元数据、播放状态与时间线；`{ok:true}`。 |
| `media.getState` | — | 读取实时 `SystemMediaTransportControls` 状态（enabled/playbackStatus/type/title/artist/album/controls/hasThumbnail 等）。 |
| `media.simulateButton` | `{button:"play"\|"pause"\|"next"\|"previous"\|"stop"\|"seek", position?}` | 调试/验证用：走与 SMTC `ButtonPressed` 相同的 JS 事件通道（`media.button`）。 |
| `media.button`（事件） | `{button, position?}` | SMTC 媒体键/锁屏/模拟按钮 → JS `native-media.mjs` → `__ZYGOTE_PLAYER__.remote*`。 |
| `lyric.show` / `lyric.update` / `lyric.hide` / `lyric.getState` 等 | 见 `BridgeHost.Media.cs` | 桌面原生置顶歌词窗口控制（Win32 layered topmost；`lyric.show` 失败返回 ENOTSUP 时 JS 回退应用内浮层）。 |
| `text.decode` | `{data: base64, encoding?: "gbk"\|"gb18030"\|...}` | `{text, encoding, bytes}`；GBK/GB18030 等经 CodePagesEncodingProvider；用于 ID3v1/ID3v2 encoding-0 中文标签。 |
| `app.exit` | — | `true`; the shell replies first, then calls `Application.Current.Exit()` ~300 ms later. |
| `app.setKeepAwake` | `{enabled:boolean}` | `{enabled}` — `DisplayRequest` keeps the screen on while a track plays. |
| `app.setStatusBar` | `{visible?:boolean, color?:"#RRGGBB", foreground?:"#RRGGBB"}` | `{supported, visible, height}`. Mobile only (`Windows.Phone.PhoneContract` `StatusBar`); desktop returns `{supported:false, visible:false, height:0}`. `height` is derived from `ApplicationView.VisibleBounds.Top`. |

### 2.3 Window

| Method | Params | Result / notes |
| --- | --- | --- |
| `window.getInfo` | — | `{width, height, scale, dpi, insets:{top,right,bottom,left}, fullscreen, isMobile, orientation:"portrait"\|"landscape", theme, statusBarVisible}`. Sizes are in DIPs; `insets` are derived from `ApplicationView.VisibleBounds` vs `Window.Current.Bounds`. |
| `window.setFullscreen` | `{fullscreen:boolean}` | `{fullscreen, applied}`. Desktop: `TryEnterFullScreenMode`/`ExitFullScreenMode`. Mobile: also hides/shows the status bar. Emits `window.resized`. |
| `window.setSize` | `{width, height}` (DIPs, 240…10000) | `{applied, width, height}` — `ApplicationView.TryResizeView` on desktop; `applied:false` on mobile. |
| `window.setTitle` | `{title}` | `{title}` — desktop `ApplicationView.Title`; ignored on mobile. |
| `window.setOrientation` | `{orientation:"portrait"\|"landscape"\|"any"}` | `{orientation, applied}` — `DisplayInformation.AutoRotationPreferences` on mobile only. |

### 2.4 System / device / locale

| Method | Params | Result |
| --- | --- | --- |
| `device.info` | — | `{name, manufacturer, model, deviceFamily, deviceForm, osVersion, arch, isMobile, isDesktop, isTablet, appName, appVersion}` — name/manufacturer/model from `EasClientDeviceInformation`; `name` falls back to `"Windows Device"`. |
| `locale.get` | — | `{language, languages:[…], region, clock:"24HourClock", calendar:"gregorian", timeZone, timeZoneDisplayName, currency, utcOffsetMinutes}` |
| `system.openUrl` | `{url}` | `{opened, url}` — opens http/https/mailto in the system browser via `Launcher.LaunchUriAsync`; other schemes rejected with `EINVAL`. |

### 2.5 Clipboard / share / notifications

| Method | Params | Result / notes |
| --- | --- | --- |
| `clipboard.getText` | — | `{text}` (`""` when no text on the clipboard). |
| `clipboard.setText` | `{text}` | `{ok:true}`. UWP denies clipboard writes while the app is not in the foreground → `ECLIPBOARD` "拒绝访问/Access denied". |
| `share.text` (alias `share.show`) | `{title?, text?, url?}` (text and/or url required) | `{shown:true}` — `DataTransferManager.ShowShareUI()` + `DataRequested`; title defaults to "Zygote Music", URL added as WebLink. |
| `notifications.show` | `{id?, title, body, silent?, launch?}` | `{shown:true, id}` — `ToastGeneric` toast. When `id` is given, tag = first 16 hex chars of SHA-1(id), group = `zygote`, so it can be cancelled by id. |
| `notifications.schedule` | `{id?, title, body, deliverAt:<unix ms>, launch?}` | `{scheduled:true, id, deliverAt}` — `ScheduledToastNotification` (deliverAt in the past → now + 1 s); id auto-generated (`sched-…`) when omitted. |
| `notifications.cancel` | `{id}` | `{cancelled, id}` — removes from Action Center history and from the scheduled list. |
| `notifications.cancelScheduled` | `{id}` | `{cancelled, id}` |
| `notifications.clear` | — | `{cleared:true}` — `History.Clear()` + removes all scheduled toasts created by this session. |

### 2.6 Key/value storage (`storage.*`)

Plain, persistent, app-local key/value store. One file per key under
`LocalFolder\bridge\kv\<sha256(key)>.json` containing `{"key":…,"value":…}`. Values are arbitrary JSON
(typically strings; the JS shims JSON-encode). No size limit beyond disk.

| Method | Params | Result |
| --- | --- | --- |
| `storage.get` | `{key}` | `{value}` — `null` if absent. |
| `storage.set` | `{key, value}` | `true` |
| `storage.remove` | `{key}` | `true` (missing key is not an error) |
| `storage.keys` | — | `{keys:[…]}` |
| `storage.clear` | — | `true` — deletes all kv files. |

### 2.7 Secure storage (`secure.*`)

Same shape as `storage.*`, stored under `LocalFolder\bridge\secure\<sha256(key)>.json`. Each file is the Windows
DPAPI (`DataProtectionProvider("LOCAL=user")`) encryption of `{"key":…,"value":…}`; plaintext never touches disk.
Arbitrary string/JSON sizes. `secure.keys` decrypts each blob to read its key name. Values are bound to the
Windows user account; blobs copied to another user cannot be decrypted (ignored by `keys`).

| Method | Params | Result |
| --- | --- | --- |
| `secure.get` | `{key}` | `{value}` — `null` if absent. |
| `secure.set` | `{key, value}` | `true` |
| `secure.remove` | `{key}` | `true` |
| `secure.keys` | — | `{keys:[…]}` |
| `secure.clear` | — | `true` |

---

## 3. File system (`files.*`)

### 3.1 Paths

| Path form | Maps to |
| --- | --- |
| `local:/rel/path` (also `documents:/…`, `appdata:/documents/…`, `appdata:/local/…`) | `ApplicationData.Current.LocalFolder` — persistent app documents |
| `temp:/rel/path` (also `appdata:/temp/…`) | `ApplicationData.Current.TemporaryFolder` — cache / scratch downloads |
| `cache:/rel/path` (also `appdata:/cache/…`) | `ApplicationData.Current.LocalCacheFolder` |
| `music:/rel/path` | `KnownFolders.MusicLibrary` (user's Music library; `musicLibrary` capability). Used as the default download destination `music:/ZygoteMusic` in 1.0.0.2. |
| plain relative `foo/bar` | under `local:` (or under `folderId` when supplied) |
| `pick:<hex>:/rel/path` | folder picked by the user (`StorageApplicationPermissions.FutureAccessList`, token hex-encoded); any depth under it works in mkdir/write/read/copy/list/stat/delete |
| `pick:<hex>` | a picked/saved **file** handle (opaque id) — accepted wherever `path`/`id`/`from` is accepted |
| `C:\…`, `D:\…`, `\\server\share\…` | best-effort absolute Windows path; UWP file-system isolation means only locations the app can already access (typically desktop user files / picker results) work; otherwise `EACCES`/`ENOENT`. Do not rely on raw paths on Mobile. |
| `file:///C:/…` | accepted and converted to the absolute path above |

Normalisation: backslashes → `/`; duplicate slashes collapse; `.` dropped; `..` pops (attempt to escape the root →
`EINVAL`). Returned `path` values are canonical virtual paths (`local:/…`, `temp:/…`, `music:/…`, `pick:<hex>:/…`,
`pick:<hex>` for files) and can be passed back to any method.

Pickers return `pick:` handles; `pickFile` also accepts `toPath` to copy the selection into the app sandbox.

### 3.2 Methods

| Method | Params | Result |
| --- | --- | --- |
| `files.pickFile` | `{multiple?:bool, types?:[".mp3",".lrc"] \| ["*"], startIn?:"music"\|"documents"\|"pictures"\|"downloads"\|"videos"\|"any", toPath?:string}` | `{files:[{id,name,path,size,lastModified,mime,data?}], cancelled}`. `id` = `pick:<hex>` handle; `path` = original filesystem path when the platform exposes it, else the handle; `data` (only with `toPath`) = sandbox copy path `toPath + "/" + name` (parent folders auto-created). Cancelled → `{files:[], cancelled:true}`. |
| `files.pickFolder` | `{startIn?}` | `{folder:{id,name,path,displayPath} \| null, cancelled}`. `folder.path` = `pick:<hex>:/` usable as a prefix. |
| `files.saveFile` | `{suggestedName, types?:[".lrc"], data?, encoding?:"utf8"\|"base64", folderId?}` | `{id, path, name, size, displayPath, cancelled}`; `id` and `path` are both the `pick:<hex>` file handle. With `data`, writes it; without, creates/truncates an empty file (write later via `files.write {id}`). With `folderId` (a `pick:` folder path), skips the picker and saves directly into that folder. Cancelled → `{cancelled:true}`. |
| `files.read` | `{path? \| id?, offset?:0, length?:all, encoding?:"base64"\|"utf8"}` | `{data, encoding, size, offset, bytesRead, eof}`. Base64 is plain (no `data:` prefix). `length` ≤ 8 MB per call; whole-file read ≤ 64 MB. `utf8` decodes lossily for invalid bytes. |
| `files.write` | `{path? \| id?, data, encoding?:"utf8"\|"base64", offset?:number, append?:bool, folderId?}` | `{path, id, size}`. No `offset`/`append` → truncate/replace. `offset:0` → truncate then write. `offset>0` → write at that byte offset (file created if missing; gap zero-filled). `append:true` → append. `data` ≤ 24 MB per call. Base64 chunks must each be valid standalone base64. |
| `files.stat` | `{path? \| id?}` | `{name, path, size, isFolder, lastModified:<unix ms>, mime}`. |
| `files.list` | `{path? \| id?}` | `{path, entries:[{name,path,size,isFolder,lastModified,mime}]}` — folders first, then name (case-insensitive). |
| `files.mkdir` | `{path, folderId?}` | `{path}` — recursive; returns the canonical folder path usable as a prefix. Existing folder → same path; existing file → `EEXIST`. |
| `files.exists` | `{path? \| id?}` | `{exists, isFolder, path}`. |
| `files.delete` | `{path? \| id?}` | `true`; missing → `ENOENT`; refuses to delete a root folder (`local:/`, `temp:/`, `pick:<hex>:/`) with `EINVAL`. Picked/saved files can be deleted by handle. |
| `files.copy` | `{from, to}` | `{path}`. `from` accepts a path or a picked-file `id`. `to` ending with `/` (or naming an existing folder) copies into that folder keeping the source name; otherwise `to` is the destination file/folder path. Files: `StorageFile.CopyAsync` (replace existing). Folders: recursive copy replacing the target folder. |
| `files.move` | `{from, to}` | `{path}` — same destination rules; folder move = recursive copy + delete source (refuses root folders). |
| `files.download` | `{url, path?, folderId?, suggestedName?, headers?, timeoutMs?, jobId?, useProxy?}` | Streams an HTTP(S) GET to disk. Destination: `path` (folder if trailing `/` or existing folder → append file name; else explicit file path), or `folderId` + name, or default `local:/downloads/<name>`. Name priority: `suggestedName` → `Content-Disposition` (`filename*`/`filename`) → URL last segment → `download.bin`. Emits `download.progress`. Returns `{statusCode, bytesWritten, path, name, jobId, contentLength, cancelled?, error?}`. Non-2xx: no file written, `{statusCode, bytesWritten:0, path:null, name, jobId, error}`. Network error: `statusCode:0`, `error`. Cancelled/timed out: `cancelled:true`, partial file deleted. |
| `files.cancelDownload` | `{jobId}` | `{cancelled, jobId}` — cancels the job; the `files.download` call then resolves with `cancelled:true` and removes the partial file. |

`useProxy` is `false` by default for `http.fetch`/`files.download` (see §5).

---

## 4. HTTP proxy (`http.*`)

Native `Windows.Web.Http.HttpClient` — not subject to CORS, supports plain `http` and `https`, custom headers,
cookies (one shared cookie jar per client), redirects, base64 or UTF-8 request/response bodies. Runs on the thread
pool with a hard outer guard; a stalled connection never blocks the UI or other RPCs.

| Method | Params | Result |
| --- | --- | --- |
| `http.fetch` (alias `http.request`) | `{url, method?:"GET", headers?:{name:value}, body?:string, bodyEncoding?:"utf8"\|"base64"\|"none", responseType?:"auto"\|"text"\|"base64", timeoutMs?:30000, followRedirects?:true, useProxy?:false, requestId?:string, maxBytes?:33554432}` | `{ok, status, statusText, url, headers:{lowercase-name:value}, body, bodyEncoding:"utf8"\|"base64", size, contentType}`. `ok` = 2xx. `headers` merges response + content headers (lower-cased names; multi-values joined with `, `). `auto`: UTF-8 for `text/*`, JSON, XML, JavaScript, form-urlencoded, GraphQL or empty bodies; base64 otherwise. Response body cap 32 MB (`maxBytes` can lower it); larger → `{ok:false,status:0,body:"Response too large…"}`. Network failure/timeout/abort → `{ok:false,status:0,statusText:"",url:"",headers:{},body:"<message>",bodyEncoding:"utf8",size:0,contentType:""}` (never an RPC error). Timeout returns after `timeoutMs + 2.5 s` at the latest; `http.abort` returns immediately. |
| `http.abort` (alias `http.cancel`) | `{requestId}` | `{aborted, requestId}` — cancels the in-flight fetch; its `http.fetch` resolves `{ok:false,status:0,body:"Request aborted",…}`. |

Default `User-Agent`: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 ZygoteMusic/1.0`; override with a `user-agent` header. Headers the WinRT stack refuses are skipped silently. `followRedirects` is accepted for compatibility; both clients always follow redirects (WinRT fixes this per filter). `useProxy:true` routes through the Windows/IE proxy using a second client; default is a direct connection because UWP apps are loopback-isolated and cannot reach a local proxy such as `127.0.0.1:7890` (see §5).

---

## 5. Events (native → JS)

| Event | Payload | When |
| --- | --- | --- |
| `window.resized` | `{width, height, scale, insets:{top,right,bottom,left}, orientation, fullscreen}` | Window size / orientation / DPI / visible-bounds changes (debounced ~70 ms), after fullscreen or status-bar changes, and after `app.setStatusBar`/`window.setFullscreen`. |
| `window.visibility` | `{visible:boolean}` | `Window.VisibilityChanged` (app window shown/hidden). |
| `back.pressed` | `{}` | `SystemNavigationManager.BackRequested` (hardware/software back on Mobile, tablet-mode back). The shell always marks it handled and never exits by itself; the web app decides (pop its stack, close a sheet, or `app.exit`). |
| `theme.changed` | `{theme:"dark"\|"light"}` | `UISettings.ColorValuesChanged` when the system theme changes. |
| `download.progress` | `{jobId, bytesWritten, contentLength}` | `files.download`: throttled to ~400 ms while streaming, plus one final event. `contentLength` is `null` when unknown. |

---

## 6. Security model

- **Local content only.** The WebView navigates only to `ms-appx-web://…/Assets/www/…`. `MainPage.OnNavigationStarting`
  cancels every other main-frame navigation; `http`/`https`/`mailto` targets are handed to the system browser via
  `Launcher.LaunchUriAsync`, everything else is dropped. No remote content is ever loaded in the WebView and the
  manifest declares no `ApplicationContentUriRules`.
- **Trusted caller checks.** `ScriptNotify` is accepted only from local `ms-appx(-web)` URIs under `/Assets/www/`
  (or a null calling URI, which local content reports on some builds). The outbox is drained only from the app's
  own WebView; the JS bridge is injected from the staged bundle, not from remote code.
- **No ambient authority for web content.** The bundle gets only the explicit methods above. No `eval` of native
  code, no arbitrary process launch, no registry/filesystem access outside the virtual roots and picker tokens.
  External URLs open in the system browser, not in a privileged context.
- **Pickers and FutureAccessList.** User-selected files/folders are accessed through `StorageApplicationPermissions.FutureAccessList`
  tokens (hex-encoded into `pick:` paths). The app never receives broad library access; `musicLibrary` /
  `removableStorage` are declared only to let pickers and media discovery work naturally on Mobile.
- **Secrets at rest.** `secure.*` uses Windows DPAPI (`LOCAL=user`); plaintext is never written to disk or logs.
  When Debug diagnostics are enabled, `zygote.log` records method names, ids, sizes and error messages — never
  request bodies, tokens or file contents. Release writes no diagnostic log at all.
- **Network.** `internetClient` + `privateNetworkClientServer` (added 1.0.0.2 for LAN sources/proxies) + `musicLibrary`
  + `removableStorage` + `backgroundMediaPlayback`. No loopback server, no raw sockets; all bridge HTTP(S) goes
  through WinRT HttpClient. Local-proxy loopback is deliberately not bypassed (impossible without an admin
  loopback exemption); the host firewall may still block LAN connections from the AppContainer.
- **Remote images / desktop lyric (web layer, 1.0.0.2).** `Image` and `DynamicBackground` fetch remote http(s)
  artwork through `http.fetch` (base64 → `data:` URL) because direct `<img src>` requests are unreliable in the
  UWP WebView. `shims/player/desktop-lyric-overlay.mjs` installs `window.__ZYGOTE_DESKTOP_LYRIC__` (in-app
  floating lyric layer; not an OS always-on-top window) implementing the same show/hide/setLyric/play/pause/
  setColor/setAlpha/…/addListener contract described in `windows/web/shims/player/README.md`.

---

## 7. Limits & platform caveats

| Area | Limit / caveat |
| --- | --- |
| Transport | JS→native single request ≤ ~600 KB (keep `files.write` chunks at 360 KB raw). Native→JS messages > 480 KB are chunked automatically; JS reassembles. |
| `files.read` | `length` ≤ 8 MB per call; whole-file ≤ 64 MB; larger files must be read in offset/length chunks. |
| `files.write` | `data` ≤ 24 MB per call; base64 chunks valid individually. |
| `http.fetch` | Response ≤ 32 MB; use `files.download` for larger media. Timeout resolution ≤ `timeoutMs + 2.5 s`; the underlying WinRT operation may linger if the stack ignores cancellation. |
| `http.fetch`/`files.download` networking | On the test host the machine's internet is only reachable through a local proxy (`127.0.0.1:7890`); UWP loopback isolation blocks that proxy and the app's direct WinRT connections to the public internet hang (curl direct works, so this is a packaged-app network policy/firewall restriction in the test environment, not the bridge). In this environment `http.fetch` therefore returns `{ok:false,status:0,body:"Request timed out…"}` after the guard, without blocking other RPCs. On a normal desktop/mobile with direct internet, `http.fetch`/`files.download` use the direct path. `useProxy:true` works for LAN proxies, not loopback proxies. |
| Clipboard | UWP denies `Clipboard.SetContent` unless the app is in the foreground; the bridge returns `ECLIPBOARD`. Verified in the placeholder selftest only when the window is foregrounded. |
| Notifications | Toast APIs need package identity (present). On desktop toasts can be suppressed by Focus Assist / notification settings; `show` still succeeds. `id`-based cancel uses a SHA-1-derived tag (16 hex chars) + group `zygote`. |
| Share | `DataTransferManager.ShowShareUI()` opens the system share UI; automation cannot complete the share sheet. |
| Pickers | `FileOpenPicker`/`FolderPicker`/`FileSavePicker` work in a UWP XAML app without HWND interop; on a non-interactive desktop session they block waiting for user input. |
| Status bar / fullscreen | `StatusBar` lives in `Windows.Phone.PhoneContract` (added as an explicit SDK reference; methods isolated in `MobileStatusBar` so desktop never JITs phone-contract types). On desktop `app.setStatusBar` returns `supported:false`; fullscreen uses `ApplicationView.TryEnterFullScreenMode`. |
| Media | No native `media.*` metadata methods: the web shims read/write ID3/FLAC/OGG/MP4 tags in JS over `files.read`/`files.write` chunks. Audio playback uses HTML5 `<audio>` in EdgeHTML (codec support depends on the OS: MP3/AAC/WAV/FLAC on 1703+; some formats may be unsupported). Background audio is best-effort: `backgroundMediaPlayback` capability is declared, but WebView HTML audio is not guaranteed to continue when the app is suspended. |
| Release build | Built as IL (`UseDotNetNativeToolchain=false`): the VS2017 .NET Native toolchain (`ilc.exe`) is not installed on this machine. IL packages run on desktop; for Store/Mobile distribution re-enable .NET Native with `UseDotNetNativeToolchain=true` after installing that VS component (and keep `Properties/Default.rd.xml`). |
| Windows 10 Mobile 1703 | MinVersion is 10.0.15063.0 (the SDK's XAML compiler exists only for 15063/19041; the VS targets select the TPMinV compiler, so 14393 would need an extra override). EdgeHTML 15 on Mobile lacks some CSS/JS features; the web build's legacy pipeline (`legacy` agent: flattened CSS without `@layer`, ShadowRoot/MediaQueryList/ResizeObserver/Promise polyfills, classic IIFE script) is required and is what the UWP build stages. No physical 15063 device was available for runtime testing; compatibility is by API/contract checks and the legacy bundle design. |
| Localisation | `DefaultLanguage` en-US; manifest `Resource Language="x-generate"`. `locale.get` reflects the OS language list. |

---

## 8. Version history

- **v1** (initial): outbox drain transport + ScriptNotify fallback, outbound chunking, app/window/system/device/locale,
  clipboard/share/notifications, storage/secure, files.* (including pickers, chunked read/write, copy/move, streamed
  download with progress/cancel), http.fetch/abort with hard guard, diagnostic logging. JSON handled by the
  dependency-free `Bridge/MiniJson.cs` DOM (Newtonsoft.Json 11/12/13 all hit a `MethodAccessException` in the UWP
  runtime when `JToken.ToString` first initialised `JsonWriter`, so it was removed entirely).

---

## 9. Native audio (v1.0.0.13, capability `audio`)

The UWP shell can own playback through `Windows.Media.Playback.MediaPlayer` so audio keeps playing in
the background (`backgroundMediaPlayback`) and remains controllable from the system media card. The web
player detects capability `audio`, installs an HTMLAudioElement-compatible adapter
(`windows/web/shims/player/native-audio.mjs`) and sends:

| Method | Params | Result / notes |
| --- | --- | --- |
| `audio.load` | `{url}` | Resolves `http(s)://`, `ms-appx:///`, `local:/temp:/cache:/pick:/music:`, absolute paths and `file:///`; sets the MediaPlayer source without auto-play. Returns `audio.getState`. |
| `audio.play` / `audio.pause` / `audio.stop` | — | Controls the native player. `stop` clears the source and emits `state:"idle"`. |
| `audio.seek` | `{positionMs}` | Seeks the native player (clamped to the known duration). Emits `audio.state` with `seeked:true`. |
| `audio.configure` | `{volume?, rate?}` | Volume 0..1 and playback rate 0.25..4. |
| `audio.getState` | — | `{state, opened, positionMs, durationMs, bufferedMs, volume, rate, error, hasSource, source}`. |

Event `audio.state` (native → JS) carries `{state, positionMs, durationMs, bufferedMs, rate, volume, error, seeked?}`.
States: `idle | opening | opened | buffering | playing | paused | ended | error`. The web engine maps them to
`loadedmetadata / durationchange / canplay / playing / pause / waiting / ended / error / timeupdate / seeked`.

- `MediaSessionHost` remains the only SMTC owner (`MediaPlayer.CommandManager.IsEnabled=false`). Media-key
  play/pause/stop/seek are applied directly to the native player and refresh SMTC before the `media.button`
  event is forwarded to the web queue; next/previous still go through the web player.
- If `MediaPlayer` fails before opening a source (`SourceNotSupported`, etc.), the web engine falls back once
  to the WebView `HTMLAudioElement` and retries the current track through the normal blob resolver
  (`playable-url.ts`). `__ZYGOTE_NATIVE_AUDIO_ACTIVE__` is set to `false` during fallback.
- `ExtendedExecutionSession` stays active while the state is playing/buffering/connecting; `audio.state` also
  keeps the web player progress/SMTC timeline updated while the WebView is alive.
