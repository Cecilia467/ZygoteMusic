using System;
using System.Diagnostics;
using System.Threading.Tasks;
using Windows.Foundation;
using Windows.Graphics.Display;
using Windows.Storage;
using Windows.System;
using Windows.UI.Core;
using Windows.UI.ViewManagement;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Navigation;

namespace ZygoteUwp
{
    /// <summary>
    /// Full-window WebView shell for Zygote Music. Hosts the staged web bundle from
    /// ms-appx-web:///Assets/www/index.html, injects the UWP host marker, and routes
    /// window.external.notify(...) JSON requests into the native <see cref="BridgeHost"/>.
    /// </summary>
    public sealed partial class MainPage : Page
    {
        private const string AppStartUri = "ms-appx-web:///Assets/www/index.html";
        private const string HostScriptName = "zygote-uwp-host.js";

        private BridgeHost _bridge;
        private CoreDispatcher _uiDispatcher;
        private ApplicationView _appView;
        private DisplayInformation _displayInfo;
        private SystemNavigationManager _navigationManager;
        private bool _started;
        private bool _eventsWired;
        private bool _pageReady;
        private int _resizeGeneration;
        private string _lastLoggedPageState = "";
        private bool _loggedCallingUri;

        public MainPage()
        {
            this.InitializeComponent();
            this.Loaded += OnPageLoaded;
            this.Unloaded += OnPageUnloaded;
            AppWebView.NavigationStarting += OnNavigationStarting;
            AppWebView.NavigationCompleted += OnNavigationCompleted;
            AppWebView.ScriptNotify += OnScriptNotify;
            AppWebView.DOMContentLoaded += OnDomContentLoaded;
        }

        private void OnPageLoaded(object sender, RoutedEventArgs e)
        {
            if (_started)
            {
                return;
            }
            _started = true;
            CrashLog.WriteAlways("MainPage loaded; starting shell init");
            try
            {
#if DEBUG
                // Development builds only: verbose zygote.log + page probes for troubleshooting.
                // Create LocalState\perf.flag to run a Debug build with diagnostics disabled (and the
                // page probes skipped) for representative performance measurements.
                BridgeHost.DebugLoggingEnabled = true;
                try
                {
                    StorageFile perfFlag = ApplicationData.Current.LocalFolder.GetFileAsync("perf.flag").AsTask().GetAwaiter().GetResult();
                    if (perfFlag != null)
                    {
                        BridgeHost.DebugLoggingEnabled = false;
                        BridgeHost.DeleteDiagnosticLogs();
                    }
                }
                catch
                {
                }
#else
                // Release: no diagnostic log file, no page probes, no console mirror. Remove logs left by
                // earlier debug builds so the app data folder stays clean.
                BridgeHost.DebugLoggingEnabled = false;
                BridgeHost.DeleteDiagnosticLogs();
#endif
                _uiDispatcher = Window.Current.CoreWindow.Dispatcher;
                _appView = ApplicationView.GetForCurrentView();
                _bridge = new BridgeHost(SendToWebAsync, msg => BridgeHost.AppendLog(msg));
                App.CurrentBridge = _bridge;
                WireEvents();
                if (!BridgeHost.IsMobile)
                {
                    try
                    {
                        _appView.Title = "Zygote Music";
                    }
                    catch
                    {
                    }
                    ApplyDarkTitleBar();
                    TrySetPreferredLaunchSize();
                }
                BridgeHost.AppendLog("shell: starting; device=" + SafeDeviceFamily() + " os=" + BridgeHost.GetOsVersion() + " window=" + Window.Current.Bounds.Width + "x" + Window.Current.Bounds.Height + " scale=" + SafeScale());
            }
            catch (Exception ex)
            {
                CrashLog.WriteAlways("MainPage init failed: " + ex);
                BridgeHost.AppendLog("shell: init failed: " + ex);
                ShowError("Unable to initialise the app shell: " + ex.Message);
                return;
            }
            NavigateToApp();
#if DEBUG
            _ = DebugCommandLoopAsync();
#endif
        }

        private void OnPageUnloaded(object sender, RoutedEventArgs e)
        {
            if (!_eventsWired)
            {
                return;
            }
            _eventsWired = false;
            try
            {
                Window.Current.SizeChanged -= OnWindowSizeChanged;
                Window.Current.VisibilityChanged -= OnWindowVisibilityChanged;
                if (_appView != null)
                {
                    _appView.VisibleBoundsChanged -= OnVisibleBoundsChanged;
                }
                if (_navigationManager != null)
                {
                    _navigationManager.BackRequested -= OnBackRequested;
                }
                if (_displayInfo != null)
                {
                    _displayInfo.DpiChanged -= OnDpiChanged;
                }
            }
            catch
            {
            }
        }

        private void WireEvents()
        {
            if (_eventsWired)
            {
                return;
            }
            _eventsWired = true;
            Window.Current.SizeChanged += OnWindowSizeChanged;
            Window.Current.VisibilityChanged += OnWindowVisibilityChanged;
            _appView.VisibleBoundsChanged += OnVisibleBoundsChanged;
            _navigationManager = SystemNavigationManager.GetForCurrentView();
            _navigationManager.BackRequested += OnBackRequested;
            try
            {
                _displayInfo = DisplayInformation.GetForCurrentView();
                _displayInfo.DpiChanged += OnDpiChanged;
            }
            catch
            {
            }
        }

        private void NavigateToApp()
        {
            try
            {
                AppWebView.Navigate(new Uri(AppStartUri));
            }
            catch (Exception ex)
            {
                CrashLog.WriteAlways("NavigateToApp failed: " + ex);
                BridgeHost.AppendLog("shell: Navigate failed: " + ex);
                ShowError("Unable to start the web bundle: " + ex.Message);
            }
        }

        // ------------------------------------------------------------------------------------------------
        // WebView lifecycle
        // ------------------------------------------------------------------------------------------------

        private static bool IsAppUri(Uri uri)
        {
            if (uri == null)
            {
                return false;
            }
            if (!uri.Scheme.Equals("ms-appx-web", StringComparison.OrdinalIgnoreCase) && !uri.Scheme.Equals("ms-appx", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            string path = uri.AbsolutePath ?? "";
            return path.StartsWith("/Assets/www/", StringComparison.OrdinalIgnoreCase);
        }

        private void OnNavigationStarting(WebView sender, WebViewNavigationStartingEventArgs args)
        {
            Uri uri = args.Uri;
            if (uri == null)
            {
                // NavigateToString / internal navigation.
                return;
            }
            if (IsAppUri(uri))
            {
                return;
            }

            // The shell only hosts the local bundle. Anything else opens in the system browser.
            args.Cancel = true;
            string scheme = uri.Scheme.ToLowerInvariant();
            BridgeHost.AppendLog("shell: blocked navigation to " + uri.AbsoluteUri + "; opening externally if allowed");
            if (scheme == "http" || scheme == "https" || scheme == "mailto")
            {
                _ = OpenExternallyAsync(uri);
            }
        }

        private static async Task OpenExternallyAsync(Uri uri)
        {
            try
            {
                await Launcher.LaunchUriAsync(uri);
            }
            catch
            {
            }
        }

        private void OnNavigationCompleted(WebView sender, WebViewNavigationCompletedEventArgs args)
        {
            if (args.IsSuccess)
            {
                CrashLog.WriteAlways("NavigationCompleted success");
                ErrorOverlay.Visibility = Visibility.Collapsed;
                AppWebView.Opacity = 1;
                _pageReady = true;
                StartOutboxDrain();
                _ = AfterPageReadyAsync();
            }
            else
            {
                string message = "WebView failed to load the app bundle (" + args.WebErrorStatus + ").";
                CrashLog.WriteAlways("NavigationCompleted error " + args.WebErrorStatus + " uri=" + (args.Uri != null ? args.Uri.AbsoluteUri : "(null)"));
                BridgeHost.AppendLog("shell: NavigationCompleted error " + args.WebErrorStatus + " uri=" + (args.Uri != null ? args.Uri.AbsoluteUri : "(null)"));
                ShowError(message);
            }
        }

        private void OnDomContentLoaded(WebView sender, WebViewDOMContentLoadedEventArgs args)
        {
            // The staged index.html already loads zygote-uwp-host.js synchronously before the app bundle.
            // This second injection is a safety net and refreshes authoritative host values.
            StartOutboxDrain();
            _ = InjectHostMarkerAsync();
        }

        private async Task AfterPageReadyAsync()
        {
            await InjectHostMarkerAsync();
#if DEBUG
            await RunDebugScenarioIfRequestedAsync();
            await RunUiSelfTestIfRequestedAsync();
#endif
            if (!BridgeHost.DebugLoggingEnabled)
            {
                return;
            }
            await LogPageStateAsync("navigation-completed");
            _ = RunBootDiagnosticsAsync();
        }

#if DEBUG
        // Development-only scenario runner: write an async JavaScript function expression (or IIFE returning a
        // Promise<string>) to LocalState\debug-scenario.js before launching a Debug build. It runs once the page
        // is ready; its resolved string is written to zygote.log as "scenario: …". The file is consumed. This
        // lets regression scenarios (clicks, downloads, lyric overlay, computed styles) execute within the
        // short window a UWP app gets while the desktop session is locked. Never compiled into Release.
        private async Task RunDebugScenarioIfRequestedAsync()
        {
            try
            {
                StorageFolder folder = ApplicationData.Current.LocalFolder;
                StorageFile file;
                try
                {
                    file = await folder.GetFileAsync("debug-scenario.js");
                }
                catch
                {
                    return;
                }
                string js = await FileIO.ReadTextAsync(file);
                await file.DeleteAsync(StorageDeleteOption.PermanentDelete);
                await WriteScenarioResultAsync("PENDING");
                BridgeHost.AppendLog("scenario: begin");
                string wrapped = "(function(){try{Promise.resolve(" + js + ").then(function(v){window.__DBG_SCENARIO_RESULT__=String(v)}).catch(function(e){window.__DBG_SCENARIO_RESULT__='ERR:'+String((e&&e.stack)||e)});}catch(e){window.__DBG_SCENARIO_RESULT__='ERR:'+String((e&&e.stack)||e)}return 'started'})()";
                await EvalAsync(wrapped);
                for (int i = 0; i < 110; i++)
                {
                    await Task.Delay(200);
                    string r = await EvalAsync("window.__DBG_SCENARIO_RESULT__||''");
                    if (!string.IsNullOrEmpty(r))
                    {
                        BridgeHost.AppendLog("scenario: result=" + r);
                        await WriteScenarioResultAsync(r);
                        return;
                    }
                }
                BridgeHost.AppendLog("scenario: timeout waiting for result");
                await WriteScenarioResultAsync("TIMEOUT");
            }
            catch (Exception ex)
            {
                BridgeHost.AppendLog("scenario: failed " + ex);
                await WriteScenarioResultAsync("FAILED: " + ex.Message);
            }
        }

        private static async Task WriteScenarioResultAsync(string text)
        {
            try
            {
                StorageFile res = await ApplicationData.Current.LocalFolder.CreateFileAsync("debug-scenario-result.txt", CreationCollisionOption.ReplaceExisting);
                await FileIO.WriteTextAsync(res, text ?? "");
            }
            catch
            {
            }
        }

        // Development-only eval channel: while a Debug build is running, write JavaScript to
        // LocalState\debug-cmd.js; the shell evaluates it in the live WebView and writes the string result
        // to LocalState\debug-cmd-result.txt (the command file is consumed). Used to inspect computed styles,
        // click through flows and drive regression checks on real EdgeHTML without rebuilding. Never
        // compiled into Release.
        private async Task DebugCommandLoopAsync()
        {
            while (true)
            {
                await Task.Delay(220);
                try
                {
                    StorageFolder folder = ApplicationData.Current.LocalFolder;
                    StorageFile cmd;
                    try
                    {
                        cmd = await folder.GetFileAsync("debug-cmd.js");
                    }
                    catch
                    {
                        continue;
                    }
                    string script = await FileIO.ReadTextAsync(cmd);
                    await cmd.DeleteAsync(StorageDeleteOption.PermanentDelete);
                    string result;
                    try
                    {
                        result = await AppWebView.InvokeScriptAsync("eval", new[] { script });
                    }
                    catch (Exception ex)
                    {
                        result = "ERR:" + ex.Message;
                    }
                    StorageFile res = await folder.CreateFileAsync("debug-cmd-result.txt", CreationCollisionOption.ReplaceExisting);
                    await FileIO.WriteTextAsync(res, result ?? "");
                }
                catch (Exception ex)
                {
                    BridgeHost.AppendLog("debugcmd: failed " + ex.Message);
                }
            }
        }

        // Development-only UI smoke test. Create LocalState\selftest.flag and launch a Debug build: after
        // the page is ready the shell dispatches real mouse-event sequences to visible buttons, walks
        // through the licence dialog, tabs and settings, and writes the resulting text/errors to zygote.log.
        // This exercises the same DOM event path as a physical click in EdgeHTML (including the
        // Event.composedPath polyfill). Never compiled into Release builds.
        private async Task RunUiSelfTestIfRequestedAsync()
        {
            try
            {
                StorageFolder folder = ApplicationData.Current.LocalFolder;
                StorageFile marker;
                try
                {
                    marker = await folder.GetFileAsync("selftest.flag");
                }
                catch
                {
                    return;
                }
                await marker.DeleteAsync(StorageDeleteOption.PermanentDelete);
                BridgeHost.AppendLog("selftest: begin");
                await Task.Delay(1600);
                await EvalAsync(
                    "(function(){try{window.__SELFTEST_ERRORS__=[];window.__SELFTEST_TICKS__=0;window.__SELFTEST_RAF__=0;" +
                    "setTimeout(function(){window.__SELFTEST_TICKS__++},120);requestAnimationFrame(function(){window.__SELFTEST_RAF__++});" +
                    "if(!window.__SELFTEST_HOOKED__){window.__SELFTEST_HOOKED__=true;" +
                    "window.addEventListener('error',function(e){try{window.__SELFTEST_ERRORS__.push(String((e&&(e.error&&(e.error.stack||e.error.message)||e.message))||'error'))}catch(x){}},true);}" +
                    "if(!window.__SELFTEST_CONSOLE_HOOKED__){window.__SELFTEST_CONSOLE_HOOKED__=true;" +
                    "var oe=console.error;console.error=function(){try{window.__SELFTEST_ERRORS__.push('console.error: '+Array.prototype.slice.call(arguments).map(function(a){return String(a&&a.stack||a)}).join(' ').slice(0,500))}catch(x){};try{return oe.apply(console,arguments)}catch(y){}};" +
                    "window.addEventListener('unhandledrejection',function(e){try{window.__SELFTEST_ERRORS__.push('unhandledrejection: '+String(e&&e.reason&&(e.reason.stack||e.reason.message)||e.reason))}catch(x){}});}" +
                    "return 'ok';}catch(e){return 'err:'+e.message;}})()");

                string accept = "";
                BridgeHost.AppendLog("selftest: pre-wait state=" + await EvalAsync(SelfTestProbeScript()));
                await Task.Delay(2600);
                BridgeHost.AppendLog("selftest: after-wait state=" + await EvalAsync(SelfTestProbeScript()));
                for (int i = 0; i < 5; i++)
                {
                    accept = await EvalAsync(BuildClickScript("#zygote-nav-root button", "^(接受|Accept)"));
                    await Task.Delay(220);
                }
                await Task.Delay(1400);
                BridgeHost.AppendLog("selftest: accept=" + accept + " state=" + await EvalAsync(SelfTestProbeScript()));

                string step = await EvalAsync(BuildClickScript("#zygote-nav-root [role=tab]", "^(我的|My)$"));
                await Task.Delay(700);
                BridgeHost.AppendLog("selftest: tab-my=" + step + " state=" + await EvalAsync(SelfTestProbeScript()));

                step = await EvalAsync(BuildClickScript("#zygote-nav-root button", "^(设置|Settings)$"));
                await Task.Delay(700);
                BridgeHost.AppendLog("selftest: settings=" + step + " state=" + await EvalAsync(SelfTestProbeScript()));

                step = await EvalAsync(BuildClickScript("#zygote-nav-root button", "^(基本设置|General)$"));
                await Task.Delay(700);
                BridgeHost.AppendLog("selftest: general=" + step + " state=" + await EvalAsync(SelfTestProbeScript()));

                step = await EvalAsync(BuildClickScript("#zygote-nav-root [role=checkbox]", "^(通透模式|Translucent mode)$"));
                await Task.Delay(900);
                BridgeHost.AppendLog("selftest: toggle-translucent=" + step + " state=" + await EvalAsync(SelfTestProbeScript()));

                BridgeHost.AppendLog("selftest: before tab-my-again");
                step = await EvalAsync(BuildClickScript("#zygote-nav-root [role=tab]", "^(我的|My)$"));
                await Task.Delay(700);
                BridgeHost.AppendLog("selftest: tab-my-again=" + step + " state=" + await EvalAsync(SelfTestProbeScript()));
                step = await EvalAsync(BuildClickScript("#zygote-nav-root button", "^(设置|Settings)$"));
                await Task.Delay(700);
                BridgeHost.AppendLog("selftest: back-to-settings=" + step + " state=" + await EvalAsync(SelfTestProbeScript()));

                step = await EvalAsync(BuildClickScript("#zygote-nav-root button", "^(音源设置|Music Source)$"));
                await Task.Delay(700);
                BridgeHost.AppendLog("selftest: source=" + step + " state=" + await EvalAsync(SelfTestProbeScript()));

                step = await EvalAsync(BuildClickScript("#zygote-nav-root button", "^(自定义源管理|Music API Management)$"));
                await Task.Delay(1000);
                BridgeHost.AppendLog("selftest: api-dialog=" + step + " state=" + await EvalAsync(SelfTestProbeScript()));

                step = await EvalAsync(BuildClickScript("body button", "^(关闭|Close)$"));
                await Task.Delay(800);
                BridgeHost.AppendLog("selftest: close-dialog=" + step + " state=" + await EvalAsync(SelfTestProbeScript()));
                BridgeHost.AppendLog("selftest: end");
            }
            catch (Exception ex)
            {
                BridgeHost.AppendLog("selftest: failed " + ex);
            }
        }

        private async Task<string> EvalAsync(string script)
        {
            try
            {
                return await AppWebView.InvokeScriptAsync("eval", new[] { script });
            }
            catch (Exception ex)
            {
                return "ERR:" + ex.Message;
            }
        }

        private static string BuildClickScript(string selector, string pattern)
        {
            string safePattern = pattern.Replace("\\", "\\\\").Replace("'", "\\'");
            return "(function(){try{var re=new RegExp('" + safePattern + "');" +
                "var els=Array.prototype.slice.call(document.querySelectorAll('" + selector + "'));" +
                "for(var i=0;i<els.length;i++){var e=els[i];var txt=String(e.innerText||e.textContent||'').trim();" +
                "if(!re.test(txt))continue;var r=e.getBoundingClientRect();if(r.width<=0||r.height<=0)continue;" +
                "var x=r.left+r.width/2,y=r.top+r.height/2;" +
                "function fire(t,buttons){var ev;try{ev=new MouseEvent(t,{bubbles:true,cancelable:true,view:window,clientX:x,clientY:y,screenX:x,screenY:y,button:0,buttons:buttons,detail:1});}catch(err){ev=document.createEvent('MouseEvents');ev.initMouseEvent(t,true,true,window,1,0,0,x,y,false,false,false,false,0,null);}e.dispatchEvent(ev);}" +
                "fire('mousedown',1);fire('mouseup',0);try{e.click();}catch(err){}" +
                "return 'clicked:'+txt.slice(0,48);}return 'notfound';}catch(err){return 'err:'+err.message;}})()";
        }

        private static string SelfTestProbeScript()
        {
            return "(function(){try{var root=document.getElementById('zygote-nav-root');var b=document.getElementById('boot-error');" +
                "return JSON.stringify({ready:!!window.__ZYGOTE_READY__,text:((root&&root.innerText)||'').replace(/\\s+/g,' ').slice(0,180)," +
                "body:((document.body&&document.body.innerText)||'').replace(/\\s+/g,' ').slice(0,240)," +
                "checked:Array.prototype.slice.call(document.querySelectorAll('[role=checkbox]')).map(function(e){return String(e.getAttribute('aria-checked'))+'/'+String(e.innerText||'').replace(/\\s+/g,' ').slice(0,24)})," +
                "timers:(window.__SELFTEST_TICKS__||0)+'/'+(window.__SELFTEST_RAF__||0)," +
                "accepts:Array.prototype.slice.call(document.querySelectorAll('#zygote-nav-root button')).filter(function(e){return /^(接受|Accept)/.test(String(e.innerText||'').trim())}).map(function(e){return String(e.innerText||'').trim()+'#'+(e.__zygoteAcceptId||'?')}).join('|')," +
                "nav:(window.__ZYGOTE_NAV__?JSON.stringify(window.__ZYGOTE_NAV__.getState().overlays):'none')," +
                "bootError:b?(b.style.display+'|'+String(b.textContent||'').slice(0,100)):'none'," +
                "errors:(window.__SELFTEST_ERRORS__||[]).slice(0,4)});}catch(e){return 'probeerr:'+e.message;}})()";
        }
#endif

        /// <summary>
        /// Desktop only: open at a comfortable size instead of the OS default. Uses DIPs so the window fits
        /// at 100% as well as high-DPI displays. Mobile ignores this (the app is always full screen).
        /// </summary>
        private static void TrySetPreferredLaunchSize()
        {
            try
            {
                DisplayInformation di = DisplayInformation.GetForCurrentView();
                double scale = di.RawPixelsPerViewPixel > 0.1 ? di.RawPixelsPerViewPixel : 1.0;
                double availW = di.ScreenWidthInRawPixels / scale;
                double availH = di.ScreenHeightInRawPixels / scale;
                if (availW < 320 || availH < 320)
                {
                    availW = 1280;
                    availH = 800;
                }
                double w = Math.Min(1200.0, Math.Max(480.0, availW - 80.0));
                double h = Math.Min(820.0, Math.Max(420.0, availH - 80.0));
                ApplicationView.PreferredLaunchViewSize = new Size(w, h);
                ApplicationView.PreferredLaunchWindowingMode = ApplicationViewWindowingMode.PreferredLaunchViewSize;
            }
            catch
            {
                // Preferred size is cosmetic; never let it block startup.
            }
        }

        /// <summary>
        /// Desktop only: paint the system title bar in the app's dark palette. Without this the
        /// frame follows the Windows light theme and shows a bright white bar above the dark UI.
        /// </summary>
        private static void ApplyDarkTitleBar()
        {
            try
            {
                var bar = ApplicationView.GetForCurrentView().TitleBar;
                if (bar == null) return;
                var bg = Windows.UI.Color.FromArgb(255, 20, 20, 20);
                var fg = Windows.UI.Color.FromArgb(255, 244, 244, 244);
                var hoverBg = Windows.UI.Color.FromArgb(255, 54, 54, 54);
                var pressedBg = Windows.UI.Color.FromArgb(255, 84, 84, 84);
                var inactiveBg = Windows.UI.Color.FromArgb(255, 20, 20, 20);
                var inactiveFg = Windows.UI.Color.FromArgb(255, 150, 150, 150);
                bar.BackgroundColor = bg;
                bar.ForegroundColor = fg;
                bar.ButtonBackgroundColor = bg;
                bar.ButtonForegroundColor = fg;
                bar.ButtonHoverBackgroundColor = hoverBg;
                bar.ButtonHoverForegroundColor = fg;
                bar.ButtonPressedBackgroundColor = pressedBg;
                bar.ButtonPressedForegroundColor = fg;
                bar.InactiveBackgroundColor = inactiveBg;
                bar.InactiveForegroundColor = inactiveFg;
                bar.ButtonInactiveBackgroundColor = inactiveBg;
                bar.ButtonInactiveForegroundColor = inactiveFg;
            }
            catch
            {
            }
        }

        private async Task InjectHostMarkerAsync()
        {
            if (_bridge == null)
            {
                return;
            }
            try
            {
                string marker = _bridge.BuildHostMarkerJson();
                string script =
                    "(function(){try{var m=" + marker + ";" +
                    "var h=window.__ZYGOTE_UWP__;if(!h||h.platform!=='uwp'){window.__ZYGOTE_UWP__=m;}" +
                    "else{h.isMobile=m.isMobile;h.isDesktop=m.isDesktop;h.theme=m.theme;h.capabilities=m.capabilities;h.host=m.host;h.version=m.version;}" +
                    "window.__ZYGOTE_UWP_HOST__={version:1};return 'ok';}catch(e){return 'err:'+((e&&e.message)||e);}})()";
                string result = await AppWebView.InvokeScriptAsync("eval", new[] { script });
                if (result != null && result.StartsWith("err:", StringComparison.Ordinal))
                {
                    BridgeHost.AppendLog("shell: inject marker error: " + result);
                }
            }
            catch (Exception ex)
            {
                BridgeHost.AppendLog("shell: inject marker failed: " + ex);
            }
        }

        private async Task LogPageStateAsync(string stage)
        {
            if (!BridgeHost.DebugLoggingEnabled)
            {
                return;
            }
            try
            {
                string script =
                    "(function(){try{var r=document.getElementById('zygote-nav-root')||document.getElementById('root');var b=document.getElementById('boot-error');" +
                    "var logs=(window.__ZYGOTE_HOST_LOGS__||[]).slice(-10).map(function(x){return x.level+': '+String(x.text||'').slice(0,240)});" +
                    "var marker=window.__ZYGOTE_UWP__||null;" +
                    "return JSON.stringify({href:location.href,title:document.title,ready:document.readyState," +
                    "rootChildren:r?r.childElementCount:-1,bootSplash:!!document.getElementById('boot-splash')," +
                    "bootErrorVisible:b?(b.style.display==='block'):false,bootErrors:(window.__ZYGOTE_BOOT_ERRORS__||[]).slice(0,4)," +
                    "hostErrors:(window.__ZYGOTE_HOST_ERRORS__||[]).slice(0,4)," +
                    "marker:marker?{platform:marker.platform,host:marker.host,isMobile:marker.isMobile,caps:(marker.capabilities||[]).join(',')}:null," +
                    "notify:typeof(window.external&&window.external.notify),outbox:(window.__ZYGOTE_UWP_OUTBOX__||[]).length," +
                    "fetchProxy:!!window.__ZYGOTE_FETCH_PROXY_INSTALLED__,nav:!!window.__ZYGOTE_NAV__,zygoteReady:!!window.__ZYGOTE_READY__," +
                    "logs:logs,appConsole:(window.__ZYGOTE_CONSOLE__||[]).slice(-24).map(function(x){return String(typeof x==='string'?x:(x&&(x.level?x.level+': ':'')+(x.text||x.message||''))||'').slice(0,260)})," +
                    "text:((document.body&&document.body.innerText)||'').replace(/\\s+/g,' ').slice(0,220)});}catch(e){return 'err:'+((e&&e.message)||e);}})()";
                Task<string> invoke = AppWebView.InvokeScriptAsync("eval", new[] { script }).AsTask();
                Task finished = await Task.WhenAny(invoke, Task.Delay(5000));
                if (finished != invoke)
                {
                    BridgeHost.AppendLog("page[" + stage + "]: probe timed out (JS thread busy or blocked)");
                    return;
                }
                string result = await invoke;
                if (result != null && result != _lastLoggedPageState)
                {
                    _lastLoggedPageState = result;
                    BridgeHost.AppendLog("page[" + stage + "]: " + result);
                }
            }
            catch (Exception ex)
            {
                BridgeHost.AppendLog("shell: page state probe failed (" + stage + "): " + ex.Message);
            }
        }

        private async Task RunBootDiagnosticsAsync()
        {
            if (!BridgeHost.DebugLoggingEnabled)
            {
                return;
            }
            int[] delays = { 900, 2600, 5200, 9500 };
            foreach (int delay in delays)
            {
                await Task.Delay(delay);
                await LogPageStateAsync("t+" + delay + "ms");
            }
        }

        // ------------------------------------------------------------------------------------------------
        // Outbox drain (JS -> native fallback when window.external.notify is unavailable)
        // ------------------------------------------------------------------------------------------------

        // EdgeHTML WebView on this build exposes window.external.notify only to scripts that run while the
        // document is being parsed; deferred bundle scripts do not see it. The web bridge therefore queues
        // request envelopes in window.__ZYGOTE_UWP_OUTBOX__ when notify is missing, and the shell drains
        // them by calling window.__ZYGOTE_DRAIN_OUTBOX__() (one envelope per call, '' when idle).
        // Responsive burst polling: drain up to 64 envelopes per WebView round-trip and dispatch
        // them concurrently. While messages keep arriving we loop immediately; after a short idle
        // period the poll backs off to 50 ms to keep Release CPU usage low.
        private const int OutboxActiveIntervalMs = 16;
        private const int OutboxIdleIntervalMs = 50;

        private bool _outboxLoopStarted;
        private int _outboxPollErrors;

        private void StartOutboxDrain()
        {
            if (_outboxLoopStarted || _bridge == null)
            {
                return;
            }
            _outboxLoopStarted = true;
            _ = OutboxDrainLoopAsync();
        }

        private async Task OutboxDrainLoopAsync()
        {
            int idleTicks = 0;
            while (_bridge != null)
            {
                bool drained = false;
                try
                {
                    string result = await AppWebView.InvokeScriptAsync("__ZYGOTE_DRAIN_OUTBOX_BATCH__", null);
                    _outboxPollErrors = 0;
                    string raw = NormalizeOutboxResult(result);
                    if (!string.IsNullOrEmpty(raw) && raw != "[]")
                    {
                        try
                        {
                            JArray batch = JsonText.Parse(raw) as JArray;
                            if (batch == null)
                            {
                                throw new FormatException("not a batch");
                            }
                            foreach (JToken item in batch)
                            {
                                string envelope = item.Type == JTokenType.String ? (string)item : item.ToString(Formatting.None);
                                if (string.IsNullOrEmpty(envelope))
                                {
                                    continue;
                                }
                                // Fire-and-forget: a slow http.fetch or files.download must not delay later RPCs.
                                _ = _bridge.HandleNotifyAsync(envelope);
                                drained = true;
                            }
                        }
                        catch
                        {
                            // Compatibility: a single envelope (old drain shape).
                            if (raw.StartsWith("{", StringComparison.Ordinal))
                            {
                                _ = _bridge.HandleNotifyAsync(raw);
                                drained = true;
                            }
                        }
                    }
                }
                catch (Exception ex)
                {
                    _outboxPollErrors++;
                    if (_outboxPollErrors <= 2)
                    {
                        BridgeHost.AppendLog("bridge: outbox drain unavailable: " + ex.Message);
                    }
                    await Task.Delay(250);
                    continue;
                }

                if (!drained)
                {
                    idleTicks++;
                    await Task.Delay(idleTicks < 24 ? OutboxActiveIntervalMs : OutboxIdleIntervalMs);
                }
                else
                {
                    idleTicks = 0;
                }
            }
        }

        private static string NormalizeOutboxResult(string result)
        {
            if (string.IsNullOrEmpty(result))
            {
                return "";
            }
            string trimmed = result.Trim();
            if (trimmed.Length == 0 || trimmed == "null" || trimmed == "undefined" || trimmed == "\"\"")
            {
                return "";
            }
            // Some WebView builds JSON-quote a string return value; unwrap it when it looks quoted.
            if (trimmed.Length >= 2 && trimmed[0] == '"' && trimmed[trimmed.Length - 1] == '"')
            {
                try
                {
                    JToken parsed = JsonText.Parse(trimmed);
                    var jv = parsed as JValue;
                    if (jv != null && jv.Value is string)
                    {
                        return (string)jv.Value;
                    }
                }
                catch
                {
                }
            }
            return trimmed;
        }

        // ------------------------------------------------------------------------------------------------
        // ScriptNotify -> bridge
        // ------------------------------------------------------------------------------------------------

        private async void OnScriptNotify(object sender, NotifyEventArgs e)
        {
            try
            {
                Uri calling = null;
                try
                {
                    calling = e.CallingUri;
                }
                catch
                {
                }

                if (!_loggedCallingUri)
                {
                    _loggedCallingUri = true;
                    BridgeHost.AppendLog("bridge: first ScriptNotify callingUri=" + (calling != null ? calling.AbsoluteUri : "(null)"));
                }

                if (!IsTrustedCallingUri(calling))
                {
                    BridgeHost.AppendLog("bridge: rejected ScriptNotify from untrusted origin " + (calling != null ? calling.AbsoluteUri : "(null)"));
                    return;
                }
                if (_bridge == null)
                {
                    return;
                }
                await _bridge.HandleNotifyAsync(e.Value);
            }
            catch (Exception ex)
            {
                BridgeHost.AppendLog("bridge: ScriptNotify handler error: " + ex);
            }
        }

        private static bool IsTrustedCallingUri(Uri uri)
        {
            if (uri == null)
            {
                // Local content does not always report a calling URI on older builds. Remote content
                // cannot raise ScriptNotify without being allow-listed in the manifest, which we never do.
                return true;
            }
            if (uri.Scheme.Equals("ms-appx-web", StringComparison.OrdinalIgnoreCase) || uri.Scheme.Equals("ms-appx", StringComparison.OrdinalIgnoreCase))
            {
                string path = uri.AbsolutePath ?? "";
                return path.StartsWith("/Assets/www/", StringComparison.OrdinalIgnoreCase);
            }
            return false;
        }

        // ------------------------------------------------------------------------------------------------
        // Native -> WebView transport
        // ------------------------------------------------------------------------------------------------

        /// <summary>
        /// Sends one JSON message to window.__ZYGOTE_UWP_DISPATCH__(...). May be called from any thread.
        /// Messages larger than <see cref="OutboundChunkThreshold"/> are split into chunk envelopes that
        /// the JS client reassembles before dispatch (see BRIDGE.md, "Transport").
        /// </summary>
        private Task SendToWebAsync(string json)
        {
            if (string.IsNullOrEmpty(json))
            {
                return Task.CompletedTask;
            }
            return SendDispatchAsync(json);
        }

        private Task SendDispatchAsync(string json)
        {
            CoreDispatcher dispatcher = _uiDispatcher;
            if (dispatcher == null)
            {
                return Task.CompletedTask;
            }
            // Responses must always be delivered: the page's inline scripts can send their first request
            // before WebView.NavigationCompleted fires. Only unsolicited events are held back until the
            // bundle has finished loading (the web app reads current state via app.info/window.getInfo).
            if (!_pageReady && json.StartsWith("{\"event\":", StringComparison.Ordinal))
            {
                return Task.CompletedTask;
            }
            if (dispatcher.HasThreadAccess)
            {
                return InvokeDispatchAsync(json);
            }
            var tcs = new TaskCompletionSource<bool>();
            var ignored = dispatcher.RunAsync(CoreDispatcherPriority.Normal, async () =>
            {
                try
                {
                    await InvokeDispatchAsync(json);
                }
                catch
                {
                }
                finally
                {
                    tcs.TrySetResult(true);
                }
            });
            return tcs.Task;
        }

        private const int OutboundChunkThreshold = 480 * 1024;
        private const int OutboundChunkSize = 360 * 1024;

        private async Task InvokeDispatchAsync(string json)
        {
            if (_bridge == null || AppWebView == null)
            {
                return;
            }
            try
            {
                if (json.Length <= OutboundChunkThreshold)
                {
                    await InvokeDispatchRawAsync(json);
                    return;
                }

                // Chunked transport: the JS side buffers "chunk" envelopes by transfer id and calls
                // __ZYGOTE_UWP_DISPATCH__ once the final chunk has arrived.
                string transfer = Guid.NewGuid().ToString("N");
                int total = (json.Length + OutboundChunkSize - 1) / OutboundChunkSize;
                for (int i = 0; i < total; i++)
                {
                    int start = i * OutboundChunkSize;
                    int length = Math.Min(OutboundChunkSize, json.Length - start);
                    string part = json.Substring(start, length);
                    var envelope = new JObject
                    {
                        ["__zygoteChunk"] = new JObject
                        {
                            ["transfer"] = transfer,
                            ["seq"] = i,
                            ["total"] = total,
                            ["data"] = part
                        }
                    };
                    await InvokeDispatchRawAsync(envelope.ToString(Formatting.None));
                }
            }
            catch (Exception ex)
            {
                BridgeHost.AppendLog("bridge: outbound dispatch failed: " + ex.Message + " (length " + json.Length + ")");
            }
        }

        private async Task InvokeDispatchRawAsync(string json)
        {
            string script = "(function(){try{window.__ZYGOTE_UWP_DISPATCH__(" + json + ");return 'ok';}catch(e){return 'err:'+((e&&e.message)||e);}})()";
            try
            {
                string result = await AppWebView.InvokeScriptAsync("eval", new[] { script });
                if (result != null && result.StartsWith("err:", StringComparison.Ordinal))
                {
                    BridgeHost.AppendLog("bridge: JS dispatch error: " + result);
                }
            }
            catch (Exception ex)
            {
                BridgeHost.AppendLog("bridge: InvokeScriptAsync failed: " + ex.Message + " (message length " + json.Length + ")");
                throw;
            }
        }

        // ------------------------------------------------------------------------------------------------
        // Window / navigation events -> bridge events
        // ------------------------------------------------------------------------------------------------

        private void OnWindowSizeChanged(object sender, WindowSizeChangedEventArgs e)
        {
            QueueWindowResizedEvent();
        }

        private void OnVisibleBoundsChanged(ApplicationView sender, object args)
        {
            QueueWindowResizedEvent();
        }

        private void OnDpiChanged(DisplayInformation sender, object args)
        {
            QueueWindowResizedEvent();
        }

        private async void QueueWindowResizedEvent()
        {
            int generation = ++_resizeGeneration;
            try
            {
                await Task.Delay(70);
            }
            catch
            {
                return;
            }
            if (generation != _resizeGeneration || _bridge == null)
            {
                return;
            }
            try
            {
                await _bridge.EmitWindowResizedAsync();
            }
            catch
            {
            }
        }

        private void OnWindowVisibilityChanged(object sender, VisibilityChangedEventArgs e)
        {
            if (_bridge != null)
            {
                _ = _bridge.EmitEventAsync("window.visibility", new JObject { ["visible"] = e.Visible });
            }
        }

        private void OnBackRequested(object sender, BackRequestedEventArgs e)
        {
            // Let the web app decide (pop its navigation stack, close a sheet, or exit). Always mark
            // handled so the system does not suspend the app behind the web UI's back.
            e.Handled = true;
            if (_bridge != null)
            {
                _ = _bridge.EmitEventAsync("back.pressed", new JObject());
            }
        }

        // ------------------------------------------------------------------------------------------------
        // Diagnostics helpers
        // ------------------------------------------------------------------------------------------------

        private static string SafeDeviceFamily()
        {
            try
            {
                return Windows.System.Profile.AnalyticsInfo.VersionInfo.DeviceFamily ?? "";
            }
            catch
            {
                return "";
            }
        }

        private static double SafeScale()
        {
            try
            {
                return DisplayInformation.GetForCurrentView().RawPixelsPerViewPixel;
            }
            catch
            {
                return 1.0;
            }
        }

        private void ShowError(string message)
        {
            CrashLog.WriteAlways("ShowError: " + message);
            Debug.WriteLine("[ZygoteUwp] " + message);
            try
            {
                ErrorText.Text = BridgeHost.DebugLoggingEnabled
                    ? message + "\r\n\r\nDiagnostics are written to LocalState\\zygote.log inside the app package data folder."
                    : message;
                ErrorOverlay.Visibility = Visibility.Visible;
            }
            catch
            {
            }
        }
    }
}
