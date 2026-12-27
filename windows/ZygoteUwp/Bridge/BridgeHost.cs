using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using Windows.ApplicationModel;
using Windows.ApplicationModel.DataTransfer;
using Windows.Data.Xml.Dom;
using Windows.Foundation;
using Windows.Globalization;
using Windows.Graphics.Display;
using Windows.Security.ExchangeActiveSyncProvisioning;
using Windows.Storage;
using Windows.System;
using Windows.System.Display;
using Windows.System.Profile;
using Windows.System.UserProfile;
using Windows.UI;
using Windows.UI.Core;
using Windows.UI.Notifications;
using Windows.UI.ViewManagement;
using Windows.UI.Xaml;

namespace ZygoteUwp
{
    /// <summary>
    /// Native side of the Zygote Music WebView bridge. Exposes a small, explicit JSON-RPC style API to the
    /// local web bundle. The wire contract is documented in windows/ZygoteUwp/BRIDGE.md.
    /// </summary>
    internal sealed partial class BridgeHost
    {
        public const int ProtocolVersion = 1;
        public const string HostName = "ZygoteUwp";

        /// <summary>
        /// Verbose shell diagnostics (zygote.log: every bridge RPC, page probes, console mirror) are a
        /// development aid only. They are off by default in Release; MainPage enables them for Debug builds.
        /// </summary>
        public static bool DebugLoggingEnabled { get; set; }

        private const string ToastGroup = "zygote";
        private const string LogFileName = "zygote.log";

        private readonly BridgeDispatcher _dispatcher;
        private readonly Func<string, Task> _send;
        private readonly CoreDispatcher _uiDispatcher;
        private readonly UISettings _uiSettings;
        private readonly DataTransferManager _dataTransferManager;
        private readonly List<StorageFile> _tempFiles = new List<StorageFile>();

        private string _lastTheme = "dark";
        private bool _keepAwake;
        private bool _fullscreen;
        private bool _statusBarVisible = true;
        private DisplayRequest _displayRequest;
        private readonly Dictionary<string, ScheduledToastNotification> _scheduledToasts =
            new Dictionary<string, ScheduledToastNotification>(StringComparer.Ordinal);
        private string _shareTitle = "";
        private string _shareText = "";
        private string _shareUrl = "";

        public BridgeHost(Func<string, Task> send, Action<string> log)
        {
            _send = send;
            _dispatcher = new BridgeDispatcher(send, log);
            try
            {
                _uiDispatcher = Window.Current != null ? Window.Current.Dispatcher : null;
            }
            catch
            {
                _uiDispatcher = null;
            }
            _uiSettings = new UISettings();
            _lastTheme = ReadTheme();
            try
            {
                _uiSettings.ColorValuesChanged += OnColorValuesChanged;
            }
            catch
            {
                // Theme change notifications are best effort.
            }

            _dataTransferManager = DataTransferManager.GetForCurrentView();
            _dataTransferManager.DataRequested += OnDataRequested;

            RegisterHandlers();
        }

        public static bool IsMobile
        {
            get
            {
                try
                {
                    string family = AnalyticsInfo.VersionInfo.DeviceFamily ?? "";
                    return family.Equals("Windows.Mobile", StringComparison.OrdinalIgnoreCase);
                }
                catch
                {
                    return false;
                }
            }
        }

        /// <summary>Processes one raw JSON request received from window.external.notify.</summary>
        public Task HandleNotifyAsync(string raw)
        {
            return _dispatcher.HandleNotifyAsync(raw);
        }

        public async Task EmitEventAsync(string eventName, JToken payload)
        {
            try
            {
                var evt = new JObject
                {
                    ["event"] = eventName,
                    ["payload"] = payload ?? new JObject()
                };
                string json = evt.ToString(Formatting.None);
                await _send(json).ConfigureAwait(true);
            }
            catch (Exception ex)
            {
                AppendLog("bridge: failed to emit event '" + eventName + "': " + ex);
            }
        }

        /// <summary>JSON injected as window.__ZYGOTE_UWP__ (also mirrored by Assets/www/zygote-uwp-host.js).</summary>
        public string BuildHostMarkerJson()
        {
            var marker = new JObject
            {
                ["version"] = ProtocolVersion,
                ["platform"] = "uwp",
                ["host"] = HostName,
                ["isMobile"] = IsMobile,
                ["isDesktop"] = !IsMobile,
                ["theme"] = ReadTheme(),
            ["capabilities"] = new JArray("app", "window", "system", "device", "locale", "clipboard", "share", "notifications", "storage", "secure", "files", "http", "download", "audio", "log")
            };
            return marker.ToString(Formatting.None);
        }

        private void Reg(string method, Func<JObject, JToken> handler)
        {
            _dispatcher.Register(method, p => Task.FromResult(handler(p)));
        }

        private void RegAsync(string method, Func<JObject, Task<JToken>> handler)
        {
            _dispatcher.Register(method, handler);
        }

        private void RegisterHandlers()
        {
            // Diagnostics
            Reg("bridge.ping", p => new JObject
            {
                ["pong"] = true,
                ["time"] = NowMs(),
                ["host"] = HostName,
                ["protocol"] = ProtocolVersion
            });
            Reg("debug.echo", p => new JObject
            {
                ["data"] = p["data"] ?? JValue.CreateNull(),
                ["length"] = p["data"] != null && p["data"].Type == JTokenType.String ? ((string)p["data"]).Length : 0
            });
            RegAsync("log.write", HandleLogWrite);
            RegAsync("log.read", HandleLogReadAsync);

            // App / lifecycle
            RegAsync("app.info", HandleAppInfoAsync);
            RegAsync("app.exit", HandleAppExitAsync);
            RegAsync("app.setKeepAwake", HandleSetKeepAwakeAsync);
            RegAsync("app.setStatusBar", HandleSetStatusBarAsync);

            // Window
            RegAsync("window.getInfo", p => Task.FromResult<JToken>(BuildWindowInfo()));
            RegAsync("window.setFullscreen", HandleSetFullscreenAsync);
            RegAsync("window.setSize", HandleSetSizeAsync);
            RegAsync("window.setTitle", HandleSetTitleAsync);
            RegAsync("window.setOrientation", HandleSetOrientationAsync);

            // System / device / locale
            RegAsync("device.info", HandleDeviceInfoAsync);
            RegAsync("locale.get", HandleLocaleGetAsync);
            RegAsync("system.openUrl", HandleOpenUrlAsync);

            // Clipboard / share / notifications
            RegAsync("clipboard.getText", HandleClipboardGetTextAsync);
            RegAsync("clipboard.setText", HandleClipboardSetTextAsync);
            RegAsync("share.text", HandleShareAsync);
            RegAsync("share.show", HandleShareAsync);
            RegAsync("notifications.show", HandleNotificationShowAsync);
            RegAsync("notifications.schedule", HandleNotificationScheduleAsync);
            RegAsync("notifications.cancel", HandleNotificationCancelAsync);
            RegAsync("notifications.cancelScheduled", HandleNotificationCancelScheduledAsync);
            RegAsync("notifications.clear", HandleNotificationsClearAsync);

            RegisterStorageHandlers();
            RegisterFileHandlers();
            RegisterHttpHandlers();
            RegisterMediaHandlers();
            RegisterLaunchHandlers();
            RegisterTextHandlers();
        }

        // ------------------------------------------------------------------------------------------------
        // App / window / system
        // ------------------------------------------------------------------------------------------------

        private Task<JToken> HandleAppInfoAsync(JObject p)
        {
            var package = Package.Current;
            var version = package.Id.Version;
            string versionText = string.Format(CultureInfo.InvariantCulture, "{0}.{1}.{2}.{3}", version.Major, version.Minor, version.Build, version.Revision);
            string deviceFamily = "Windows.Desktop";
            try
            {
                deviceFamily = AnalyticsInfo.VersionInfo.DeviceFamily ?? deviceFamily;
            }
            catch
            {
            }

            JToken locale = null;
            try
            {
                locale = BuildLocale();
            }
            catch
            {
                locale = new JObject();
            }

            var info = new JObject
            {
                ["name"] = "Zygote Music",
                ["version"] = versionText,
                ["packageFamilyName"] = SafeGet(() => package.Id.FamilyName) ?? "",
                ["packageFullName"] = SafeGet(() => package.Id.FullName) ?? "",
                ["deviceFamily"] = deviceFamily,
                ["isMobile"] = IsMobile,
                ["isDesktop"] = !IsMobile,
                ["arch"] = SafeGet(() => package.Id.Architecture.ToString()) ?? "",
                ["osVersion"] = GetOsVersion(),
                ["hostVersion"] = versionText,
                ["protocol"] = ProtocolVersion,
                ["theme"] = ReadTheme(),
                ["locale"] = locale,
                ["launchArguments"] = App.LaunchArguments ?? ""
            };
            return Task.FromResult<JToken>(info);
        }

        private Task<JToken> HandleAppExitAsync(JObject p)
        {
            // Give the response a moment to reach the WebView before the process exits. Capture the
            // UI dispatcher on the calling (UI) thread; Window.Current is not available on the pool.
            CoreDispatcher dispatcher = Window.Current.Dispatcher;
            _ = Task.Run(async () =>
            {
                await Task.Delay(300).ConfigureAwait(false);
                try
                {
                    await dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
                    {
                        Application.Current.Exit();
                    });
                }
                catch
                {
                }
            });
            return Task.FromResult<JToken>(true);
        }

        private Task<JToken> HandleSetKeepAwakeAsync(JObject p)
        {
            bool enabled = GetBool(p, "enabled", false);
            if (enabled && !_keepAwake)
            {
                if (_displayRequest == null)
                {
                    _displayRequest = new DisplayRequest();
                }
                _displayRequest.RequestActive();
                _keepAwake = true;
            }
            else if (!enabled && _keepAwake)
            {
                try
                {
                    _displayRequest.RequestRelease();
                }
                catch
                {
                }
                _keepAwake = false;
            }
            return Task.FromResult<JToken>(new JObject { ["enabled"] = _keepAwake });
        }

        private async Task<JToken> HandleSetStatusBarAsync(JObject p)
        {
            if (!IsMobile)
            {
                return new JObject { ["supported"] = false, ["visible"] = false, ["height"] = 0 };
            }

            bool? visible = GetNullableBool(p, "visible");
            Color? bg = ParseColor(GetString(p, "color", null));
            Color? fg = ParseColor(GetString(p, "foreground", null));
            double height = await MobileStatusBar.ApplyAsync(visible, bg, fg);
            if (visible.HasValue)
            {
                _statusBarVisible = visible.Value;
            }
            try
            {
                height = Math.Max(0, ApplicationView.GetForCurrentView().VisibleBounds.Top);
            }
            catch
            {
            }

            await EmitWindowResizedAsync();
            return new JObject { ["supported"] = true, ["visible"] = _statusBarVisible, ["height"] = height };
        }

        private JObject BuildWindowInfo()
        {
            var appView = ApplicationView.GetForCurrentView();
            Rect bounds = Window.Current.Bounds;
            double top = 0, right = 0, bottom = 0, left = 0;
            try
            {
                Rect visible = appView.VisibleBounds;
                left = Math.Max(0, visible.Left);
                top = Math.Max(0, visible.Top);
                right = Math.Max(0, bounds.Width - visible.Right);
                bottom = Math.Max(0, bounds.Height - visible.Bottom);
            }
            catch
            {
            }

            double scale = 1.0;
            try
            {
                scale = DisplayInformation.GetForCurrentView().RawPixelsPerViewPixel;
            }
            catch
            {
            }

            return new JObject
            {
                ["width"] = Math.Round(bounds.Width, 2),
                ["height"] = Math.Round(bounds.Height, 2),
                ["scale"] = Math.Round(scale, 3),
                ["dpi"] = Math.Round(96.0 * scale, 1),
                ["insets"] = new JObject
                {
                    ["top"] = Math.Round(top, 2),
                    ["right"] = Math.Round(right, 2),
                    ["bottom"] = Math.Round(bottom, 2),
                    ["left"] = Math.Round(left, 2)
                },
                ["fullscreen"] = _fullscreen || SafeGet(() => appView.IsFullScreenMode),
                ["isMobile"] = IsMobile,
                ["orientation"] = bounds.Width >= bounds.Height ? "landscape" : "portrait",
                ["theme"] = ReadTheme(),
                ["statusBarVisible"] = _statusBarVisible
            };
        }

        public Task EmitWindowResizedAsync()
        {
            JObject info;
            try
            {
                info = BuildWindowInfo();
            }
            catch
            {
                return Task.CompletedTask;
            }
            var payload = new JObject
            {
                ["width"] = info["width"],
                ["height"] = info["height"],
                ["scale"] = info["scale"],
                ["insets"] = info["insets"],
                ["orientation"] = info["orientation"],
                ["fullscreen"] = info["fullscreen"]
            };
            return EmitEventAsync("window.resized", payload);
        }

        private async Task<JToken> HandleSetFullscreenAsync(JObject p)
        {
            bool fullscreen = GetBool(p, "fullscreen", false);
            bool applied = false;
            var appView = ApplicationView.GetForCurrentView();

            if (fullscreen)
            {
                if (IsMobile)
                {
                    // On phone, hiding the status bar is the immersive mode users expect.
                    try
                    {
                        if (await MobileStatusBar.SetVisibleAsync(false))
                        {
                            _statusBarVisible = false;
                        }
                    }
                    catch
                    {
                    }
                }
                try
                {
                    applied = appView.TryEnterFullScreenMode();
                }
                catch
                {
                    applied = false;
                }
                _fullscreen = applied || (IsMobile && !_statusBarVisible);
            }
            else
            {
                try
                {
                    appView.ExitFullScreenMode();
                }
                catch
                {
                }
                if (IsMobile)
                {
                    try
                    {
                        if (await MobileStatusBar.SetVisibleAsync(true))
                        {
                            _statusBarVisible = true;
                        }
                    }
                    catch
                    {
                    }
                }
                applied = true;
                _fullscreen = false;
            }

            await EmitWindowResizedAsync();
            return new JObject { ["fullscreen"] = _fullscreen, ["applied"] = applied };
        }

        private Task<JToken> HandleSetSizeAsync(JObject p)
        {
            double width = GetDouble(p, "width", 0);
            double height = GetDouble(p, "height", 0);
            if (width < 240 || height < 240 || width > 10000 || height > 10000)
            {
                throw new BridgeException("EINVAL", "window.setSize requires width and height between 240 and 10000.");
            }

            bool applied = false;
            if (!IsMobile)
            {
                try
                {
                    applied = ApplicationView.GetForCurrentView().TryResizeView(new Size(width, height));
                }
                catch
                {
                    applied = false;
                }
            }
            var bounds = Window.Current.Bounds;
            return Task.FromResult<JToken>(new JObject
            {
                ["applied"] = applied,
                ["width"] = Math.Round(bounds.Width, 2),
                ["height"] = Math.Round(bounds.Height, 2)
            });
        }

        private Task<JToken> HandleSetTitleAsync(JObject p)
        {
            string title = GetString(p, "title", "Zygote Music");
            if (string.IsNullOrEmpty(title))
            {
                title = "Zygote Music";
            }
            if (!IsMobile)
            {
                try
                {
                    ApplicationView.GetForCurrentView().Title = title;
                }
                catch
                {
                }
            }
            return Task.FromResult<JToken>(new JObject { ["title"] = title });
        }

        private Task<JToken> HandleSetOrientationAsync(JObject p)
        {
            string orientation = (GetString(p, "orientation", "any") ?? "any").ToLowerInvariant();
            DisplayOrientations prefs;
            switch (orientation)
            {
                case "portrait":
                    prefs = DisplayOrientations.Portrait;
                    break;
                case "landscape":
                    prefs = DisplayOrientations.Landscape;
                    break;
                case "any":
                case "auto":
                    prefs = DisplayOrientations.Portrait | DisplayOrientations.Landscape;
                    break;
                default:
                    throw new BridgeException("EINVAL", "orientation must be portrait, landscape or any.");
            }

            bool applied = false;
            if (IsMobile)
            {
                try
                {
                    DisplayInformation.AutoRotationPreferences = prefs;
                    applied = true;
                }
                catch
                {
                    applied = false;
                }
            }
            return Task.FromResult<JToken>(new JObject { ["orientation"] = orientation, ["applied"] = applied });
        }

        private Task<JToken> HandleDeviceInfoAsync(JObject p)
        {
            string name = "";
            string manufacturer = "";
            string model = "";
            try
            {
                var eas = new EasClientDeviceInformation();
                name = eas.FriendlyName ?? "";
                manufacturer = eas.SystemManufacturer ?? "";
                model = eas.SystemProductName ?? "";
            }
            catch
            {
            }

            string deviceFamily = SafeGet(() => AnalyticsInfo.VersionInfo.DeviceFamily) ?? "";
            var info = new JObject
            {
                ["name"] = string.IsNullOrEmpty(name) ? "Windows Device" : name,
                ["manufacturer"] = manufacturer,
                ["model"] = model,
                ["deviceFamily"] = deviceFamily,
                ["deviceForm"] = SafeGet(() => AnalyticsInfo.DeviceForm) ?? "",
                ["osVersion"] = GetOsVersion(),
                ["arch"] = SafeGet(() => Package.Current.Id.Architecture.ToString()) ?? "",
                ["isMobile"] = IsMobile,
                ["isDesktop"] = !IsMobile,
                ["isTablet"] = SafeGet(() => AnalyticsInfo.DeviceForm == "Tablet"),
                ["appName"] = "Zygote Music",
                ["appVersion"] = SafeGet(() => FormatVersion(Package.Current.Id.Version)) ?? "1.0.0.0"
            };
            return Task.FromResult<JToken>(info);
        }

        private Task<JToken> HandleLocaleGetAsync(JObject p)
        {
            return Task.FromResult<JToken>(BuildLocale());
        }

        private static JObject BuildLocale()
        {
            var languages = new JArray();
            try
            {
                foreach (var lang in ApplicationLanguages.Languages)
                {
                    if (!string.IsNullOrEmpty(lang))
                    {
                        languages.Add(lang);
                    }
                }
            }
            catch
            {
            }

            string language = languages.Count > 0 ? (string)languages[0] : "en-US";
            string region = "";
            string clock = "";
            try
            {
                region = GlobalizationPreferences.HomeGeographicRegion ?? "";
            }
            catch
            {
            }
            if (string.IsNullOrEmpty(region))
            {
                try
                {
                    region = new GeographicRegion().CodeTwoLetter ?? "";
                }
                catch
                {
                }
            }

            string timeZone = "";
            string timeZoneDisplay = "";
            try
            {
                timeZone = TimeZoneInfo.Local.Id;
                timeZoneDisplay = TimeZoneInfo.Local.DisplayName;
            }
            catch
            {
            }

            return new JObject
            {
                ["language"] = language,
                ["languages"] = languages,
                ["region"] = region,
                ["clock"] = string.IsNullOrEmpty(clock) ? "24HourClock" : clock,
                ["calendar"] = "gregorian",
                ["timeZone"] = timeZone,
                ["timeZoneDisplayName"] = timeZoneDisplay,
                ["currency"] = SafeGet(() => GlobalizationPreferences.Currencies != null && GlobalizationPreferences.Currencies.Count > 0 ? GlobalizationPreferences.Currencies[0] : "") ?? "",
                ["utcOffsetMinutes"] = (int)TimeZoneInfo.Local.GetUtcOffset(DateTimeOffset.UtcNow).TotalMinutes
            };
        }

        private async Task<JToken> HandleOpenUrlAsync(JObject p)
        {
            string url = GetString(p, "url", null);
            if (string.IsNullOrWhiteSpace(url))
            {
                throw new BridgeException("EINVAL", "system.openUrl requires a url.");
            }
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri))
            {
                throw new BridgeException("EINVAL", "Invalid url: " + url);
            }
            string scheme = uri.Scheme.ToLowerInvariant();
            if (scheme != "http" && scheme != "https" && scheme != "mailto")
            {
                throw new BridgeException("EINVAL", "Only http, https and mailto URLs can be opened externally.");
            }
            bool opened = await Launcher.LaunchUriAsync(uri);
            return new JObject { ["opened"] = opened, ["url"] = uri.AbsoluteUri };
        }

        // ------------------------------------------------------------------------------------------------
        // Clipboard / share / notifications
        // ------------------------------------------------------------------------------------------------

        private async Task<JToken> HandleClipboardGetTextAsync(JObject p)
        {
            string text = "";
            try
            {
                DataPackageView view = Clipboard.GetContent();
                if (view != null && view.Contains(StandardDataFormats.Text))
                {
                    text = await view.GetTextAsync() ?? "";
                }
            }
            catch (Exception ex)
            {
                throw new BridgeException("ECLIPBOARD", "Unable to read the clipboard: " + ex.Message);
            }
            return new JObject { ["text"] = text };
        }

        private Task<JToken> HandleClipboardSetTextAsync(JObject p)
        {
            string text = GetString(p, "text", "");
            try
            {
                var data = new DataPackage();
                data.SetText(text ?? "");
                Clipboard.SetContent(data);
            }
            catch (Exception ex)
            {
                throw new BridgeException("ECLIPBOARD", "Unable to write to the clipboard: " + ex.Message);
            }
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private async Task<JToken> HandleShareAsync(JObject p)
        {
            _shareTitle = GetString(p, "title", "Zygote Music") ?? "Zygote Music";
            _shareText = GetString(p, "text", "") ?? "";
            _shareUrl = GetString(p, "url", "") ?? "";
            if (string.IsNullOrEmpty(_shareText) && string.IsNullOrEmpty(_shareUrl))
            {
                throw new BridgeException("EINVAL", "share.text requires text and/or url.");
            }
            try
            {
                DataTransferManager.ShowShareUI();
            }
            catch (Exception ex)
            {
                throw new BridgeException("ESHARE", "Unable to open the share UI: " + ex.Message);
            }
            await Task.CompletedTask;
            return new JObject { ["shown"] = true };
        }

        private void OnDataRequested(DataTransferManager sender, DataRequestedEventArgs args)
        {
            try
            {
                DataPackage data = args.Request.Data;
                data.Properties.Title = string.IsNullOrEmpty(_shareTitle) ? "Zygote Music" : _shareTitle;
                if (!string.IsNullOrEmpty(_shareText))
                {
                    data.SetText(_shareText);
                }
                if (!string.IsNullOrEmpty(_shareUrl) && Uri.IsWellFormedUriString(_shareUrl, UriKind.Absolute))
                {
                    data.SetWebLink(new Uri(_shareUrl));
                }
                data.Properties.Description = "Shared from Zygote Music";
            }
            catch
            {
            }
        }

        private static string ToastTagForId(string id)
        {
            if (string.IsNullOrEmpty(id))
            {
                return null;
            }
            using (var sha = System.Security.Cryptography.SHA1.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(id));
                var sb = new StringBuilder(16);
                for (int i = 0; i < 8; i++)
                {
                    sb.Append(hash[i].ToString("x2", CultureInfo.InvariantCulture));
                }
                return sb.ToString();
            }
        }

        private static string XmlEscape(string value)
        {
            if (string.IsNullOrEmpty(value))
            {
                return "";
            }
            return value.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\"", "&quot;").Replace("'", "&apos;");
        }

        private static XmlDocument BuildToastXml(string title, string body, string launch)
        {
            string safeTitle = XmlEscape(title ?? "Zygote Music");
            if (safeTitle.Length == 0)
            {
                safeTitle = "Zygote Music";
            }
            string safeBody = XmlEscape(body ?? "");
            string safeLaunch = XmlEscape(launch ?? "");
            string xml =
                "<toast" + (string.IsNullOrEmpty(safeLaunch) ? "" : " launch=\"" + safeLaunch + "\"") + ">" +
                "<visual><binding template=\"ToastGeneric\">" +
                "<text>" + safeTitle + "</text>" +
                "<text>" + safeBody + "</text>" +
                "</binding></visual>" +
                "</toast>";
            var doc = new XmlDocument();
            doc.LoadXml(xml);
            return doc;
        }

        private async Task<JToken> HandleNotificationShowAsync(JObject p)
        {
            string id = GetString(p, "id", null);
            string title = GetString(p, "title", "Zygote Music") ?? "Zygote Music";
            string body = GetString(p, "body", "") ?? "";
            string launch = GetString(p, "launch", "") ?? "";
            bool silent = GetBool(p, "silent", false);
            try
            {
                XmlDocument xml = BuildToastXml(title, body, launch);
                var toast = new ToastNotification(xml);
                string tag = ToastTagForId(id);
                if (!string.IsNullOrEmpty(tag))
                {
                    toast.Tag = tag;
                    toast.Group = ToastGroup;
                }
                if (silent)
                {
                    toast.SuppressPopup = true;
                }
                ToastNotificationManager.CreateToastNotifier().Show(toast);
            }
            catch (Exception ex)
            {
                throw new BridgeException("ENOTIFY", "Unable to show notification: " + ex.Message);
            }
            await Task.CompletedTask;
            return new JObject { ["shown"] = true, ["id"] = id ?? "" };
        }

        private async Task<JToken> HandleNotificationScheduleAsync(JObject p)
        {
            string id = GetString(p, "id", null);
            string title = GetString(p, "title", "Zygote Music") ?? "Zygote Music";
            string body = GetString(p, "body", "") ?? "";
            string launch = GetString(p, "launch", "") ?? "";
            long deliverAt = GetLong(p, "deliverAt", 0);
            if (deliverAt <= 0)
            {
                throw new BridgeException("EINVAL", "notifications.schedule requires deliverAt (unix ms).");
            }
            DateTimeOffset when = DateTimeOffset.FromUnixTimeMilliseconds(deliverAt);
            if (when <= DateTimeOffset.Now)
            {
                when = DateTimeOffset.Now.AddSeconds(1);
            }
            string key = string.IsNullOrEmpty(id) ? ("sched-" + Guid.NewGuid().ToString("N")) : id;
            try
            {
                XmlDocument xml = BuildToastXml(title, body, launch);
                var scheduled = new ScheduledToastNotification(xml, when);
                string tag = ToastTagForId(key);
                if (!string.IsNullOrEmpty(tag))
                {
                    scheduled.Tag = tag;
                    scheduled.Group = ToastGroup;
                }
                ToastNotificationManager.CreateToastNotifier().AddToSchedule(scheduled);
                lock (_scheduledToasts)
                {
                    _scheduledToasts[key] = scheduled;
                }
            }
            catch (Exception ex)
            {
                throw new BridgeException("ENOTIFY", "Unable to schedule notification: " + ex.Message);
            }
            await Task.CompletedTask;
            return new JObject { ["scheduled"] = true, ["id"] = key, ["deliverAt"] = when.ToUnixTimeMilliseconds() };
        }

        private Task<JToken> HandleNotificationCancelAsync(JObject p)
        {
            string id = GetString(p, "id", null);
            if (string.IsNullOrEmpty(id))
            {
                throw new BridgeException("EINVAL", "notifications.cancel requires id.");
            }
            bool cancelled = false;
            string tag = ToastTagForId(id);
            try
            {
                if (!string.IsNullOrEmpty(tag))
                {
                    ToastNotificationManager.History.Remove(tag, ToastGroup);
                    cancelled = true;
                }
            }
            catch
            {
            }
            ScheduledToastNotification scheduled = null;
            lock (_scheduledToasts)
            {
                if (_scheduledToasts.TryGetValue(id, out scheduled))
                {
                    _scheduledToasts.Remove(id);
                }
            }
            if (scheduled != null)
            {
                try
                {
                    ToastNotificationManager.CreateToastNotifier().RemoveFromSchedule(scheduled);
                    cancelled = true;
                }
                catch
                {
                }
            }
            return Task.FromResult<JToken>(new JObject { ["cancelled"] = cancelled, ["id"] = id });
        }

        private Task<JToken> HandleNotificationCancelScheduledAsync(JObject p)
        {
            string id = GetString(p, "id", null);
            if (string.IsNullOrEmpty(id))
            {
                throw new BridgeException("EINVAL", "notifications.cancelScheduled requires id.");
            }
            bool cancelled = false;
            ScheduledToastNotification scheduled = null;
            lock (_scheduledToasts)
            {
                if (_scheduledToasts.TryGetValue(id, out scheduled))
                {
                    _scheduledToasts.Remove(id);
                }
            }
            if (scheduled != null)
            {
                try
                {
                    ToastNotificationManager.CreateToastNotifier().RemoveFromSchedule(scheduled);
                    cancelled = true;
                }
                catch
                {
                }
            }
            return Task.FromResult<JToken>(new JObject { ["cancelled"] = cancelled, ["id"] = id });
        }

        private Task<JToken> HandleNotificationsClearAsync(JObject p)
        {
            try
            {
                ToastNotificationManager.History.Clear();
            }
            catch
            {
            }
            List<ScheduledToastNotification> scheduled;
            lock (_scheduledToasts)
            {
                scheduled = _scheduledToasts.Values.ToList();
                _scheduledToasts.Clear();
            }
            try
            {
                var notifier = ToastNotificationManager.CreateToastNotifier();
                foreach (var item in scheduled)
                {
                    notifier.RemoveFromSchedule(item);
                }
            }
            catch
            {
            }
            return Task.FromResult<JToken>(new JObject { ["cleared"] = true });
        }

        // ------------------------------------------------------------------------------------------------
        // Logging
        // ------------------------------------------------------------------------------------------------

        private Task<JToken> HandleLogWrite(JObject p)
        {
            if (!DebugLoggingEnabled)
            {
                return Task.FromResult<JToken>(true);
            }
            string level = GetString(p, "level", "info") ?? "info";
            string message = GetString(p, "message", "") ?? "";
            if (message.Length > 8000)
            {
                message = message.Substring(0, 8000) + "…";
            }
            AppendLog(level + ": " + message);
            return Task.FromResult<JToken>(true);
        }

        private async Task<JToken> HandleLogReadAsync(JObject p)
        {
            if (!DebugLoggingEnabled)
            {
                return new JObject { ["text"] = "" };
            }
            try
            {
                StorageFile file = await ApplicationData.Current.LocalFolder.GetFileAsync(LogFileName);
                string text = await FileIO.ReadTextAsync(file);
                return new JObject { ["text"] = text };
            }
            catch
            {
                return new JObject { ["text"] = "" };
            }
        }

        private static readonly object LogGate = new object();

        public static void AppendLog(string line)
        {
            if (!DebugLoggingEnabled)
            {
                return;
            }
            string entry = DateTimeOffset.Now.ToString("yyyy-MM-dd HH:mm:ss.fff", CultureInfo.InvariantCulture) + " " + line;
            System.Diagnostics.Debug.WriteLine("[ZygoteUwp] " + line);
            try
            {
                lock (LogGate)
                {
                    StorageFolder folder = ApplicationData.Current.LocalFolder;
                    StorageFile file = folder.CreateFileAsync(LogFileName, CreationCollisionOption.OpenIfExists).AsTask().GetAwaiter().GetResult();
                    var props = file.GetBasicPropertiesAsync().AsTask().GetAwaiter().GetResult();
                    if (props.Size > 512 * 1024)
                    {
                        try
                        {
                            StorageFile old = folder.CreateFileAsync("zygote.prev.log", CreationCollisionOption.ReplaceExisting).AsTask().GetAwaiter().GetResult();
                            file.MoveAndReplaceAsync(old).AsTask().GetAwaiter().GetResult();
                        }
                        catch
                        {
                        }
                        file = folder.CreateFileAsync(LogFileName, CreationCollisionOption.OpenIfExists).AsTask().GetAwaiter().GetResult();
                    }
                    FileIO.AppendTextAsync(file, entry + "\r\n").AsTask().GetAwaiter().GetResult();
                }
            }
            catch
            {
            }
        }

        /// <summary>
        /// Remove diagnostic logs left behind by earlier Debug builds (or by a previous version that logged
        /// unconditionally). Called on startup when verbose diagnostics are disabled.
        /// </summary>
        public static void DeleteDiagnosticLogs()
        {
            try
            {
                StorageFolder folder = ApplicationData.Current.LocalFolder;
                foreach (string name in new[] { LogFileName, "zygote.prev.log", "zygote-crash.log" })
                {
                    try
                    {
                        StorageFile file = folder.GetFileAsync(name).AsTask().GetAwaiter().GetResult();
                        file.DeleteAsync(StorageDeleteOption.PermanentDelete).AsTask().GetAwaiter().GetResult();
                    }
                    catch
                    {
                    }
                }
            }
            catch
            {
            }
        }

        // ------------------------------------------------------------------------------------------------
        // Theme
        // ------------------------------------------------------------------------------------------------

        private string ReadTheme()
        {
            try
            {
                Color bg = _uiSettings.GetColorValue(UIColorType.Background);
                int luminance = bg.R + bg.G + bg.B;
                return luminance < 382 ? "dark" : "light";
            }
            catch
            {
                try
                {
                    return Application.Current.RequestedTheme == ApplicationTheme.Dark ? "dark" : "light";
                }
                catch
                {
                    return "dark";
                }
            }
        }

        private void OnColorValuesChanged(UISettings sender, object args)
        {
            try
            {
                string theme = ReadTheme();
                if (theme == _lastTheme)
                {
                    return;
                }
                _lastTheme = theme;
                _ = EmitEventAsync("theme.changed", new JObject { ["theme"] = theme });
            }
            catch
            {
            }
        }

        // ------------------------------------------------------------------------------------------------
        // Small helpers
        // ------------------------------------------------------------------------------------------------

        internal static long NowMs()
        {
            return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }

        private static T SafeGet<T>(Func<T> getter)
        {
            try
            {
                return getter();
            }
            catch
            {
                return default(T);
            }
        }

        internal static string GetOsVersion()
        {
            try
            {
                string raw = AnalyticsInfo.VersionInfo.DeviceFamilyVersion ?? "";
                ulong v;
                if (ulong.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out v))
                {
                    ulong major = (v & 0xFFFF000000000000UL) >> 48;
                    ulong minor = (v & 0x0000FFFF00000000UL) >> 32;
                    ulong build = (v & 0x00000000FFFF0000UL) >> 16;
                    ulong revision = v & 0x000000000000FFFFUL;
                    return string.Format(CultureInfo.InvariantCulture, "{0}.{1}.{2}.{3}", major, minor, build, revision);
                }
            }
            catch
            {
            }
            return "10.0.0.0";
        }

        private static string FormatVersion(PackageVersion version)
        {
            return string.Format(CultureInfo.InvariantCulture, "{0}.{1}.{2}.{3}", version.Major, version.Minor, version.Build, version.Revision);
        }

        internal static string GetString(JObject p, string name, string defaultValue)
        {
            JToken token = p == null ? null : p[name];
            if (token == null || token.Type == JTokenType.Null)
            {
                return defaultValue;
            }
            if (token.Type == JTokenType.String)
            {
                return (string)token;
            }
            return token.ToString(Formatting.None);
        }

        internal static bool GetBool(JObject p, string name, bool defaultValue)
        {
            JToken token = p == null ? null : p[name];
            if (token == null || token.Type == JTokenType.Null)
            {
                return defaultValue;
            }
            if (token.Type == JTokenType.Boolean)
            {
                return (bool)token;
            }
            if (token.Type == JTokenType.String)
            {
                bool b;
                if (bool.TryParse((string)token, out b))
                {
                    return b;
                }
            }
            if (token.Type == JTokenType.Integer)
            {
                return (long)token != 0;
            }
            return defaultValue;
        }

        internal static bool? GetNullableBool(JObject p, string name)
        {
            JToken token = p == null ? null : p[name];
            if (token == null || token.Type == JTokenType.Null)
            {
                return null;
            }
            return GetBool(p, name, false);
        }

        internal static long GetLong(JObject p, string name, long defaultValue)
        {
            JToken token = p == null ? null : p[name];
            if (token == null || token.Type == JTokenType.Null)
            {
                return defaultValue;
            }
            try
            {
                if (token.Type == JTokenType.Integer)
                {
                    return (long)token;
                }
                if (token.Type == JTokenType.Float)
                {
                    return (long)(double)token;
                }
                long l;
                if (long.TryParse(token.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out l))
                {
                    return l;
                }
            }
            catch
            {
            }
            return defaultValue;
        }

        internal static long? GetNullableLong(JObject p, string name)
        {
            JToken token = p == null ? null : p[name];
            if (token == null || token.Type == JTokenType.Null)
            {
                return null;
            }
            return GetLong(p, name, 0);
        }

        internal static double GetDouble(JObject p, string name, double defaultValue)
        {
            JToken token = p == null ? null : p[name];
            if (token == null || token.Type == JTokenType.Null)
            {
                return defaultValue;
            }
            try
            {
                if (token.Type == JTokenType.Float || token.Type == JTokenType.Integer)
                {
                    return (double)token;
                }
                double d;
                if (double.TryParse(token.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out d))
                {
                    return d;
                }
            }
            catch
            {
            }
            return defaultValue;
        }

        internal static Color? ParseColor(string value)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return null;
            }
            string hex = value.Trim().TrimStart('#');
            try
            {
                if (hex.Length == 6)
                {
                    return Color.FromArgb(255,
                        byte.Parse(hex.Substring(0, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture),
                        byte.Parse(hex.Substring(2, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture),
                        byte.Parse(hex.Substring(4, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture));
                }
                if (hex.Length == 8)
                {
                    return Color.FromArgb(
                        byte.Parse(hex.Substring(0, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture),
                        byte.Parse(hex.Substring(2, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture),
                        byte.Parse(hex.Substring(4, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture),
                        byte.Parse(hex.Substring(6, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture));
                }
            }
            catch
            {
            }
            return null;
        }
    }
}
