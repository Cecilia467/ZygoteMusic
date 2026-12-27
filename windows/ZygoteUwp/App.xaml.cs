using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Windows.ApplicationModel;
using Windows.ApplicationModel.Activation;
using Windows.Storage;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Navigation;

namespace ZygoteUwp
{
    /// <summary>
    /// Application entry point. Owns the single window/frame that hosts <see cref="MainPage"/>,
    /// which in turn hosts the full-window WebView and the native bridge.
    /// Also collects deep-link activations (custom protocol lxmusic:// / xyplayer:// and file
    /// associations for .lxmc/.json/.js/audio) and hands them to the bridge (U-5).
    /// </summary>
    sealed partial class App : Application
    {
        /// <summary>Arguments supplied when the app was activated (e.g. from a toast).</summary>
        public static string LaunchArguments { get; private set; } = string.Empty;

        /// <summary>The live bridge host (set by MainPage) so lifecycle callbacks can reach it.</summary>
        internal static BridgeHost CurrentBridge { get; set; }

        private static readonly object LaunchGate = new object();
        private static readonly List<AppLaunchInfo> PendingLaunches = new List<AppLaunchInfo>();

        /// <summary>Raised for every activation collected after startup (the bridge forwards these as app.launch).</summary>
        internal static event Action<AppLaunchInfo> LaunchReceived;

        public App()
        {
            this.InitializeComponent();
            this.Suspending += OnSuspending;
            this.Resuming += OnResuming;
            this.UnhandledException += OnUnhandledException;
        }

        protected override void OnLaunched(LaunchActivatedEventArgs e)
        {
            CrashLog.WriteAlways("OnLaunched prelaunch=" + e.PrelaunchActivated + " args=" + (e.Arguments ?? ""));
            LaunchArguments = e.Arguments ?? string.Empty;
            if (e.PrelaunchActivated == false)
            {
                EnsureRootFrame();
                CrashLog.WriteAlways("OnLaunched frame ready");
            }
            if (!string.IsNullOrEmpty(e.Arguments))
            {
                EnqueueLaunch(new AppLaunchInfo
                {
                    Kind = "launch",
                    Argument = e.Arguments,
                    Uri = LooksLikeLaunchUri(e.Arguments) ? e.Arguments : "",
                    ReceivedAtMs = NowMs()
                });
            }
        }

        /// <summary>
        /// Handles protocol (lxmusic://, xyplayer://), file-association and toast activations, both
        /// on cold start (the frame is created here) and when the app is already running.
        /// </summary>
        protected override void OnActivated(IActivatedEventArgs e)
        {
            base.OnActivated(e);
            try
            {
                if (e == null)
                {
                    return;
                }
                CrashLog.WriteAlways("OnActivated kind=" + e.Kind);
                var collected = new List<AppLaunchInfo>();
                if (e.Kind == ActivationKind.Protocol)
                {
                    var protocol = e as ProtocolActivatedEventArgs;
                    if (protocol != null && protocol.Uri != null)
                    {
                        string uri = protocol.Uri.AbsoluteUri ?? "";
                        collected.Add(new AppLaunchInfo
                        {
                            Kind = "protocol",
                            Uri = uri,
                            Argument = uri,
                            Name = uri,
                            ReceivedAtMs = NowMs()
                        });
                        LaunchArguments = uri;
                    }
                }
                else if (e.Kind == ActivationKind.File)
                {
                    var fileArgs = e as FileActivatedEventArgs;
                    if (fileArgs != null)
                    {
                        CollectFileActivation(fileArgs, collected);
                    }
                }
                else if (e.Kind == ActivationKind.ToastNotification)
                {
                    var toast = e as ToastNotificationActivatedEventArgs;
                    if (toast != null && !string.IsNullOrEmpty(toast.Argument))
                    {
                        string arg = toast.Argument;
                        collected.Add(new AppLaunchInfo
                        {
                            Kind = "toast",
                            Argument = arg,
                            Uri = LooksLikeLaunchUri(arg) ? arg : "",
                            ReceivedAtMs = NowMs()
                        });
                        LaunchArguments = arg;
                    }
                }

                // A protocol/file activation can start the app without OnLaunched ever running.
                CrashLog.WriteAlways("OnActivated collected=" + collected.Count + "; creating root frame");
                EnsureRootFrame();
                CrashLog.WriteAlways("OnActivated root frame ready; enqueueing " + collected.Count);
                for (int i = 0; i < collected.Count; i++)
                {
                    EnqueueLaunch(collected[i]);
                }
                if (collected.Count > 0)
                {
                    BridgeHost.AppendLog("launch: OnActivated kind=" + e.Kind + " count=" + collected.Count);
                }
            }
            catch (Exception ex)
            {
                CrashLog.WriteAlways("OnActivated failed: " + ex);
                CrashLog.Write("OnActivated failed: " + ex);
            }
        }

        /// <summary>
        /// Dedicated file-activation entry point. The XAML framework routes file-open activations
        /// here (rather than to the generic OnActivated), on cold start and when already running.
        /// </summary>
        protected override void OnFileActivated(FileActivatedEventArgs e)
        {
            base.OnFileActivated(e);
            try
            {
                CrashLog.WriteAlways("OnFileActivated files=" + (e != null && e.Files != null ? e.Files.Count : -1));
                if (e == null)
                {
                    return;
                }
                var collected = new List<AppLaunchInfo>();
                CollectFileActivation(e, collected);
                CrashLog.WriteAlways("OnFileActivated collected=" + collected.Count + "; creating root frame");
                EnsureRootFrame();
                for (int i = 0; i < collected.Count; i++)
                {
                    EnqueueLaunch(collected[i]);
                }
                if (collected.Count > 0)
                {
                    BridgeHost.AppendLog("launch: OnFileActivated count=" + collected.Count + " first=" + collected[0].Name);
                }
            }
            catch (Exception ex)
            {
                CrashLog.WriteAlways("OnFileActivated failed: " + ex);
                CrashLog.Write("OnFileActivated failed: " + ex);
            }
        }

        /// <summary>Builds launch items for activated files, registering a FutureAccessList handle for each.</summary>
        private static void CollectFileActivation(FileActivatedEventArgs fileArgs, List<AppLaunchInfo> collected)
        {
            if (fileArgs == null || fileArgs.Files == null)
            {
                return;
            }
            for (int i = 0; i < fileArgs.Files.Count; i++)
            {
                IStorageItem item = fileArgs.Files[i];
                StorageFile file = item as StorageFile;
                if (file == null)
                {
                    continue;
                }
                string path = "";
                string name = file.Name ?? "";
                string ext = "";
                try
                {
                    path = file.Path ?? "";
                    ext = (file.FileType ?? "").TrimStart('.').ToLowerInvariant();
                }
                catch
                {
                }
                string uri = "";
                if (!string.IsNullOrEmpty(path))
                {
                    try
                    {
                        uri = new Uri(path).AbsoluteUri;
                    }
                    catch
                    {
                        uri = "file:///" + path.Replace('\\', '/');
                    }
                }
                string handle = BridgeHost.RegisterActivatedFile(file);
                collected.Add(new AppLaunchInfo
                {
                    Kind = "file",
                    Uri = uri,
                    FilePath = path,
                    Handle = handle,
                    Name = name,
                    Ext = ext,
                    ReceivedAtMs = NowMs()
                });
                if (!string.IsNullOrEmpty(path))
                {
                    LaunchArguments = path;
                }
            }
        }

        private static bool LooksLikeLaunchUri(string value)
        {
            if (string.IsNullOrEmpty(value))
            {
                return false;
            }
            return value.StartsWith("lxmusic://", StringComparison.OrdinalIgnoreCase)
                || value.StartsWith("xyplayer://", StringComparison.OrdinalIgnoreCase)
                || value.StartsWith("file://", StringComparison.OrdinalIgnoreCase);
        }

        private static void EnqueueLaunch(AppLaunchInfo info)
        {
            if (info == null)
            {
                return;
            }
            lock (LaunchGate)
            {
                PendingLaunches.Add(info);
            }
            Action<AppLaunchInfo> handler = LaunchReceived;
            if (handler != null)
            {
                try
                {
                    handler(info);
                }
                catch (Exception ex)
                {
                    CrashLog.Write("LaunchReceived handler failed: " + ex.Message);
                }
            }
        }

        /// <summary>All activations collected since startup (cold + warm). The bridge de-duplicates.</summary>
        internal static List<AppLaunchInfo> TakePendingLaunches()
        {
            lock (LaunchGate)
            {
                return new List<AppLaunchInfo>(PendingLaunches);
            }
        }

        private static long NowMs()
        {
            return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }

        /// <summary>
        /// Creates the root frame/window if this is a cold activation, navigates to MainPage once and
        /// activates the window. Safe to call repeatedly (OnLaunched / OnActivated).
        /// </summary>
        private static void EnsureRootFrame()
        {
            try
            {
                Frame rootFrame = Window.Current.Content as Frame;
                if (rootFrame == null)
                {
                    rootFrame = new Frame();
                    rootFrame.NavigationFailed += OnNavigationFailed;
                    Window.Current.Content = rootFrame;
                }
                if (rootFrame.Content == null)
                {
                    rootFrame.Navigate(typeof(MainPage), "");
                }
                try
                {
                    Window.Current.Activate();
                }
                catch (Exception ex)
                {
                    CrashLog.WriteAlways("EnsureRootFrame Activate failed: " + ex.Message);
                }
            }
            catch (Exception ex)
            {
                CrashLog.WriteAlways("EnsureRootFrame failed: " + ex);
                throw;
            }
        }

        private static void OnNavigationFailed(object sender, NavigationFailedEventArgs e)
        {
            CrashLog.WriteAlways("NavigationFailed: " + e.SourcePageType.FullName + " " + e.Exception);
        }

        private void OnUnhandledException(object sender, Windows.UI.Xaml.UnhandledExceptionEventArgs e)
        {
            CrashLog.WriteAlways("UnhandledException: " + e.Message + "\r\n" + e.Exception);
            // Keep the default crash behaviour; the log helps diagnose launch problems on devices.
        }

        private void OnSuspending(object sender, SuspendingEventArgs e)
        {
            var deferral = e.SuspendingOperation.GetDeferral();
            try
            {
                // The web bundle persists its own state through the bridge storage APIs. Background
                // playback keeps the app running through the ExtendedExecutionSession requested by
                // MediaSessionHost while audio is playing; here we only log and release idle sessions.
                BridgeHost.AppendLog("lifecycle: suspending");
                BridgeHost bridge = CurrentBridge;
                if (bridge != null)
                {
                    bridge.NotifyAppSuspending();
                }
            }
            catch
            {
            }
            finally
            {
                deferral.Complete();
            }
        }

        private void OnResuming(object sender, object e)
        {
            try
            {
                BridgeHost.AppendLog("lifecycle: resuming");
            }
            catch
            {
            }
        }
    }

    /// <summary>Best-effort diagnostics written to LocalFolder\zygote-crash.log and the debugger output.</summary>
    internal static class CrashLog
    {
        private static readonly object Gate = new object();

        private const string StartupLogFileName = "zygote-startup.log";
        private const long MaxStartupLogBytes = 128 * 1024;

        /// <summary>
        /// Minimal launch/activation diagnostics that are kept in Release too (LocalState\zygote-startup.log).
        /// Verbose RPC/page logs stay Debug-only in zygote.log; this file only records activation and fatal errors
        /// so "installed but does nothing" reports can be diagnosed on another PC or phone.
        /// </summary>
        public static void WriteEarly(string message)
        {
            WriteAlways(message);
        }

        public static void WriteAlways(string message)
        {
            try
            {
                System.Diagnostics.Debug.WriteLine("[ZygoteUwp] " + message);
                lock (Gate)
                {
                    StorageFolder folder = ApplicationData.Current.LocalFolder;
                    StorageFile file = folder.CreateFileAsync(StartupLogFileName, CreationCollisionOption.OpenIfExists).AsTask().GetAwaiter().GetResult();
                    try
                    {
                        if (file.GetBasicPropertiesAsync().AsTask().GetAwaiter().GetResult().Size > MaxStartupLogBytes)
                        {
                            file.DeleteAsync(StorageDeleteOption.PermanentDelete).AsTask().GetAwaiter().GetResult();
                            file = folder.CreateFileAsync(StartupLogFileName, CreationCollisionOption.ReplaceExisting).AsTask().GetAwaiter().GetResult();
                        }
                    }
                    catch
                    {
                    }
                    FileIO.AppendTextAsync(file, DateTimeOffset.Now.ToString("o") + " " + message + "\r\n").AsTask().GetAwaiter().GetResult();
                }
            }
            catch
            {
                // Never let diagnostics take the app down.
            }
        }

        public static void Write(string message)
        {
            if (!BridgeHost.DebugLoggingEnabled)
            {
                return;
            }
            WriteAlways(message);
        }
    }
}
