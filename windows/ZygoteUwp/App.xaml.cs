using System;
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
    /// </summary>
    sealed partial class App : Application
    {
        /// <summary>Arguments supplied when the app was activated (e.g. from a toast).</summary>
        public static string LaunchArguments { get; private set; } = string.Empty;

        public App()
        {
            this.InitializeComponent();
            this.Suspending += OnSuspending;
            this.UnhandledException += OnUnhandledException;
        }

        protected override void OnLaunched(LaunchActivatedEventArgs e)
        {
            LaunchArguments = e.Arguments ?? string.Empty;

            Frame rootFrame = Window.Current.Content as Frame;

            if (rootFrame == null)
            {
                rootFrame = new Frame();
                rootFrame.NavigationFailed += OnNavigationFailed;
                Window.Current.Content = rootFrame;
            }

            if (e.PrelaunchActivated == false)
            {
                if (rootFrame.Content == null)
                {
                    rootFrame.Navigate(typeof(MainPage), e.Arguments);
                }
                Window.Current.Activate();
            }
        }

        private void OnNavigationFailed(object sender, NavigationFailedEventArgs e)
        {
            CrashLog.Write("NavigationFailed: " + e.SourcePageType.FullName + " " + e.Exception);
        }

        private void OnUnhandledException(object sender, Windows.UI.Xaml.UnhandledExceptionEventArgs e)
        {
            CrashLog.Write("UnhandledException: " + e.Message + "\r\n" + e.Exception);
            // Keep the default crash behaviour; the log helps diagnose launch problems on devices.
        }

        private void OnSuspending(object sender, SuspendingEventArgs e)
        {
            var deferral = e.SuspendingOperation.GetDeferral();
            try
            {
                // The web bundle persists its own state through the bridge storage APIs.
            }
            finally
            {
                deferral.Complete();
            }
        }
    }

    /// <summary>Best-effort diagnostics written to LocalFolder\zygote-crash.log and the debugger output.</summary>
    internal static class CrashLog
    {
        private static readonly object Gate = new object();

        public static void Write(string message)
        {
            if (!BridgeHost.DebugLoggingEnabled)
            {
                return;
            }
            try
            {
                System.Diagnostics.Debug.WriteLine("[ZygoteUwp] " + message);
                lock (Gate)
                {
                    var folder = ApplicationData.Current.LocalFolder;
                    var file = folder.CreateFileAsync("zygote-crash.log", CreationCollisionOption.OpenIfExists).AsTask().GetAwaiter().GetResult();
                    FileIO.AppendTextAsync(file, DateTimeOffset.Now.ToString("o") + " " + message + "\r\n").AsTask().GetAwaiter().GetResult();
                }
            }
            catch
            {
                // Never let diagnostics take the app down.
            }
        }
    }
}
