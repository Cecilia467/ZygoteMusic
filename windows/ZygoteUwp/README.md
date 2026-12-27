# Zygote Music — UWP shell

A native C#/XAML Universal Windows Platform app that hosts the ported Zygote Music web bundle in a full-window
in-process **EdgeHTML `WebView`** and exposes a secure JSON bridge to it. One project targets both
**Windows 10 Mobile 1703 (build 15063) and later** and **desktop Windows 10/11 (x64, x86)**. No WebView2, no
Electron, no `AddWebAllowedObject`, no remote content inside the WebView.

- Target framework: UAP, `TargetPlatformVersion 10.0.15063.0`, `TargetPlatformMinVersion 10.0.15063.0`
- Package identity: `ZygoteMusic.UWP` · display name **Zygote Music** · publisher `CN=Zygote Music Dev` (dev cert)
- Capabilities: `internetClient`, `musicLibrary`, `removableStorage`, `backgroundMediaPlayback`
- Architectures: **x64**, **x86**, **ARM** (ARM = Windows 10 Mobile); packages produced per architecture plus an `.appxbundle`

---

## 1. Layout

```
windows/
  ZygoteUwp/
    ZygoteUwp.csproj              # VS2017 UWP project (PackageReference: Microsoft.NETCore.UniversalWindowsPlatform 6.2.14 only)
    Package.appxmanifest          # identity, tiles/splash, capabilities, Mobile PhoneIdentity
    App.xaml / App.xaml.cs        # Application entry, crash log
    MainPage.xaml / MainPage.xaml.cs  # WebView host, navigation policy, outbox drain, events, diagnostics
    Bridge/
      MiniJson.cs                 # dependency-free JSON DOM/parser/writer (see note below)
      BridgeDispatcher.cs         # JSON-RPC dispatch, error mapping, responses
      BridgeHost.cs               # app/window/system/device/locale/clipboard/share/notifications/log
      BridgeHost.Storage.cs       # storage.* (kv files) + secure.* (DPAPI)
      BridgeHost.Files.cs         # files.* + virtual path resolver + pickers
      BridgeHost.Http.cs          # http.fetch/abort + files.download/cancelDownload
      MobileStatusBar.cs          # isolated Windows.Phone.PhoneContract StatusBar wrapper
    host/zygote-uwp-host.js       # synchronous host marker + console/error capture + outbox stub
    placeholder/index.html        # bridge self-test page, used when windows/web/dist is absent or -UsePlaceholder
    Assets/                       # generated tile/splash/logo PNGs (scripts/uwp/generate-assets.py)
    Assets/www/                   # STAGED web bundle (gitignored; produced by build.ps1)
    BRIDGE.md                     # full bridge protocol / method reference / security model / limits
  scripts/uwp/
    build.ps1                     # stage bundle + restore + build/package/sign x64/x86/ARM + bundle + checksums
    run.ps1                       # register loose layout, launch, tail zygote.log when present (Debug only)
    generate-assets.py            # regenerate tile/splash icons from the iOS 1024px app icon (needs Pillow)
    .signing/                     # gitignored dev cert (PFX/CER/thumbprint) created on first build
  package/                        # build artifacts (gitignored), screenshots/ + README.md (kept)
  web/                            # ported web app + bridge client + dist/ (owned by the web team)
```

**Why `MiniJson.cs` instead of Newtonsoft.Json?** Newtonsoft.Json 13.0.3, 12.0.3 **and** 11.0.2 all threw
`System.TypeInitializationException: Newtonsoft.Json.JsonWriter … MethodAccessException … EnumUtils … Enumerable.Cast<EnumMemberAttribute>`
in this UWP process the first time `JToken.ToString()` ran (both Debug IL and the same on the UWP runtime). The
bridge therefore ships a small self-contained JSON DOM/parser/writer (~650 lines) with the same `JObject`/`JArray`/
`JToken` shapes used by the bridge. The app has **no third-party runtime dependencies** beyond the UWP framework.

---

## 2. Build

Prerequisites (all present on this machine):

- Visual Studio 2017 (or Build Tools 2017) MSBuild 15.9 — located at `D:\Apps\VS2017\MSBuild\15.0\Bin\MSBuild.exe`
  (the script also probes the default VS2017 install paths; override with `-MSBuildPath`).
- Windows 10 SDK **10.0.15063.0** (XAML compiler + `signtool.exe`/`makeappx.exe`; override with `-SignToolPath`/`-MakeAppxPath`).
  The SDK is found through `HKLM\SOFTWARE\Microsoft\Windows Kits\Installed Roots\KitsRoot10` (`D:\Windows Kits\10\`).
- Internet access **once** for the first NuGet restore (`Microsoft.NETCore.UniversalWindowsPlatform 6.2.14`; already in
  `%USERPROFILE%\.nuget\packages` on this machine). No other packages are needed.
- No administrator rights are required to build: the dev signing certificate is created in `Cert:\CurrentUser\My`,
  exported passwordless to `windows\scripts\uwp\.signing\ZygoteUwp_TemporaryKey.pfx` and its public part trusted in
  `Cert:\CurrentUser\TrustedPeople` (enough for building and loose registration only). Installing the signed package on
  any PC needs the certificate in the Local Machine stores, which requires administrator rights once; use
  `windows\package\install.cmd`.

```powershell
# Full release build: stages windows\web\dist, builds x64 + x86 + ARM, signs, bundles, checksums
powershell -ExecutionPolicy Bypass -File windows\scripts\uwp\build.ps1

# Debug x64 only (fast iteration; ~8 MB appx)
powershell -ExecutionPolicy Bypass -File windows\scripts\uwp\build.ps1 -Configuration Debug -Architectures x64 -SkipBundle

# Stage the built-in bridge self-test page instead of the web bundle
powershell -ExecutionPolicy Bypass -File windows\scripts\uwp\build.ps1 -Configuration Debug -Architectures x64 -SkipBundle -UsePlaceholder
```

`build.ps1` parameters: `-Configuration Debug|Release` (default `Release`), `-Architectures x64,x86,ARM` (default all),
`-UsePlaceholder`, `-SkipRestore`, `-SkipBundle`, `-NoSign`, `-MSBuildPath`, `-SignToolPath`, `-MakeAppxPath`.
It sets `MSBUILDDISABLENODEREUSE=1` and `/nr:false` so no MSBuild worker processes linger after the build.

### What the build does

1. **Stage** — `windows/web/dist/*` → `windows/ZygoteUwp/Assets/www` (placeholder page if dist is missing).
   Copies `host/zygote-uwp-host.js`, injects `<script src="./zygote-uwp-host.js"></script>` as the first script in
   `index.html`, injects a parse-time `window.external.notify` capture at the end of `<body>`, and appends a
   content-hash cache-buster to `./assets/app.js` and `./assets/style.css` (`?v=<sha256-10>`), because ms-appx-web
   content can otherwise be served from the WebView cache across rebuilds of the same package version.
2. **Restore** — `MSBuild /restore` (skipped with `-SkipRestore`).
3. **Build + package** per architecture with `/p:GenerateAppxPackageOnBuild=true /p:AppxBundle=Never /p:AppxPackageSigningEnabled=false`.
   Release is built as **IL** (`UseDotNetNativeToolchain=false`): this machine has no .NET Native toolchain
   (`ilc.exe` absent), so Store/AOT compilation is not available here. Debug and Release both run on desktop.
4. **Sign** each `.appx` with `signtool sign /fd SHA256 /f .signing\ZygoteUwp_TemporaryKey.pfx` (no timestamp server;
   the dev cert is not trusted by a public root).
5. **Bundle** — `makeappx bundle` packs the x64/x86/ARM `.appx` files into `ZygoteMusic_<version>_<Configuration>.appxbundle`
   (signed the same way) when all three architectures are built. The bundle is built in a private `%TEMP%` workspace
   with `makeappx` stdout/stderr redirected to files and a 180 s timeout (no `/v`, no PowerShell pipe — piping verbose
   makeappx output can hang in background-hosted runs), signed there under its real `.appxbundle` name, then copied
   over the package in `windows\package\`. Note: `makeappx` rewrites embedded package signatures, so embedded appx
   hashes differ from the standalone signed appx files while their contents are identical.
6. **Copy** artifacts to `windows\package\ZygoteMusic_<version>_<arch>_<Configuration>.appx`, copy the framework
   dependencies MSBuild resolved into `windows\package\Dependencies\<arch>\` (`Microsoft.VCLibs.140.00` and
   `Microsoft.NET.CoreRuntime.1.1`; Debug uses `Microsoft.VCLibs.140.00.Debug`), and write
   `windows\package\SHA256SUMS.txt` (including the dependency files), print a summary.
7. **Zip** every build into `windows\package\ZygoteMusic_<version>_<Configuration>[_<arch>].zip`. The archive has a
   top-level folder of the same name and contains the artifacts from this build, `Dependencies\<arch>\` with the
   framework packages, `ZygoteUwp_TemporaryKey.cer` (when signed), `install.ps1`, `install.cmd`, `README.md`,
   `BUILD-INFO.txt`, and a zip-specific `SHA256SUMS.txt`.
   A failed zip creation fails the build.

Outputs:

| File | Notes |
| --- | --- |
| `windows\package\ZygoteMusic_1.0.0.9_x64_Release.appx` | desktop x64 (verified: runs, silent, ~416 MB working set at 11 s; QuickJS 野花 init succeeded, state preserved) |
| `windows\package\ZygoteMusic_1.0.0.9_x86_Release.appx` | desktop x86 |
| `windows\package\ZygoteMusic_1.0.0.9_ARM_Release.appx` | Windows 10 Mobile (ARM) |
| `windows\package\ZygoteMusic_1.0.0.9_Release.appxbundle` | x64 + x86 + ARM bundle (upgrades 1.0.0.8/1.0.0.7/1.0.0.6/1.0.0.5/1.0.0.4/1.0.0.3/1.0.0.2/1.0.0.1/1.0.0.0 in place) |
| `windows\package\ZygoteMusic_1.0.0.9_x64_Debug.appx` | Debug x64 build (same final dist; diagnostics/scenario channel only in Debug; `perf.flag` disables diagnostics) |
| `windows\package\SHA256SUMS.txt` | SHA-256 of every artifact currently in the folder |
| `windows\package\Dependencies\<arch>\*.appx` | Microsoft-signed framework dependencies (VCLibs + .NET CoreRuntime) required by the generated AppxManifest |
| `windows\package\ZygoteMusic_<version>_Release.zip` / `..._Debug_x64.zip` | distribution zip for each build (artifacts + Dependencies + certificate + installers + README + BUILD-INFO + checksums) |

MSBuild's intermediate `AppPackages\` and `bin\`/`obj\` folders stay under `windows\ZygoteUwp\` (gitignored).

---

## 3. Install & run

### A. Development: loose layout (used for all verification here)

Developer Mode is enabled on this machine (`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock\AllowDevelopmentWithoutDevLicense = 1`).
The project mirrors `Assets\**` into `bin\<arch>\<config>\Assets` (`CopyAssetsToLooseLayout` target) so the loose
layout is complete. `run.ps1` registers it, launches it, waits, and prints the diagnostics log:

```powershell
powershell -ExecutionPolicy Bypass -File windows\scripts\uwp\run.ps1 -Platform x64 -Configuration Debug -WaitSeconds 16
# or -Configuration Release after a Release build; add -NoLaunch to only register
```

Under the hood: `Add-AppxPackage -Register windows\ZygoteUwp\bin\x64\Debug\AppxManifest.xml`, then
`explorer.exe shell:AppsFolder\ZygoteMusic.UWP_mqjpkjh1qkpxa!App`. Loose registration needs no certificate trust.

### B. Signed `.appx` / `.appxbundle` (sideload)

The packages are signed with the self-signed dev certificate `CN=Zygote Music Dev`
(thumbprint `515C0CC2F68E5517FAA1E295D3C5D76E1DD82F67`, `windows\scripts\uwp\.signing\ZygoteUwp_TemporaryKey.cer`).
Windows only installs a package whose signing root it trusts in the **Local Machine** stores:

- **Recommended: `windows\package\install.cmd`** (or `powershell -ExecutionPolicy Bypass -File windows\package\install.ps1`).
  It requests elevation (UAC) **only for the certificate-trust step**, imports `ZygoteUwp_TemporaryKey.cer` into
  `LocalMachine\Root` and `LocalMachine\TrustedPeople`, then returns to the original (non-elevated) user context to
  verify the package signature, install any missing framework packages from `Dependencies\<arch>\`, and install the
  newest signed package with `Add-AppxPackage`. This avoids installing the app only for a different administrator
  account when UAC asks for another account's credentials. An older installed version is upgraded in place; the same
  version is first removed with `-PreserveApplicationData` so the signed package replaces a loose-layout registration
  without losing settings. `install.cmd` passes `-Launch`, so the app starts automatically after installation; use
  `-Package` to pick a specific `.appx`.
- **Manual (Administrator PowerShell):**

  ```powershell
  Import-Certificate -FilePath windows\package\ZygoteUwp_TemporaryKey.cer -CertStoreLocation Cert:\LocalMachine\Root
  Import-Certificate -FilePath windows\package\ZygoteUwp_TemporaryKey.cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople
  $deps = (Get-ChildItem windows\package\Dependencies\x64\*.appx).FullName
  Add-AppxPackage -Path windows\package\ZygoteMusic_1.0.0.16_Release.appxbundle -DependencyPath $deps
  ```

  Or double-click the `.cer` → Install Certificate → **Local Machine** → **Trusted Root Certification Authorities**
  → Finish, then repeat for **Trusted People**. Importing into `CurrentUser\TrustedPeople` alone is **not** enough for
  AppX deployment; `CurrentUser\Root` is also ignored by the deployment service (tested on Windows 10 19045: still
  `0x800B0109`).
- **Errors `0x800B010A` / `0x800B0109`** ("certificate chain … not trusted"): the signing root is not trusted on that
  PC. Run `install.cmd` as above, or use loose registration if you cannot obtain administrator rights.
- **Error "应用安装程序无法安装包相关项" / `0x80073CF3`:** the PC is missing the framework packages declared by the
  generated AppxManifest (`Microsoft.VCLibs.140.00` or its Debug variant, and `Microsoft.NET.CoreRuntime.1.1`). Use
  `install.cmd`, which installs the matching architecture packages from `Dependencies\<arch>\` first. Double-clicking
  the `.appxbundle` directly may not pick up the `Dependencies` folder; install `Dependencies\<arch>\*.appx` manually
  (or run `install.ps1`) before the app.
- **Installed but the app does not open / no reaction:** use the Release zip and run the new `install.cmd` again. Older
  scripts ran the entire install elevated; if UAC used a different administrator account, the app was installed only
  for that account. Release now writes minimal launch diagnostics to
  `%LOCALAPPDATA%\Packages\ZygoteMusic.UWP_mqjpkjh1qkpxa\LocalState\zygote-startup.log` (`OnLaunched`, `MainPage
  loaded`, navigation completion, fatal activation/navigation errors); on Windows 10 Mobile retrieve the same file from
  the package's `LocalState` via Device Portal/file access. Also check Task Manager for `ZygoteUwp` and Event Viewer →
  Windows Logs → Application for `Application Error` / `AppModel` entries.
- **Loose layout without certificate trust:** with Developer Mode enabled and a local build present, run
  `powershell -ExecutionPolicy Bypass -File windows\scripts\uwp\install.ps1 -Loose` (or `npm run uwp:run`). It
  registers `bin\x64\<config>\AppxManifest.xml`, installs any missing bundled framework packages, and does not touch
  certificate stores.
- **Windows 10 Mobile 1703 device:** `install.cmd`/`install.ps1` are desktop-only (they need UAC and the Local Machine
  certificate stores), so install manually on the phone:
  1. Check Settings → System → About → More info: the OS build must be at least `10.0.15063.0` (1703; later 15254 is
     fine). The package manifest's MinVersion is 15063.
  2. Enable Developer Mode in Settings → Update & security → For developers.
  3. Copy `ZygoteMusic_1.0.0.16_ARM_Release.appx`, `ZygoteUwp_TemporaryKey.cer`, and
     `Dependencies\ARM\Microsoft.VCLibs.ARM.14.00.appx` + `Dependencies\ARM\Microsoft.NET.CoreRuntime.1.1.appx` to the
     phone (USB/MTP to Downloads or an SD card, OneDrive, or email). Windows 10 Mobile is 32-bit ARM: do not use the
     x64/x86 packages. The architecture-neutral `ZygoteMusic_1.0.0.16_Release.appxbundle` is an alternative if the ARM
     `.appx` does not open.
  4. Open the `.cer` from File Explorer on the phone (or an email/OneDrive attachment), verify the issuer
     `Zygote Music Dev` and thumbprint `515C0CC2F68E5517FAA1E295D3C5D76E1DD82F67`, and tap Install / 安装证书. If the
     file viewer has no Install button, try opening the `.cer` from email or OneDrive rather than a browser preview.
  5. If the phone reports missing frameworks, tap the two ARM dependency `.appx` files first and install them (Microsoft
     signed, no certificate import needed; skip any that are already installed).
  6. Tap `ZygoteMusic_1.0.0.16_ARM_Release.appx` → Install. The same publisher/family upgrades in place and keeps data;
     a package from a different publisher must be uninstalled first (losing its data).
  If the certificate error persists, confirm the matching `.cer`, remove any earlier wrong certificate, and set the
  phone date/time to automatic. As a fallback, enable Device Portal on the phone and deploy the ARM package from a PC
  browser (the certificate must still be trusted on the phone). Real Windows 10 Mobile hardware is not available here:
  the ARM package compiles and is signed, but installation/launch/playback on a phone has not been device-tested.
- **Store / production:** replace the dev certificate with a real code-signing certificate (set
  `PackageCertificateKeyFile`/thumbprint accordingly, update `Publisher` in `Package.appxmanifest`), rebuild, and
  ideally install the .NET Native toolchain so Release is AOT-compiled. Do not distribute the `.signing` dev key.

The signed packages are built and signed successfully. `Get-AuthenticodeSignature` reports `Valid` once the root is
trusted; `Add-AppxPackage -Path` additionally requires the Local Machine stores described above. The `.appx` payload
contains
`Assets/www/index.html` + `assets/app.js` + `assets/style.css` + `zygote-uwp-host.js`, the tile/splash PNGs, the XBFs,
and the runtime DLLs.

---

## 4. Runtime behaviour

### Startup

1. `App.OnLaunched` creates a `Frame` with `MainPage` and activates the window.
2. `MainPage.OnPageLoaded` captures the UI dispatcher, creates `BridgeHost`, wires window/visibility/back/DPI events,
   sets the desktop window title and (desktop only) a DPI-aware preferred launch size: 1200×820 DIPs at 100%,
   clamped to the screen minus 80 DIPs at high DPI (e.g. 250% → ~688×400 DIPs). Mobile ignores this.
3. `AppWebView.Navigate("ms-appx-web:///Assets/www/index.html")`.
4. The staged `index.html` loads `zygote-uwp-host.js` first (host marker, console/error capture, outbox stub), then
   the classic bundle (`<script defer src="./assets/app.js?v=…">`).
5. `NavigationCompleted` reveals the WebView, injects/refreshes the host marker, starts the **outbox drain loop**
   (30 ms idle poll; also started at `DOMContentLoaded`) and runs page-state diagnostics at +0.9 s / +2.6 s /
   +5.2 s / +9.5 s (logged only when the state changes; each probe has a 5 s timeout).
6. The web app's first bridge request (`storage.get @font_size`, then the rest of boot) is queued in the outbox
   when `window.external.notify` is unavailable and drained by the shell.

### Navigation policy

Only `ms-appx-web://…/Assets/www/…` (and `ms-appx`) URLs are allowed in the WebView. Any other main-frame
navigation is cancelled; `http`/`https`/`mailto` targets are opened in the system browser with `Launcher.LaunchUriAsync`;
other schemes are dropped. Links that should open externally from the web app can also call `system.openUrl`.

### Back button

`SystemNavigationManager.BackRequested` is always marked handled and forwarded as the `back.pressed` event; the shell
never exits on back by itself. The web app pops its navigation stack or calls `app.exit` when appropriate.

### Events

`window.resized` (Window.SizeChanged / ApplicationView.VisibleBoundsChanged / DisplayInformation.DpiChanged, debounced
70 ms), `window.visibility`, `back.pressed`, `theme.changed` (UISettings.ColorValuesChanged), `download.progress`.
Events fired before `NavigationCompleted` are dropped; responses are always delivered (the page can send its first
request before `NavigationCompleted`).

### Diagnostics

**Debug builds only** (`#if DEBUG`; `BridgeHost.DebugLoggingEnabled`): `%LOCALAPPDATA%\Packages\ZygoteMusic.UWP_mqjpkjh1qkpxa\LocalState\zygote.log` —
`shell:`, `bridge: request …`, `bridge: <method> -> ok/error`, `page[…]` probes (`bootErrors`, `rootChildren`,
`text` excerpt, marker/capabilities, `outbox` depth) and `selftest:` lines. Rotates at 512 KB to
`zygote.prev.log`; `zygote-crash.log` holds unhandled XAML exceptions (Debug only). `log.read`/`log.write`
bridge methods return empty/no-op in Release. Release builds do not write the verbose `zygote.log`, but they do write
a minimal `zygote-startup.log` (activation, `MainPage loaded`, navigation completion, fatal activation/navigation
errors; capped at 128 KB). Release deletes `zygote.log`, `zygote.prev.log` and `zygote-crash.log` on startup, and
keeps `zygote-startup.log` for diagnosing "installed but does not open". The web side no longer mirrors
`console` into `__ZYGOTE_CONSOLE__`/`__ZYGOTE_HOST_LOGS__`; runtime errors after boot no longer show the red
`#boot-error` overlay (it is reserved for boot failures before navigation mounts).

**UI selftest (Debug only):** create `LocalState\selftest.flag`, launch `run.ps1 -Configuration Debug`. Once
the page is ready the shell dispatches `mousedown → mouseup → click` to visible buttons (licence accept ×5,
My/Settings/General tabs, Translucent-mode checkbox, Music API Management dialog) and logs state/errors to
`zygote.log`. It is compiled out of Release. See [BRIDGE.md](BRIDGE.md) §1.5.

---

## 5. Verification performed

Environment: Windows 10 Pro 19045 x64, display at 250% scaling, VS2017 MSBuild 15.9.30, Windows SDK 10.0.15063.0,
Developer Mode on, non-admin user, no physical Windows 10 Mobile device.

| Check | Result |
| --- | --- |
| NuGet restore (`MSBuild /t:Restore`) | OK — `Microsoft.NETCore.UniversalWindowsPlatform 6.2.14` (Newtonsoft removed) |
| Debug x64 build + signed appx | OK — `ZygoteMusic_1.0.0.9_x64_Debug.appx` 9.36 MB (9,357,097 B), hash `4e4cfc11…`, built 2026-12-27 14:28:28 from the final dist |
| Release x64/x86/ARM build + signed appx + `.appxbundle` | OK — v1.0.0.9: x64 8.90 MB (`06bff686…`), x86 8.74 MB (`b369e0f2…`), ARM 8.45 MB (`92029f0c…`), bundle 26.10 MB (`6dd5f0ba…`), all signed, built 2026-12-27 14:27; see `windows\package\README.md` for full hashes/evidence |
| Loose registration (`Add-AppxPackage -Register`) | OK |
| Signed appx install (`Add-AppxPackage -Path`) | Blocked in this session: `0x800B0109` root trust (non-admin, no interactive cert prompt). See §3B. |
| Bridge self-test (placeholder page) | 12–13 checks pass: ping, app.info, window.getInfo, device.info, locale.get, storage set/get/remove, secure set/get/remove (DPAPI), files utf8 write/read/stat/list/delete, base64 chunked write/read, notifications.show, window.getInfo after. Clipboard write returns `ECLIPBOARD` when the app is not foreground; http.fetch times out (environment network, see below). |
| Real bundle in UWP WebView (Debug x64, final dist 2026-12-27 04:46:40, loose layout) | **Boots and renders**: Home + licence overlay; `bootErrors: []`, `rootChildren: 1`, `bootSplash` removed. Final dist: `app.js` 2,149,656 B sha256 `f0bc046130d90fe6…`, `style.css` 20,086 B sha256 `0c42578a6f91a81a…`, byte-identical to `windows\web\dist` and the Release layout. `index.html` references `app.js?v=f0bc046130` / `style.css?v=0c42578a6f`. |
| Real EdgeHTML 18 button interaction (Debug UI selftest, v1.0.0.1, 04:56) | **PASS** — exactly one `lxm.PactModal` overlay; 5 `mousedown → mouseup → click` sequences on 接受 dismiss it (`nav=[]`, `accepts=""`) and persist `common.isAgreePact=true`; My/Settings/General tabs navigate; Translucent-mode checkbox toggles; Music API Management dialog opens (body text contains `Music API Management (EXPERIMENTAL)`); `errors=[]` throughout. Evidence: `windows\package\evidence\debug-ui-selftest.log`. |
| Storage race (second launch) | Fixed: `storage.get`/`secure.get` are serialized with writes/deletes and return `null` for missing keys. Earlier `storage error[removeData]/[saveData] … HRESULT 0x80070002` no longer appears in the final Debug selftest run (`errors=[]`, no `storage.get failed` lines). |
| Screenshot | `windows\package\screenshots\debug-x64-real-bundle-home.png` — real window from an earlier Debug boot (21:54, before the registerScreens fix): Home UI + licence overlay. The desktop session was locked during this fix session, so no new screenshot; final evidence is the logs/tests above. |
| Release loose launch | **Verified** on final Release x64 v1.0.0.1 build (04:54:45): process running, title `Zygote Music`, and **no diagnostic logs written** (`LocalState` empty; stale `zygote.log` removed on startup). Evidence: `windows\package\evidence\release-x64-silent-launch.txt`, `release-x64-loose-run.log`. |
| **v1.0.0.2 interaction fixes (real EdgeHTML 18, Debug x64 scenarios)** | **PASS** — dialog card bg `rgb(20,20,20)` + title `rgb(244,244,244)` after root-variable sync; artwork-mode vars `panel rgba(20,20,20,0.78)` / `popover rgba(20,20,20,0.98)` / `surface rgba(28,28,28,0.88)`; 25 bridged images loaded, visible RNW background `opacity:1`; text-align `left` except explicit bottom-nav `.text-center`; custom source init `window.lx.apis=["kw"]`; row menu 播放/下载/…; full download to `Music\ZygoteMusic\我偏要 - 张碧晨.mp3` (124,647 B); desktop lyric overlay via settings (real lyrics, lock `pointer-events:none`, disable removes); 收藏歌单 + 我的列表 drawer. Details: `windows\package\evidence\fix-verification-0606.md`. Release x64 v1.0.0.2 loose launch 06:54 silent (no log files, original user state restored): `release-x64-silent-launch.txt`. |
| **v1.0.0.3 performance (real EdgeHTML 18, Debug x64 with `perf.flag` diagnostics off)** | **PASS** — idle CPU 0.08 s/5 s (~1.6%, baseline 0.20 s/5 s); Home working set 343 MB, playlist detail with 30 blob covers 379–432 MB; final Release 1.0.0.3 working set ~331 MB at launch (1.0.0.2 baseline 1,106.8 MB); `storage.get` 1.7 ms cached / 10 parallel 31.8 ms; idle rAF avg 16.2 ms; 榜单 83 ms, 歌单 338 ms; 歌单 grid scroll avg 16.1 ms/p95 18.9 ms; playlist detail scroll avg 17.8 ms/p95 22 ms (was p95 34.6 ms); search first 20 rows 572 ms; 28–30 `blob:` style elements, 0 `data:`. Details: `windows\package\evidence\performance-optimization-0606.md`. |
| **v1.0.0.4 flowing blur + source import (real EdgeHTML 18, Debug x64)** | **PASS** — canvas pre-blur PNG 160×160 (29,574 B, adjacent-pixel diff 1.13); CSS layers `zygote-bg-spin` 64 s / `zygote-bg-spin-rev` 44 s + `zygote-bg-glow` 8 s with transforms/opacity changing; 0 direct `http` bg; animated idle CPU 0.16 s/5 s (~3.2%), working set 342.9 MB. Offline import: `FileOpenPicker` no longer throws (was `ArgumentException 参数错误` from `Unspecified` start location), native 打开 dialog appears; post-picker flow with real BOM+blank-line script → `Local BOM Import Test v1.2.3` in list + kv + 导入成功. Online: dialog + stubbed-fetch import works; real external HTTPS unreachable from this UWP AppContainer (raw GitHub resets, unpkg/jsDelivr/ghproxy/baidu timeout, loopback proxy isolated) → added system-proxy + mirror fallbacks and a pasted-script textarea; real UWP pasted-script import → `Pasted Script Import Tes... v2.0.0` in list + kv + 导入成功. Release x64 v1.0.0.4 loose launch 08:12 silent, user state restored, working set ~333 MB. Details: `windows\package\evidence\blur-import-verification-0606.md`. |
| **v1.0.0.5 translucent design restored (real EdgeHTML 18, Debug x64)** | **PASS** — root vars `--c-panel/--c-surface/--c-primary/--c-selected: transparent`, `--c-popover: rgba(20,20,20,0.94)`, `--c-border-background: rgba(255,255,255,0.32)`, `--c-overlay/--c-drawer-overlay: rgba(0,0,0,0.82)`, `--c-font: #f4f4f4`; Home 33 transparent backgrounds; only non-transparent backgrounds are page root `rgb(20,20,20)`, full-screen shade `rgba(8,9,14,0.66)` at `[0,0,1152,864]`, 1 px divider and 2 px foreground progress line; dialog card `rgba(20,20,20,0.94)`, scrim `rgba(0,0,0,0.82)`, title `rgb(244,244,244)` left. Release x64 v1.0.0.5 loose launch 08:18 silent, user state restored, working set ~319 MB. Details: `windows\package\evidence\translucent-design-0606.md`. |
| **v1.0.0.6 self-audit fixes (real EdgeHTML 18, Debug x64)** | **PASS** — desktop lyric default 24px/opacity 1, adjusted 0.4/68px/15%; offset/hour/duplicate seek highlights correct; drag top 50 survives line change; toggle fade opacity 0→1; localized empty text. Resource Cache 2.00 KiB → 0 B and temp dir deleted. Backup export write failure shows “歌单导出失败: disk full (simulated)” (no success toast). Android-only player rows hidden. Details: `AUDIT.md`, `windows\package\evidence\audit-fixes-0606.md`. Release x64 v1.0.0.6 loose launch 08:41 silent, user state restored, working set ~332 MB. |
| **v1.0.0.7 round-two fixes (real EdgeHTML 18, Debug x64)** | **PASS (with one documented limit)** — dark title bar (`PrintWindow` no white rows); Home header computed `rgb(20,20,20)`; leaderboard loads songs (no 加载中); playlist list loads; HTTP-first fetch works for wbd/bd-api/baidu/npm(301); MP3 embed real test 212→394 B, read back title/artist/album/lyric/PNG cover; source `Syntax error` gone via Babel+polyfills, but 野花🌷 still does not emit `inited` on EdgeHTML → 6 s timeout falls back to built-in `kw` (verified in Release); details `AUDIT.md` §七 / `evidence/round2-fixes-0606.md`. Release x64 v1.0.0.7 loose launch 10:51 silent, original user state restored. |
| **v1.0.0.8 round-three (real EdgeHTML 18, Debug x64 + Release x64)** | **PASS with documented limits** — SMTC live readback + media.button + artwork/Bluetooth lyric; ExtendedExecution Allowed/background >30 s; native Win32 topmost lyric screenshot 28,829 yellow px + drag/lock/hide; cold/warm protocol + cold/warm gzip `.lxmc` file activation; QuickJS 0.27 WASM real UWP: 野花 init succeeded (`lx.apis=["kw","kg","tx","wy","mg"]`), musicUrl handler round-trip reached upstream (97.64.37.235 404 from this PC's egress; 1.0.0.9 recheck: same request via other Chinese egress → 200, wrong tag → 404, so it is server-side per-source-IP behavior, not a request/runtime defect); top bar computed transparent over wallpaper (avg 22.2 vs 22.7); 60/60 audit bugs fixed; root 231/231, Windows 305/305, E2E 88/88; Release x64 loose launch silent, user state preserved. Details: `AUDIT.md` §八, `evidence/round3-fixes-0606.md`, `round3-native-evidence/`, `round3-quickjs-evidence/`. |
| **v1.0.0.11 UWP layout audit (real EdgeHTML 18, Debug x64)** | **PASS with documented limits** — 50 layout issues listed in `audit/round4/uwp-layout.md` and fixed: EdgeHTML flex-wrap gap line-start indent (hot/history chips, 7 tag groups, theme swatches, cache buttons, metadata rows, TIP row); source-manager TIP overflow (1077px → wraps inside 432px, `clip=0 spill=0`); Badge 16/16 no 1px clip; settings checkboxes 36px, help buttons right-aligned x=431; settings/About content 760px centered on 1139px window (x=222); player title 32px and progress hit area 24px; narrow 320px checkbox/menu/category/cover touch targets and player-bar status width. EdgeHTML-sim 320/393: `overflow=0 clipped=0 spill=0 small=0 overlap=0`; legacy-browser 61/61, root 236/236, Windows web 306/306, tsc/lint pass. Limits: no Windows 10 Mobile hardware; 320/360 widths simulated; MetadataEditModal rows fixed by the same polyfill (code-level). |
| Windows 10 Mobile 1703 (15063) on device | **Not run** — no device/emulator available. Compatibility: MinVersion 15063, all APIs compile against the 15063 contract; `StatusBar` via the 15063 Phone contract; no APIs newer than 15063 are used unguarded; the web bundle's legacy pipeline (classic IIFE script, flattened CSS without `@layer`/`:where`/`color-mix`, ShadowRoot/MediaQueryList/ResizeObserver/Promise polyfills) is staged. The outbox transport is the same one used on desktop EdgeHTML 18. Residual risk: EdgeHTML 15-specific JS/CSS gaps beyond the polyfilled ones and mobile memory limits. |

### Environment limitations (not app defects)

- **HTTP/network in the real app on this host:** the machine reaches the internet only through a local proxy
  (`IE proxy 127.0.0.1:7890`; `curl` direct also works from the desktop). A UWP app is loopback-isolated, so WinRT
  `HttpClient` cannot use the local proxy; direct WinRT connections from the packaged app to public hosts hang and
  are not cancelled by the token. The bridge therefore uses a thread-pool worker plus a hard outer guard: `http.fetch`
  resolves `{ok:false,status:0,body:"Request timed out after … ms"}` after `timeoutMs + 2.5 s` (observed: 8 s request →
  response at ~10.5 s), other RPCs keep flowing, and the UI stays responsive. `http.abort` resolves immediately.
  On a normal network with direct internet, the direct client is used; `useProxy:true` supports LAN proxies.
  `files.download` uses the same WinRT stack and was not exercised end-to-end in this environment.
- **Clipboard:** UWP denies clipboard writes while the app is not in the foreground (`ECLIPBOARD`); it could not be
  exercised interactively here (CUA is unavailable to subagents / session locked).
- **Pickers / share sheet / notifications click-through / audio playback** require interactive desktop or a device
  and were not driven end-to-end. `notifications.show` succeeded; pickers and downloads are implemented and
  type-checked, and the JS client/mock tests cover their protocol shapes.
- **`Get-Process … Responding`** is unreliable for this UWP CoreWindow when the window is occluded; it reported
  `False` while bridge RPCs and probes continued to be served. `IsHungAppWindow` stayed `False`.
- **Screenshots** are captured with PowerShell `Graphics.CopyFromScreen` on the app window because CUA app approval
  is unavailable in delegated tasks; when the window sits behind another top-level window the capture is black
  (those shots were discarded).

---

## 6. Desktop vs Mobile notes

| Concern | Desktop Windows 10/11 | Windows 10 Mobile 1703 |
| --- | --- | --- |
| WebView engine | EdgeHTML 18 (Windows 10 19045) / EdgeHTML 15 on 15063 desktop builds | EdgeHTML 15 (15063) |
| Web bundle requirements | classic script + flattened CSS (EdgeHTML has no ES modules on 15063, no `@layer`, no `ShadowRoot`/`MediaQueryList.addEventListener`/functional `ResizeObserver`) — provided by the legacy web pipeline | same |
| `window.external.notify` | unavailable to deferred scripts on the tested build → outbox drain | may be available only at parse time; outbox drain is the default |
| Status bar | not supported (`supported:false`); `app.setStatusBar` is a no-op returning that | `StatusBar` hide/show + colours; `app.setFullscreen` hides it; insets via `VisibleBounds` |
| Window sizing | resizable; `window.setSize` via `TryResizeView`; preferred launch size 1200×820 DIPs (clamped) | full screen; `window.setSize` returns `applied:false`; `window.setOrientation` via `AutoRotationPreferences` |
| Back | tablet-mode / back button raises `BackRequested` → `back.pressed` | hardware/software back → `back.pressed`; the web app pops its stack or exits |
| Files | `local:`/`temp:`/`cache:` sandbox + pickers; raw `C:\` only for already-accessible locations | same; rely on `pick:` handles for user files (SD card via pickers / `removableStorage` capability) |
| Audio | Native \Windows.Media.Playback.MediaPlayer\ (v1.0.0.13+, capability \udio\) with automatic fallback to HTML5 \<audio>\ in EdgeHTML; codec support per OS | same; background playback via native player + \ackgroundMediaPlayback\ + ExtendedExecutionSession |
| Notifications | toast via `ToastNotificationManager`; can be suppressed by Focus Assist/settings | toast supported |
| Release packaging | x64 / x86 appx, IL (no .NET Native here) | ARM appx, IL (no .NET Native here); for Store/AOT install the VS .NET Native component and set `UseDotNetNativeToolchain=true` |

---

## 7. Regenerating assets

`Assets/*.png` were generated from `ios/LxMusicMobile/Images.xcassets/AppIcon.appiconset/AppIcon-1024.png` by
`windows/scripts/uwp/generate-assets.py` (Pillow): square tiles at 100%/200% (150/300, 44/88, 310/620, 50), unplated
taskbar icons 24/48/256, lock-screen 24/48, wide tile 310×150 / 620×300 with wordmark, splash 620×300 / 1240×600 with
brand mark and "Zygote Music" title. Background `#171717`; manifest background `#0B0B0F`.

---

## 8. Related documents

- [BRIDGE.md](BRIDGE.md) — transport, envelope, error codes, every bridge method/event, path scheme, security model, limits.
- `windows/web/bridge/PROTOCOL.md` — JS-side client contract and mock host used by the web tests.
- `windows/package/README.md` — final artifacts, checksums, evidence and install commands.
