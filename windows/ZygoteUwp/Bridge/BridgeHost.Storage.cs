using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Windows.Security.Cryptography;
using Windows.Security.Cryptography.DataProtection;
using Windows.Storage;
using Windows.Storage.Streams;

namespace ZygoteUwp
{
    /// <summary>
    /// Plain persistent key/value storage (storage.*) and DPAPI-encrypted secret storage (secure.*).
    /// Each entry lives in its own file under LocalFolder\bridge\kv or LocalFolder\bridge\secure,
    /// named by the SHA-256 of the key. storage.* values are stored as UTF-8 JSON; secure.* blobs
    /// are encrypted with Windows DPAPI (DataProtectionProvider, LOCAL=user).
    /// </summary>
    internal sealed partial class BridgeHost
    {
        private readonly SemaphoreSlim _storageGate = new SemaphoreSlim(1, 1);
        private readonly SemaphoreSlim _secureGate = new SemaphoreSlim(1, 1);
        // In-memory mirror of the key/value files (raw JSON entry or null for a known-missing key).
        // The app reads the same settings/list keys dozens of times per interaction; serving them
        // from memory avoids a WinRT file round-trip per read. Guarded by _storageGate.
        private readonly Dictionary<string, string> _kvCache = new Dictionary<string, string>(StringComparer.Ordinal);

        private void RegisterStorageHandlers()
        {
            RegAsync("storage.get", p => HandleStorageGetAsync(p));
            RegAsync("storage.set", p => HandleStorageSetAsync(p));
            RegAsync("storage.remove", p => HandleStorageRemoveAsync(p));
            RegAsync("storage.keys", p => HandleStorageKeysAsync(p));
            RegAsync("storage.clear", p => HandleStorageClearAsync(p));

            RegAsync("secure.get", p => HandleSecureGetAsync(p));
            RegAsync("secure.set", p => HandleSecureSetAsync(p));
            RegAsync("secure.remove", p => HandleSecureRemoveAsync(p));
            RegAsync("secure.keys", p => HandleSecureKeysAsync(p));
            RegAsync("secure.clear", p => HandleSecureClearAsync(p));
        }

        // ------------------------------------------------------------------------------------------------
        // storage.*
        // ------------------------------------------------------------------------------------------------

        private static async Task<StorageFolder> GetKvFolderAsync()
        {
            StorageFolder bridge = await ApplicationData.Current.LocalFolder.CreateFolderAsync("bridge", CreationCollisionOption.OpenIfExists);
            return await bridge.CreateFolderAsync("kv", CreationCollisionOption.OpenIfExists);
        }

        private static async Task<StorageFolder> GetSecureFolderAsync()
        {
            StorageFolder bridge = await ApplicationData.Current.LocalFolder.CreateFolderAsync("bridge", CreationCollisionOption.OpenIfExists);
            return await bridge.CreateFolderAsync("secure", CreationCollisionOption.OpenIfExists);
        }

        private static string KeyToFileName(string key)
        {
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(key));
                var sb = new StringBuilder(hash.Length * 2);
                foreach (byte b in hash)
                {
                    sb.Append(b.ToString("x2", CultureInfo.InvariantCulture));
                }
                return sb.ToString() + ".json";
            }
        }

        private static string RequireKey(JObject p)
        {
            string key = GetString(p, "key", null);
            if (key == null)
            {
                throw new BridgeException("EINVAL", "A non-empty 'key' is required.");
            }
            return key;
        }

        private async Task<JToken> HandleStorageGetAsync(JObject p)
        {
            string key = RequireKey(p);
            // Serialize reads with writes/deletes. The app saves several values concurrently
            // (remove-then-set per key), so an unguarded read could lose the race between
            // GetFileAsync and ReadTextAsync and surface a WinRT FileNotFoundException to JS.
            await _storageGate.WaitAsync().ConfigureAwait(true);
            try
            {
                string cached;
                if (_kvCache.TryGetValue(key, out cached))
                {
                    return ParseKvValue(cached, key);
                }
                StorageFolder folder = await GetKvFolderAsync();
                string raw;
                try
                {
                    StorageFile file = await folder.GetFileAsync(KeyToFileName(key));
                    raw = await FileIO.ReadTextAsync(file);
                }
                catch (Exception)
                {
                    // Missing key (or a concurrent clear) is a normal "no value" result.
                    _kvCache[key] = null;
                    return new JObject { ["value"] = JValue.CreateNull() };
                }
                _kvCache[key] = raw;
                return ParseKvValue(raw, key);
            }
            finally
            {
                _storageGate.Release();
            }
        }

        private static JToken ParseKvValue(string raw, string key)
        {
            if (raw == null)
            {
                return new JObject { ["value"] = JValue.CreateNull() };
            }
            try
            {
                JObject entry = JObject.Parse(raw);
                if ((string)entry["key"] != key)
                {
                    return new JObject { ["value"] = JValue.CreateNull() };
                }
                return new JObject { ["value"] = entry["value"] ?? JValue.CreateNull() };
            }
            catch
            {
                return new JObject { ["value"] = JValue.CreateNull() };
            }
        }

        private async Task<JToken> HandleStorageSetAsync(JObject p)
        {
            string key = RequireKey(p);
            JToken value = p["value"];
            if (value == null || value.Type == JTokenType.Null)
            {
                value = JValue.CreateNull();
            }
            var entry = new JObject { ["key"] = key, ["value"] = value.DeepClone() };
            await _storageGate.WaitAsync().ConfigureAwait(true);
            try
            {
                string raw = entry.ToString(Formatting.None);
                StorageFolder folder = await GetKvFolderAsync();
                StorageFile file = await folder.CreateFileAsync(KeyToFileName(key), CreationCollisionOption.ReplaceExisting);
                await FileIO.WriteTextAsync(file, raw);
                _kvCache[key] = raw;
            }
            finally
            {
                _storageGate.Release();
            }
            return true;
        }

        private async Task<JToken> HandleStorageRemoveAsync(JObject p)
        {
            string key = RequireKey(p);
            await _storageGate.WaitAsync().ConfigureAwait(true);
            try
            {
                StorageFolder folder = await GetKvFolderAsync();
                try
                {
                    StorageFile file = await folder.GetFileAsync(KeyToFileName(key));
                    await file.DeleteAsync(StorageDeleteOption.PermanentDelete);
                }
                catch (Exception)
                {
                    // Missing key is not an error.
                }
                _kvCache[key] = null;
            }
            finally
            {
                _storageGate.Release();
            }
            return true;
        }

        private async Task<JToken> HandleStorageKeysAsync(JObject p)
        {
            var keys = new JArray();
            await _storageGate.WaitAsync().ConfigureAwait(true);
            try
            {
                StorageFolder folder = await GetKvFolderAsync();
                IReadOnlyList<StorageFile> files = await folder.GetFilesAsync();
                foreach (StorageFile file in files)
                {
                    if (!file.Name.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                    try
                    {
                        string raw = await FileIO.ReadTextAsync(file);
                        JObject entry = JObject.Parse(raw);
                        string key = (string)entry["key"];
                        if (key != null)
                        {
                            keys.Add(key);
                        }
                    }
                    catch
                    {
                        // Ignore unreadable entries.
                    }
                }
            }
            finally
            {
                _storageGate.Release();
            }
            return new JObject { ["keys"] = keys };
        }

        private async Task<JToken> HandleStorageClearAsync(JObject p)
        {
            await _storageGate.WaitAsync().ConfigureAwait(true);
            try
            {
                StorageFolder folder = await GetKvFolderAsync();
                IReadOnlyList<StorageFile> files = await folder.GetFilesAsync();
                foreach (StorageFile file in files)
                {
                    try
                    {
                        await file.DeleteAsync(StorageDeleteOption.PermanentDelete);
                    }
                    catch
                    {
                    }
                }
                _kvCache.Clear();
            }
            finally
            {
                _storageGate.Release();
            }
            return true;
        }

        // ------------------------------------------------------------------------------------------------
        // secure.*  (DPAPI LOCAL=user; ciphertext at rest)
        // ------------------------------------------------------------------------------------------------

        private static async Task<byte[]> ProtectAsync(byte[] plain)
        {
            var provider = new DataProtectionProvider("LOCAL=user");
            IBuffer input = CryptographicBuffer.CreateFromByteArray(plain);
            IBuffer output = await provider.ProtectAsync(input);
            byte[] result = new byte[output.Length];
            CryptographicBuffer.CopyToByteArray(output, out result);
            return result;
        }

        private static async Task<byte[]> UnprotectAsync(byte[] cipher)
        {
            var provider = new DataProtectionProvider("LOCAL=user");
            IBuffer input = CryptographicBuffer.CreateFromByteArray(cipher);
            IBuffer output = await provider.UnprotectAsync(input);
            byte[] result = new byte[output.Length];
            CryptographicBuffer.CopyToByteArray(output, out result);
            return result;
        }

        private async Task<JToken> HandleSecureGetAsync(JObject p)
        {
            string key = RequireKey(p);
            await _secureGate.WaitAsync().ConfigureAwait(true);
            try
            {
                StorageFolder folder = await GetSecureFolderAsync();
                byte[] cipher;
                try
                {
                    StorageFile file = await folder.GetFileAsync(KeyToFileName(key));
                    cipher = await ReadAllBytesAsync(file);
                }
                catch (Exception)
                {
                    return new JObject { ["value"] = JValue.CreateNull() };
                }

                string json;
                try
                {
                    byte[] plain = await UnprotectAsync(cipher);
                    json = Encoding.UTF8.GetString(plain);
                }
                catch (Exception ex)
                {
                    throw new BridgeException("ESECURE", "Unable to decrypt secure value: " + ex.Message);
                }
                JObject entry = JObject.Parse(json);
                if ((string)entry["key"] != key)
                {
                    return new JObject { ["value"] = JValue.CreateNull() };
                }
                return new JObject { ["value"] = entry["value"] ?? JValue.CreateNull() };
            }
            finally
            {
                _secureGate.Release();
            }
        }

        private async Task<JToken> HandleSecureSetAsync(JObject p)
        {
            string key = RequireKey(p);
            JToken value = p["value"];
            if (value == null || value.Type == JTokenType.Null)
            {
                value = JValue.CreateNull();
            }
            var entry = new JObject { ["key"] = key, ["value"] = value.DeepClone() };
            byte[] plain = Encoding.UTF8.GetBytes(entry.ToString(Formatting.None));
            byte[] cipher = await ProtectAsync(plain);
            await _secureGate.WaitAsync().ConfigureAwait(true);
            try
            {
                StorageFolder folder = await GetSecureFolderAsync();
                StorageFile file = await folder.CreateFileAsync(KeyToFileName(key), CreationCollisionOption.ReplaceExisting);
                await FileIO.WriteBytesAsync(file, cipher);
            }
            finally
            {
                _secureGate.Release();
            }
            return true;
        }

        private async Task<JToken> HandleSecureRemoveAsync(JObject p)
        {
            string key = RequireKey(p);
            await _secureGate.WaitAsync().ConfigureAwait(true);
            try
            {
                StorageFolder folder = await GetSecureFolderAsync();
                try
                {
                    StorageFile file = await folder.GetFileAsync(KeyToFileName(key));
                    await file.DeleteAsync(StorageDeleteOption.PermanentDelete);
                }
                catch (Exception)
                {
                }
            }
            finally
            {
                _secureGate.Release();
            }
            return true;
        }

        private async Task<JToken> HandleSecureKeysAsync(JObject p)
        {
            var keys = new JArray();
            await _secureGate.WaitAsync().ConfigureAwait(true);
            try
            {
                StorageFolder folder = await GetSecureFolderAsync();
                IReadOnlyList<StorageFile> files = await folder.GetFilesAsync();
                foreach (StorageFile file in files)
                {
                    if (!file.Name.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                    try
                    {
                        byte[] cipher = await ReadAllBytesAsync(file);
                        byte[] plain = await UnprotectAsync(cipher);
                        JObject entry = JObject.Parse(Encoding.UTF8.GetString(plain));
                        string key = (string)entry["key"];
                        if (key != null)
                        {
                            keys.Add(key);
                        }
                    }
                    catch
                    {
                        // Ignore entries that cannot be decrypted (e.g. copied from another user profile).
                    }
                }
            }
            finally
            {
                _secureGate.Release();
            }
            return new JObject { ["keys"] = keys };
        }

        private async Task<JToken> HandleSecureClearAsync(JObject p)
        {
            await _secureGate.WaitAsync().ConfigureAwait(true);
            try
            {
                StorageFolder folder = await GetSecureFolderAsync();
                IReadOnlyList<StorageFile> files = await folder.GetFilesAsync();
                foreach (StorageFile file in files)
                {
                    try
                    {
                        await file.DeleteAsync(StorageDeleteOption.PermanentDelete);
                    }
                    catch
                    {
                    }
                }
            }
            finally
            {
                _secureGate.Release();
            }
            return true;
        }

        private static async Task<byte[]> ReadAllBytesAsync(StorageFile file)
        {
            using (var stream = await file.OpenReadAsync())
            {
                uint size = (uint)stream.Size;
                var reader = new Windows.Storage.Streams.DataReader(stream.GetInputStreamAt(0));
                await reader.LoadAsync(size);
                byte[] bytes = new byte[size];
                reader.ReadBytes(bytes);
                reader.Dispose();
                return bytes;
            }
        }
    }
}
