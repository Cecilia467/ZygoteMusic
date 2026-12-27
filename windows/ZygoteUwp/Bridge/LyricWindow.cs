using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace ZygoteUwp
{
    /// <summary>
    /// Native always-on-top desktop lyric window for the UWP desktop build.
    ///
    /// A UWP WebView cannot create a cross-application overlay by itself, but a desktop UWP app
    /// is a normal Win32 process and may create its own top-level window with user32/gdi32. This
    /// class owns a small message-loop thread that creates a borderless, per-pixel-alpha layered
    /// window (WS_POPUP + WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE),
    /// renders the current lyric lines into a 32-bit DIB and pushes it with UpdateLayeredWindow.
    /// When locked the window is also WS_EX_TRANSPARENT (click-through); when unlocked the whole
    /// lyric box acts as a caption so the user can drag it anywhere on the desktop, and the new
    /// normalised position is emitted as a "lyric.position" event for persistence.
    ///
    /// All Win32 interop is best-effort: if the AppContainer / OS build refuses any call, the
    /// failure is reported back to the bridge ("lyric.show" rejects with ENOTSUP) and the web
    /// layer falls back to the in-app overlay. Nothing here runs on Windows 10 Mobile.
    /// </summary>
    internal sealed class LyricWindowHost
    {
        private const string WindowClassName = "ZygoteLyricOverlayWindow";
        private const uint WM_APP_RENDER = 0x8001;
        private const uint TimerId = 1;
        private const int TimerIntervalMs = 100;

        private const uint WS_POPUP = 0x80000000;
        private const uint WS_EX_TOPMOST = 0x00000008;
        private const uint WS_EX_TRANSPARENT = 0x00000020;
        private const uint WS_EX_TOOLWINDOW = 0x00000080;
        private const uint WS_EX_LAYERED = 0x00080000;
        private const uint WS_EX_NOACTIVATE = 0x08000000;
        private const int GWL_EXSTYLE = -20;
        private const int SW_HIDE = 0;
        private const int SW_SHOWNOACTIVATE = 4;
        private const uint SWP_NOSIZE = 0x0001;
        private const uint SWP_NOMOVE = 0x0002;
        private const uint SWP_NOZORDER = 0x0004;
        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_FRAMECHANGED = 0x0020;
        private const uint SWP_SHOWWINDOW = 0x0040;
        private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);

        private const uint WM_DESTROY = 0x0002;
        private const uint WM_CLOSE = 0x0010;
        private const uint WM_ERASEBKGND = 0x0014;
        private const uint WM_MOUSEACTIVATE = 0x0021;
        private const uint WM_NCHITTEST = 0x0084;
        private const uint WM_NCLBUTTONDBLCLK = 0x00A3;
        private const uint WM_TIMER = 0x0113;
        private const uint WM_EXITSIZEMOVE = 0x0232;
        private const int HTTRANSPARENT = -1;
        private const int HTCAPTION = 2;
        private const int MA_NOACTIVATE = 3;

        private const uint DT_LEFT = 0x00000000;
        private const uint DT_CENTER = 0x00000001;
        private const uint DT_RIGHT = 0x00000002;
        private const uint DT_VCENTER = 0x00000004;
        private const uint DT_WORDBREAK = 0x00000010;
        private const uint DT_SINGLELINE = 0x00000020;
        private const uint DT_NOPREFIX = 0x00000800;
        private const uint DT_END_ELLIPSIS = 0x00008000;
        private const uint DT_CALCRECT = 0x00000400;
        private const uint DT_EDITCONTROL = 0x00002000;

        private const uint DEFAULT_CHARSET = 1;
        private const uint OUT_DEFAULT_PRECIS = 0;
        private const uint CLIP_DEFAULT_PRECIS = 0;
        private const uint ANTIALIASED_QUALITY = 4;
        private const uint DEFAULT_PITCH = 0;
        private const uint FF_DONTCARE = 0;
        private const string FontFace = "Microsoft YaHei UI";

        private readonly Action<string> _log;
        private readonly object _gate = new object();
        private readonly object _threadGate = new object();
        private readonly Options _opts = new Options();

        private bool _visible;
        private bool _playing;
        private double _baseTimeMs;
        private long _baseStampMs;
        private double _rate = 1;
        private bool _sendText;
        private bool _showTranslation;
        private bool _showRoma;
        private List<Line> _main = new List<Line>();
        private List<Line> _tl = new List<Line>();
        private List<Line> _rl = new List<Line>();
        private List<Line> _entries = new List<Line>();
        private int _currentIndex = -1;

        // Window-thread state. UWP has no System.Threading.Thread; a LongRunning Task gets its own
        // dedicated OS thread, which is what the Win32 message loop needs.
        private Task _thread;
        private IntPtr _hwnd = IntPtr.Zero;
        private WndProcDelegate _wndProcDelegate;
        private readonly ManualResetEventSlim _started = new ManualResetEventSlim(false);
        private readonly ManualResetEventSlim _frameSignal = new ManualResetEventSlim(false);
        private volatile bool _startOk;
        private volatile string _startError = "";
        private volatile string _updateError = "";
        private volatile bool _lastUpdateOk;
        private bool _timerOn;
        private bool _appliedLock;
        private bool _lastVisible;
        private int _renderCount;
        private int _frameWidth;
        private int _frameHeight;
        private int _frameX;
        private int _frameY;
        private string _geometryInfo = "";
        private string _lineEventInfo = "";

        /// <summary>Event name ("lyric.position" / "lyric.line") + payload, raised from the window thread.</summary>
        public event Action<string, JObject> Emit;

        public LyricWindowHost(Action<string> log)
        {
            _log = log ?? (delegate { });
        }

        // ================================================================================================
        // Public commands (called from the bridge handler on the UI thread)
        // ================================================================================================

        public bool EnsureStarted(out string error)
        {
            error = "";
            lock (_threadGate)
            {
                if (_thread != null)
                {
                    if (!_started.Wait(3000))
                    {
                        error = "timed out waiting for the lyric window thread";
                        return false;
                    }
                    if (!_startOk)
                    {
                        error = string.IsNullOrEmpty(_startError) ? "lyric window creation failed" : _startError;
                        return false;
                    }
                    return true;
                }
                _started.Reset();
                _startOk = false;
                _startError = "";
                _updateError = "";
                try
                {
                    _thread = Task.Factory.StartNew(WindowThreadProc, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
                }
                catch (Exception ex)
                {
                    _thread = null;
                    _startError = ex.GetType().Name + ": " + ex.Message;
                    error = _startError;
                    return false;
                }
                if (!_started.Wait(4000))
                {
                    error = "timed out waiting for the lyric window thread";
                    return false;
                }
                if (!_startOk)
                {
                    error = string.IsNullOrEmpty(_startError) ? "lyric window creation failed" : _startError;
                    return false;
                }
                return true;
            }
        }

        /// <summary>Shows the overlay. Returns false (with a reason) when the native window cannot be shown.</summary>
        public bool Show(JObject options, out string error)
        {
            error = "";
            if (!EnsureStarted(out error))
            {
                return false;
            }
            lock (_gate)
            {
                ApplyShowOptionsLocked(options);
                _visible = true;
            }
            _frameSignal.Reset();
            PostRender();
            if (!_frameSignal.Wait(3500))
            {
                error = "timed out waiting for the first lyric frame";
                return false;
            }
            if (!_lastUpdateOk)
            {
                error = string.IsNullOrEmpty(_updateError) ? "layered window update failed" : _updateError;
                lock (_gate)
                {
                    _visible = false;
                }
                PostRender();
                return false;
            }
            return true;
        }

        public void Hide()
        {
            lock (_gate)
            {
                _visible = false;
                _playing = false;
            }
            PostRender();
        }

        public void SetLyric(string lyric, string translation, string romalrc)
        {
            List<Line> main = ParseLrc(lyric);
            List<Line> tl = ParseLrc(translation);
            List<Line> rl = ParseLrc(romalrc);
            lock (_gate)
            {
                _main = main;
                _tl = tl;
                _rl = rl;
                RebuildEntriesLocked();
                _currentIndex = -1;
            }
            PostRender();
        }

        public void Play(double timeMs)
        {
            lock (_gate)
            {
                _baseTimeMs = Math.Max(0, timeMs);
                _baseStampMs = NowMs();
                _playing = true;
            }
            PostRender();
        }

        public void Pause()
        {
            lock (_gate)
            {
                if (_playing)
                {
                    _baseTimeMs = CurrentPositionLocked();
                }
                _playing = false;
            }
            PostRender();
        }

        public void Seek(double timeMs)
        {
            lock (_gate)
            {
                _baseTimeMs = Math.Max(0, timeMs);
                _baseStampMs = NowMs();
                _currentIndex = ComputeIndexLocked(_entries, _baseTimeMs);
            }
            PostRender();
        }

        public void SetPlaybackRate(double rate)
        {
            if (double.IsNaN(rate) || double.IsInfinity(rate) || rate <= 0)
            {
                rate = 1;
            }
            lock (_gate)
            {
                double now = CurrentPositionLocked();
                _baseTimeMs = now;
                _baseStampMs = NowMs();
                _rate = rate;
            }
        }

        public void SetSendLyricTextEvent(bool send)
        {
            lock (_gate)
            {
                _sendText = send;
            }
        }

        public void ToggleTranslation(bool show)
        {
            lock (_gate)
            {
                _showTranslation = show;
                RebuildEntriesLocked();
            }
            PostRender();
        }

        public void ToggleRoma(bool show)
        {
            lock (_gate)
            {
                _showRoma = show;
                RebuildEntriesLocked();
            }
            PostRender();
        }

        public void ToggleLock(bool locked)
        {
            lock (_gate)
            {
                _opts.IsLock = locked;
            }
            PostRender();
        }

        public void SetColor(string unplayColor, string playedColor, string shadowColor)
        {
            lock (_gate)
            {
                if (!string.IsNullOrWhiteSpace(unplayColor))
                {
                    _opts.UnplayColor = unplayColor;
                }
                if (!string.IsNullOrWhiteSpace(playedColor))
                {
                    _opts.PlayedColor = playedColor;
                }
                if (!string.IsNullOrWhiteSpace(shadowColor))
                {
                    _opts.ShadowColor = shadowColor;
                }
            }
            PostRender();
        }

        public void SetAlpha(double alpha)
        {
            lock (_gate)
            {
                _opts.Opacity = NormalizeOpacity(alpha);
            }
            PostRender();
        }

        public void SetTextSize(double size)
        {
            lock (_gate)
            {
                _opts.TextSize = NormalizeTextSize(size);
            }
            PostRender();
        }

        public void SetShowToggleAnima(bool show)
        {
            lock (_gate)
            {
                _opts.IsShowToggleAnima = show;
            }
        }

        public void SetSingleLine(bool single)
        {
            lock (_gate)
            {
                _opts.IsSingleLine = single;
            }
            PostRender();
        }

        public void SetPosition(double x, double y)
        {
            lock (_gate)
            {
                _opts.PositionX = Clamp(x, 0, 100);
                _opts.PositionY = Clamp(y, 0, 100);
            }
            PostRender();
        }

        public void SetMaxLineNum(double num)
        {
            lock (_gate)
            {
                _opts.MaxLineNum = (int)Math.Round(Clamp(num, 1, 12));
            }
            PostRender();
        }

        public void SetWidth(double width)
        {
            lock (_gate)
            {
                _opts.Width = Clamp(width, 10, 100);
            }
            PostRender();
        }

        public void SetLyricTextPosition(string x, string y)
        {
            lock (_gate)
            {
                if (x != null)
                {
                    _opts.TextPositionX = NormalizeTextPositionX(x);
                }
                if (y != null)
                {
                    _opts.TextPositionY = NormalizeTextPositionY(y);
                }
            }
            PostRender();
        }

        public JObject GetState()
        {
            lock (_gate)
            {
                var result = new JObject();
                result["native"] = true;
                result["visible"] = _visible;
                result["playing"] = _playing;
                result["positionMs"] = Math.Round(CurrentPositionLocked(), 1);
                result["rate"] = _rate;
                result["sendText"] = _sendText;
                result["entries"] = _entries.Count;
                result["currentIndex"] = _currentIndex;
                result["locked"] = _opts.IsLock;
                result["singleLine"] = _opts.IsSingleLine;
                result["opacity"] = _opts.Opacity;
                result["textSize"] = _opts.TextSize;
                result["width"] = _opts.Width;
                result["maxLineNum"] = _opts.MaxLineNum;
                result["positionX"] = _opts.PositionX;
                result["positionY"] = _opts.PositionY;
                result["showTranslation"] = _showTranslation;
                result["showRoma"] = _showRoma;
                result["playedColor"] = _opts.PlayedColor;
                result["unplayColor"] = _opts.UnplayColor;
                result["shadowColor"] = _opts.ShadowColor;
                result["textPositionX"] = _opts.TextPositionX;
                result["textPositionY"] = _opts.TextPositionY;
                return result;
            }
        }

        public JObject GetDiagnostics()
        {
            JObject state = GetState();
            state["hwnd"] = _hwnd.ToInt64();
            state["started"] = _startOk;
            state["startError"] = _startError ?? "";
            state["updateError"] = _updateError ?? "";
            state["lastUpdateOk"] = _lastUpdateOk;
            state["renders"] = _renderCount;
            state["frameWidth"] = _frameWidth;
            state["frameHeight"] = _frameHeight;
            state["frameX"] = _frameX;
            state["frameY"] = _frameY;
            state["geometry"] = _geometryInfo ?? "";
            state["lastLineEvent"] = _lineEventInfo ?? "";
            try
            {
                state["processId"] = (long)Windows.System.Diagnostics.ProcessDiagnosticInfo.GetForCurrentProcess().ProcessId;
            }
            catch
            {
                state["processId"] = 0L;
            }
            return state;
        }

        private void PostRender()
        {
            IntPtr hwnd = _hwnd;
            if (hwnd == IntPtr.Zero)
            {
                return;
            }
            try
            {
                PostMessageW(hwnd, WM_APP_RENDER, IntPtr.Zero, IntPtr.Zero);
            }
            catch (Exception ex)
            {
                _log("lyric: PostMessage failed: " + ex.Message);
            }
        }

        private void ApplyShowOptionsLocked(JObject options)
        {
            if (options == null)
            {
                return;
            }
            string s;
            double d;
            bool b;
            s = ReadString(options, "isShowToggleAnima");
            if (s != null)
            {
                _opts.IsShowToggleAnima = ParseBool(s, _opts.IsShowToggleAnima);
            }
            s = ReadString(options, "isSingleLine");
            if (s != null)
            {
                _opts.IsSingleLine = ParseBool(s, _opts.IsSingleLine);
            }
            s = ReadString(options, "isLock");
            if (s != null)
            {
                _opts.IsLock = ParseBool(s, _opts.IsLock);
            }
            s = ReadString(options, "unplayColor");
            if (!string.IsNullOrWhiteSpace(s))
            {
                _opts.UnplayColor = s;
            }
            s = ReadString(options, "playedColor");
            if (!string.IsNullOrWhiteSpace(s))
            {
                _opts.PlayedColor = s;
            }
            s = ReadString(options, "shadowColor");
            if (!string.IsNullOrWhiteSpace(s))
            {
                _opts.ShadowColor = s;
            }
            if (TryReadDouble(options, "opacity", out d))
            {
                _opts.Opacity = NormalizeOpacity(d);
            }
            if (TryReadDouble(options, "textSize", out d))
            {
                _opts.TextSize = NormalizeTextSize(d);
            }
            if (TryReadDouble(options, "width", out d))
            {
                _opts.Width = Clamp(d, 10, 100);
            }
            if (TryReadDouble(options, "maxLineNum", out d))
            {
                _opts.MaxLineNum = (int)Math.Round(Clamp(d, 1, 12));
            }
            if (TryReadDouble(options, "positionX", out d))
            {
                _opts.PositionX = Clamp(d, 0, 100);
            }
            if (TryReadDouble(options, "positionY", out d))
            {
                _opts.PositionY = Clamp(d, 0, 100);
            }
            s = ReadString(options, "textPositionX");
            if (!string.IsNullOrWhiteSpace(s))
            {
                _opts.TextPositionX = NormalizeTextPositionX(s);
            }
            s = ReadString(options, "textPositionY");
            if (!string.IsNullOrWhiteSpace(s))
            {
                _opts.TextPositionY = NormalizeTextPositionY(s);
            }
            s = ReadString(options, "emptyText");
            if (!string.IsNullOrWhiteSpace(s))
            {
                _opts.EmptyText = s;
            }
            b = false;
            s = ReadString(options, "sendText");
            if (s != null)
            {
                b = ParseBool(s, false);
                _sendText = b;
            }
        }

        // ================================================================================================
        // State helpers (call under _gate unless noted)
        // ================================================================================================

        private double CurrentPositionLocked()
        {
            if (!_playing)
            {
                return _baseTimeMs;
            }
            long elapsed = NowMs() - _baseStampMs;
            if (elapsed < 0)
            {
                elapsed = 0;
            }
            double pos = _baseTimeMs + elapsed * _rate;
            return pos < 0 ? 0 : pos;
        }

        private static int ComputeIndexLocked(List<Line> entries, double positionMs)
        {
            if (entries == null || entries.Count == 0)
            {
                return -1;
            }
            int idx = -1;
            for (int i = 0; i < entries.Count; i++)
            {
                if (entries[i].T <= positionMs)
                {
                    idx = i;
                }
                else
                {
                    break;
                }
            }
            return idx;
        }

        /// <summary>Recomputes _currentIndex from the current clock. Returns true when it changed.</summary>
        private bool UpdateIndexLocked()
        {
            int idx = ComputeIndexLocked(_entries, CurrentPositionLocked());
            if (idx == _currentIndex)
            {
                return false;
            }
            _currentIndex = idx;
            return true;
        }

        private JObject BuildLinePayloadLocked()
        {
            var payload = new JObject();
            var ext = new JArray();
            Line entry = _currentIndex >= 0 && _currentIndex < _entries.Count ? _entries[_currentIndex] : null;
            if (entry != null)
            {
                if (!string.IsNullOrEmpty(entry.Tl))
                {
                    ext.Add(entry.Tl);
                }
                if (!string.IsNullOrEmpty(entry.Rl))
                {
                    ext.Add(entry.Rl);
                }
            }
            payload["text"] = entry != null ? entry.Text : "";
            payload["extendedLyrics"] = ext;
            return payload;
        }

        private void RebuildEntriesLocked()
        {
            var outList = new List<Line>(_main.Count);
            for (int i = 0; i < _main.Count; i++)
            {
                Line item = _main[i];
                var line = new Line();
                line.T = item.T;
                line.Text = item.Text;
                line.Tl = _showTranslation ? NearestText(_tl, item.T) : "";
                line.Rl = _showRoma ? NearestText(_rl, item.T) : "";
                outList.Add(line);
            }
            _entries = outList;
        }

        private static string NearestText(List<Line> list, long time)
        {
            if (list == null || list.Count == 0)
            {
                return "";
            }
            int lo = 0;
            int hi = list.Count - 1;
            while (lo < hi)
            {
                int mid = (lo + hi) >> 1;
                if (list[mid].T < time)
                {
                    lo = mid + 1;
                }
                else
                {
                    hi = mid;
                }
            }
            Line best = list[lo];
            if (lo > 0 && Math.Abs(list[lo - 1].T - time) < Math.Abs(best.T - time))
            {
                best = list[lo - 1];
            }
            if (Math.Abs(best.T - time) <= 160)
            {
                return best.Text ?? "";
            }
            return "";
        }

        // ================================================================================================
        // LRC parsing (same rules as the in-app overlay)
        // ================================================================================================

        private static readonly Regex HourTagRe = new Regex(@"\[(\d{1,3}):(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]", RegexOptions.Compiled);
        private static readonly Regex MinTagRe = new Regex(@"\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]", RegexOptions.Compiled);
        private static readonly Regex OffsetRe = new Regex(@"^\s*\[offset:\s*([+-]?\d+)\s*\]", RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static long FracToMs(string frac)
        {
            if (string.IsNullOrEmpty(frac))
            {
                return 0;
            }
            int v;
            if (!int.TryParse(frac, NumberStyles.Integer, CultureInfo.InvariantCulture, out v))
            {
                return 0;
            }
            if (frac.Length == 1)
            {
                return v * 100L;
            }
            if (frac.Length == 2)
            {
                return v * 10L;
            }
            return v;
        }

        internal static List<Line> ParseLrc(string text)
        {
            var map = new SortedDictionary<long, string>();
            string raw = text ?? "";
            string[] lines = raw.Split(new[] { "\r\n", "\n", "\r" }, StringSplitOptions.None);
            long offset = 0;
            for (int oi = 0; oi < lines.Length; oi++)
            {
                Match om = OffsetRe.Match(lines[oi]);
                if (om.Success)
                {
                    long parsed;
                    if (long.TryParse(om.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed))
                    {
                        offset = parsed;
                    }
                }
            }
            for (int i = 0; i < lines.Length; i++)
            {
                string line = lines[i];
                var tags = new List<long>();
                Match m;
                // Hour tags first.
                m = HourTagRe.Match(line);
                while (m.Success)
                {
                    long h = ParseLong(m.Groups[1].Value);
                    long mi = ParseLong(m.Groups[2].Value);
                    long s = ParseLong(m.Groups[3].Value);
                    tags.Add((h * 3600 + mi * 60 + s) * 1000 + FracToMs(m.Groups[4].Value));
                    m = m.NextMatch();
                }
                line = HourTagRe.Replace(line, "");
                m = MinTagRe.Match(line);
                while (m.Success)
                {
                    long mi = ParseLong(m.Groups[1].Value);
                    long s = ParseLong(m.Groups[2].Value);
                    tags.Add((mi * 60 + s) * 1000 + FracToMs(m.Groups[3].Value));
                    m = m.NextMatch();
                }
                line = MinTagRe.Replace(line, "");
                if (tags.Count == 0)
                {
                    continue;
                }
                string body = line.Trim();
                for (int j = 0; j < tags.Count; j++)
                {
                    long key = Math.Max(0, tags[j] - offset);
                    string existing;
                    if (!map.TryGetValue(key, out existing) || existing == "")
                    {
                        map[key] = body;
                    }
                    else if (body.Length > 0 && existing != body && existing.IndexOf(body, StringComparison.Ordinal) < 0)
                    {
                        map[key] = existing + "\n" + body;
                    }
                }
            }
            var result = new List<Line>(map.Count);
            foreach (KeyValuePair<long, string> kv in map)
            {
                var line = new Line();
                line.T = kv.Key;
                line.Text = kv.Value ?? "";
                result.Add(line);
            }
            return result;
        }

        private static long ParseLong(string s)
        {
            long v;
            return long.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out v) ? v : 0;
        }

        // ================================================================================================
        // Normalisation helpers
        // ================================================================================================

        private static double Clamp(double value, double min, double max)
        {
            if (double.IsNaN(value) || double.IsInfinity(value))
            {
                return min;
            }
            return Math.Max(min, Math.Min(max, value));
        }

        private static double NormalizeOpacity(double value)
        {
            if (double.IsNaN(value) || double.IsInfinity(value))
            {
                return 1;
            }
            if (value > 1)
            {
                value = value / 100.0;
            }
            return Clamp(value, 0, 1);
        }

        private static double NormalizeTextSize(double value)
        {
            if (double.IsNaN(value) || double.IsInfinity(value) || value <= 0)
            {
                return 18;
            }
            if (value >= 80)
            {
                value = value / 10.0;
            }
            return Clamp(value, 8, 60);
        }

        private static string NormalizeTextPositionX(string value)
        {
            string v = (value ?? "left").Trim().ToLowerInvariant();
            return v == "center" || v == "right" ? v : "left";
        }

        private static string NormalizeTextPositionY(string value)
        {
            string v = (value ?? "top").Trim().ToLowerInvariant();
            return v == "center" || v == "bottom" ? v : "top";
        }

        private static string ReadString(JObject p, string name)
        {
            if (p == null)
            {
                return null;
            }
            JToken token = p[name];
            if (token == null || token.Type == JTokenType.Null)
            {
                return null;
            }
            if (token.Type == JTokenType.String)
            {
                return (string)token;
            }
            return token.ToString(Formatting.None);
        }

        private static bool TryReadDouble(JObject p, string name, out double value)
        {
            value = 0;
            if (p == null)
            {
                return false;
            }
            JToken token = p[name];
            if (token == null || token.Type == JTokenType.Null)
            {
                return false;
            }
            try
            {
                if (token.Type == JTokenType.Float || token.Type == JTokenType.Integer)
                {
                    value = (double)token;
                    return true;
                }
                return double.TryParse(token.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out value);
            }
            catch
            {
                return false;
            }
        }

        private static bool ParseBool(string value, bool fallback)
        {
            if (value == null)
            {
                return fallback;
            }
            if (value == "1" || string.Equals(value, "true", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            if (value == "0" || string.Equals(value, "false", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            return fallback;
        }

        private static long NowMs()
        {
            return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }

        // ================================================================================================
        // Window thread
        // ================================================================================================

        private void WindowThreadProc()
        {
            try
            {
                IntPtr hInstance = GetModuleHandleW(null);
                _wndProcDelegate = WndProc;
                var wc = new WNDCLASSEX();
                wc.cbSize = (uint)Marshal.SizeOf(typeof(WNDCLASSEX));
                wc.style = 0;
                wc.lpfnWndProc = Marshal.GetFunctionPointerForDelegate(_wndProcDelegate);
                wc.cbClsExtra = 0;
                wc.cbWndExtra = 0;
                wc.hInstance = hInstance;
                wc.hIcon = IntPtr.Zero;
                wc.hCursor = LoadCursorW(IntPtr.Zero, new IntPtr(32512));
                wc.hbrBackground = IntPtr.Zero;
                wc.lpszMenuName = null;
                wc.lpszClassName = WindowClassName;
                wc.hIconSm = IntPtr.Zero;

                ushort atom = RegisterClassExW(ref wc);
                int regErr = Marshal.GetLastWin32Error();
                if (atom == 0 && regErr != 1410)
                {
                    _startError = "RegisterClassExW failed (Win32 error " + regErr + ")";
                    _started.Set();
                    return;
                }

                uint exStyle = WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                lock (_gate)
                {
                    if (_opts.IsLock)
                    {
                        exStyle |= WS_EX_TRANSPARENT;
                    }
                    _appliedLock = _opts.IsLock;
                }
                IntPtr hwnd = CreateWindowExW(exStyle, WindowClassName, "Zygote Music Lyric", WS_POPUP, -30000, -30000, 16, 16, IntPtr.Zero, IntPtr.Zero, hInstance, IntPtr.Zero);
                if (hwnd == IntPtr.Zero)
                {
                    _startError = "CreateWindowExW failed (Win32 error " + Marshal.GetLastWin32Error() + ")";
                    _started.Set();
                    return;
                }
                _hwnd = hwnd;
                _startOk = true;
                _log("lyric: native window created hwnd=0x" + hwnd.ToInt64().ToString("X", CultureInfo.InvariantCulture));
                _started.Set();

                MSG msg;
                while (true)
                {
                    int gm = GetMessageW(out msg, IntPtr.Zero, 0, 0);
                    if (gm <= 0)
                    {
                        break;
                    }
                    TranslateMessage(ref msg);
                    DispatchMessageW(ref msg);
                }
            }
            catch (Exception ex)
            {
                _startError = ex.GetType().Name + ": " + ex.Message;
                _log("lyric: window thread failed: " + _startError);
                try
                {
                    _started.Set();
                }
                catch
                {
                }
            }
            finally
            {
                _hwnd = IntPtr.Zero;
            }
        }

        private IntPtr WndProc(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam)
        {
            try
            {
                switch (msg)
                {
                    case WM_APP_RENDER:
                        RenderNow();
                        return IntPtr.Zero;
                    case WM_TIMER:
                        OnTimer();
                        return IntPtr.Zero;
                    case WM_NCHITTEST:
                        {
                            bool locked;
                            lock (_gate)
                            {
                                locked = _opts.IsLock;
                            }
                            return locked ? new IntPtr(HTTRANSPARENT) : new IntPtr(HTCAPTION);
                        }
                    case WM_MOUSEACTIVATE:
                        return new IntPtr(MA_NOACTIVATE);
                    case WM_NCLBUTTONDBLCLK:
                        return IntPtr.Zero;
                    case WM_EXITSIZEMOVE:
                        OnDragEnded();
                        return IntPtr.Zero;
                    case WM_ERASEBKGND:
                        return new IntPtr(1);
                    case WM_CLOSE:
                        return IntPtr.Zero;
                    case WM_DESTROY:
                        PostQuitMessage(0);
                        return IntPtr.Zero;
                }
            }
            catch (Exception ex)
            {
                _log("lyric: wndproc error (msg=0x" + msg.ToString("X", CultureInfo.InvariantCulture) + "): " + ex.Message);
            }
            return DefWindowProcW(hWnd, msg, wParam, lParam);
        }

        private void OnTimer()
        {
            bool visible;
            lock (_gate)
            {
                visible = _visible;
            }
            if (!visible)
            {
                return;
            }
            JObject payload = null;
            bool changed = false;
            lock (_gate)
            {
                if (_playing)
                {
                    int idx = ComputeIndexLocked(_entries, CurrentPositionLocked());
                    if (idx != _currentIndex)
                    {
                        _currentIndex = idx;
                        changed = true;
                        if (_sendText)
                        {
                            payload = BuildLinePayloadLocked();
                            _lineEventInfo = "line@" + NowMs() + " idx=" + idx;
                        }
                    }
                }
            }
            if (payload != null)
            {
                EmitLine(payload);
            }
            if (changed)
            {
                RenderNow();
            }
        }

        private void EmitLine(JObject payload)
        {
            Action<string, JObject> handler = Emit;
            if (handler == null)
            {
                return;
            }
            try
            {
                handler("lyric.line", payload);
            }
            catch (Exception ex)
            {
                _log("lyric: emit line failed: " + ex.Message);
            }
        }

        private void OnDragEnded()
        {
            try
            {
                IntPtr hwnd = _hwnd;
                if (hwnd == IntPtr.Zero)
                {
                    return;
                }
                RECT rect;
                if (!GetWindowRect(hwnd, out rect))
                {
                    return;
                }
                double scale;
                int workX, workY, workW, workH;
                GetScreenMetrics(out scale, out workX, out workY, out workW, out workH);
                int w = rect.right - rect.left;
                int h = rect.bottom - rect.top;
                if (w <= 0 || h <= 0)
                {
                    return;
                }
                double nx = workW - w > 0 ? Clamp((rect.left - workX) * 100.0 / (workW - w), 0, 100) : 0;
                double ny = workH - h > 0 ? Clamp((rect.top - workY) * 100.0 / (workH - h), 0, 100) : 0;
                nx = Math.Round(nx);
                ny = Math.Round(ny);
                lock (_gate)
                {
                    _opts.PositionX = nx;
                    _opts.PositionY = ny;
                }
                var payload = new JObject();
                payload["x"] = nx;
                payload["y"] = ny;
                Action<string, JObject> handler = Emit;
                if (handler != null)
                {
                    try
                    {
                        handler("lyric.position", payload);
                    }
                    catch (Exception ex)
                    {
                        _log("lyric: emit position failed: " + ex.Message);
                    }
                }
                _log("lyric: dragged to x=" + nx + " y=" + ny);
                RenderNow();
            }
            catch (Exception ex)
            {
                _log("lyric: drag handling failed: " + ex.Message);
            }
        }

        // ================================================================================================
        // Rendering
        // ================================================================================================

        private sealed class RenderRow
        {
            public string Text;
            public int FontPx;
            public int LineHeight;
            public int Height;
            public int Y;
            public int Weight;
            public int R;
            public int G;
            public int B;
            public uint Rgb;
            public int Alpha;
            public bool Ellipsis;
        }

        private struct LyricColor
        {
            public uint Rgb; // 0x00RRGGBB
            public int R;
            public int G;
            public int B;
            public double A;

            public LyricColor(int r, int g, int b, double a)
            {
                R = r;
                G = g;
                B = b;
                A = a;
                Rgb = (uint)((r << 16) | (g << 8) | b);
            }
        }

        private void RenderNow()
        {
            IntPtr hwnd = _hwnd;
            if (hwnd == IntPtr.Zero)
            {
                return;
            }
            try
            {
                Options opts;
                List<Line> entries;
                bool visible, playing;
                JObject linePayload = null;
                lock (_gate)
                {
                    opts = _opts.Clone();
                    entries = _entries;
                    visible = _visible;
                    playing = _playing;
                    bool changed = UpdateIndexLocked();
                    if (changed && _sendText)
                    {
                        linePayload = BuildLinePayloadLocked();
                        _lineEventInfo = "line@" + NowMs() + " idx=" + _currentIndex;
                    }
                }
                if (linePayload != null)
                {
                    EmitLine(linePayload);
                }

                if (!visible)
                {
                    ShowWindow(hwnd, SW_HIDE);
                    if (_timerOn)
                    {
                        KillTimer(hwnd, new UIntPtr(TimerId));
                        _timerOn = false;
                    }
                    _lastVisible = false;
                    _lastUpdateOk = true;
                    _updateError = "";
                    return;
                }

                double scale;
                int workX, workY, workW, workH;
                GetScreenMetrics(out scale, out workX, out workY, out workW, out workH);

                double fsCss = Clamp(Math.Round(opts.TextSize * 1.35), 12, 72);
                int mainPx = Math.Max(8, (int)Math.Round(fsCss * scale));
                int smallPx = Math.Max(7, (int)Math.Round(fsCss * 0.72 * scale));
                int mainLineH = Math.Max(1, (int)Math.Round(fsCss * 1.38 * scale));
                int smallLineH = Math.Max(1, (int)Math.Round(fsCss * 0.72 * 1.35 * scale));
                int padX = (int)Math.Round(16 * scale);
                int padY = (int)Math.Round(10 * scale);
                int w = (int)Math.Round(workW * Clamp(opts.Width, 10, 100) / 100.0);
                w = Math.Max((int)Math.Round(160 * scale), Math.Min(workW, w));
                int contentW = Math.Max(40, w - 2 * padX);

                LyricColor played = ParseColor(opts.PlayedColor, new LyricColor(255, 255, 255, 1));
                LyricColor unplay = ParseColor(opts.UnplayColor, new LyricColor(255, 255, 255, 1));
                LyricColor shadow = ParseColor(opts.ShadowColor, new LyricColor(0, 0, 0, 0.6));
                double opacity = Clamp(opts.Opacity, 0, 1);
                int maxLines = (int)Clamp(opts.MaxLineNum, 1, 12);
                bool single = opts.IsSingleLine;
                string tx = NormalizeTextPositionX(opts.TextPositionX);
                string ty = NormalizeTextPositionY(opts.TextPositionY);
                int idx;
                lock (_gate)
                {
                    idx = _currentIndex;
                }

                var rows = new List<RenderRow>();
                if (entries.Count == 0)
                {
                    var r = new RenderRow();
                    r.Text = string.IsNullOrEmpty(opts.EmptyText) ? " " : opts.EmptyText;
                    r.FontPx = mainPx;
                    r.LineHeight = mainLineH;
                    r.Weight = 500;
                    r.R = unplay.R;
                    r.G = unplay.G;
                    r.B = unplay.B;
                    r.Rgb = unplay.Rgb;
                    r.Alpha = (int)Math.Round(unplay.A * opacity * 255);
                    r.Ellipsis = single;
                    rows.Add(r);
                }
                else if (single)
                {
                    Line cur = idx >= 0 && idx < entries.Count ? entries[idx] : entries[0];
                    if (cur != null)
                    {
                        AddRow(rows, cur.Text, mainPx, mainLineH, 700, played, opacity, true);
                        if (!string.IsNullOrEmpty(cur.Tl))
                        {
                            AddRow(rows, cur.Tl, smallPx, smallLineH, 500, played, opacity, true);
                        }
                        if (!string.IsNullOrEmpty(cur.Rl))
                        {
                            AddRow(rows, cur.Rl, smallPx, smallLineH, 500, played, opacity, true);
                        }
                    }
                }
                else
                {
                    int start = 0;
                    if (idx >= 0)
                    {
                        if (ty == "top")
                        {
                            start = idx;
                        }
                        else if (ty == "center")
                        {
                            start = idx - (maxLines - 1) / 2;
                        }
                        else
                        {
                            start = idx - (maxLines - 1);
                        }
                        start = Math.Max(0, Math.Min(Math.Max(0, entries.Count - maxLines), start));
                    }
                    int end = Math.Min(entries.Count, start + maxLines);
                    for (int i = start; i < end; i++)
                    {
                        Line e = entries[i];
                        bool isCur = i == idx;
                        LyricColor c = i <= idx ? played : unplay;
                        AddRow(rows, e.Text, mainPx, mainLineH, isCur ? 700 : 500, c, opacity, false);
                        if (!string.IsNullOrEmpty(e.Tl))
                        {
                            AddRow(rows, e.Tl, smallPx, smallLineH, 500, c, opacity, false);
                        }
                        if (!string.IsNullOrEmpty(e.Rl))
                        {
                            AddRow(rows, e.Rl, smallPx, smallLineH, 500, c, opacity, false);
                        }
                    }
                }

                // --- measure rows & compute window geometry ---------------------------------------
                IntPtr screenDc = GetDC(IntPtr.Zero);
                if (screenDc == IntPtr.Zero)
                {
                    throw new InvalidOperationException("GetDC(NULL) returned NULL");
                }
                IntPtr scratchDc = CreateCompatibleDC(screenDc);
                IntPtr measureDc = CreateCompatibleDC(screenDc);
                try
                {
                    int yCursor = padY;
                    for (int i = 0; i < rows.Count; i++)
                    {
                        RenderRow row = rows[i];
                        int rowH = row.LineHeight;
                        if (!single)
                        {
                            IntPtr font = CreateFontW(-row.FontPx, 0, 0, 0, row.Weight, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH | FF_DONTCARE, FontFace);
                            IntPtr old = SelectObject(measureDc, font);
                            RECT rc = new RECT();
                            rc.left = 0;
                            rc.top = 0;
                            rc.right = contentW;
                            rc.bottom = 0;
                            DrawTextW(measureDc, row.Text, row.Text.Length, ref rc, DT_CALCRECT | DT_WORDBREAK | DT_NOPREFIX);
                            int measured = rc.bottom - rc.top;
                            if (measured > row.LineHeight)
                            {
                                rowH = measured;
                            }
                            SelectObject(measureDc, old);
                            DeleteObject(font);
                        }
                        if (rowH < 1)
                        {
                            rowH = 1;
                        }
                        row.Height = rowH;
                        row.Y = yCursor;
                        yCursor += rowH;
                    }
                    int contentH = yCursor - padY;
                    int h = padY * 2 + contentH;
                    if (h > workH)
                    {
                        h = workH;
                    }
                    if (h < 1)
                    {
                        h = 1;
                    }
                    int px = (int)Math.Round(Clamp(opts.PositionX, 0, 100) / 100.0 * Math.Max(0, workW - w));
                    int py = (int)Math.Round(Clamp(opts.PositionY, 0, 100) / 100.0 * Math.Max(0, workH - h));
                    int x = workX + px;
                    int y = workY + py;

                    // --- background (rounded rect + 1px border) -----------------------------------
                    int[] pixels = new int[w * h];
                    double radius = Math.Min(14.0 * scale, Math.Min(w, h) / 2.0);
                    double borderW = Math.Max(1.0, 1.0 * scale);
                    double bgA = 0.78 * opacity;
                    double borderA = 0.16 * opacity;
                    for (int pyi = 0; pyi < h; pyi++)
                    {
                        double cy = pyi + 0.5;
                        int rowOffset = pyi * w;
                        for (int pxi = 0; pxi < w; pxi++)
                        {
                            double cx = pxi + 0.5;
                            double dx = Math.Max(radius - cx, Math.Max(0, cx - (w - radius)));
                            double dy = Math.Max(radius - cy, Math.Max(0, cy - (h - radius)));
                            double dist = Math.Sqrt(dx * dx + dy * dy) - radius;
                            if (dist > 0.5)
                            {
                                continue;
                            }
                            double edgeCov = Clamp(0.5 - dist, 0, 1);
                            double fillCov = Clamp(0.5 - (dist + borderW), 0, 1);
                            double borderCov = edgeCov - fillCov;
                            if (borderCov < 0)
                            {
                                borderCov = 0;
                            }
                            double a1 = borderA * borderCov;
                            double a2 = bgA * fillCov;
                            double outA = a1 + a2 * (1 - a1);
                            double outR = 255 * a1 + 10 * a2 * (1 - a1);
                            double outG = 255 * a1 + 11 * a2 * (1 - a1);
                            double outB = 255 * a1 + 16 * a2 * (1 - a1);
                            int ia = (int)Math.Round(outA * 255);
                            int ir = (int)Math.Round(outR);
                            int ig = (int)Math.Round(outG);
                            int ib = (int)Math.Round(outB);
                            if (ia <= 0)
                            {
                                continue;
                            }
                            pixels[rowOffset + pxi] = (ia << 24) | (ir << 16) | (ig << 8) | ib;
                        }
                    }

                    // --- text rows (GDI coverage mask -> premultiplied alpha compositing) ---------
                    int shadowDx = 0;
                    int shadowDy = Math.Max(1, (int)Math.Round(1.0 * scale));
                    int shadowAlpha = (int)Math.Round(shadow.A * opacity * 255);
                    for (int i = 0; i < rows.Count; i++)
                    {
                        RenderRow row = rows[i];
                        if (row.Y >= h)
                        {
                            break;
                        }
                        int rowH = row.Height;
                        if (row.Y + rowH > h)
                        {
                            rowH = h - row.Y;
                        }
                        if (rowH < 1)
                        {
                            continue;
                        }
                        int[] mask = RenderTextMask(screenDc, scratchDc, w, rowH, row, contentW, padX, single, tx);
                        if (mask == null)
                        {
                            continue;
                        }
                        if (shadowAlpha > 0)
                        {
                            Composite(pixels, w, h, mask, w, rowH, padX, row.Y, shadow.R, shadow.G, shadow.B, shadowAlpha, shadowDx, shadowDy);
                        }
                        if (row.Alpha > 0)
                        {
                            Composite(pixels, w, h, mask, w, rowH, padX, row.Y, row.R, row.G, row.B, row.Alpha, 0, 0);
                        }
                    }

                    // --- push the frame to the layered window -------------------------------------
                    var bmi = new BITMAPINFO();
                    bmi.bmiHeader.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
                    bmi.bmiHeader.biWidth = w;
                    bmi.bmiHeader.biHeight = -h;
                    bmi.bmiHeader.biPlanes = 1;
                    bmi.bmiHeader.biBitCount = 32;
                    bmi.bmiHeader.biCompression = 0;
                    bmi.bmiHeader.biSizeImage = (uint)(w * h * 4);
                    IntPtr bits;
                    IntPtr dib = CreateDIBSection(screenDc, ref bmi, 0, out bits, IntPtr.Zero, 0);
                    if (dib == IntPtr.Zero || bits == IntPtr.Zero)
                    {
                        throw new InvalidOperationException("CreateDIBSection failed (Win32 error " + Marshal.GetLastWin32Error() + ")");
                    }
                    Marshal.Copy(pixels, 0, bits, pixels.Length);
                    IntPtr memDc = CreateCompatibleDC(screenDc);
                    IntPtr oldBmp = SelectObject(memDc, dib);
                    POINT dstPt = new POINT();
                    dstPt.X = x;
                    dstPt.Y = y;
                    SIZE sz = new SIZE();
                    sz.cx = w;
                    sz.cy = h;
                    POINT srcPt = new POINT();
                    srcPt.X = 0;
                    srcPt.Y = 0;
                    BLENDFUNCTION blend = new BLENDFUNCTION();
                    blend.BlendOp = 0;
                    blend.BlendFlags = 0;
                    blend.SourceConstantAlpha = 255;
                    blend.AlphaFormat = 1;
                    bool updated = UpdateLayeredWindow(hwnd, screenDc, ref dstPt, ref sz, memDc, ref srcPt, 0, ref blend, 2);
                    int updateErr = updated ? 0 : Marshal.GetLastWin32Error();
                    SelectObject(memDc, oldBmp);
                    DeleteObject(dib);
                    DeleteDC(memDc);
                    if (!updated)
                    {
                        _updateError = "UpdateLayeredWindow failed (Win32 error " + updateErr + ")";
                        _lastUpdateOk = false;
                        _log("lyric: " + _updateError);
                        return;
                    }

                    // --- click-through / draggable style ------------------------------------------
                    bool wantLock;
                    lock (_gate)
                    {
                        wantLock = _opts.IsLock;
                    }
                    if (wantLock != _appliedLock)
                    {
                        long ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE).ToInt64();
                        if (wantLock)
                        {
                            ex |= WS_EX_TRANSPARENT;
                        }
                        else
                        {
                            ex &= ~((long)WS_EX_TRANSPARENT);
                        }
                        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new IntPtr(ex));
                        SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
                        _appliedLock = wantLock;
                    }

                    // --- show + keep topmost ------------------------------------------------------
                    if (!_lastVisible)
                    {
                        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                        _lastVisible = true;
                    }
                    SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);

                    // --- timer for line changes ---------------------------------------------------
                    if (playing && !_timerOn)
                    {
                        SetTimer(hwnd, new UIntPtr(TimerId), TimerIntervalMs, IntPtr.Zero);
                        _timerOn = true;
                    }
                    else if (!playing && _timerOn)
                    {
                        KillTimer(hwnd, new UIntPtr(TimerId));
                        _timerOn = false;
                    }

                    _frameWidth = w;
                    _frameHeight = h;
                    _frameX = x;
                    _frameY = y;
                    _renderCount++;
                    _updateError = "";
                    _lastUpdateOk = true;
                    if (_renderCount == 1 || _renderCount % 20 == 0)
                    {
                        _geometryInfo = "dpiScale=" + scale.ToString("0.##", CultureInfo.InvariantCulture) + " work=" + workX + "," + workY + "," + workW + "x" + workH + " frame=" + x + "," + y + "," + w + "x" + h + " rows=" + rows.Count;
                        _log("lyric: frame " + _geometryInfo);
                    }
                }
                finally
                {
                    if (measureDc != IntPtr.Zero)
                    {
                        DeleteDC(measureDc);
                    }
                    if (scratchDc != IntPtr.Zero)
                    {
                        DeleteDC(scratchDc);
                    }
                    ReleaseDC(IntPtr.Zero, screenDc);
                }
            }
            catch (Exception ex)
            {
                _updateError = ex.GetType().Name + ": " + ex.Message;
                _lastUpdateOk = false;
                _log("lyric: render failed: " + _updateError);
            }
            finally
            {
                // Wake Show() whether the frame succeeded or failed (so it never waits for timeout).
                _frameSignal.Set();
            }
        }

        private static void AddRow(List<RenderRow> rows, string text, int fontPx, int lineHeight, int weight, LyricColor color, double opacity, bool ellipsis)
        {
            var row = new RenderRow();
            row.Text = string.IsNullOrEmpty(text) ? " " : text;
            row.FontPx = fontPx;
            row.LineHeight = lineHeight;
            row.Weight = weight;
            row.R = color.R;
            row.G = color.G;
            row.B = color.B;
            row.Rgb = color.Rgb;
            row.Alpha = (int)Math.Round(color.A * opacity * 255);
            row.Ellipsis = ellipsis;
            rows.Add(row);
        }

        /// <summary>
        /// Renders one row's text as white-on-black into a scratch DIB and returns the coverage
        /// mask (red channel 0..255 per pixel, row-major, w*rowH entries). The caller composites
        /// the mask with the wanted colour / alpha / shadow offset.
        /// </summary>
        private int[] RenderTextMask(IntPtr screenDc, IntPtr scratchDc, int w, int rowH, RenderRow row, int contentW, int padX, bool single, string textX)
        {
            var bmi = new BITMAPINFO();
            bmi.bmiHeader.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
            bmi.bmiHeader.biWidth = w;
            bmi.bmiHeader.biHeight = -rowH;
            bmi.bmiHeader.biPlanes = 1;
            bmi.bmiHeader.biBitCount = 32;
            bmi.bmiHeader.biCompression = 0;
            bmi.bmiHeader.biSizeImage = (uint)(w * rowH * 4);
            IntPtr bits;
            IntPtr dib = CreateDIBSection(screenDc, ref bmi, 0, out bits, IntPtr.Zero, 0);
            if (dib == IntPtr.Zero || bits == IntPtr.Zero)
            {
                return null;
            }
            IntPtr old = SelectObject(scratchDc, dib);
            IntPtr font = IntPtr.Zero;
            try
            {
                int bytes = w * rowH * 4;
                // Zero the scratch surface (black background for the coverage mask).
                var zeros = new byte[Math.Min(bytes, 65536)];
                int offset = 0;
                while (offset < bytes)
                {
                    int chunk = Math.Min(zeros.Length, bytes - offset);
                    Marshal.Copy(zeros, 0, new IntPtr(bits.ToInt64() + offset), chunk);
                    offset += chunk;
                }
                font = CreateFontW(-row.FontPx, 0, 0, 0, row.Weight, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH | FF_DONTCARE, FontFace);
                IntPtr oldFont = SelectObject(scratchDc, font);
                SetBkMode(scratchDc, 1);
                SetTextColor(scratchDc, 0x00FFFFFF);
                uint flags = DT_NOPREFIX;
                if (single)
                {
                    flags |= DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS;
                }
                else
                {
                    flags |= DT_WORDBREAK;
                }
                if (textX == "center")
                {
                    flags |= DT_CENTER;
                }
                else if (textX == "right")
                {
                    flags |= DT_RIGHT;
                }
                else
                {
                    flags |= DT_LEFT;
                }
                RECT rc = new RECT();
                rc.left = padX;
                rc.top = 0;
                rc.right = w - padX;
                rc.bottom = rowH;
                DrawTextW(scratchDc, row.Text, row.Text.Length, ref rc, flags);
                SelectObject(scratchDc, oldFont);
                int count = w * rowH;
                var raw = new int[count];
                Marshal.Copy(bits, raw, 0, count);
                // Extract the red channel as the coverage mask; zero out fully black pixels cheaply.
                for (int i = 0; i < count; i++)
                {
                    raw[i] = (raw[i] >> 16) & 0xFF;
                }
                return raw;
            }
            finally
            {
                if (font != IntPtr.Zero)
                {
                    DeleteObject(font);
                }
                SelectObject(scratchDc, old);
                DeleteObject(dib);
            }
        }

        private static void Composite(int[] dst, int dstW, int dstH, int[] mask, int maskW, int maskH, int dstX, int dstY, int r, int g, int b, int alpha, int offX, int offY)
        {
            if (alpha <= 0)
            {
                return;
            }
            int baseY = dstY + offY;
            int startX = dstX + offX;
            for (int my = 0; my < maskH; my++)
            {
                int dy = baseY + my;
                if (dy < 0 || dy >= dstH)
                {
                    continue;
                }
                int maskRow = my * maskW;
                int dstBase = dy * dstW;
                for (int mx = 0; mx < maskW; mx++)
                {
                    int cov = mask[maskRow + mx];
                    if (cov == 0)
                    {
                        continue;
                    }
                    int dx = startX + mx;
                    if (dx < 0 || dx >= dstW)
                    {
                        continue;
                    }
                    int sa = cov * alpha / 255;
                    if (sa <= 0)
                    {
                        continue;
                    }
                    int inv = 255 - sa;
                    int old = dst[dstBase + dx];
                    int da = (old >> 24) & 0xFF;
                    int dr = (old >> 16) & 0xFF;
                    int dg = (old >> 8) & 0xFF;
                    int db = old & 0xFF;
                    int sr = r * sa / 255;
                    int sg = g * sa / 255;
                    int sb = b * sa / 255;
                    int nr = sr + dr * inv / 255;
                    int ng = sg + dg * inv / 255;
                    int nb = sb + db * inv / 255;
                    int na = sa + da * inv / 255;
                    dst[dstBase + dx] = (na << 24) | (nr << 16) | (ng << 8) | nb;
                }
            }
        }

        // ================================================================================================
        // Colour parsing (CSS-ish strings used by the app settings)
        // ================================================================================================

        private static LyricColor ParseColor(string value, LyricColor fallback)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return fallback;
            }
            string s = value.Trim();
            try
            {
                if (s[0] == '#')
                {
                    string hex = s.Substring(1);
                    if (hex.Length == 3 || hex.Length == 4)
                    {
                        int r = ParseHex(hex.Substring(0, 1)) * 17;
                        int g = ParseHex(hex.Substring(1, 1)) * 17;
                        int b = ParseHex(hex.Substring(2, 1)) * 17;
                        double a = hex.Length == 4 ? ParseHex(hex.Substring(3, 1)) * 17 / 255.0 : 1;
                        return new LyricColor(r, g, b, a);
                    }
                    if (hex.Length == 6)
                    {
                        return new LyricColor(ParseHex(hex.Substring(0, 2)), ParseHex(hex.Substring(2, 2)), ParseHex(hex.Substring(4, 2)), 1);
                    }
                    if (hex.Length == 8)
                    {
                        // Android's #AARRGGBB is the convention used by the app's colour settings.
                        double a = ParseHex(hex.Substring(0, 2)) / 255.0;
                        return new LyricColor(ParseHex(hex.Substring(2, 2)), ParseHex(hex.Substring(4, 2)), ParseHex(hex.Substring(6, 2)), a);
                    }
                }
                string lower = s.ToLowerInvariant();
                if (lower.StartsWith("rgba(") || lower.StartsWith("rgb("))
                {
                    int open = s.IndexOf('(');
                    int close = s.LastIndexOf(')');
                    if (open > 0 && close > open)
                    {
                        string[] parts = s.Substring(open + 1, close - open - 1).Split(',');
                        if (parts.Length >= 3)
                        {
                            int r = (int)Math.Round(Clamp(ParseComponent(parts[0]), 0, 255));
                            int g = (int)Math.Round(Clamp(ParseComponent(parts[1]), 0, 255));
                            int b = (int)Math.Round(Clamp(ParseComponent(parts[2]), 0, 255));
                            double a = 1;
                            if (parts.Length >= 4)
                            {
                                string aText = parts[3].Trim();
                                double av;
                                if (double.TryParse(aText, NumberStyles.Float, CultureInfo.InvariantCulture, out av))
                                {
                                    if (aText.EndsWith("%", StringComparison.Ordinal))
                                    {
                                        av = av / 100.0;
                                    }
                                    a = Clamp(av, 0, 1);
                                }
                            }
                            return new LyricColor(r, g, b, a);
                        }
                    }
                }
                switch (lower)
                {
                    case "white":
                        return new LyricColor(255, 255, 255, 1);
                    case "black":
                        return new LyricColor(0, 0, 0, 1);
                    case "red":
                        return new LyricColor(255, 0, 0, 1);
                    case "green":
                        return new LyricColor(0, 128, 0, 1);
                    case "blue":
                        return new LyricColor(0, 0, 255, 1);
                    case "yellow":
                        return new LyricColor(255, 255, 0, 1);
                    case "transparent":
                        return new LyricColor(0, 0, 0, 0);
                }
            }
            catch
            {
            }
            return fallback;
        }

        private static double ParseComponent(string part)
        {
            string p = (part ?? "").Trim();
            if (p.EndsWith("%", StringComparison.Ordinal))
            {
                double v;
                if (double.TryParse(p.TrimEnd('%'), NumberStyles.Float, CultureInfo.InvariantCulture, out v))
                {
                    return v * 255.0 / 100.0;
                }
                return 0;
            }
            double d;
            return double.TryParse(p, NumberStyles.Float, CultureInfo.InvariantCulture, out d) ? d : 0;
        }

        private static int ParseHex(string hex)
        {
            int v;
            return int.TryParse(hex, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out v) ? v : 0;
        }

        // ================================================================================================
        // Screen metrics
        // ================================================================================================

        private static void GetScreenMetrics(out double scale, out int workX, out int workY, out int workW, out int workH)
        {
            int dpi = 0;
            try
            {
                dpi = (int)GetDpiForSystem();
            }
            catch
            {
                dpi = 0;
            }
            if (dpi <= 0)
            {
                IntPtr dc = IntPtr.Zero;
                try
                {
                    dc = GetDC(IntPtr.Zero);
                    dpi = GetDeviceCaps(dc, 88);
                }
                catch
                {
                    dpi = 96;
                }
                finally
                {
                    if (dc != IntPtr.Zero)
                    {
                        ReleaseDC(IntPtr.Zero, dc);
                    }
                }
            }
            if (dpi <= 0)
            {
                dpi = 96;
            }
            scale = dpi / 96.0;

            workX = 0;
            workY = 0;
            workW = 0;
            workH = 0;
            try
            {
                IntPtr mon = MonitorFromPoint(new POINT(), 1);
                if (mon != IntPtr.Zero)
                {
                    var mi = new MONITORINFO();
                    mi.cbSize = (uint)Marshal.SizeOf(typeof(MONITORINFO));
                    if (GetMonitorInfoW(mon, ref mi))
                    {
                        workX = mi.rcWork.left;
                        workY = mi.rcWork.top;
                        workW = mi.rcWork.right - mi.rcWork.left;
                        workH = mi.rcWork.bottom - mi.rcWork.top;
                    }
                }
            }
            catch
            {
            }
            if (workW <= 0 || workH <= 0)
            {
                try
                {
                    workW = GetSystemMetrics(0);
                    workH = GetSystemMetrics(1);
                }
                catch
                {
                }
            }
            if (workW <= 0)
            {
                workW = 1280;
            }
            if (workH <= 0)
            {
                workH = 720;
            }
        }

        // ================================================================================================
        // Private data types
        // ================================================================================================

        private sealed class Options
        {
            public bool IsShowToggleAnima = true;
            public bool IsSingleLine;
            public bool IsLock;
            public string UnplayColor = "rgba(255, 255, 255, 1)";
            public string PlayedColor = "#ffffff";
            public string ShadowColor = "rgba(0, 0, 0, 0.6)";
            public double Opacity = 1;
            public double TextSize = 18;
            public double Width = 100;
            public int MaxLineNum = 5;
            public double PositionX;
            public double PositionY;
            public string TextPositionX = "left";
            public string TextPositionY = "top";
            public string EmptyText = "暂无歌词";

            public Options Clone()
            {
                return (Options)MemberwiseClone();
            }
        }

        internal sealed class Line
        {
            public long T;
            public string Text;
            public string Tl;
            public string Rl;
        }

        // ================================================================================================
        // Win32 interop
        // ================================================================================================

        private delegate IntPtr WndProcDelegate(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct WNDCLASSEX
        {
            public uint cbSize;
            public uint style;
            public IntPtr lpfnWndProc;
            public int cbClsExtra;
            public int cbWndExtra;
            public IntPtr hInstance;
            public IntPtr hIcon;
            public IntPtr hCursor;
            public IntPtr hbrBackground;
            public string lpszMenuName;
            public string lpszClassName;
            public IntPtr hIconSm;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct SIZE
        {
            public int cx;
            public int cy;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int left;
            public int top;
            public int right;
            public int bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MSG
        {
            public IntPtr hwnd;
            public uint message;
            public IntPtr wParam;
            public IntPtr lParam;
            public uint time;
            public int ptX;
            public int ptY;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct BLENDFUNCTION
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct BITMAPINFOHEADER
        {
            public uint biSize;
            public int biWidth;
            public int biHeight;
            public ushort biPlanes;
            public ushort biBitCount;
            public uint biCompression;
            public uint biSizeImage;
            public int biXPelsPerMeter;
            public int biYPelsPerMeter;
            public uint biClrUsed;
            public uint biClrImportant;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct BITMAPINFO
        {
            public BITMAPINFOHEADER bmiHeader;
            public uint bmiColors;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MONITORINFO
        {
            public uint cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern ushort RegisterClassExW(ref WNDCLASSEX lpwcx);

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateWindowExW(uint dwExStyle, string lpClassName, string lpWindowName, uint dwStyle, int x, int y, int nWidth, int nHeight, IntPtr hWndParent, IntPtr hMenu, IntPtr hInstance, IntPtr lpParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr DefWindowProcW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool DestroyWindow(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetMessageW(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

        [DllImport("user32.dll")]
        private static extern bool TranslateMessage(ref MSG lpMsg);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr DispatchMessageW(ref MSG lpMsg);

        [DllImport("user32.dll")]
        private static extern void PostQuitMessage(int nExitCode);

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc, uint crKey, ref BLENDFUNCTION pblend, uint dwFlags);

        [DllImport("user32.dll")]
        private static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll", SetLastError = true, EntryPoint = "SetWindowLongPtrW")]
        private static extern IntPtr SetWindowLongPtrW(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
        private static extern IntPtr GetWindowLongPtrW(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern UIntPtr SetTimer(IntPtr hWnd, UIntPtr nIDEvent, uint uElapse, IntPtr lpTimerFunc);

        [DllImport("user32.dll")]
        private static extern bool KillTimer(IntPtr hWnd, UIntPtr uIDEvent);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr LoadCursorW(IntPtr hInstance, IntPtr lpCursorName);

        [DllImport("user32.dll")]
        private static extern uint GetDpiForSystem();

        [DllImport("user32.dll")]
        private static extern IntPtr MonitorFromPoint(POINT pt, uint dwFlags);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("user32.dll")]
        private static extern int GetSystemMetrics(int nIndex);

        [DllImport("gdi32.dll")]
        private static extern IntPtr CreateCompatibleDC(IntPtr hdc);

        [DllImport("gdi32.dll")]
        private static extern bool DeleteDC(IntPtr hdc);

        [DllImport("gdi32.dll")]
        private static extern IntPtr SelectObject(IntPtr hdc, IntPtr h);

        [DllImport("gdi32.dll")]
        private static extern bool DeleteObject(IntPtr hObject);

        [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateFontW(int cHeight, int cWidth, int cEscapement, int cOrientation, int cWeight, uint bItalic, uint bUnderline, uint bStrikeOut, uint iCharSet, uint iOutPrecision, uint iClipPrecision, uint iQuality, uint iPitchAndFamily, string pszFaceName);

        // DrawTextW lives in user32.dll (not gdi32.dll).
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int DrawTextW(IntPtr hdc, string lpchText, int cchText, ref RECT lprc, uint format);

        [DllImport("gdi32.dll", SetLastError = true)]
        private static extern IntPtr CreateDIBSection(IntPtr hdc, ref BITMAPINFO pbmi, uint usage, out IntPtr ppvBits, IntPtr hSection, uint offset);

        [DllImport("gdi32.dll")]
        private static extern int GetDeviceCaps(IntPtr hdc, int nIndex);

        [DllImport("gdi32.dll")]
        private static extern uint SetTextColor(IntPtr hdc, uint crColor);

        [DllImport("gdi32.dll")]
        private static extern int SetBkMode(IntPtr hdc, int mode);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr GetModuleHandleW(string lpModuleName);
    }
}
