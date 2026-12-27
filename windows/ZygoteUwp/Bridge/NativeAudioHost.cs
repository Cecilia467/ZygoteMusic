using System;
using System.Globalization;
using Windows.Foundation;
using Windows.Media;
using Windows.Media.Core;
using Windows.Media.Playback;
using Windows.UI.Xaml;

namespace ZygoteUwp
{
    /// <summary>
    /// Native UWP audio output for the web player (background playback + media controls).
    ///
    /// The WebView's HTMLAudioElement stops when the app is suspended / sent to the
    /// background on Windows 10 Mobile and is throttled on desktop. The shell therefore
    /// owns a real Windows.Media.Playback.MediaPlayer (AudioCategory=Media) and exposes a
    /// small HTMLAudioElement-like bridge to the web player:
    ///
    ///   audio.load {url}        -> resolve http(s) / local: / temp: / cache: / pick: / abs
    ///   audio.play / audio.pause / audio.seek {positionMs} / audio.configure {volume?, rate?}
    ///   audio.stop / audio.getState
    ///   audio.state event {state, positionMs, durationMs, bufferedMs, rate, volume, error}
    ///
    /// The MediaPlayer's own CommandManager is disabled so it does not create a second
    /// SMTC session: MediaSessionHost remains the single owner of the system media card
    /// and forwards hardware/media-key presses to the web player (and, for play/pause/
    /// stop/seek, directly to this player so basic controls keep working while the
    /// WebView is suspended).
    /// </summary>
    internal sealed class NativeAudioHost : IDisposable
    {
        private readonly object _gate = new object();
        private readonly Action<string, JToken> _emit;
        private readonly Action<string> _log;

        private MediaPlayer _player;
        private MediaSource _mediaSource;
        private MediaPlaybackItem _mediaItem;
        private DispatcherTimer _timer;
        private bool _disposed;

        private string _state = "idle";
        private bool _opened;
        private bool _ended;
        private double _positionMs;
        private double _durationMs;
        private double _bufferedMs;
        private double _volume = 1;
        private double _rate = 1;
        private string _error = "";
        private string _sourceKey = "";
        private int _loadGeneration;

        private string _lastEmittedState = "";
        private double _lastEmittedPosition = -1;
        private double _lastEmittedDuration = -1;
        private double _lastEmittedBuffered = -1;

        public NativeAudioHost(Action<string, JToken> emit, Action<string> log)
        {
            _emit = emit;
            _log = log;
        }

        public bool HasSource
        {
            get
            {
                lock (_gate)
                {
                    return _player != null && !string.IsNullOrEmpty(_sourceKey);
                }
            }
        }

        private void EnsurePlayer()
        {
            if (_player != null)
            {
                return;
            }
            MediaPlayer player = new MediaPlayer();
            player.AutoPlay = false;
            try
            {
                player.AudioCategory = MediaPlayerAudioCategory.Media;
            }
            catch
            {
            }
            try
            {
                // MediaSessionHost is the single owner of the system media card and
                // forwards media-key presses; do not let the player create a second
                // SMTC session that would swallow them.
                player.CommandManager.IsEnabled = false;
            }
            catch
            {
            }
            try
            {
                player.Volume = _volume;
            }
            catch
            {
            }
            try
            {
                player.PlaybackSession.PlaybackRate = _rate;
            }
            catch
            {
            }
            player.MediaOpened += OnMediaOpened;
            player.MediaEnded += OnMediaEnded;
            player.MediaFailed += OnMediaFailed;
            try
            {
                player.PlaybackSession.PlaybackStateChanged += OnPlaybackStateChanged;
            }
            catch
            {
            }
            _player = player;
            _timer = new DispatcherTimer();
            _timer.Interval = TimeSpan.FromMilliseconds(250);
            _timer.Tick += OnTimerTick;
            _timer.Start();
        }

        public void Load(MediaSource source, string sourceKey)
        {
            if (_disposed)
            {
                return;
            }
            EnsurePlayer();
            int generation;
            lock (_gate)
            {
                generation = ++_loadGeneration;
                _sourceKey = sourceKey ?? "";
                _opened = false;
                _ended = false;
                _state = "opening";
                _positionMs = 0;
                _durationMs = 0;
                _bufferedMs = 0;
                _error = "";
                _lastEmittedState = "";
                _lastEmittedPosition = -1;
                _lastEmittedDuration = -1;
                _lastEmittedBuffered = -1;
            }
            try
            {
                _player.Pause();
            }
            catch
            {
            }
            try
            {
                // Keep strong references: MediaPlayer.Source alone does not keep the
                // MediaSource/MediaPlaybackItem alive on every OS build.
                _mediaSource = source;
                _mediaItem = new MediaPlaybackItem(source);
                _player.Source = _mediaItem;
            }
            catch (Exception ex)
            {
                Fail("load failed: " + ex.Message, generation);
                return;
            }
            _log("audio: load " + Shorten(sourceKey));
            EmitCurrent(true, false);
        }

        public void Play()
        {
            if (_disposed || _player == null)
            {
                return;
            }
            bool restart = false;
            lock (_gate)
            {
                if (_ended)
                {
                    _ended = false;
                    _positionMs = 0;
                    restart = true;
                }
            }
            try
            {
                if (restart)
                {
                    _player.PlaybackSession.Position = TimeSpan.Zero;
                }
                _player.Play();
            }
            catch (Exception ex)
            {
                Fail("play failed: " + ex.Message, 0);
                return;
            }
            EmitCurrent(false, false);
        }

        public void Pause()
        {
            if (_disposed || _player == null)
            {
                return;
            }
            try
            {
                _player.Pause();
            }
            catch (Exception ex)
            {
                _log("audio: pause failed: " + ex.Message);
            }
            EmitCurrent(false, false);
        }

        public void Stop()
        {
            if (_disposed)
            {
                return;
            }
            lock (_gate)
            {
                _loadGeneration++;
                _sourceKey = "";
                _opened = false;
                _ended = false;
                _state = "idle";
                _positionMs = 0;
                _durationMs = 0;
                _bufferedMs = 0;
                _error = "";
            }
            if (_player != null)
            {
                try
                {
                    _player.Pause();
                }
                catch
                {
                }
                try
                {
                    _player.Source = null;
                }
                catch
                {
                }
                try
                {
                    _mediaItem = null;
                    _mediaSource = null;
                }
                catch
                {
                }
            }
            EmitCurrent(true, false);
        }

        public void Seek(double positionMs)
        {
            if (_disposed || _player == null)
            {
                return;
            }
            if (double.IsNaN(positionMs) || double.IsInfinity(positionMs) || positionMs < 0)
            {
                positionMs = 0;
            }
            double duration;
            lock (_gate)
            {
                duration = _durationMs;
                _ended = false;
            }
            if (duration > 0 && positionMs > duration)
            {
                positionMs = duration;
            }
            try
            {
                _player.PlaybackSession.Position = TimeSpan.FromMilliseconds(positionMs);
                lock (_gate)
                {
                    _positionMs = positionMs;
                }
            }
            catch (Exception ex)
            {
                _log("audio: seek failed: " + ex.Message);
                return;
            }
            EmitCurrent(true, true);
        }

        public void SetVolume(double volume)
        {
            if (double.IsNaN(volume) || double.IsInfinity(volume))
            {
                return;
            }
            volume = Math.Max(0, Math.Min(1, volume));
            lock (_gate)
            {
                _volume = volume;
            }
            if (_player != null)
            {
                try
                {
                    _player.Volume = volume;
                }
                catch
                {
                }
            }
        }

        public void SetRate(double rate)
        {
            if (double.IsNaN(rate) || double.IsInfinity(rate) || rate <= 0)
            {
                return;
            }
            rate = Math.Max(0.25, Math.Min(4, rate));
            lock (_gate)
            {
                _rate = rate;
            }
            if (_player != null)
            {
                try
                {
                    _player.PlaybackSession.PlaybackRate = rate;
                }
                catch
                {
                }
            }
        }

        public JObject GetState()
        {
            string state;
            double positionMs, durationMs, bufferedMs, volume, rate;
            string error, sourceKey;
            bool opened;
            lock (_gate)
            {
                state = _state;
                positionMs = _positionMs;
                durationMs = _durationMs;
                bufferedMs = _bufferedMs;
                volume = _volume;
                rate = _rate;
                error = _error;
                sourceKey = _sourceKey;
                opened = _opened;
            }
            return new JObject
            {
                ["state"] = state,
                ["opened"] = opened,
                ["positionMs"] = Math.Round(positionMs, 1),
                ["durationMs"] = Math.Round(durationMs, 1),
                ["bufferedMs"] = Math.Round(bufferedMs, 1),
                ["volume"] = volume,
                ["rate"] = rate,
                ["error"] = error,
                ["hasSource"] = !string.IsNullOrEmpty(sourceKey),
                ["source"] = sourceKey
            };
        }

        private void OnMediaOpened(MediaPlayer sender, object args)
        {
            if (_disposed)
            {
                return;
            }
            double durationMs = 0;
            try
            {
                durationMs = sender.PlaybackSession.NaturalDuration.TotalMilliseconds;
            }
            catch
            {
            }
            if (double.IsNaN(durationMs) || double.IsInfinity(durationMs) || durationMs < 0)
            {
                durationMs = 0;
            }
            lock (_gate)
            {
                _opened = true;
                _durationMs = durationMs;
                _state = "opened";
            }
            EmitCurrent(true, false);
            // Follow with the real transport state so a paused/prepared source does not
            // stay in the synthetic "opened" state.
            string next = PlaybackStateName(sender);
            lock (_gate)
            {
                if (!_ended)
                {
                    _state = next;
                }
            }
            EmitCurrent(true, false);
        }

        private void OnMediaEnded(MediaPlayer sender, object args)
        {
            if (_disposed)
            {
                return;
            }
            lock (_gate)
            {
                _ended = true;
                _state = "ended";
                if (_durationMs > 0)
                {
                    _positionMs = _durationMs;
                }
            }
            EmitCurrent(true, false);
        }

        private void OnMediaFailed(MediaPlayer sender, MediaPlayerFailedEventArgs args)
        {
            if (_disposed)
            {
                return;
            }
            string message = "Media failed";
            try
            {
                if (args != null)
                {
                    message = args.Error + (string.IsNullOrEmpty(args.ErrorMessage) ? "" : ": " + args.ErrorMessage);
                    try
                    {
                        message += " (0x" + args.ExtendedErrorCode.HResult.ToString("X8", CultureInfo.InvariantCulture) + ")";
                    }
                    catch
                    {
                    }
                }
            }
            catch
            {
            }
            Fail(message, 0);
        }

        private void OnPlaybackStateChanged(MediaPlaybackSession sender, object args)
        {
            if (_disposed || sender == null)
            {
                return;
            }
            string next;
            switch (sender.PlaybackState)
            {
                case MediaPlaybackState.Opening:
                    next = "opening";
                    break;
                case MediaPlaybackState.Buffering:
                    next = "buffering";
                    break;
                case MediaPlaybackState.Playing:
                    next = "playing";
                    break;
                case MediaPlaybackState.Paused:
                    next = "paused";
                    break;
                default:
                    next = "idle";
                    break;
            }
            lock (_gate)
            {
                if (_ended && next == "paused")
                {
                    return;
                }
                _state = next;
            }
            EmitCurrent(true, false);
        }

        private void OnTimerTick(object sender, object args)
        {
            if (_disposed || _player == null)
            {
                return;
            }
            MediaPlaybackSession session = null;
            try
            {
                session = _player.PlaybackSession;
            }
            catch
            {
            }
            if (session == null)
            {
                return;
            }
            bool changed = false;
            lock (_gate)
            {
                double positionMs = 0;
                double durationMs = 0;
                double bufferedMs = 0;
                try
                {
                    positionMs = session.Position.TotalMilliseconds;
                    durationMs = session.NaturalDuration.TotalMilliseconds;
                    double progress = Math.Max(session.BufferingProgress, session.DownloadProgress);
                    if (double.IsNaN(progress) || progress < 0)
                    {
                        progress = 0;
                    }
                    bufferedMs = durationMs > 0 ? durationMs * Math.Min(1, progress) : 0;
                }
                catch
                {
                }
                if (double.IsNaN(positionMs) || positionMs < 0)
                {
                    positionMs = 0;
                }
                if (double.IsNaN(durationMs) || durationMs < 0)
                {
                    durationMs = 0;
                }
                if (durationMs > 0)
                {
                    _durationMs = durationMs;
                }
                _bufferedMs = bufferedMs;
                if (_state == "playing" || _state == "buffering" || _state == "opening")
                {
                    _positionMs = positionMs;
                }
                if (Math.Abs(positionMs - _lastEmittedPosition) >= 100
                    || Math.Abs(_durationMs - _lastEmittedDuration) >= 1
                    || Math.Abs(_bufferedMs - _lastEmittedBuffered) >= 500
                    || _state != _lastEmittedState)
                {
                    changed = true;
                }
            }
            if (changed)
            {
                EmitCurrent(false, false);
            }
        }

        private string PlaybackStateName(MediaPlayer sender)
        {
            try
            {
                switch (sender.PlaybackSession.PlaybackState)
                {
                    case MediaPlaybackState.Playing:
                        return "playing";
                    case MediaPlaybackState.Buffering:
                        return "buffering";
                    case MediaPlaybackState.Opening:
                        return "opening";
                    case MediaPlaybackState.Paused:
                        return "paused";
                    default:
                        return "idle";
                }
            }
            catch
            {
                return "paused";
            }
        }

        private void Fail(string message, int generation)
        {
            lock (_gate)
            {
                if (generation != 0 && generation != _loadGeneration)
                {
                    return;
                }
                _state = "error";
                _error = message ?? "Media failed";
                _lastEmittedState = "";
            }
            _log("audio: failed: " + message);
            EmitCurrent(true, false);
        }

        private void EmitCurrent(bool force, bool seeked)
        {
            string state;
            double positionMs, durationMs, bufferedMs, volume, rate;
            string error;
            lock (_gate)
            {
                state = _state;
                positionMs = _positionMs;
                durationMs = _durationMs;
                bufferedMs = _bufferedMs;
                volume = _volume;
                rate = _rate;
                error = _error;
                if (!force
                    && state == _lastEmittedState
                    && Math.Abs(positionMs - _lastEmittedPosition) < 100
                    && Math.Abs(durationMs - _lastEmittedDuration) < 1
                    && Math.Abs(bufferedMs - _lastEmittedBuffered) < 500
                    && !seeked)
                {
                    return;
                }
                _lastEmittedState = state;
                _lastEmittedPosition = positionMs;
                _lastEmittedDuration = durationMs;
                _lastEmittedBuffered = bufferedMs;
            }
            var payload = new JObject
            {
                ["state"] = state,
                ["positionMs"] = Math.Round(positionMs, 1),
                ["durationMs"] = Math.Round(durationMs, 1),
                ["bufferedMs"] = Math.Round(bufferedMs, 1),
                ["volume"] = volume,
                ["rate"] = rate,
                ["error"] = error
            };
            if (seeked)
            {
                payload["seeked"] = true;
            }
            try
            {
                if (_emit != null)
                {
                    _emit("audio.state", payload);
                }
            }
            catch
            {
            }
        }

        private static string Shorten(string text)
        {
            if (string.IsNullOrEmpty(text))
            {
                return "";
            }
            return text.Length <= 120 ? text : text.Substring(0, 117) + "...";
        }

        public void Dispose()
        {
            if (_disposed)
            {
                return;
            }
            _disposed = true;
            try
            {
                if (_timer != null)
                {
                    _timer.Stop();
                    _timer.Tick -= OnTimerTick;
                    _timer = null;
                }
            }
            catch
            {
            }
            try
            {
                if (_player != null)
                {
                    _player.MediaOpened -= OnMediaOpened;
                    _player.MediaEnded -= OnMediaEnded;
                    _player.MediaFailed -= OnMediaFailed;
                    try
                    {
                        _player.PlaybackSession.PlaybackStateChanged -= OnPlaybackStateChanged;
                    }
                    catch
                    {
                    }
                    _player.Pause();
                    _player.Source = null;
                    _mediaItem = null;
                    _mediaSource = null;
                    _player.Dispose();
                    _player = null;
                }
            }
            catch
            {
            }
        }
    }
}
