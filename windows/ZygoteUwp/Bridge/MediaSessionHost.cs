using System;
using System.Collections.Generic;
using System.Globalization;
using System.Threading.Tasks;
using Windows.ApplicationModel.ExtendedExecution;
using Windows.Foundation;
using Windows.Media;
using Windows.Storage.Streams;

namespace ZygoteUwp
{
    /// <summary>
    /// Native media integration for the UWP shell:
    ///   * System Media Transport Controls (SMTC): now-playing metadata, artwork, timeline,
    ///     playback status, and hardware/media-key buttons (play/pause/stop/next/previous)
    ///     forwarded to the web player through <see cref="ButtonPressed"/>.
    ///   * Extended execution: while audio is playing the host asks Windows to keep the app
    ///     running in the background (Reason.Unspecified). The session is released when playback
    ///     pauses/stops or when Windows revokes it.
    ///
    /// Everything is defensive: on builds / device families where SMTC or extended execution is
    /// unavailable the calls fail softly and the state reported to the web app says so. All
    /// members are expected to be called on the UI thread except <see cref="GetState"/> which is
    /// safe from any thread (snapshot under lock).
    /// </summary>
    internal sealed class MediaSessionHost
    {
        private readonly object _gate = new object();
        private readonly Action<string> _log;

        // --- SMTC -----------------------------------------------------------------------------
        private SystemMediaTransportControls _smtc;
        private bool _smtcReady;
        private bool _smtcInitAttempted;
        private string _smtcError = "";
        private string _smtcInitError = "";

        private string _title = "";
        private string _artist = "";
        private string _album = "";
        private string _artwork = "";
        private string _artworkApplied = "";
        private string _appliedTitle = "";
        private string _appliedArtist = "";
        private string _appliedAlbum = "";
        private bool _metadataApplied;
        private string _playbackState = "none";
        private string _playbackStatus = "Closed";
        private bool _hasTrack;
        private double _positionMs;
        private double _durationMs;
        private double _rate = 1;
        private double _appliedDurationMs = -1;
        private long _updateCount;
        private long _lastUpdateAtMs;
        private long _buttonEventCount;
        private readonly List<string> _recentButtons = new List<string>();
        private long _seekRequestCount;

        // --- Extended execution ---------------------------------------------------------------
        private ExtendedExecutionSession _session;
        private bool _wantBackground;
        private bool _sessionRequesting;
        private bool _sessionActive;
        private string _sessionResult = "none";
        private string _sessionRevokeReason = "";
        private int _sessionRevokedCount;
        private int _sessionRequestCount;
        private string _sessionError = "";

        /// <summary>Raised (possibly on a system thread) when a transport button / seek is requested.</summary>
        public event Action<string, double> ButtonPressed;

        public MediaSessionHost(Action<string> log)
        {
            _log = log ?? (delegate { });
        }

        // ------------------------------------------------------------------------------------------------
        // SMTC
        // ------------------------------------------------------------------------------------------------

        private bool EnsureSmtc()
        {
            if (_smtcReady)
            {
                return true;
            }
            if (_smtcInitAttempted)
            {
                return false;
            }
            _smtcInitAttempted = true;
            try
            {
                SystemMediaTransportControls smtc = SystemMediaTransportControls.GetForCurrentView();
                if (smtc == null)
                {
                    _smtcInitError = "GetForCurrentView returned null";
                    _log("media: SMTC unavailable (" + _smtcInitError + ")");
                    return false;
                }
                smtc.IsEnabled = false;
                smtc.IsPlayEnabled = true;
                smtc.IsPauseEnabled = true;
                smtc.IsStopEnabled = true;
                smtc.IsNextEnabled = true;
                smtc.IsPreviousEnabled = true;
                smtc.IsFastForwardEnabled = false;
                smtc.IsRewindEnabled = false;
                smtc.IsRecordEnabled = false;
                smtc.IsChannelUpEnabled = false;
                smtc.IsChannelDownEnabled = false;
                try
                {
                    smtc.PlaybackStatus = MediaPlaybackStatus.Closed;
                }
                catch
                {
                }
                smtc.ButtonPressed += OnButtonPressed;
                smtc.PlaybackPositionChangeRequested += OnPositionChangeRequested;
                _smtc = smtc;
                _smtcReady = true;
                _log("media: SMTC acquired (IsEnabled=" + SafeGetBool(delegate { return smtc.IsEnabled; }) + ")");
                return true;
            }
            catch (Exception ex)
            {
                _smtcInitError = ex.GetType().Name + ": " + ex.Message;
                _log("media: SMTC init failed: " + _smtcInitError);
                return false;
            }
        }

        private void OnButtonPressed(SystemMediaTransportControls sender, SystemMediaTransportControlsButtonPressedEventArgs args)
        {
            try
            {
                string action = null;
                switch (args.Button)
                {
                    case SystemMediaTransportControlsButton.Play:
                        action = "play";
                        break;
                    case SystemMediaTransportControlsButton.Pause:
                        action = "pause";
                        break;
                    case SystemMediaTransportControlsButton.Stop:
                        action = "stop";
                        break;
                    case SystemMediaTransportControlsButton.Next:
                        action = "next";
                        break;
                    case SystemMediaTransportControlsButton.Previous:
                        action = "previous";
                        break;
                    case SystemMediaTransportControlsButton.FastForward:
                        action = "forward";
                        break;
                    case SystemMediaTransportControlsButton.Rewind:
                        action = "rewind";
                        break;
                    default:
                        action = args.Button.ToString();
                        break;
                }
                RecordButton(action);
                _log("media: SMTC ButtonPressed " + action);
                Action<string, double> handler = ButtonPressed;
                if (handler != null)
                {
                    handler(action, double.NaN);
                }
            }
            catch (Exception ex)
            {
                _log("media: ButtonPressed handler failed: " + ex.Message);
            }
        }

        private void OnPositionChangeRequested(SystemMediaTransportControls sender, PlaybackPositionChangeRequestedEventArgs args)
        {
            try
            {
                double ms = args.RequestedPlaybackPosition.TotalMilliseconds;
                if (double.IsNaN(ms) || double.IsInfinity(ms) || ms < 0)
                {
                    return;
                }
                _seekRequestCount++;
                RecordButton("seek");
                _log("media: SMTC seek requested -> " + ((long)ms) + "ms");
                Action<string, double> handler = ButtonPressed;
                if (handler != null)
                {
                    handler("seek", ms);
                }
            }
            catch (Exception ex)
            {
                _log("media: PlaybackPositionChangeRequested handler failed: " + ex.Message);
            }
        }

        /// <summary>Initialises SMTC (if possible) so diagnostics can report availability before any update.</summary>
        public void EnsureInitialized()
        {
            EnsureSmtc();
        }

        /// <summary>Diagnostic: injects a button event as if it came from the system transport controls.</summary>
        public void SimulateButton(string action, double positionMs)
        {
            RecordButton(action);
            _log("media: simulated button " + action + (double.IsNaN(positionMs) ? "" : (" positionMs=" + positionMs)));
            Action<string, double> handler = ButtonPressed;
            if (handler != null)
            {
                handler(action, positionMs);
            }
        }

        private void RecordButton(string action)
        {
            lock (_gate)
            {
                _buttonEventCount++;
                _recentButtons.Add(action);
                while (_recentButtons.Count > 16)
                {
                    _recentButtons.RemoveAt(0);
                }
            }
        }

        /// <summary>
        /// Applies one state snapshot pushed by the web player (bridge method media.update).
        /// All fields are optional; absent fields keep their previous value except that
        /// <c>state</c> defaults to "none".
        /// </summary>
        public JObject Update(JObject p)
        {
            string title = GetText(p, "title", null);
            string artist = GetText(p, "artist", null);
            string album = GetText(p, "album", null);
            string artwork = GetText(p, "artwork", null);
            string state = GetText(p, "state", "none");
            if (state == null)
            {
                state = "none";
            }
            state = state.Trim().ToLowerInvariant();
            if (state == "playing" || state == "play" || state == "buffering" || state == "connecting")
            {
                state = state == "play" ? "playing" : state;
            }
            else if (state == "paused" || state == "pause")
            {
                state = "paused";
            }
            else if (state == "stopped" || state == "stop")
            {
                state = "stopped";
            }
            else
            {
                state = "none";
            }

            double positionMs = GetDouble(p, "positionMs", double.NaN);
            double durationMs = GetDouble(p, "durationMs", double.NaN);
            double rate = GetDouble(p, "rate", 1);
            if (double.IsNaN(rate) || double.IsInfinity(rate) || rate <= 0)
            {
                rate = 1;
            }
            bool hasTrack = title != null || artist != null || album != null || (p != null && p["hasTrack"] != null && GetBool(p, "hasTrack", true));

            lock (_gate)
            {
                _updateCount++;
                _lastUpdateAtMs = NowMs();
                _playbackState = state;
                _hasTrack = hasTrack;
                _title = title ?? "";
                _artist = artist ?? "";
                _album = album ?? "";
                _artwork = artwork ?? "";
                if (!double.IsNaN(positionMs) && !double.IsInfinity(positionMs))
                {
                    _positionMs = Math.Max(0, positionMs);
                }
                if (!double.IsNaN(durationMs) && !double.IsInfinity(durationMs))
                {
                    _durationMs = Math.Max(0, durationMs);
                }
                _rate = rate;
            }

            bool wantBackground = state == "playing" || state == "buffering" || state == "connecting";
            SetBackgroundWanted(wantBackground, state);

            ApplyToSmtc();
            return GetState();
        }

        /// <summary>
        /// Applies a transport action directly to the native audio player state (used when
        /// the web player is suspended in the background and cannot process the button
        /// event itself). Keeps the existing metadata and only refreshes status/timeline.
        /// </summary>
        public void ApplyNativeControl(string action, double positionMs)
        {
            string state;
            lock (_gate)
            {
                if (action == "play")
                {
                    _playbackState = "playing";
                }
                else if (action == "pause" || action == "stop")
                {
                    _playbackState = "paused";
                }
                else if (action == "seek" && !double.IsNaN(positionMs) && !double.IsInfinity(positionMs))
                {
                    _positionMs = Math.Max(0, positionMs);
                }
                else
                {
                    return;
                }
                state = _playbackState;
            }
            SetBackgroundWanted(state == "playing" || state == "buffering" || state == "connecting", state);
            ApplyToSmtc();
        }

        private void ApplyToSmtc()
        {
            if (!EnsureSmtc())
            {
                return;
            }
            string title, artist, album, artwork, state, playbackStatus;
            bool hasTrack;
            double positionMs, durationMs, rate;
            lock (_gate)
            {
                title = _title;
                artist = _artist;
                album = _album;
                artwork = _artwork;
                state = _playbackState;
                hasTrack = _hasTrack;
                positionMs = _positionMs;
                durationMs = _durationMs;
                rate = _rate;
            }

            try
            {
                SystemMediaTransportControls smtc = _smtc;
                bool active = hasTrack && state != "none" && state != "stopped";
                if (!active && state == "none")
                {
                    // Nothing playing: hide the media overlay entirely.
                    smtc.IsEnabled = false;
                    try
                    {
                        smtc.DisplayUpdater.ClearAll();
                    }
                    catch
                    {
                    }
                    _artworkApplied = "";
                    _appliedTitle = "";
                    _appliedArtist = "";
                    _appliedAlbum = "";
                    _metadataApplied = false;
                    _appliedDurationMs = -1;
                    playbackStatus = "Closed";
                    lock (_gate)
                    {
                        _playbackStatus = playbackStatus;
                    }
                    return;
                }

                smtc.IsEnabled = true;
                smtc.IsPlayEnabled = true;
                smtc.IsPauseEnabled = true;
                smtc.IsStopEnabled = true;
                smtc.IsNextEnabled = true;
                smtc.IsPreviousEnabled = true;

                // --- metadata / artwork (only pushed to the system when something changed) ----
                string safeTitle = string.IsNullOrWhiteSpace(title) ? "Zygote Music" : title;
                string safeArtist = artist ?? "";
                string safeAlbum = album ?? "";
                string artworkUri = NormalizeArtworkUri(artwork);
                bool metadataChanged = !_metadataApplied
                    || !string.Equals(_appliedTitle, safeTitle, StringComparison.Ordinal)
                    || !string.Equals(_appliedArtist, safeArtist, StringComparison.Ordinal)
                    || !string.Equals(_appliedAlbum, safeAlbum, StringComparison.Ordinal)
                    || !string.Equals(_artworkApplied, artworkUri, StringComparison.Ordinal);
                if (metadataChanged)
                {
                    SystemMediaTransportControlsDisplayUpdater updater = smtc.DisplayUpdater;
                    updater.Type = MediaPlaybackType.Music;
                    MusicDisplayProperties music = updater.MusicProperties;
                    music.Title = safeTitle;
                    music.Artist = safeArtist;
                    music.AlbumTitle = safeAlbum;

                    if (!string.Equals(artworkUri, _artworkApplied, StringComparison.Ordinal))
                    {
                        _artworkApplied = artworkUri;
                        if (!string.IsNullOrEmpty(artworkUri))
                        {
                            try
                            {
                                updater.Thumbnail = RandomAccessStreamReference.CreateFromUri(new Uri(artworkUri));
                            }
                            catch (Exception ex)
                            {
                                _log("media: artwork rejected (" + artworkUri + "): " + ex.Message);
                                try
                                {
                                    updater.Thumbnail = null;
                                }
                                catch
                                {
                                }
                            }
                        }
                        else
                        {
                            try
                            {
                                updater.Thumbnail = null;
                            }
                            catch
                            {
                            }
                        }
                    }
                    updater.Update();
                    _appliedTitle = safeTitle;
                    _appliedArtist = safeArtist;
                    _appliedAlbum = safeAlbum;
                    _metadataApplied = true;
                }

                // --- status -------------------------------------------------------------------
                MediaPlaybackStatus status;
                switch (state)
                {
                    case "playing":
                    case "buffering":
                    case "connecting":
                        status = MediaPlaybackStatus.Playing;
                        break;
                    case "paused":
                        status = MediaPlaybackStatus.Paused;
                        break;
                    case "stopped":
                        status = MediaPlaybackStatus.Stopped;
                        break;
                    default:
                        status = MediaPlaybackStatus.Closed;
                        break;
                }
                playbackStatus = status.ToString();
                if (smtc.PlaybackStatus != status)
                {
                    smtc.PlaybackStatus = status;
                }
                try
                {
                    smtc.PlaybackRate = rate;
                }
                catch
                {
                }

                // --- timeline -----------------------------------------------------------------
                if (durationMs > 0)
                {
                    double max = durationMs;
                    double pos = Math.Max(0, Math.Min(positionMs, max));
                    var timeline = new SystemMediaTransportControlsTimelineProperties
                    {
                        StartTime = TimeSpan.FromMilliseconds(0),
                        MinSeekTime = TimeSpan.FromMilliseconds(0),
                        MaxSeekTime = TimeSpan.FromMilliseconds(max),
                        EndTime = TimeSpan.FromMilliseconds(max),
                        Position = TimeSpan.FromMilliseconds(pos)
                    };
                    smtc.UpdateTimelineProperties(timeline);
                    _appliedDurationMs = durationMs;
                }
                else if (_appliedDurationMs != 0)
                {
                    var timeline = new SystemMediaTransportControlsTimelineProperties
                    {
                        StartTime = TimeSpan.FromMilliseconds(0),
                        MinSeekTime = TimeSpan.FromMilliseconds(0),
                        MaxSeekTime = TimeSpan.FromMilliseconds(0),
                        EndTime = TimeSpan.FromMilliseconds(0),
                        Position = TimeSpan.FromMilliseconds(0)
                    };
                    smtc.UpdateTimelineProperties(timeline);
                    _appliedDurationMs = 0;
                }

                lock (_gate)
                {
                    _playbackStatus = playbackStatus;
                }
            }
            catch (Exception ex)
            {
                _smtcError = ex.GetType().Name + ": " + ex.Message;
                _log("media: SMTC apply failed: " + _smtcError);
            }
        }

        private static string NormalizeArtworkUri(string artwork)
        {
            if (string.IsNullOrWhiteSpace(artwork))
            {
                return "";
            }
            string value = artwork.Trim();
            // Only remote http(s) artwork can be fetched by the system for the SMTC thumbnail.
            // data:/blob:/ms-appx-web: URLs are intentionally skipped (too large or not reachable
            // from the shell's media infrastructure).
            if (value.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || value.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                Uri uri;
                if (Uri.TryCreate(value, UriKind.Absolute, out uri))
                {
                    return uri.AbsoluteUri;
                }
            }
            return "";
        }

        // ------------------------------------------------------------------------------------------------
        // Extended execution (background playback)
        // ------------------------------------------------------------------------------------------------

        private void SetBackgroundWanted(bool want, string reason)
        {
            bool start = false;
            bool stop = false;
            lock (_gate)
            {
                _wantBackground = want;
                if (want)
                {
                    if (_session == null && !_sessionRequesting)
                    {
                        start = true;
                    }
                }
                else
                {
                    stop = _session != null || _sessionActive || _sessionRequesting;
                }
            }
            if (start)
            {
                _ = RequestSessionAsync(reason);
            }
            else if (stop)
            {
                ReleaseSession("playback " + reason);
            }
        }

        private async Task RequestSessionAsync(string reason)
        {
            ExtendedExecutionSession session = null;
            lock (_gate)
            {
                if (_sessionRequesting || !_wantBackground)
                {
                    return;
                }
                _sessionRequesting = true;
                _sessionRequestCount++;
            }
            try
            {
                session = new ExtendedExecutionSession();
                session.Reason = ExtendedExecutionReason.Unspecified;
                session.Description = "Zygote Music background playback";
                session.Revoked += OnSessionRevoked;
                lock (_gate)
                {
                    _session = session;
                }
                _log("media: requesting extended execution (" + reason + ")");
                ExtendedExecutionResult result = await session.RequestExtensionAsync();
                bool allowed = result == ExtendedExecutionResult.Allowed;
                bool keep = false;
                lock (_gate)
                {
                    _sessionResult = result.ToString();
                    _sessionActive = allowed;
                    _sessionError = allowed ? "" : ("request " + result);
                    keep = allowed && _wantBackground;
                }
                _log("media: extended execution result=" + result + " keep=" + keep);
                if (!keep)
                {
                    ReleaseSession(allowed ? "no longer needed" : "request " + result);
                }
            }
            catch (Exception ex)
            {
                lock (_gate)
                {
                    _sessionError = ex.GetType().Name + ": " + ex.Message;
                    _sessionResult = "Error";
                    _sessionActive = false;
                }
                _log("media: extended execution request failed: " + ex.Message);
                ReleaseSession("request failed");
            }
            finally
            {
                lock (_gate)
                {
                    _sessionRequesting = false;
                }
            }
        }

        private void OnSessionRevoked(object sender, ExtendedExecutionRevokedEventArgs args)
        {
            string why = "Unknown";
            try
            {
                why = args.Reason.ToString();
            }
            catch
            {
            }
            lock (_gate)
            {
                _sessionActive = false;
                _sessionRevokedCount++;
                _sessionRevokeReason = why;
                _sessionResult = "Revoked:" + why;
                _session = null;
            }
            _log("media: extended execution revoked (" + why + ")");
            try
            {
                var session = sender as ExtendedExecutionSession;
                if (session != null)
                {
                    session.Revoked -= OnSessionRevoked;
                    session.Dispose();
                }
            }
            catch
            {
            }
        }

        private void ReleaseSession(string why)
        {
            ExtendedExecutionSession session;
            bool wasActive;
            lock (_gate)
            {
                session = _session;
                wasActive = _sessionActive;
                _session = null;
                _sessionActive = false;
                if (wasActive)
                {
                    _sessionResult = "Released";
                }
            }
            if (session == null)
            {
                return;
            }
            try
            {
                session.Revoked -= OnSessionRevoked;
                session.Dispose();
                _log("media: extended execution released (" + why + ")");
            }
            catch (Exception ex)
            {
                _log("media: extended execution release failed: " + ex.Message);
            }
        }

        /// <summary>Called from App.OnSuspending (minimal deferral): log and drop idle sessions.</summary>
        public void NotifySuspending()
        {
            bool playing;
            bool hasSession;
            lock (_gate)
            {
                playing = _wantBackground && _sessionActive;
                hasSession = _session != null;
            }
            _log("media: app suspending; playing=" + playing + " session=" + hasSession);
            if (!playing)
            {
                ReleaseSession("app suspending");
            }
        }

        // ------------------------------------------------------------------------------------------------
        // Diagnostics
        // ------------------------------------------------------------------------------------------------

        public JObject GetState()
        {
            var background = new JObject();
            var recent = new JArray();
            string title, artist, album, artwork, state, status, error, initError;
            bool hasTrack, wantBackground, requesting, active;
            double positionMs, durationMs, rate;
            long updates, lastUpdate, buttonCount, seekCount;
            string result, revokeReason, sessionError;
            int revoked, requests;
            lock (_gate)
            {
                title = _title;
                artist = _artist;
                album = _album;
                artwork = _artwork;
                state = _playbackState;
                status = _playbackStatus;
                error = _smtcError;
                initError = _smtcInitError;
                hasTrack = _hasTrack;
                positionMs = _positionMs;
                durationMs = _durationMs;
                rate = _rate;
                updates = _updateCount;
                lastUpdate = _lastUpdateAtMs;
                buttonCount = _buttonEventCount;
                seekCount = _seekRequestCount;
                for (int i = 0; i < _recentButtons.Count; i++)
                {
                    recent.Add(_recentButtons[i]);
                }
                wantBackground = _wantBackground;
                requesting = _sessionRequesting;
                active = _sessionActive;
                result = _sessionResult;
                revokeReason = _sessionRevokeReason;
                revoked = _sessionRevokedCount;
                requests = _sessionRequestCount;
                sessionError = _sessionError;
            }

            background["wanted"] = wantBackground;
            background["requesting"] = requesting;
            background["active"] = active;
            background["result"] = result;
            background["revokedCount"] = revoked;
            background["revokeReason"] = revokeReason;
            background["requestCount"] = requests;
            background["error"] = sessionError;

            // Read the values back from the live WinRT SMTC object so diagnostics prove what the
            // system actually accepted (not just what the web player sent).
            var smtcRead = new JObject();
            try
            {
                if (_smtcReady && _smtc != null)
                {
                    SystemMediaTransportControls smtc = _smtc;
                    SystemMediaTransportControlsDisplayUpdater updater = smtc.DisplayUpdater;
                    MusicDisplayProperties music = null;
                    try
                    {
                        music = updater != null ? updater.MusicProperties : null;
                    }
                    catch
                    {
                        // DisplayUpdater.MusicProperties throws before a media type has been
                        // initialised (e.g. right after ClearAll when nothing is playing).
                    }
                    smtcRead["enabled"] = SafeGetBool(delegate { return smtc.IsEnabled; });
                    smtcRead["playbackStatus"] = SafeGetText(delegate { return smtc.PlaybackStatus.ToString(); });
                    smtcRead["playbackRate"] = SafeGetDouble(delegate { return smtc.PlaybackRate; });
                    smtcRead["type"] = SafeGetText(delegate { return updater != null ? updater.Type.ToString() : ""; });
                    smtcRead["title"] = SafeGetText(delegate { return music != null ? (music.Title ?? "") : ""; });
                    smtcRead["artist"] = SafeGetText(delegate { return music != null ? (music.Artist ?? "") : ""; });
                    smtcRead["album"] = SafeGetText(delegate { return music != null ? (music.AlbumTitle ?? "") : ""; });
                    smtcRead["hasThumbnail"] = SafeGetBool(delegate { return updater != null && updater.Thumbnail != null; });
                    smtcRead["isPlayEnabled"] = SafeGetBool(delegate { return smtc.IsPlayEnabled; });
                    smtcRead["isPauseEnabled"] = SafeGetBool(delegate { return smtc.IsPauseEnabled; });
                    smtcRead["isNextEnabled"] = SafeGetBool(delegate { return smtc.IsNextEnabled; });
                    smtcRead["isPreviousEnabled"] = SafeGetBool(delegate { return smtc.IsPreviousEnabled; });
                    smtcRead["isStopEnabled"] = SafeGetBool(delegate { return smtc.IsStopEnabled; });
                }
            }
            catch (Exception ex)
            {
                smtcRead["error"] = ex.GetType().Name + ": " + ex.Message;
            }

            return new JObject
            {
                ["supported"] = _smtcReady,
                ["enabled"] = SafeGetBool(delegate { return _smtcReady && _smtc != null && _smtc.IsEnabled; }),
                ["acquired"] = _smtcReady,
                ["initAttempted"] = _smtcInitAttempted,
                ["initError"] = initError,
                ["error"] = error,
                ["state"] = state,
                ["playbackStatus"] = status,
                ["hasTrack"] = hasTrack,
                ["title"] = title,
                ["artist"] = artist,
                ["album"] = album,
                ["artwork"] = artwork,
                ["positionMs"] = Math.Round(positionMs, 1),
                ["durationMs"] = Math.Round(durationMs, 1),
                ["rate"] = rate,
                ["isPlayEnabled"] = SafeGetBool(delegate { return _smtcReady && _smtc != null && _smtc.IsPlayEnabled; }),
                ["isPauseEnabled"] = SafeGetBool(delegate { return _smtcReady && _smtc != null && _smtc.IsPauseEnabled; }),
                ["isNextEnabled"] = SafeGetBool(delegate { return _smtcReady && _smtc != null && _smtc.IsNextEnabled; }),
                ["isPreviousEnabled"] = SafeGetBool(delegate { return _smtcReady && _smtc != null && _smtc.IsPreviousEnabled; }),
                ["isStopEnabled"] = SafeGetBool(delegate { return _smtcReady && _smtc != null && _smtc.IsStopEnabled; }),
                ["updates"] = updates,
                ["lastUpdateAtMs"] = lastUpdate,
                ["buttonEvents"] = buttonCount,
                ["seekRequests"] = seekCount,
                ["recentButtons"] = recent,
                ["smtc"] = smtcRead,
                ["background"] = background
            };
        }

        private static string SafeGetText(Func<string> getter)
        {
            try
            {
                return getter() ?? "";
            }
            catch
            {
                return "";
            }
        }

        private static double SafeGetDouble(Func<double> getter)
        {
            try
            {
                return getter();
            }
            catch
            {
                return 0;
            }
        }

        // ------------------------------------------------------------------------------------------------
        // Small helpers
        // ------------------------------------------------------------------------------------------------

        private static string GetText(JObject p, string name, string fallback)
        {
            if (p == null)
            {
                return fallback;
            }
            JToken token = p[name];
            if (token == null || token.Type == JTokenType.Null)
            {
                return fallback;
            }
            if (token.Type == JTokenType.String)
            {
                return (string)token;
            }
            return token.ToString(Formatting.None);
        }

        private static double GetDouble(JObject p, string name, double fallback)
        {
            if (p == null)
            {
                return fallback;
            }
            JToken token = p[name];
            if (token == null || token.Type == JTokenType.Null)
            {
                return fallback;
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
            return fallback;
        }

        private static bool GetBool(JObject p, string name, bool fallback)
        {
            if (p == null)
            {
                return fallback;
            }
            JToken token = p[name];
            if (token == null || token.Type == JTokenType.Null)
            {
                return fallback;
            }
            if (token.Type == JTokenType.Boolean)
            {
                return (bool)token;
            }
            bool b;
            if (token.Type == JTokenType.String && bool.TryParse((string)token, out b))
            {
                return b;
            }
            return fallback;
        }

        private static bool SafeGetBool(Func<bool> getter)
        {
            try
            {
                return getter();
            }
            catch
            {
                return false;
            }
        }

        private static long NowMs()
        {
            return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }
    }
}
