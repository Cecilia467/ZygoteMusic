using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Windows.Storage;
using Windows.Storage.AccessCache;
using Windows.Storage.FileProperties;
using Windows.Storage.Pickers;
using Windows.Storage.Streams;

namespace ZygoteUwp
{
    /// <summary>
    /// File-system bridge (files.*). Paths:
    ///   local:/...    -> ApplicationData.Current.LocalFolder
    ///   temp:/...     -> ApplicationData.Current.TemporaryFolder
    ///   cache:/...    -> ApplicationData.Current.LocalCacheFolder
    ///   pick:&lt;hex&gt;:/... -> folder or file picked by the user (FutureAccessList token, hex encoded)
    ///   relative      -> under local:
    /// Aliases: documents: -> local:, appdata:/documents -> local:, appdata:/cache -> cache:,
    ///          appdata:/local -> local:, appdata:/temp -> temp:, appdata:/cache -> cache:.
    /// Absolute Windows paths are accepted on a best-effort basis only (UWP file-system isolation applies).
    /// </summary>
    internal sealed partial class BridgeHost
    {
        private const int MaxReadChunk = 8 * 1024 * 1024;
        private const long MaxWholeFileRead = 64L * 1024 * 1024;
        private const int MaxWriteChunk = 24 * 1024 * 1024;

        private readonly SemaphoreSlim _fileWriteGate = new SemaphoreSlim(1, 1);

        private void RegisterFileHandlers()
        {
            RegAsync("files.pickFile", HandleFilesPickFileAsync);
            RegAsync("files.pickFolder", HandleFilesPickFolderAsync);
            RegAsync("files.saveFile", HandleFilesSaveFileAsync);
            RegAsync("files.read", HandleFilesReadAsync);
            RegAsync("files.write", HandleFilesWriteAsync);
            RegAsync("files.stat", HandleFilesStatAsync);
            RegAsync("files.list", HandleFilesListAsync);
            RegAsync("files.delete", HandleFilesDeleteAsync);
            RegAsync("files.mkdir", HandleFilesMkdirAsync);
            RegAsync("files.exists", HandleFilesExistsAsync);
            RegAsync("files.move", p => HandleFilesTransferAsync(p, true));
            RegAsync("files.copy", p => HandleFilesTransferAsync(p, false));
            RegAsync("files.download", HandleFilesDownloadAsync);
            RegAsync("files.cancelDownload", HandleFilesCancelDownloadAsync);
        }

        // ------------------------------------------------------------------------------------------------
        // Path parsing / resolution
        // ------------------------------------------------------------------------------------------------

        private sealed class ResolvedPath
        {
            public string Kind;      // local | temp | cache | pick | abs
            public string Token;     // FutureAccessList token for pick
            public string PickHex;   // lowercase hex of Token
            public string[] Segments;
            public string VirtualPath;
            public bool IsRoot;

            public string LeafName
            {
                get { return Segments.Length > 0 ? Segments[Segments.Length - 1] : ""; }
            }

            public ResolvedPath Parent()
            {
                if (Kind == "abs")
                {
                    string full = Segments[0];
                    int idx = full.LastIndexOf('\\');
                    string dir = idx > 0 ? full.Substring(0, idx) : full;
                    return new ResolvedPath { Kind = "abs", Segments = new[] { dir }, VirtualPath = dir, IsRoot = false };
                }
                if (Segments.Length == 0)
                {
                    return null;
                }
                string[] parentSegments = Segments.Take(Segments.Length - 1).ToArray();
                return new ResolvedPath
                {
                    Kind = Kind,
                    Token = Token,
                    PickHex = PickHex,
                    Segments = parentSegments,
                    VirtualPath = Kind == "pick"
                        ? "pick:" + PickHex + ":/" + string.Join("/", parentSegments)
                        : Kind + ":/" + string.Join("/", parentSegments),
                    IsRoot = parentSegments.Length == 0
                };
            }
        }

        private sealed class StorageItemRef
        {
            public StorageFile File;
            public StorageFolder Folder;
            public string VirtualPath;

            public bool IsFolder
            {
                get { return Folder != null; }
            }
        }

        private static bool HasScheme(string value, string scheme)
        {
            return value.StartsWith(scheme, StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsAbsoluteWindowsPath(string value)
        {
            if (value.Length >= 3 && char.IsLetter(value[0]) && value[1] == ':' && value[2] == '/')
            {
                return true;
            }
            return value.StartsWith("//", StringComparison.Ordinal);
        }

        private static string[] NormalizeSegments(string relative)
        {
            var result = new List<string>();
            foreach (string part in (relative ?? "").Split('/'))
            {
                if (part.Length == 0 || part == ".")
                {
                    continue;
                }
                if (part == "..")
                {
                    if (result.Count == 0)
                    {
                        throw new BridgeException("EINVAL", "Path escapes its root (..).");
                    }
                    result.RemoveAt(result.Count - 1);
                    continue;
                }
                if (part.IndexOf('\0') >= 0)
                {
                    throw new BridgeException("EINVAL", "Invalid path.");
                }
                result.Add(part);
            }
            return result.ToArray();
        }

        private static string HexEncode(string text)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(text ?? "");
            var sb = new StringBuilder(bytes.Length * 2);
            foreach (byte b in bytes)
            {
                sb.Append(b.ToString("x2", CultureInfo.InvariantCulture));
            }
            return sb.ToString();
        }

        private static string HexDecode(string hex)
        {
            if (string.IsNullOrEmpty(hex) || hex.Length % 2 != 0)
            {
                throw new BridgeException("EINVAL", "Invalid pick token.");
            }
            byte[] bytes = new byte[hex.Length / 2];
            for (int i = 0; i < bytes.Length; i++)
            {
                byte b;
                if (!byte.TryParse(hex.Substring(i * 2, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out b))
                {
                    throw new BridgeException("EINVAL", "Invalid pick token.");
                }
                bytes[i] = b;
            }
            return Encoding.UTF8.GetString(bytes);
        }

        private static ResolvedPath ParsePath(string raw, string folderId = null)
        {
            if (raw == null)
            {
                throw new BridgeException("EINVAL", "A path is required.");
            }
            string value = raw.Trim();
            if (folderId != null && !string.IsNullOrEmpty(folderId) && !IsAbsoluteWindowsPath(value.Replace('\\', '/'))
                && !HasScheme(value, "local:") && !HasScheme(value, "temp:") && !HasScheme(value, "cache:")
                && !HasScheme(value, "pick:") && !HasScheme(value, "appdata:") && !HasScheme(value, "documents:")
                && !HasScheme(value, "file:"))
            {
                value = folderId.TrimEnd('/') + "/" + value.TrimStart('/');
            }
            value = value.Replace('\\', '/');
            if (HasScheme(value, "file:///"))
            {
                value = value.Substring(8);
            }

            if (HasScheme(value, "pick:"))
            {
                string after = value.Substring(5);
                int sep = after.IndexOf('/');
                string hex = (sep >= 0 ? after.Substring(0, sep) : after).Trim();
                string rel = sep >= 0 ? after.Substring(sep + 1) : "";
                string token = HexDecode(hex);
                string[] pickSegments = NormalizeSegments(rel);
                string lowerHex = hex.ToLowerInvariant();
                return new ResolvedPath
                {
                    Kind = "pick",
                    Token = token,
                    PickHex = lowerHex,
                    Segments = pickSegments,
                    VirtualPath = "pick:" + lowerHex + ":/" + string.Join("/", pickSegments),
                    IsRoot = pickSegments.Length == 0
                };
            }

            if (IsAbsoluteWindowsPath(value))
            {
                string abs = value.Replace('/', '\\');
                return new ResolvedPath { Kind = "abs", Segments = new[] { abs }, VirtualPath = abs, IsRoot = false };
            }

            string kind;
            string rest;
            if (HasScheme(value, "local:"))
            {
                kind = "local";
                rest = value.Substring(6);
            }
            else if (HasScheme(value, "documents:"))
            {
                kind = "local";
                rest = value.Substring(10);
            }
            else if (HasScheme(value, "temp:"))
            {
                kind = "temp";
                rest = value.Substring(5);
            }
            else if (HasScheme(value, "music:"))
            {
                // User-visible Music library (musicLibrary capability): default download destination.
                kind = "music";
                rest = value.Substring(6);
            }
            else if (HasScheme(value, "cache:"))
            {
                kind = "cache";
                rest = value.Substring(6);
            }
            else if (HasScheme(value, "appdata:"))
            {
                string r = value.Substring(8).TrimStart('/');
                if (HasScheme(r, "documents"))
                {
                    kind = "local";
                    rest = r.Substring(9);
                }
                else if (HasScheme(r, "local"))
                {
                    kind = "local";
                    rest = r.Substring(5);
                }
                else if (HasScheme(r, "cache"))
                {
                    kind = "cache";
                    rest = r.Substring(5);
                }
                else if (HasScheme(r, "temp"))
                {
                    kind = "temp";
                    rest = r.Substring(4);
                }
                else
                {
                    throw new BridgeException("EINVAL", "Unsupported appdata: path: " + raw);
                }
            }
            else
            {
                kind = "local";
                rest = value;
            }

            string[] segments = NormalizeSegments(rest);
            return new ResolvedPath
            {
                Kind = kind,
                Segments = segments,
                VirtualPath = kind + ":/" + string.Join("/", segments),
                IsRoot = segments.Length == 0
            };
        }

        private static StorageFolder GetRootFolderAsync(ResolvedPath rp)
        {
            switch (rp.Kind)
            {
                case "local":
                    return ApplicationData.Current.LocalFolder;
                case "temp":
                    return ApplicationData.Current.TemporaryFolder;
                case "cache":
                    return ApplicationData.Current.LocalCacheFolder;
                case "music":
                    return KnownFolders.MusicLibrary;
                default:
                    throw new BridgeException("EINVAL", "Unsupported path root.");
            }
        }

        private static async Task<StorageFolder> GetFolderAsync(ResolvedPath rp, bool create)
        {
            if (rp.Kind == "abs")
            {
                try
                {
                    return await StorageFolder.GetFolderFromPathAsync(rp.Segments[0]);
                }
                catch (Exception ex)
                {
                    if (create)
                    {
                        throw new BridgeException("EACCES", "Cannot access or create folder '" + rp.Segments[0] + "': " + ex.Message);
                    }
                    return null;
                }
            }

            StorageFolder folder;
            if (rp.Kind == "pick")
            {
                try
                {
                    folder = await StorageApplicationPermissions.FutureAccessList.GetFolderAsync(rp.Token);
                }
                catch (Exception ex)
                {
                    if (create)
                    {
                        throw new BridgeException("ENOENT", "The picked folder is no longer accessible: " + ex.Message);
                    }
                    return null;
                }
            }
            else
            {
                folder = GetRootFolderAsync(rp);
            }

            foreach (string segment in rp.Segments)
            {
                try
                {
                    folder = create
                        ? await folder.CreateFolderAsync(segment, CreationCollisionOption.OpenIfExists)
                        : await folder.GetFolderAsync(segment);
                }
                catch (Exception ex)
                {
                    if (create)
                    {
                        throw new BridgeException("EIO", "Cannot create folder '" + segment + "' under " + rp.VirtualPath + ": " + ex.Message);
                    }
                    return null;
                }
            }
            return folder;
        }

        private static async Task<StorageFile> CreateFileAtAbsolutePathAsync(string absolutePath)
        {
            string full = absolutePath.Replace('/', '\\');
            int idx = full.LastIndexOf('\\');
            if (idx <= 0)
            {
                throw new BridgeException("EINVAL", "Invalid absolute path: " + absolutePath);
            }
            string dir = full.Substring(0, idx);
            string name = full.Substring(idx + 1);
            try
            {
                StorageFolder folder = await StorageFolder.GetFolderFromPathAsync(dir);
                return await folder.CreateFileAsync(name, CreationCollisionOption.OpenIfExists);
            }
            catch (Exception ex)
            {
                throw new BridgeException("EACCES", "Cannot write to '" + absolutePath + "': " + ex.Message);
            }
        }

        private static async Task<StorageFile> GetFileAsync(ResolvedPath rp, bool create, bool replace = false)
        {
            if (rp.Kind == "abs")
            {
                try
                {
                    return await StorageFile.GetFileFromPathAsync(rp.Segments[0]);
                }
                catch (Exception ex)
                {
                    if (create)
                    {
                        return await CreateFileAtAbsolutePathAsync(rp.Segments[0]);
                    }
                    throw new BridgeException("ENOENT", "File not found: " + rp.VirtualPath + " (" + ex.Message + ")");
                }
            }

            if (rp.Kind == "pick" && rp.Segments.Length == 0)
            {
                try
                {
                    return await StorageApplicationPermissions.FutureAccessList.GetFileAsync(rp.Token);
                }
                catch (Exception)
                {
                    throw new BridgeException("ENOENT", "The picked file is no longer accessible or is a folder.");
                }
            }

            if (rp.IsRoot)
            {
                throw new BridgeException("EISDIR", "Path refers to a folder: " + rp.VirtualPath);
            }

            string name = rp.LeafName;
            ResolvedPath parentPath = rp.Parent();
            StorageFolder parent = await GetFolderAsync(parentPath, create);
            if (parent == null)
            {
                if (create)
                {
                    throw new BridgeException("EACCES", "Cannot create file under " + rp.VirtualPath);
                }
                throw new BridgeException("ENOENT", "File not found: " + rp.VirtualPath);
            }

            if (create)
            {
                try
                {
                    return await parent.CreateFileAsync(name, replace ? CreationCollisionOption.ReplaceExisting : CreationCollisionOption.OpenIfExists);
                }
                catch (Exception ex)
                {
                    throw new BridgeException("EIO", "Cannot create file '" + rp.VirtualPath + "': " + ex.Message);
                }
            }

            try
            {
                return await parent.GetFileAsync(name);
            }
            catch (Exception)
            {
                throw new BridgeException("ENOENT", "File not found: " + rp.VirtualPath);
            }
        }

        private static async Task<StorageItemRef> ResolveItemAsync(ResolvedPath rp)
        {
            if (rp.Kind == "abs")
            {
                try
                {
                    StorageFile file = await StorageFile.GetFileFromPathAsync(rp.Segments[0]);
                    return new StorageItemRef { File = file, VirtualPath = rp.VirtualPath };
                }
                catch
                {
                }
                try
                {
                    StorageFolder folder = await StorageFolder.GetFolderFromPathAsync(rp.Segments[0]);
                    return new StorageItemRef { Folder = folder, VirtualPath = rp.VirtualPath };
                }
                catch
                {
                }
                return null;
            }

            if (rp.Kind == "pick" && rp.Segments.Length == 0)
            {
                try
                {
                    StorageFile file = await StorageApplicationPermissions.FutureAccessList.GetFileAsync(rp.Token);
                    return new StorageItemRef { File = file, VirtualPath = "pick:" + rp.PickHex };
                }
                catch
                {
                }
                try
                {
                    StorageFolder folder = await StorageApplicationPermissions.FutureAccessList.GetFolderAsync(rp.Token);
                    return new StorageItemRef { Folder = folder, VirtualPath = "pick:" + rp.PickHex + ":/" };
                }
                catch
                {
                }
                return null;
            }

            if (!rp.IsRoot)
            {
                try
                {
                    StorageFile file = await GetFileAsync(rp, false, false);
                    return new StorageItemRef { File = file, VirtualPath = rp.VirtualPath };
                }
                catch (BridgeException)
                {
                }
            }

            StorageFolder dir = await GetFolderAsync(rp, false);
            if (dir != null)
            {
                return new StorageItemRef { Folder = dir, VirtualPath = rp.VirtualPath };
            }
            return null;
        }

        private static ResolvedPath TargetPath(JObject p)
        {
            string id = GetString(p, "id", null);
            string path = GetString(p, "path", null);
            string folderId = GetString(p, "folderId", null);
            if (!string.IsNullOrEmpty(id))
            {
                return ParsePath(id);
            }
            if (path == null)
            {
                throw new BridgeException("EINVAL", "Either 'path' or 'id' is required.");
            }
            return ParsePath(path, folderId);
        }

        private static async Task<StorageItemRef> RequireItemAsync(JObject p)
        {
            ResolvedPath rp = TargetPath(p);
            StorageItemRef item = await ResolveItemAsync(rp);
            if (item == null)
            {
                throw new BridgeException("ENOENT", "Path not found: " + rp.VirtualPath);
            }
            return item;
        }

        private static async Task<StorageItemRef> RequireFileAsync(JObject p)
        {
            ResolvedPath rp = TargetPath(p);
            StorageItemRef item = await ResolveItemAsync(rp);
            if (item == null)
            {
                throw new BridgeException("ENOENT", "File not found: " + rp.VirtualPath);
            }
            if (item.IsFolder)
            {
                throw new BridgeException("EISDIR", "Path is a folder: " + rp.VirtualPath);
            }
            return item;
        }

        private static long ToMs(DateTimeOffset value)
        {
            return value.ToUnixTimeMilliseconds();
        }

        private static readonly Dictionary<string, string> MimeMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".mp3", "audio/mpeg" }, { ".flac", "audio/flac" }, { ".m4a", "audio/mp4" }, { ".m4b", "audio/mp4" },
            { ".aac", "audio/aac" }, { ".ogg", "audio/ogg" }, { ".oga", "audio/ogg" }, { ".opus", "audio/ogg" },
            { ".wav", "audio/wav" }, { ".wma", "audio/x-ms-wma" }, { ".ape", "audio/x-ape" }, { ".aiff", "audio/aiff" },
            { ".lrc", "text/plain" }, { ".txt", "text/plain" }, { ".json", "application/json" }, { ".js", "text/javascript" },
            { ".css", "text/css" }, { ".html", "text/html" }, { ".htm", "text/html" }, { ".xml", "application/xml" },
            { ".jpg", "image/jpeg" }, { ".jpeg", "image/jpeg" }, { ".png", "image/png" }, { ".webp", "image/webp" },
            { ".gif", "image/gif" }, { ".bmp", "image/bmp" }, { ".svg", "image/svg+xml" }, { ".ico", "image/x-icon" },
            { ".mp4", "video/mp4" }, { ".mkv", "video/x-matroska" }, { ".webm", "video/webm" }, { ".zip", "application/zip" },
            { ".ttf", "font/ttf" }, { ".otf", "font/otf" }, { ".woff", "font/woff" }, { ".woff2", "font/woff2" }
        };

        private static string MimeFor(string name, string contentType)
        {
            if (!string.IsNullOrEmpty(contentType) && !contentType.Equals("application/octet-stream", StringComparison.OrdinalIgnoreCase))
            {
                return contentType;
            }
            string ext = "";
            int dot = (name ?? "").LastIndexOf('.');
            if (dot >= 0)
            {
                ext = name.Substring(dot);
            }
            string mime;
            return MimeMap.TryGetValue(ext, out mime) ? mime : (string.IsNullOrEmpty(contentType) ? "application/octet-stream" : contentType);
        }

        private static async Task<JObject> DescribeFileAsync(StorageFile file, string virtualPath)
        {
            BasicProperties props = await file.GetBasicPropertiesAsync();
            return new JObject
            {
                ["name"] = file.Name,
                ["path"] = virtualPath,
                ["size"] = (long)props.Size,
                ["isFolder"] = false,
                ["lastModified"] = ToMs(props.DateModified),
                ["mime"] = MimeFor(file.Name, file.ContentType)
            };
        }

        // ------------------------------------------------------------------------------------------------
        // Pickers
        // ------------------------------------------------------------------------------------------------

        private static PickerLocationId MapStartLocation(string startIn)
        {
            switch ((startIn ?? "").ToLowerInvariant())
            {
                case "music":
                    return PickerLocationId.MusicLibrary;
                case "pictures":
                case "image":
                case "images":
                    return PickerLocationId.PicturesLibrary;
                case "documents":
                case "document":
                    return PickerLocationId.DocumentsLibrary;
                case "downloads":
                    return PickerLocationId.Downloads;
                case "videos":
                    return PickerLocationId.VideosLibrary;
                default:
                    return PickerLocationId.Unspecified;
            }
        }

        private static List<string> NormalizeTypes(JToken types, params string[] defaults)
        {
            var result = new List<string>();
            JArray array = types as JArray;
            if (array != null)
            {
                foreach (JToken token in array)
                {
                    string ext = (token == null || token.Type == JTokenType.Null) ? "" : token.ToString().Trim().ToLowerInvariant();
                    if (ext.Length == 0)
                    {
                        continue;
                    }
                    if (ext == "*" || ext == ".*" || ext == "*/*")
                    {
                        return new List<string> { "*" };
                    }
                    if (!ext.StartsWith(".", StringComparison.Ordinal))
                    {
                        ext = "." + ext;
                    }
                    if (!result.Contains(ext))
                    {
                        result.Add(ext);
                    }
                }
            }
            if (result.Count == 0)
            {
                result.AddRange(defaults);
            }
            return result;
        }

        private async Task<JToken> HandleFilesPickFileAsync(JObject p)
        {
            bool multiple = GetBool(p, "multiple", false);
            List<string> types = NormalizeTypes(p["types"], "*");
            string startIn = GetString(p, "startIn", "any");
            string toPath = GetString(p, "toPath", null);

            var picker = new FileOpenPicker();
            picker.ViewMode = PickerViewMode.List;
            // PickerLocationId.Unspecified ("any") is rejected by
            // FileOpenPicker.SuggestedStartLocation (ArgumentException "参数错误" on
            // Windows 10 1703+/desktop), which made every
            // local source import fail before the dialog even opened. Only assign concrete
            // locations; leave the picker's default when the caller says "any".
            PickerLocationId location = MapStartLocation(startIn);
            if (location != PickerLocationId.Unspecified)
            {
                picker.SuggestedStartLocation = location;
            }
            foreach (string ext in types)
            {
                picker.FileTypeFilter.Add(ext);
            }

            IReadOnlyList<StorageFile> picked;
            try
            {
                if (multiple)
                {
                    picked = await picker.PickMultipleFilesAsync();
                }
                else
                {
                    StorageFile single = await picker.PickSingleFileAsync();
                    picked = single == null ? new List<StorageFile>() : new List<StorageFile> { single };
                }
            }
            catch (Exception ex)
            {
                throw new BridgeException("EPICKER", "Unable to open the file picker: " + ex.Message);
            }

            if (picked == null || picked.Count == 0)
            {
                return new JObject { ["files"] = new JArray(), ["cancelled"] = true };
            }

            StorageFolder destFolder = null;
            string destPrefix = null;
            if (!string.IsNullOrEmpty(toPath))
            {
                ResolvedPath destRp = ParsePath(toPath);
                destFolder = await GetFolderAsync(destRp, true);
                destPrefix = destRp.VirtualPath.TrimEnd('/');
            }

            var files = new JArray();
            foreach (StorageFile file in picked)
            {
                BasicProperties props = await file.GetBasicPropertiesAsync();
                if (destFolder != null)
                {
                    // The app only consumes the copied destination (`data`); don't
                    // leak a FutureAccessList token (cap 1000) for every imported
                    // script/backup file.
                    string destPath;
                    try
                    {
                        StorageFile copy = await file.CopyAsync(destFolder, file.Name, NameCollisionOption.ReplaceExisting);
                        destPath = destPrefix + "/" + copy.Name;
                    }
                    catch (Exception ex)
                    {
                        throw new BridgeException("EIO", "Unable to copy the picked file '" + file.Name + "' to " + toPath + ": " + ex.Message);
                    }
                    files.Add(new JObject
                    {
                        ["id"] = destPath,
                        ["name"] = file.Name,
                        ["path"] = destPath,
                        ["data"] = destPath,
                        ["size"] = (long)props.Size,
                        ["lastModified"] = ToMs(props.DateModified),
                        ["mime"] = MimeFor(file.Name, file.ContentType)
                    });
                    continue;
                }
                string token = StorageApplicationPermissions.FutureAccessList.Add(file);
                string hex = HexEncode(token);
                var entry = new JObject
                {
                    ["id"] = "pick:" + hex,
                    ["name"] = file.Name,
                    ["path"] = string.IsNullOrEmpty(file.Path) ? ("pick:" + hex) : file.Path,
                    ["size"] = (long)props.Size,
                    ["lastModified"] = ToMs(props.DateModified),
                    ["mime"] = MimeFor(file.Name, file.ContentType)
                };
                files.Add(entry);
            }

            return new JObject { ["files"] = files, ["cancelled"] = false };
        }

        private async Task<JToken> HandleFilesPickFolderAsync(JObject p)
        {
            var picker = new FolderPicker();
            PickerLocationId location = MapStartLocation(GetString(p, "startIn", "any"));
            if (location != PickerLocationId.Unspecified)
            {
                picker.SuggestedStartLocation = location;
            }
            picker.FileTypeFilter.Add("*");

            StorageFolder folder;
            try
            {
                folder = await picker.PickSingleFolderAsync();
            }
            catch (Exception ex)
            {
                throw new BridgeException("EPICKER", "Unable to open the folder picker: " + ex.Message);
            }
            if (folder == null)
            {
                return new JObject { ["folder"] = JValue.CreateNull(), ["cancelled"] = true };
            }

            string token = StorageApplicationPermissions.FutureAccessList.Add(folder);
            string hex = HexEncode(token).ToLowerInvariant();
            string path = "pick:" + hex + ":/";
            return new JObject
            {
                ["folder"] = new JObject
                {
                    ["id"] = path,
                    ["name"] = folder.Name,
                    ["path"] = path,
                    ["displayPath"] = folder.Path ?? ""
                },
                ["cancelled"] = false
            };
        }

        private static byte[] EncodeWriteData(string data, string encoding)
        {
            string enc = (encoding ?? "utf8").ToLowerInvariant();
            if (enc == "base64")
            {
                try
                {
                    return Convert.FromBase64String(data ?? "");
                }
                catch (Exception)
                {
                    throw new BridgeException("EINVAL", "Invalid base64 data.");
                }
            }
            if (enc == "utf8" || enc == "text")
            {
                return new UTF8Encoding(false).GetBytes(data ?? "");
            }
            throw new BridgeException("EINVAL", "Unsupported encoding: " + encoding);
        }

        private static async Task<long> WriteBytesAsync(StorageFile file, byte[] bytes, bool replace)
        {
            if (replace)
            {
                await FileIO.WriteBytesAsync(file, bytes);
                return bytes.Length;
            }
            using (IRandomAccessStream stream = await file.OpenAsync(FileAccessMode.ReadWrite))
            {
                stream.Size = 0;
                if (bytes.Length > 0)
                {
                    using (IOutputStream output = stream.GetOutputStreamAt(0))
                    {
                        var writer = new DataWriter(output);
                        writer.WriteBytes(bytes);
                        await writer.StoreAsync();
                        await writer.FlushAsync();
                        writer.DetachStream();
                    }
                }
                return (long)stream.Size;
            }
        }

        private async Task<JToken> HandleFilesSaveFileAsync(JObject p)
        {
            string suggestedName = GetString(p, "suggestedName", "zygote.txt");
            if (string.IsNullOrWhiteSpace(suggestedName))
            {
                suggestedName = "zygote.txt";
            }
            suggestedName = suggestedName.Replace('/', '_').Replace('\\', '_');
            List<string> types = NormalizeTypes(p["types"], ".txt");
            string data = GetString(p, "data", null);
            string encoding = GetString(p, "encoding", "utf8");
            string folderId = GetString(p, "folderId", null);
            byte[] bytes = data == null ? null : EncodeWriteData(data, encoding);

            StorageFile file;
            try
            {
                if (!string.IsNullOrEmpty(folderId))
                {
                    // Save directly into a folder the user already picked.
                    ResolvedPath folderRp = ParsePath(folderId);
                    StorageFolder folder = await GetFolderAsync(folderRp, true);
                    file = await folder.CreateFileAsync(suggestedName, CreationCollisionOption.ReplaceExisting);
                }
                else
                {
                    var picker = new FileSavePicker();
                    picker.SuggestedStartLocation = PickerLocationId.DocumentsLibrary;
                    picker.SuggestedFileName = suggestedName;
                    string defaultExt = types[0] == "*" ? ".txt" : types[0];
                    picker.DefaultFileExtension = defaultExt;
                    var choices = new Dictionary<string, IList<string>>();
                    foreach (string ext in types)
                    {
                        if (ext == "*")
                        {
                            continue;
                        }
                        string label = ext.TrimStart('.').ToUpperInvariant() + " file (*" + ext + ")";
                        if (!choices.ContainsKey(label))
                        {
                            choices[label] = new List<string> { ext };
                        }
                    }
                    if (choices.Count == 0)
                    {
                        choices["All files (*.*)"] = new List<string> { ".txt" };
                    }
                    foreach (KeyValuePair<string, IList<string>> kv in choices)
                    {
                        picker.FileTypeChoices.Add(kv.Key, kv.Value);
                    }
                    file = await picker.PickSaveFileAsync();
                }
            }
            catch (BridgeException)
            {
                throw;
            }
            catch (Exception ex)
            {
                throw new BridgeException("EPICKER", "Unable to open the save picker: " + ex.Message);
            }

            if (file == null)
            {
                return new JObject { ["cancelled"] = true };
            }

            long size;
            if (bytes != null)
            {
                try
                {
                    size = await WriteBytesAsync(file, bytes, true);
                }
                catch (Exception ex)
                {
                    throw new BridgeException("EIO", "Unable to write the saved file: " + ex.Message);
                }
            }
            else
            {
                BasicProperties props = await file.GetBasicPropertiesAsync();
                size = (long)props.Size;
            }

            string token = StorageApplicationPermissions.FutureAccessList.Add(file);
            string hex = HexEncode(token).ToLowerInvariant();
            return new JObject
            {
                ["id"] = "pick:" + hex,
                ["path"] = "pick:" + hex,
                ["name"] = file.Name,
                ["size"] = size,
                ["cancelled"] = false,
                ["displayPath"] = file.Path ?? ""
            };
        }

        // ------------------------------------------------------------------------------------------------
        // Read / write
        // ------------------------------------------------------------------------------------------------

        private async Task<JToken> HandleFilesReadAsync(JObject p)
        {
            StorageItemRef item = await RequireFileAsync(p);
            long offset = GetLong(p, "offset", 0);
            if (offset < 0)
            {
                throw new BridgeException("EINVAL", "offset must be >= 0.");
            }
            long? lengthOpt = GetNullableLong(p, "length");
            string encoding = (GetString(p, "encoding", "base64") ?? "base64").ToLowerInvariant();
            if (encoding == "text")
            {
                encoding = "utf8";
            }
            if (encoding != "base64" && encoding != "utf8")
            {
                throw new BridgeException("EINVAL", "encoding must be 'base64' or 'utf8'.");
            }

            using (IRandomAccessStream stream = await item.File.OpenAsync(FileAccessMode.Read))
            {
                long size = (long)stream.Size;
                if (offset > size)
                {
                    offset = size;
                }
                long remaining = size - offset;
                long requested;
                if (lengthOpt.HasValue)
                {
                    if (lengthOpt.Value < 0)
                    {
                        throw new BridgeException("EINVAL", "length must be >= 0.");
                    }
                    if (lengthOpt.Value > MaxReadChunk)
                    {
                        throw new BridgeException("E2BIG", "files.read length is capped at " + MaxReadChunk + " bytes; read in chunks.");
                    }
                    requested = Math.Min(lengthOpt.Value, remaining);
                }
                else
                {
                    if (remaining > MaxWholeFileRead)
                    {
                        throw new BridgeException("E2BIG", "File is too large to read in one call; use offset/length chunks.");
                    }
                    requested = remaining;
                }

                byte[] buffer = new byte[(int)requested];
                int got = 0;
                if (requested > 0)
                {
                    var reader = new DataReader(stream.GetInputStreamAt((ulong)offset));
                    try
                    {
                        while (got < buffer.Length)
                        {
                            uint want = (uint)Math.Min(32768, buffer.Length - got);
                            uint loaded = await reader.LoadAsync(want);
                            if (loaded == 0)
                            {
                                break;
                            }
                            byte[] part = new byte[loaded];
                            reader.ReadBytes(part);
                            System.Buffer.BlockCopy(part, 0, buffer, got, (int)loaded);
                            got += (int)loaded;
                        }
                    }
                    finally
                    {
                        reader.Dispose();
                    }
                }

                string data = encoding == "base64"
                    ? Convert.ToBase64String(buffer, 0, got)
                    : Encoding.UTF8.GetString(buffer, 0, got);

                return new JObject
                {
                    ["data"] = data,
                    ["encoding"] = encoding,
                    ["size"] = size,
                    ["offset"] = offset,
                    ["bytesRead"] = got,
                    ["eof"] = offset + got >= size
                };
            }
        }

        private async Task<JToken> HandleFilesWriteAsync(JObject p)
        {
            string id = GetString(p, "id", null);
            string path = GetString(p, "path", null);
            string folderId = GetString(p, "folderId", null);
            if (string.IsNullOrEmpty(id) && path == null)
            {
                throw new BridgeException("EINVAL", "Either 'path' or 'id' is required.");
            }
            string data = GetString(p, "data", null);
            if (data == null)
            {
                throw new BridgeException("EINVAL", "'data' is required.");
            }
            string encoding = GetString(p, "encoding", "utf8");
            byte[] bytes = EncodeWriteData(data, encoding);
            if (bytes.Length > MaxWriteChunk)
            {
                throw new BridgeException("E2BIG", "files.write data is capped at " + MaxWriteChunk + " bytes per call; write in chunks.");
            }
            bool append = GetBool(p, "append", false);
            long? offsetOpt = GetNullableLong(p, "offset");

            ResolvedPath rp = !string.IsNullOrEmpty(id) ? ParsePath(id) : ParsePath(path, folderId);
            await _fileWriteGate.WaitAsync().ConfigureAwait(true);
            try
            {
                StorageItemRef item = await ResolveItemAsync(rp);
                StorageFile file;
                string virtualPath;
                if (item != null)
                {
                    if (item.IsFolder)
                    {
                        throw new BridgeException("EISDIR", "Path is a folder: " + rp.VirtualPath);
                    }
                    file = item.File;
                    virtualPath = item.VirtualPath;
                }
                else
                {
                    file = await GetFileAsync(rp, true, false);
                    virtualPath = rp.VirtualPath;
                }

                long finalSize;
                using (IRandomAccessStream stream = await file.OpenAsync(FileAccessMode.ReadWrite))
                {
                    long currentSize = (long)stream.Size;
                    long offset;
                    bool truncate = false;
                    if (append)
                    {
                        offset = currentSize;
                    }
                    else if (offsetOpt.HasValue)
                    {
                        if (offsetOpt.Value < 0)
                        {
                            throw new BridgeException("EINVAL", "offset must be >= 0.");
                        }
                        offset = offsetOpt.Value;
                        truncate = offset == 0;
                    }
                    else
                    {
                        offset = 0;
                        truncate = true;
                    }

                    if (truncate)
                    {
                        stream.Size = 0;
                        offset = 0;
                    }
                    else if (offset > currentSize)
                    {
                        // Extend with zeroes so the write lands at the requested offset.
                        stream.Size = (ulong)offset;
                    }

                    if (bytes.Length > 0)
                    {
                        using (IOutputStream output = stream.GetOutputStreamAt((ulong)offset))
                        {
                            var writer = new DataWriter(output);
                            writer.WriteBytes(bytes);
                            await writer.StoreAsync();
                            await writer.FlushAsync();
                            writer.DetachStream();
                        }
                    }
                    finalSize = Math.Max(truncate ? 0L : currentSize, offset + bytes.Length);
                }

                return new JObject
                {
                    ["path"] = virtualPath,
                    ["id"] = !string.IsNullOrEmpty(id) ? id : (rp.Kind == "pick" ? rp.VirtualPath : null),
                    ["size"] = finalSize
                };
            }
            finally
            {
                _fileWriteGate.Release();
            }
        }

        // ------------------------------------------------------------------------------------------------
        // Stat / list / mkdir / exists / delete / move / copy
        // ------------------------------------------------------------------------------------------------

        private async Task<JToken> HandleFilesStatAsync(JObject p)
        {
            StorageItemRef item = await RequireItemAsync(p);
            if (item.IsFolder)
            {
                BasicProperties props = await item.Folder.GetBasicPropertiesAsync();
                return new JObject
                {
                    ["name"] = item.Folder.Name,
                    ["path"] = item.VirtualPath,
                    ["size"] = 0,
                    ["isFolder"] = true,
                    ["lastModified"] = ToMs(props.DateModified),
                    ["mime"] = ""
                };
            }
            return await DescribeFileAsync(item.File, item.VirtualPath);
        }

        private async Task<JToken> HandleFilesListAsync(JObject p)
        {
            StorageItemRef item = await RequireItemAsync(p);
            if (!item.IsFolder)
            {
                throw new BridgeException("ENOTDIR", "Path is not a folder: " + item.VirtualPath);
            }

            string prefix = item.VirtualPath.TrimEnd('/');
            var entries = new JArray();
            IReadOnlyList<IStorageItem> children = await item.Folder.GetItemsAsync();
            var ordered = children.OrderBy(c => c.IsOfType(StorageItemTypes.Folder) ? 0 : 1).ThenBy(c => c.Name, StringComparer.OrdinalIgnoreCase);
            foreach (IStorageItem child in ordered)
            {
                string childPath = prefix + "/" + child.Name;
                if (child.IsOfType(StorageItemTypes.Folder))
                {
                    var folder = (StorageFolder)child;
                    BasicProperties props = await folder.GetBasicPropertiesAsync();
                    entries.Add(new JObject
                    {
                        ["name"] = folder.Name,
                        ["path"] = childPath,
                        ["size"] = 0,
                        ["isFolder"] = true,
                        ["lastModified"] = ToMs(props.DateModified),
                        ["mime"] = ""
                    });
                }
                else
                {
                    var file = (StorageFile)child;
                    entries.Add(await DescribeFileAsync(file, childPath));
                }
            }
            return new JObject { ["path"] = item.VirtualPath, ["entries"] = entries };
        }

        private async Task<JToken> HandleFilesMkdirAsync(JObject p)
        {
            string path = GetString(p, "path", null);
            string id = GetString(p, "id", null);
            string folderId = GetString(p, "folderId", null);
            if (string.IsNullOrEmpty(path) && string.IsNullOrEmpty(id))
            {
                throw new BridgeException("EINVAL", "files.mkdir requires 'path'.");
            }
            ResolvedPath rp = !string.IsNullOrEmpty(id) ? ParsePath(id) : ParsePath(path, folderId);
            if (rp.Kind == "abs")
            {
                throw new BridgeException("EINVAL", "files.mkdir only supports local:/, temp:/, cache:/ and pick: paths.");
            }
            if (rp.Kind == "pick" && rp.Segments.Length == 0)
            {
                // Already a picked root folder.
                StorageItemRef existing = await ResolveItemAsync(rp);
                if (existing == null || !existing.IsFolder)
                {
                    throw new BridgeException("EINVAL", "pick: root is not a folder.");
                }
                return new JObject { ["path"] = existing.VirtualPath };
            }
            // If a file already exists at this path, report EEXIST rather than failing obscurely.
            if (rp.Segments.Length > 0)
            {
                StorageItemRef existing = await ResolveItemAsync(rp);
                if (existing != null && !existing.IsFolder)
                {
                    throw new BridgeException("EEXIST", "A file already exists at " + rp.VirtualPath);
                }
            }
            await GetFolderAsync(rp, true);
            return new JObject { ["path"] = rp.VirtualPath };
        }

        private async Task<JToken> HandleFilesExistsAsync(JObject p)
        {
            ResolvedPath rp = TargetPath(p);
            StorageItemRef item = await ResolveItemAsync(rp);
            return new JObject
            {
                ["exists"] = item != null,
                ["isFolder"] = item != null && item.IsFolder,
                ["path"] = item != null ? item.VirtualPath : rp.VirtualPath
            };
        }

        private async Task<JToken> HandleFilesDeleteAsync(JObject p)
        {
            ResolvedPath rp = TargetPath(p);
            StorageItemRef item = await ResolveItemAsync(rp);
            if (item == null)
            {
                throw new BridgeException("ENOENT", "Path not found: " + rp.VirtualPath);
            }
            if (item.IsFolder)
            {
                if (rp.IsRoot || (rp.Kind == "pick" && rp.Segments.Length == 0))
                {
                    throw new BridgeException("EINVAL", "Refusing to delete a root folder.");
                }
                await item.Folder.DeleteAsync(StorageDeleteOption.PermanentDelete);
            }
            else
            {
                await item.File.DeleteAsync(StorageDeleteOption.PermanentDelete);
            }
            return true;
        }

        /// <summary>Recursively copies a folder's contents into dstFolder\dstName, replacing an existing target folder.</summary>
        private static async Task CopyFolderRecursiveAsync(StorageFolder source, StorageFolder dstParent, string dstName)
        {
            StorageFolder existing = null;
            try
            {
                existing = await dstParent.GetFolderAsync(dstName);
            }
            catch
            {
            }
            if (existing != null)
            {
                await existing.DeleteAsync(StorageDeleteOption.PermanentDelete);
            }
            StorageFolder dest = await dstParent.CreateFolderAsync(dstName, CreationCollisionOption.OpenIfExists);
            IReadOnlyList<IStorageItem> children = await source.GetItemsAsync();
            foreach (IStorageItem child in children)
            {
                if (child.IsOfType(StorageItemTypes.Folder))
                {
                    await CopyFolderRecursiveAsync((StorageFolder)child, dest, child.Name);
                }
                else
                {
                    await ((StorageFile)child).CopyAsync(dest, child.Name, NameCollisionOption.ReplaceExisting);
                }
            }
        }

        private async Task<JToken> HandleFilesTransferAsync(JObject p, bool move)
        {
            string from = GetString(p, "from", null);
            string to = GetString(p, "to", null);
            if (string.IsNullOrEmpty(from) || string.IsNullOrEmpty(to))
            {
                throw new BridgeException("EINVAL", "files." + (move ? "move" : "copy") + " requires 'from' and 'to'.");
            }

            ResolvedPath srcRp = ParsePath(from);
            StorageItemRef src = await ResolveItemAsync(srcRp);
            if (src == null)
            {
                throw new BridgeException("ENOENT", "Source not found: " + srcRp.VirtualPath);
            }
            string srcName = src.IsFolder ? src.Folder.Name : src.File.Name;

            await _fileWriteGate.WaitAsync().ConfigureAwait(true);
            try
            {
                string trimmedTo = to.TrimEnd(' ', '\t');
                bool folderHint = trimmedTo.EndsWith("/", StringComparison.Ordinal) || trimmedTo.EndsWith("\\", StringComparison.Ordinal);
                ResolvedPath dstRp = ParsePath(trimmedTo);
                StorageItemRef dstItem = null;
                if (!folderHint)
                {
                    dstItem = await ResolveItemAsync(dstRp);
                }

                StorageFolder dstFolder;
                string dstName;
                string dstVirtual;
                if (folderHint || (dstItem != null && dstItem.IsFolder))
                {
                    dstFolder = dstItem != null && dstItem.IsFolder ? dstItem.Folder : await GetFolderAsync(dstRp, true);
                    dstName = srcName;
                    dstVirtual = dstRp.VirtualPath.TrimEnd('/') + "/" + srcName;
                }
                else
                {
                    ResolvedPath parentRp = dstRp.Parent();
                    if (parentRp == null)
                    {
                        throw new BridgeException("EINVAL", "Invalid destination: " + to);
                    }
                    dstFolder = await GetFolderAsync(parentRp, true);
                    dstName = dstRp.LeafName;
                    dstVirtual = dstRp.VirtualPath;
                }

                try
                {
                    if (src.IsFolder)
                    {
                        if (move)
                        {
                            if (srcRp.IsRoot || (srcRp.Kind == "pick" && srcRp.Segments.Length == 0))
                            {
                                throw new BridgeException("EINVAL", "Refusing to move a root folder.");
                            }
                            await CopyFolderRecursiveAsync(src.Folder, dstFolder, dstName);
                            await src.Folder.DeleteAsync(StorageDeleteOption.PermanentDelete);
                        }
                        else
                        {
                            await CopyFolderRecursiveAsync(src.Folder, dstFolder, dstName);
                        }
                    }
                    else
                    {
                        if (move)
                        {
                            await src.File.MoveAsync(dstFolder, dstName, NameCollisionOption.ReplaceExisting);
                        }
                        else
                        {
                            await src.File.CopyAsync(dstFolder, dstName, NameCollisionOption.ReplaceExisting);
                        }
                    }
                }
                catch (Exception ex)
                {
                    throw new BridgeException("EIO", "Unable to " + (move ? "move" : "copy") + " " + srcRp.VirtualPath + " -> " + dstVirtual + ": " + ex.Message);
                }

                return new JObject { ["path"] = dstVirtual };
            }
            finally
            {
                _fileWriteGate.Release();
            }
        }
    }
}
