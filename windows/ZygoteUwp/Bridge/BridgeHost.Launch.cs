using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Windows.Storage;
using Windows.Storage.AccessCache;

namespace ZygoteUwp
{
    /// <summary>One activation that should be handled by the web app's deep-link layer.</summary>
    internal sealed class AppLaunchInfo
    {
        /// <summary>"protocol" | "file" | "toast" | "launch".</summary>
        public string Kind = "";
        /// <summary>Protocol URI verbatim (lxmusic://…, xyplayer://…) or file:/// URI for file activations.</summary>
        public string Uri = "";
        /// <summary>Raw Windows path for file activations (may be empty for virtual files).</summary>
        public string FilePath = "";
        /// <summary>FutureAccessList handle ("pick:&lt;hex&gt;") usable with every files.* bridge method.</summary>
        public string Handle = "";
        public string Name = "";
        public string Ext = "";
        public string Argument = "";
        public long ReceivedAtMs;

        public string Key
        {
            get
            {
                return (Kind ?? "") + "|" + (Uri ?? "") + "|" + (FilePath ?? "") + "|" + (Argument ?? "") + "|" + ReceivedAtMs.ToString(System.Globalization.CultureInfo.InvariantCulture);
            }
        }

        public JObject ToJson()
        {
            return new JObject
            {
                ["kind"] = Kind ?? "",
                ["uri"] = Uri ?? "",
                ["filePath"] = FilePath ?? "",
                ["handle"] = Handle ?? "",
                ["name"] = Name ?? "",
                ["ext"] = Ext ?? "",
                ["argument"] = Argument ?? "",
                ["receivedAt"] = ReceivedAtMs
            };
        }
    }

    /// <summary>
    /// U-5 deep-link / file-association bridge surface (native half):
    ///   app.getLaunchInfo -> {launches:[{kind, uri, filePath, handle, name, ext, argument, receivedAt}]}
    ///   app.launch event  -> one launch item (warm activation while the app is already running)
    /// App.xaml.cs collects activations (OnActivated / OnLaunched) into a static queue and raises
    /// App.LaunchReceived; this partial drains the queue into its own list and forwards live items.
    /// The web app can also use window.__ZYGOTE_UWP_LAUNCH__ (installed by shims/native/utils-module.ts),
    /// a Linking-like global built on the same two primitives.
    /// </summary>
    internal sealed partial class BridgeHost
    {
        private readonly object _launchGate = new object();
        private readonly List<AppLaunchInfo> _launches = new List<AppLaunchInfo>();

        private void RegisterLaunchHandlers()
        {
            Reg("app.getLaunchInfo", HandleGetLaunchInfo);
            App.LaunchReceived += OnAppLaunchReceived;
            // Cold-start activations (protocol / file / toast) happened before the bridge existed.
            List<AppLaunchInfo> pending = App.TakePendingLaunches();
            for (int i = 0; i < pending.Count; i++)
            {
                AddLaunch(pending[i], false);
            }
        }

        private void OnAppLaunchReceived(AppLaunchInfo info)
        {
            AddLaunch(info, true);
        }

        private bool AddLaunch(AppLaunchInfo info, bool emit)
        {
            if (info == null)
            {
                return false;
            }
            bool added = false;
            string key = info.Key;
            lock (_launchGate)
            {
                bool exists = false;
                for (int i = 0; i < _launches.Count; i++)
                {
                    if (_launches[i].Key == key)
                    {
                        exists = true;
                        break;
                    }
                }
                if (!exists)
                {
                    _launches.Add(info);
                    added = true;
                }
            }
            if (emit)
            {
                AppendLog("launch: forwarding live activation kind=" + info.Kind + " uri=" + info.Uri + " file=" + info.FilePath);
                _ = EmitEventAsync("app.launch", info.ToJson());
            }
            else if (added)
            {
                AppendLog("launch: queued cold-start activation kind=" + info.Kind + " uri=" + info.Uri + " file=" + info.FilePath);
            }
            return added;
        }

        private JToken HandleGetLaunchInfo(JObject p)
        {
            var launches = new JArray();
            lock (_launchGate)
            {
                for (int i = 0; i < _launches.Count; i++)
                {
                    launches.Add(_launches[i].ToJson());
                }
            }
            return new JObject { ["launches"] = launches };
        }

        /// <summary>
        /// Grants the app persistent access to a file supplied by a file-association activation and
        /// returns the bridge "pick:&lt;hex&gt;" handle for it. Used by App.OnActivated.
        /// </summary>
        internal static string RegisterActivatedFile(StorageFile file)
        {
            if (file == null)
            {
                return "";
            }
            try
            {
                string token = StorageApplicationPermissions.FutureAccessList.Add(file);
                if (string.IsNullOrEmpty(token))
                {
                    return "";
                }
                return "pick:" + HexEncode(token);
            }
            catch (Exception ex)
            {
                CrashLog.Write("launch: FutureAccessList.Add failed for " + (file != null ? file.Name : "?") + ": " + ex.Message);
                return "";
            }
        }
    }
}
