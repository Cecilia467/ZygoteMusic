using System;
using System.Collections.Generic;
using System.Globalization;
using System.Threading.Tasks;
using Windows.Foundation;
using Windows.Media.Core;
using Windows.Media.Playback;
using Windows.Storage;
using Windows.UI.Core;
using Windows.UI.ViewManagement;
using Windows.UI.Xaml;

namespace ZygoteUwp
{
    /// <summary>
    /// Native media / desktop-lyric / mobile-inset bridge surface (U-1, U-2, U-3, U-8).
    ///
    ///   media.update {title?, artist?, album?, artwork?, state, positionMs?, durationMs?, rate?, hasTrack?}
    ///   media.getState -> live SMTC + extended-execution diagnostics
    ///   media.button event -> {action:"play"|"pause"|"stop"|"next"|"previous"|"seek"|..., positionMs?, source:"smtc"}
    ///   media.simulateButton {action, positionMs?} (diagnostic)
    ///
    ///   lyric.show {isShowToggleAnima?, isSingleLine?, isLock?, unplayColor?, playedColor?, shadowColor?,
    ///               opacity?, textSize?, width?, maxLineNum?, positionX?, positionY?, textPositionX?,
    ///               textPositionY?, emptyText?, sendText?}
    ///   lyric.hide / lyric.setLyric {lyric, translation, romalrc} / lyric.play {timeMs} / lyric.pause /
    ///   lyric.seek {timeMs} / lyric.setPlaybackRate {rate} / lyric.toggleTranslation {show} /
    ///   lyric.toggleRoma {show} / lyric.toggleLock {lock} / lyric.setColor {unplayColor, playedColor, shadowColor} /
    ///   lyric.setAlpha {alpha} / lyric.setTextSize {size} / lyric.setShowToggleAnima {show} /
    ///   lyric.setSingleLine {single} / lyric.setPosition {x, y} / lyric.setMaxLineNum {num} /
    ///   lyric.setWidth {width} / lyric.setLyricTextPosition {x, y} / lyric.setSendLyricTextEvent {isSend} /
    ///   lyric.checkOverlayPermission / lyric.openOverlayPermissionActivity / lyric.getState
    ///   lyric.position event -> {x, y} (normalised 0..100 after the user drags the overlay)
    ///   lyric.line event -> {text, extendedLyrics:[...]} (only when sendText is enabled)
    ///
    ///   app.getSystemBarInsets -> {left, right, bottom, statusBarTop, stableStatusBarTop, cutoutTop,
    ///                              insets:{top,right,bottom,left}, isMobile, supported}
    /// </summary>
    internal sealed partial class BridgeHost
    {
        private MediaSessionHost _mediaSession;
        private NativeAudioHost _nativeAudio;
        private int _audioLoadGeneration;
        private LyricWindowHost _lyricWindow;
        private double _lastStatusBarInset;

        private void RegisterMediaHandlers()
        {
            // U-1 / U-2: SMTC + background execution.
            RegAsync("media.update", HandleMediaUpdateAsync);
            RegAsync("media.getState", HandleMediaGetStateAsync);
            RegAsync("media.simulateButton", HandleMediaSimulateButtonAsync);

            // Native audio output (background playback + media controls). The web player
            // uses an HTMLAudioElement-compatible adapter when the host advertises the
            // 'audio' capability.
            RegAsync("audio.load", HandleAudioLoadAsync);
            RegAsync("audio.play", HandleAudioPlayAsync);
            RegAsync("audio.pause", HandleAudioPauseAsync);
            RegAsync("audio.stop", HandleAudioStopAsync);
            RegAsync("audio.seek", HandleAudioSeekAsync);
            RegAsync("audio.configure", HandleAudioConfigureAsync);
            RegAsync("audio.getState", HandleAudioGetStateAsync);

            // U-3: native always-on-top desktop lyric window (desktop only; rejects with ENOTSUP
            // when Win32 window creation is not available so the web layer can fall back).
            RegAsync("lyric.show", HandleLyricShowAsync);
            RegAsync("lyric.hide", HandleLyricHideAsync);
            RegAsync("lyric.setLyric", HandleLyricSetLyricAsync);
            RegAsync("lyric.play", HandleLyricPlayAsync);
            RegAsync("lyric.pause", HandleLyricPauseAsync);
            RegAsync("lyric.seek", HandleLyricSeekAsync);
            RegAsync("lyric.setPlaybackRate", HandleLyricSetPlaybackRateAsync);
            RegAsync("lyric.toggleTranslation", HandleLyricToggleTranslationAsync);
            RegAsync("lyric.toggleRoma", HandleLyricToggleRomaAsync);
            RegAsync("lyric.toggleLock", HandleLyricToggleLockAsync);
            RegAsync("lyric.setColor", HandleLyricSetColorAsync);
            RegAsync("lyric.setAlpha", HandleLyricSetAlphaAsync);
            RegAsync("lyric.setTextSize", HandleLyricSetTextSizeAsync);
            RegAsync("lyric.setShowToggleAnima", HandleLyricSetShowToggleAnimaAsync);
            RegAsync("lyric.setSingleLine", HandleLyricSetSingleLineAsync);
            RegAsync("lyric.setPosition", HandleLyricSetPositionAsync);
            RegAsync("lyric.setMaxLineNum", HandleLyricSetMaxLineNumAsync);
            RegAsync("lyric.setWidth", HandleLyricSetWidthAsync);
            RegAsync("lyric.setLyricTextPosition", HandleLyricSetLyricTextPositionAsync);
            RegAsync("lyric.setSendLyricTextEvent", HandleLyricSetSendLyricTextEventAsync);
            RegAsync("lyric.checkOverlayPermission", HandleLyricCheckOverlayPermissionAsync);
            RegAsync("lyric.openOverlayPermissionActivity", HandleLyricOpenOverlayPermissionAsync);
            RegAsync("lyric.getState", HandleLyricGetStateAsync);

            // U-8: mobile status-bar / safe-area insets (zeros on desktop).
            Reg("app.getSystemBarInsets", HandleGetSystemBarInsets);
        }

        /// <summary>Called from App.OnSuspending (minimal deferral): log and release idle background sessions.</summary>
        public void NotifyAppSuspending()
        {
            if (_mediaSession != null)
            {
                _mediaSession.NotifySuspending();
            }
        }

        // ------------------------------------------------------------------------------------------------
        // U-1 / U-2: SMTC + extended execution
        // ------------------------------------------------------------------------------------------------

        private MediaSessionHost EnsureMediaSession()
        {
            if (_mediaSession == null)
            {
                _mediaSession = new MediaSessionHost(msg => AppendLog(msg));
                _mediaSession.ButtonPressed += OnMediaButtonPressed;
            }
            return _mediaSession;
        }

        private void OnMediaButtonPressed(string action, double positionMs)
        {
            // Native audio: apply the basic transport action immediately so play/pause/
            // stop/seek still work if the WebView is suspended in the background. The
            // event is still forwarded to the web player for queue/state synchronisation.
            NativeAudioHost nativeAudio = _nativeAudio;
            if (nativeAudio != null && nativeAudio.HasSource)
            {
                _ = RunOnUiAsync(() =>
                {
                    try
                    {
                        switch (action)
                        {
                            case "play":
                                nativeAudio.Play();
                                break;
                            case "pause":
                            case "stop":
                                nativeAudio.Pause();
                                break;
                            case "seek":
                                if (!double.IsNaN(positionMs) && !double.IsInfinity(positionMs))
                                {
                                    nativeAudio.Seek(positionMs);
                                }
                                break;
                            default:
                                break;
                        }
                        if (_mediaSession != null)
                        {
                            _mediaSession.ApplyNativeControl(action, positionMs);
                        }
                    }
                    catch (Exception ex)
                    {
                        AppendLog("audio: native button failed: " + ex.Message);
                    }
                    return true;
                });
            }
            var payload = new JObject
            {
                ["action"] = action ?? "",
                ["source"] = "smtc"
            };
            if (!double.IsNaN(positionMs) && !double.IsInfinity(positionMs))
            {
                payload["positionMs"] = Math.Round(positionMs, 1);
            }
            AppendLog("media: forwarding button '" + action + "' to web player");
            _ = EmitEventAsync("media.button", payload);
        }

        private Task<JToken> HandleMediaUpdateAsync(JObject p)
        {
            MediaSessionHost host = EnsureMediaSession();
            JObject state = host.Update(p);
            return Task.FromResult<JToken>(state);
        }

        private Task<JToken> HandleMediaGetStateAsync(JObject p)
        {
            MediaSessionHost host = EnsureMediaSession();
            host.EnsureInitialized();
            return Task.FromResult<JToken>(host.GetState());
        }

        private Task<JToken> HandleMediaSimulateButtonAsync(JObject p)
        {
            string action = (GetString(p, "action", "") ?? "").Trim().ToLowerInvariant();
            if (action != "play" && action != "pause" && action != "stop" && action != "next" && action != "previous" && action != "seek")
            {
                throw new BridgeException("EINVAL", "media.simulateButton requires action play|pause|stop|next|previous|seek.");
            }
            double positionMs = GetDouble(p, "positionMs", double.NaN);
            if (action == "seek" && (double.IsNaN(positionMs) || double.IsInfinity(positionMs)))
            {
                throw new BridgeException("EINVAL", "media.simulateButton seek requires positionMs.");
            }
            MediaSessionHost host = EnsureMediaSession();
            host.SimulateButton(action, positionMs);
            return Task.FromResult<JToken>(new JObject { ["simulated"] = action });
        }

        // ------------------------------------------------------------------------------------------------
        // Native audio output
        // ------------------------------------------------------------------------------------------------

        private NativeAudioHost EnsureNativeAudio()
        {
            if (_nativeAudio == null)
            {
                _nativeAudio = new NativeAudioHost(
                    (eventName, payload) => { _ = EmitEventAsync(eventName, payload); },
                    msg => AppendLog(msg));
            }
            return _nativeAudio;
        }

        private Task<T> RunOnUiAsync<T>(Func<T> action)
        {
            CoreDispatcher dispatcher = _uiDispatcher;
            if (dispatcher == null || dispatcher.HasThreadAccess)
            {
                return Task.FromResult(action());
            }
            var tcs = new TaskCompletionSource<T>();
            _ = dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
            {
                try
                {
                    tcs.TrySetResult(action());
                }
                catch (Exception ex)
                {
                    tcs.TrySetException(ex);
                }
            });
            return tcs.Task;
        }

        private async Task<MediaSource> CreateAudioMediaSourceAsync(string url)
        {
            string value = (url ?? "").Trim();
            if (value.Length == 0)
            {
                throw new BridgeException("EINVAL", "audio.load requires a URL.");
            }
            if (value.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                value.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                Uri uri;
                if (!Uri.TryCreate(value, UriKind.Absolute, out uri))
                {
                    throw new BridgeException("EINVAL", "Invalid audio URL: " + value);
                }
                return MediaSource.CreateFromUri(uri);
            }
            if (value.StartsWith("blob:", StringComparison.OrdinalIgnoreCase) ||
                value.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
            {
                throw new BridgeException("ENOTSUP", "Native audio cannot play blob:/data: URLs.");
            }
            if (value.StartsWith("ms-appx://", StringComparison.OrdinalIgnoreCase))
            {
                Uri appUri;
                if (!Uri.TryCreate(value, UriKind.Absolute, out appUri))
                {
                    throw new BridgeException("EINVAL", "Invalid app audio URI: " + value);
                }
                StorageFile appFile = await StorageFile.GetFileFromApplicationUriAsync(appUri);
                return MediaSource.CreateFromStorageFile(appFile);
            }
            // local:/temp:/cache:/pick:/music:/absolute/file:// -> StorageFile
            ResolvedPath rp = ParsePath(value);
            StorageFile file = await GetFileAsync(rp, false, false);
            return MediaSource.CreateFromStorageFile(file);
        }

        private async Task<JToken> HandleAudioLoadAsync(JObject p)
        {
            string url = GetString(p, "url", "") ?? "";
            if (string.IsNullOrWhiteSpace(url))
            {
                _audioLoadGeneration++;
                return await RunOnUiAsync<JToken>(() =>
                {
                    NativeAudioHost host = EnsureNativeAudio();
                    host.Stop();
                    return host.GetState();
                });
            }
            int generation = ++_audioLoadGeneration;
            MediaSource source;
            try
            {
                source = await CreateAudioMediaSourceAsync(url);
            }
            catch (BridgeException)
            {
                throw;
            }
            catch (Exception ex)
            {
                throw new BridgeException("ENOENT", "Cannot open audio '" + url + "': " + ex.Message);
            }
            if (generation != _audioLoadGeneration)
            {
                // A newer load arrived while this file/URI was being resolved.
                return await RunOnUiAsync<JToken>(() => EnsureNativeAudio().GetState());
            }
            return await RunOnUiAsync<JToken>(() =>
            {
                NativeAudioHost host = EnsureNativeAudio();
                host.Load(source, url);
                return host.GetState();
            });
        }

        private async Task<JToken> HandleAudioPlayAsync(JObject p)
        {
            return await RunOnUiAsync<JToken>(() =>
            {
                NativeAudioHost host = EnsureNativeAudio();
                host.Play();
                return host.GetState();
            });
        }

        private async Task<JToken> HandleAudioPauseAsync(JObject p)
        {
            return await RunOnUiAsync<JToken>(() =>
            {
                NativeAudioHost host = EnsureNativeAudio();
                host.Pause();
                return host.GetState();
            });
        }

        private async Task<JToken> HandleAudioStopAsync(JObject p)
        {
            _audioLoadGeneration++;
            return await RunOnUiAsync<JToken>(() =>
            {
                NativeAudioHost host = EnsureNativeAudio();
                host.Stop();
                return host.GetState();
            });
        }

        private async Task<JToken> HandleAudioSeekAsync(JObject p)
        {
            double positionMs = GetDouble(p, "positionMs", 0);
            return await RunOnUiAsync<JToken>(() =>
            {
                NativeAudioHost host = EnsureNativeAudio();
                host.Seek(positionMs);
                return host.GetState();
            });
        }

        private async Task<JToken> HandleAudioConfigureAsync(JObject p)
        {
            bool hasVolume = p != null && p["volume"] != null;
            bool hasRate = p != null && p["rate"] != null;
            double volume = hasVolume ? GetDouble(p, "volume", 1) : 1;
            double rate = hasRate ? GetDouble(p, "rate", 1) : 1;
            return await RunOnUiAsync<JToken>(() =>
            {
                NativeAudioHost host = EnsureNativeAudio();
                if (hasVolume) host.SetVolume(volume);
                if (hasRate) host.SetRate(rate);
                return host.GetState();
            });
        }

        private async Task<JToken> HandleAudioGetStateAsync(JObject p)
        {
            return await RunOnUiAsync<JToken>(() => EnsureNativeAudio().GetState());
        }

        // ------------------------------------------------------------------------------------------------
        // U-3: native desktop lyric window
        // ------------------------------------------------------------------------------------------------

        private LyricWindowHost EnsureLyricWindow()
        {
            if (_lyricWindow == null)
            {
                _lyricWindow = new LyricWindowHost(msg => AppendLog(msg));
                _lyricWindow.Emit += OnLyricWindowEvent;
            }
            return _lyricWindow;
        }

        private void OnLyricWindowEvent(string eventName, JObject payload)
        {
            _ = EmitEventAsync(eventName, payload);
        }

        private Task<JToken> HandleLyricShowAsync(JObject p)
        {
            LyricWindowHost host = EnsureLyricWindow();
            string error;
            if (!host.Show(p, out error))
            {
                AppendLog("lyric: native window unavailable: " + error);
                throw new BridgeException("ENOTSUP", "native desktop lyric window unavailable: " + error);
            }
            return Task.FromResult<JToken>(new JObject { ["shown"] = true, ["native"] = true });
        }

        private Task<JToken> HandleLyricHideAsync(JObject p)
        {
            EnsureLyricWindow().Hide();
            return Task.FromResult<JToken>(new JObject { ["hidden"] = true });
        }

        private Task<JToken> HandleLyricSetLyricAsync(JObject p)
        {
            string lyric = GetString(p, "lyric", "") ?? "";
            string translation = GetString(p, "translation", "") ?? "";
            string romalrc = GetString(p, "romalrc", "") ?? "";
            EnsureLyricWindow().SetLyric(lyric, translation, romalrc);
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricPlayAsync(JObject p)
        {
            EnsureLyricWindow().Play(GetDouble(p, "timeMs", 0));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricPauseAsync(JObject p)
        {
            EnsureLyricWindow().Pause();
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSeekAsync(JObject p)
        {
            EnsureLyricWindow().Seek(GetDouble(p, "timeMs", 0));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSetPlaybackRateAsync(JObject p)
        {
            EnsureLyricWindow().SetPlaybackRate(GetDouble(p, "rate", 1));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricToggleTranslationAsync(JObject p)
        {
            EnsureLyricWindow().ToggleTranslation(GetBool(p, "show", false));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricToggleRomaAsync(JObject p)
        {
            EnsureLyricWindow().ToggleRoma(GetBool(p, "show", false));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricToggleLockAsync(JObject p)
        {
            EnsureLyricWindow().ToggleLock(GetBool(p, "lock", false));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSetColorAsync(JObject p)
        {
            EnsureLyricWindow().SetColor(GetString(p, "unplayColor", null), GetString(p, "playedColor", null), GetString(p, "shadowColor", null));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSetAlphaAsync(JObject p)
        {
            EnsureLyricWindow().SetAlpha(GetDouble(p, "alpha", 1));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSetTextSizeAsync(JObject p)
        {
            EnsureLyricWindow().SetTextSize(GetDouble(p, "size", 18));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSetShowToggleAnimaAsync(JObject p)
        {
            EnsureLyricWindow().SetShowToggleAnima(GetBool(p, "show", true));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSetSingleLineAsync(JObject p)
        {
            EnsureLyricWindow().SetSingleLine(GetBool(p, "single", false));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSetPositionAsync(JObject p)
        {
            EnsureLyricWindow().SetPosition(GetDouble(p, "x", 0), GetDouble(p, "y", 0));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSetMaxLineNumAsync(JObject p)
        {
            EnsureLyricWindow().SetMaxLineNum(GetDouble(p, "num", 5));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSetWidthAsync(JObject p)
        {
            EnsureLyricWindow().SetWidth(GetDouble(p, "width", 100));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSetLyricTextPositionAsync(JObject p)
        {
            EnsureLyricWindow().SetLyricTextPosition(GetString(p, "x", null), GetString(p, "y", null));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricSetSendLyricTextEventAsync(JObject p)
        {
            EnsureLyricWindow().SetSendLyricTextEvent(GetBool(p, "isSend", false));
            return Task.FromResult<JToken>(new JObject { ["ok"] = true });
        }

        private Task<JToken> HandleLyricCheckOverlayPermissionAsync(JObject p)
        {
            return Task.FromResult<JToken>(new JObject { ["granted"] = true, ["supported"] = true });
        }

        private Task<JToken> HandleLyricOpenOverlayPermissionAsync(JObject p)
        {
            return Task.FromResult<JToken>(new JObject { ["opened"] = false, ["supported"] = true });
        }

        private Task<JToken> HandleLyricGetStateAsync(JObject p)
        {
            LyricWindowHost host = EnsureLyricWindow();
            return Task.FromResult<JToken>(host.GetDiagnostics());
        }

        // ------------------------------------------------------------------------------------------------
        // U-8: status bar / safe-area insets
        // ------------------------------------------------------------------------------------------------

        private JToken HandleGetSystemBarInsets(JObject p)
        {
            bool mobile = IsMobile;
            double left = 0, top = 0, right = 0, bottom = 0;
            double statusBarTop = 0, stableStatusBarTop = 0, cutoutTop = 0;
            double scale = 1.0;
            bool supported = mobile;
            if (mobile)
            {
                try
                {
                    ApplicationView view = ApplicationView.GetForCurrentView();
                    Rect visible = view.VisibleBounds;
                    Rect bounds = Window.Current.Bounds;
                    left = Math.Max(0, visible.Left);
                    top = Math.Max(0, visible.Top);
                    right = Math.Max(0, bounds.Width - visible.Right);
                    bottom = Math.Max(0, bounds.Height - visible.Bottom);
                    statusBarTop = top;
                    if (top > _lastStatusBarInset)
                    {
                        _lastStatusBarInset = top;
                    }
                    // "stable" height mirrors Android's stable inset: remember the status bar
                    // height while it was last visible so layouts can keep the gap when it hides.
                    stableStatusBarTop = Math.Max(top, _lastStatusBarInset);
                }
                catch
                {
                }
            }
            try
            {
                scale = Windows.Graphics.Display.DisplayInformation.GetForCurrentView().RawPixelsPerViewPixel;
            }
            catch
            {
            }
            var insets = new JObject
            {
                ["top"] = Math.Round(top, 2),
                ["right"] = Math.Round(right, 2),
                ["bottom"] = Math.Round(bottom, 2),
                ["left"] = Math.Round(left, 2)
            };
            return new JObject
            {
                ["left"] = Math.Round(left, 2),
                ["right"] = Math.Round(right, 2),
                ["bottom"] = Math.Round(bottom, 2),
                ["statusBarTop"] = Math.Round(statusBarTop, 2),
                ["stableStatusBarTop"] = Math.Round(stableStatusBarTop, 2),
                ["cutoutTop"] = Math.Round(cutoutTop, 2),
                ["insets"] = insets,
                ["isMobile"] = mobile,
                ["isDesktop"] = !mobile,
                ["supported"] = supported,
                ["scale"] = Math.Round(scale, 3)
            };
        }
    }
}
