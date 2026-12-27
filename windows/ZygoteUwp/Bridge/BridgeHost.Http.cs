using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Windows.Security.Cryptography;
using Windows.Storage;
using Windows.Storage.Streams;
using Windows.Web.Http;
using Windows.Web.Http.Filters;
using Windows.Web.Http.Headers;
using NetHttpClient = System.Net.Http.HttpClient;
using NetHttpClientHandler = System.Net.Http.HttpClientHandler;
using NetHttpRequestMessage = System.Net.Http.HttpRequestMessage;
using NetHttpMethod = System.Net.Http.HttpMethod;
using NetHttpResponseMessage = System.Net.Http.HttpResponseMessage;
using NetHttpCompletionOption = System.Net.Http.HttpCompletionOption;
using NetByteArrayContent = System.Net.Http.ByteArrayContent;
using NetDecompressionMethods = System.Net.DecompressionMethods;

namespace ZygoteUwp
{
    /// <summary>
    /// Network bridge: http.fetch / http.abort (CORS-free JSON/text/binary proxy for the web bundle) and
    /// files.download / files.cancelDownload (streamed downloads with progress events).
    /// </summary>
    internal sealed partial class BridgeHost
    {
        private const string DefaultUserAgent =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 ZygoteMusic/1.0";

        private const long DefaultMaxFetchBytes = 32L * 1024 * 1024;
        private const int DownloadChunkSize = 32 * 1024;
        private const int DownloadProgressIntervalMs = 400;

        private readonly Dictionary<string, CancellationTokenSource> _httpRequests =
            new Dictionary<string, CancellationTokenSource>(StringComparer.Ordinal);
        private readonly Dictionary<string, TaskCompletionSource<bool>> _httpAbortSignals =
            new Dictionary<string, TaskCompletionSource<bool>>(StringComparer.Ordinal);
        private readonly Dictionary<string, DownloadJob> _downloads =
            new Dictionary<string, DownloadJob>(StringComparer.Ordinal);
        private HttpClient _httpDirect;
        private HttpClient _httpSystem;
        private NetHttpClient _netDirect;

        private sealed class DownloadJob
        {
            public string JobId;
            public CancellationTokenSource Cancel;
        }

        private void RegisterHttpHandlers()
        {
            RegAsync("http.fetch", HandleHttpFetchAsync);
            RegAsync("http.request", HandleHttpFetchAsync);
            Reg("http.abort", HandleHttpAbort);
            Reg("http.cancel", HandleHttpAbort);
#if DEBUG
            RegAsync("debug.tcpProbe", HandleDebugTcpProbeAsync);
#endif
        }

#if DEBUG
        private async Task<JToken> HandleDebugTcpProbeAsync(JObject p)
        {
            string host = GetString(p, "host", "www.baidu.com");
            int port = (int)GetLong(p, "port", 443);
            var sw = Stopwatch.StartNew();
            try
            {
                using (var tcp = new System.Net.Sockets.TcpClient())
                {
                    Task connect = tcp.ConnectAsync(host, port);
                    Task done = await Task.WhenAny(connect, Task.Delay(5000)).ConfigureAwait(false);
                    if (done != connect) return new JObject { ["ok"] = false, ["error"] = "tcp connect timeout", ["ms"] = sw.ElapsedMilliseconds };
                    await connect.ConfigureAwait(false);
                    return new JObject { ["ok"] = true, ["ms"] = sw.ElapsedMilliseconds, ["remote"] = tcp.Client.RemoteEndPoint == null ? "" : tcp.Client.RemoteEndPoint.ToString() };
                }
            }
            catch (Exception ex)
            {
                return new JObject { ["ok"] = false, ["error"] = ex.Message, ["ms"] = sw.ElapsedMilliseconds };
            }
        }

#endif

        private void EnsureHttpClients()
        {
            if (_httpDirect != null)
            {
                return;
            }
            // Two long-lived clients with fixed settings (no shared mutable filter, no cross-request lock,
            // so one stalled connection can never block the others). UWP apps are isolated from loopback:
            // when the Windows/IE proxy is a local proxy such as 127.0.0.1:7890, WinRT HTTP cannot reach it.
            // Direct is therefore the default; useProxy:true opts into the system proxy (LAN proxies work).
            HttpBaseProtocolFilter directFilter = new HttpBaseProtocolFilter();
            directFilter.AllowAutoRedirect = true;
            directFilter.UseProxy = false;
            _httpDirect = new HttpClient(directFilter);

            HttpBaseProtocolFilter systemFilter = new HttpBaseProtocolFilter();
            systemFilter.AllowAutoRedirect = true;
            systemFilter.UseProxy = true;
            _httpSystem = new HttpClient(systemFilter);

            // WinRT's Windows.Web.Http stack fails HTTPS handshakes from the AppContainer on
            // some Windows 10 1904x machines (every https:// host timed out while plain http://
            // worked). System.Net.Http/SocketsHttpHandler works there, so direct fetches use it.
            try
            {
                var netHandler = new NetHttpClientHandler();
                netHandler.UseProxy = false;
                netHandler.AllowAutoRedirect = true;
                netHandler.AutomaticDecompression = NetDecompressionMethods.GZip | NetDecompressionMethods.Deflate;
                try { netHandler.CheckCertificateRevocationList = false; } catch (Exception ex) { AppendLog("http: revocation option: " + ex.Message); }
                _netDirect = new NetHttpClient(netHandler);
                _netDirect.Timeout = System.Threading.Timeout.InfiniteTimeSpan;
            }
            catch (Exception ex)
            {
                AppendLog("http: System.Net.Http init failed: " + ex.Message);
                _netDirect = null;
            }
        }

        private static JToken HttpError(string message)
        {
            return new JObject
            {
                ["ok"] = false,
                ["status"] = 0,
                ["statusText"] = "",
                ["url"] = "",
                ["headers"] = new JObject(),
                ["body"] = message ?? "Network request failed",
                ["bodyEncoding"] = "utf8",
                ["size"] = 0,
                ["contentType"] = ""
            };
        }

        private static bool IsContentHeader(string name)
        {
            string lower = name.ToLowerInvariant();
            return lower.StartsWith("content-", StringComparison.Ordinal)
                || lower == "expires" || lower == "last-modified" || lower == "allow";
        }

        private static void ApplyRequestHeaders(HttpRequestMessage request, JObject headers, ref string contentType)
        {
            if (headers == null)
            {
                return;
            }
            foreach (JProperty prop in headers.Properties())
            {
                string name = prop.Name;
                string value = prop.Value == null || prop.Value.Type == JTokenType.Null
                    ? ""
                    : (prop.Value.Type == JTokenType.String ? (string)prop.Value : prop.Value.ToString(Formatting.None));
                if (name.Equals("content-type", StringComparison.OrdinalIgnoreCase))
                {
                    contentType = value;
                    continue;
                }
                if (name.Equals("content-length", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                try
                {
                    if (request.Content != null && IsContentHeader(name))
                    {
                        request.Content.Headers.TryAppendWithoutValidation(name, value);
                    }
                    else
                    {
                        if (!request.Headers.TryAppendWithoutValidation(name, value))
                        {
                            if (request.Content != null)
                            {
                                request.Content.Headers.TryAppendWithoutValidation(name, value);
                            }
                        }
                    }
                }
                catch
                {
                    // Skip headers the WinRT HTTP stack refuses; the request still proceeds.
                }
            }
        }

        private static IHttpContent BuildRequestBody(string body, string bodyEncoding, string contentType)
        {
            byte[] bytes;
            if ((bodyEncoding ?? "utf8").Equals("base64", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    bytes = Convert.FromBase64String(body ?? "");
                }
                catch (Exception)
                {
                    throw new BridgeException("EINVAL", "Invalid base64 request body.");
                }
            }
            else
            {
                bytes = new UTF8Encoding(false).GetBytes(body ?? "");
            }

            IBuffer buffer = CryptographicBuffer.CreateFromByteArray(bytes);
            var content = new HttpBufferContent(buffer);
            string mediaType = string.IsNullOrEmpty(contentType)
                ? (bodyEncoding ?? "utf8").Equals("base64", StringComparison.OrdinalIgnoreCase) ? "application/octet-stream" : "text/plain; charset=utf-8"
                : contentType;
            try
            {
                content.Headers.ContentType = HttpMediaTypeHeaderValue.Parse(mediaType);
            }
            catch
            {
            }
            return content;
        }

        private async Task<JToken> HandleHttpFetchAsync(JObject p)
        {
            string url = GetString(p, "url", null);
            if (string.IsNullOrWhiteSpace(url))
            {
                throw new BridgeException("EINVAL", "http.fetch requires 'url'.");
            }
            Uri uri;
            if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out uri) || (uri.Scheme != "http" && uri.Scheme != "https"))
            {
                throw new BridgeException("EINVAL", "http.fetch only supports absolute http/https URLs.");
            }

            string method = (GetString(p, "method", "GET") ?? "GET").Trim().ToUpperInvariant();
            if (method.Length == 0)
            {
                method = "GET";
            }
            string body = GetString(p, "body", null);
            string bodyEncoding = (GetString(p, "bodyEncoding", "utf8") ?? "utf8").ToLowerInvariant();
            string responseType = (GetString(p, "responseType", "auto") ?? "auto").ToLowerInvariant();
            long timeoutMs = GetLong(p, "timeoutMs", 30000);
            bool followRedirects = GetBool(p, "followRedirects", true);
            bool useProxy = GetBool(p, "useProxy", false);
            string requestId = GetString(p, "requestId", null);
            long maxBytes = GetLong(p, "maxBytes", DefaultMaxFetchBytes);
            if (maxBytes <= 0 || maxBytes > DefaultMaxFetchBytes)
            {
                maxBytes = DefaultMaxFetchBytes;
            }
            JObject headers = p["headers"] as JObject;

            // Run the WinRT HTTP stack on the thread pool: a stalled connection must never be able to block
            // the UI thread (which also hosts the WebView and the outbox drain loop). The outer guard races
            // the work against the timeout and an explicit http.abort, so a response is always delivered
            // even when the underlying WinRT operation ignores cancellation.
            EnsureHttpClients();
            var userCts = new CancellationTokenSource();
            var timeoutCts = new CancellationTokenSource();
            if (timeoutMs > 0)
            {
                timeoutCts.CancelAfter(TimeSpan.FromMilliseconds(Math.Min(timeoutMs, int.MaxValue)));
            }
            var abortSignal = new TaskCompletionSource<bool>();
            if (!string.IsNullOrEmpty(requestId))
            {
                lock (_httpRequests)
                {
                    _httpRequests[requestId] = userCts;
                }
                lock (_httpAbortSignals)
                {
                    _httpAbortSignals[requestId] = abortSignal;
                }
            }
            try
            {
                CancellationToken token = CancellationTokenSource.CreateLinkedTokenSource(userCts.Token, timeoutCts.Token).Token;
                Task<JToken> work = Task.Run(() => HttpFetchCoreAsync(uri, method, headers, body, bodyEncoding, responseType, timeoutMs, useProxy, followRedirects, maxBytes, token, userCts));
                int guardMs = (int)Math.Min(timeoutMs > 0 ? timeoutMs + 2500 : 60000, int.MaxValue);
                Task finished = await Task.WhenAny(work, Task.Delay(guardMs), abortSignal.Task).ConfigureAwait(true);
                if (finished == work)
                {
                    return await work.ConfigureAwait(true);
                }
                try
                {
                    userCts.Cancel();
                }
                catch
                {
                }
                if (finished == abortSignal.Task)
                {
                    return HttpError("Request aborted");
                }
                AppendLog("http: guard timeout for " + uri.Host);
                return HttpError("Request timed out after " + timeoutMs + " ms");
            }
            finally
            {
                if (!string.IsNullOrEmpty(requestId))
                {
                    lock (_httpRequests)
                    {
                        _httpRequests.Remove(requestId);
                    }
                    lock (_httpAbortSignals)
                    {
                        _httpAbortSignals.Remove(requestId);
                    }
                }
            }
        }

        /// <summary>
        /// Direct HTTP(S) fetch through System.Net.Http. Mirrors the WinRT path's request/response
        /// shape so the JS bridge sees the same JSON envelope.
        /// </summary>
        private async Task<JToken> NetHttpFetchCoreAsync(Uri uri, string method, JObject headers, string body, string bodyEncoding,
            string responseType, long timeoutMs, bool followRedirects, long maxBytes, CancellationToken token, CancellationTokenSource userCts)
        {
            NetHttpClient netClient = null;
            try
            {
                // A fresh handler/client per request: a stalled HTTPS host (e.g. a blocked lyric
                // API on startup) must never block later requests to other hosts. The shared
                // _netDirect client serialized handshakes and made every subsequent https:// call hang.
                var netHandler = new NetHttpClientHandler();
                netHandler.UseProxy = false;
                netHandler.AllowAutoRedirect = followRedirects;
                netHandler.AutomaticDecompression = NetDecompressionMethods.GZip | NetDecompressionMethods.Deflate;
                try { netHandler.CheckCertificateRevocationList = false; } catch { }
                try { netHandler.MaxConnectionsPerServer = 16; } catch { }
                netClient = new NetHttpClient(netHandler);
                netClient.Timeout = System.Threading.Timeout.InfiniteTimeSpan;
                using (var request = new NetHttpRequestMessage(new NetHttpMethod(method), uri))
                {
                    string contentType = null;
                    bool hasBody = body != null && method != "GET" && method != "HEAD";
                    if (headers != null && headers["content-type"] != null)
                    {
                        contentType = headers["content-type"].Type == JTokenType.String ? (string)headers["content-type"] : headers["content-type"].ToString(Formatting.None);
                    }
                    if (hasBody)
                    {
                        byte[] bodyBytes;
                        string enc = (bodyEncoding ?? "utf8").ToLowerInvariant();
                        if (enc == "base64") bodyBytes = Convert.FromBase64String(body ?? "");
                        else bodyBytes = Encoding.UTF8.GetBytes(body ?? "");
                        var content = new NetByteArrayContent(bodyBytes);
                        if (!string.IsNullOrEmpty(contentType))
                        {
                            content.Headers.TryAddWithoutValidation("Content-Type", contentType);
                        }
                        request.Content = content;
                    }
                    if (headers != null)
                    {
                        foreach (JProperty prop in headers.Properties())
                        {
                            string name = prop.Name;
                            if (name.Equals("content-type", StringComparison.OrdinalIgnoreCase) || name.Equals("content-length", StringComparison.OrdinalIgnoreCase))
                            {
                                continue;
                            }
                            string value = prop.Value == null || prop.Value.Type == JTokenType.Null
                                ? ""
                                : (prop.Value.Type == JTokenType.String ? (string)prop.Value : prop.Value.ToString(Formatting.None));
                            bool added = false;
                            try { added = request.Headers.TryAddWithoutValidation(name, value); } catch { }
                            if (!added && request.Content != null)
                            {
                                try { request.Content.Headers.TryAddWithoutValidation(name, value); } catch { }
                            }
                        }
                    }
                    if (headers == null || headers["user-agent"] == null)
                    {
                        try { request.Headers.TryAddWithoutValidation("User-Agent", DefaultUserAgent); } catch { }
                    }

                    AppendLog("http(net): send " + uri.Host);
                    using (NetHttpResponseMessage response = await netClient.SendAsync(request, NetHttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false))
                    {
                        AppendLog("http(net): headers " + uri.Host + " status=" + (int)response.StatusCode);
                        int status = (int)response.StatusCode;
                        string reason = response.ReasonPhrase ?? "";
                        string finalUrl = uri.AbsoluteUri;
                        try
                        {
                            if (response.RequestMessage != null && response.RequestMessage.RequestUri != null)
                            {
                                finalUrl = response.RequestMessage.RequestUri.AbsoluteUri;
                            }
                        }
                        catch
                        {
                        }
                        var respHeaders = new JObject();
                        try
                        {
                            foreach (KeyValuePair<string, IEnumerable<string>> header in response.Headers)
                            {
                                respHeaders[header.Key.ToLowerInvariant()] = string.Join(", ", header.Value);
                            }
                        }
                        catch
                        {
                        }
                        string contentTypeOut = "";
                        long? contentLength = null;
                        try
                        {
                            foreach (KeyValuePair<string, IEnumerable<string>> header in response.Content.Headers)
                            {
                                respHeaders[header.Key.ToLowerInvariant()] = string.Join(", ", header.Value);
                            }
                            if (response.Content.Headers.ContentType != null)
                            {
                                contentTypeOut = response.Content.Headers.ContentType.ToString();
                            }
                            contentLength = response.Content.Headers.ContentLength;
                        }
                        catch
                        {
                        }
                        if (contentLength.HasValue && contentLength.Value > maxBytes)
                        {
                            return HttpError("Response too large (" + contentLength.Value + " bytes; limit " + maxBytes + "). Use files.download for large files.");
                        }
                        byte[] bytes;
                        if (method == "HEAD" || status == 204 || status == 304)
                        {
                            bytes = new byte[0];
                        }
                        else
                        {
                            try
                            {
                                bytes = await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
                            }
                            catch (Exception ex)
                            {
                                if (token.IsCancellationRequested) throw new OperationCanceledException(token);
                                return HttpError("Failed to read response body: " + ex.Message);
                            }
                        }
                        if (bytes == null) bytes = new byte[0];
                        if (bytes.Length > maxBytes)
                        {
                            return HttpError("Response too large (" + bytes.Length + " bytes; limit " + maxBytes + "). Use files.download for large files.");
                        }
                        string encoding;
                        if (responseType == "base64") encoding = "base64";
                        else if (responseType == "text" || responseType == "utf8") encoding = "utf8";
                        else
                        {
                            string ctLower = (contentTypeOut ?? "").ToLowerInvariant();
                            bool textual = ctLower.Contains("text/") || ctLower.Contains("json") || ctLower.Contains("xml")
                                || ctLower.Contains("javascript") || ctLower.Contains("ecmascript") || ctLower.Contains("x-www-form-urlencoded")
                                || ctLower.Contains("graphql");
                            encoding = (textual || bytes.Length == 0) ? "utf8" : "base64";
                        }
                        string bodyText = encoding == "base64" ? Convert.ToBase64String(bytes) : Encoding.UTF8.GetString(bytes);
                        return new JObject
                        {
                            ["ok"] = status >= 200 && status < 300,
                            ["status"] = status,
                            ["statusText"] = reason,
                            ["url"] = finalUrl,
                            ["headers"] = respHeaders,
                            ["body"] = bodyText,
                            ["bodyEncoding"] = encoding,
                            ["size"] = bytes.Length,
                            ["contentType"] = contentTypeOut
                        };
                    }
                }
            }
            catch (OperationCanceledException)
            {
                if (userCts.IsCancellationRequested) return HttpError("Request aborted");
                return HttpError("Request timed out after " + timeoutMs + " ms");
            }
            catch (BridgeException)
            {
                throw;
            }
            catch (Exception ex)
            {
                AppendLog("http(net): exception for " + uri.Host + ": " + ex.Message);
                return HttpError("Network request failed: " + ex.Message);
            }
            finally
            {
                if (netClient != null)
                {
                    try { netClient.Dispose(); } catch { }
                }
            }
        }

        private async Task<JToken> HttpFetchCoreAsync(Uri uri, string method, JObject headers, string body, string bodyEncoding,
            string responseType, long timeoutMs, bool useProxy, bool followRedirects, long maxBytes, CancellationToken token, CancellationTokenSource userCts)
        {
            // Plain HTTP goes through WinRT (reliable for many concurrent cleartext requests).
            // HTTPS uses System.Net.Http; fetch-proxy normally downgrades to HTTP first and
            // only reaches this path when the HTTP attempt had no response at all.
            if (!useProxy && string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase))
            {
                return await NetHttpFetchCoreAsync(uri, method, headers, body, bodyEncoding, responseType, timeoutMs, followRedirects, maxBytes, token, userCts).ConfigureAwait(false);
            }
            // Per-request WinRT client/filter: a shared client caused every HTTPS request after
            // the first one to hang on this OS build (TLS session state in the shared handler).
            var localFilter = new HttpBaseProtocolFilter();
            localFilter.AllowAutoRedirect = followRedirects;
            localFilter.UseProxy = useProxy;
            HttpClient client = new HttpClient(localFilter);
            try
            {
                using (var request = new HttpRequestMessage(new HttpMethod(method), uri))
                {
                        string contentType = null;
                        bool hasBody = body != null && method != "GET" && method != "HEAD";
                        // Extract content-type first (needed to build content), then apply all headers.
                        if (headers != null && headers["content-type"] != null)
                        {
                            contentType = headers["content-type"].Type == JTokenType.String ? (string)headers["content-type"] : headers["content-type"].ToString(Formatting.None);
                        }
                        if (hasBody)
                        {
                            request.Content = BuildRequestBody(body, bodyEncoding, contentType);
                        }
                        ApplyRequestHeaders(request, headers, ref contentType);
                        if (headers == null || headers["user-agent"] == null)
                        {
                            try
                            {
                                request.Headers.TryAppendWithoutValidation("User-Agent", DefaultUserAgent);
                            }
                            catch
                            {
                            }
                        }
                        try { request.Headers.TryAppendWithoutValidation("Connection", "close"); } catch { }

                        using (HttpResponseMessage response = await client.SendRequestAsync(request, HttpCompletionOption.ResponseHeadersRead).AsTask(token).ConfigureAwait(false))
                        {
                            int status = (int)response.StatusCode;
                            AppendLog("http(winrt): headers " + uri.Host + " status=" + status);
                            string reason = response.ReasonPhrase ?? "";
                            string finalUrl = uri.AbsoluteUri;
                            try
                            {
                                if (response.RequestMessage != null && response.RequestMessage.RequestUri != null)
                                {
                                    finalUrl = response.RequestMessage.RequestUri.AbsoluteUri;
                                }
                            }
                            catch
                            {
                            }

                            var respHeaders = new JObject();
                            try
                            {
                                foreach (KeyValuePair<string, string> header in response.Headers)
                                {
                                    respHeaders[header.Key.ToLowerInvariant()] = header.Value;
                                }
                            }
                            catch
                            {
                            }
                            string contentTypeOut = "";
                            ulong? contentLength = null;
                            try
                            {
                                foreach (KeyValuePair<string, string> header in response.Content.Headers)
                                {
                                    respHeaders[header.Key.ToLowerInvariant()] = header.Value;
                                }
                                if (response.Content.Headers.ContentType != null)
                                {
                                    contentTypeOut = response.Content.Headers.ContentType.ToString();
                                }
                                contentLength = response.Content.Headers.ContentLength;
                            }
                            catch
                            {
                            }

                            if (contentLength.HasValue && contentLength.Value > (ulong)maxBytes)
                            {
                                return HttpError("Response too large (" + contentLength.Value + " bytes; limit " + maxBytes + "). Use files.download for large files.");
                            }

                            byte[] bytes;
                            if (method == "HEAD" || status == 204 || status == 304)
                            {
                                bytes = new byte[0];
                            }
                            else
                            {
                                try
                                {
                                    IBuffer buffer = await response.Content.ReadAsBufferAsync().AsTask(token).ConfigureAwait(false);
                                    CryptographicBuffer.CopyToByteArray(buffer, out bytes);
                                }
                                catch (Exception ex)
                                {
                                    if (token.IsCancellationRequested)
                                    {
                                        throw new OperationCanceledException(token);
                                    }
                                    return HttpError("Failed to read response body: " + ex.Message);
                                }
                            }
                            if (bytes == null)
                            {
                                bytes = new byte[0];
                            }
                            if (bytes.Length > maxBytes)
                            {
                                return HttpError("Response too large (" + bytes.Length + " bytes; limit " + maxBytes + "). Use files.download for large files.");
                            }

                            string encoding;
                            if (responseType == "base64")
                            {
                                encoding = "base64";
                            }
                            else if (responseType == "text" || responseType == "utf8")
                            {
                                encoding = "utf8";
                            }
                            else
                            {
                                string ctLower = (contentTypeOut ?? "").ToLowerInvariant();
                                bool textual = ctLower.Contains("text/") || ctLower.Contains("json") || ctLower.Contains("xml")
                                    || ctLower.Contains("javascript") || ctLower.Contains("ecmascript") || ctLower.Contains("x-www-form-urlencoded")
                                    || ctLower.Contains("graphql");
                                encoding = (textual || bytes.Length == 0) ? "utf8" : "base64";
                            }

                            string bodyText = encoding == "base64"
                                ? Convert.ToBase64String(bytes)
                                : Encoding.UTF8.GetString(bytes);

                            return new JObject
                            {
                                ["ok"] = status >= 200 && status < 300,
                                ["status"] = status,
                                ["statusText"] = reason,
                                ["url"] = finalUrl,
                                ["headers"] = respHeaders,
                                ["body"] = bodyText,
                                ["bodyEncoding"] = encoding,
                                ["size"] = bytes.Length,
                                ["contentType"] = contentTypeOut
                            };
                        }
                    }
                }
                catch (OperationCanceledException)
                {
                    if (userCts.IsCancellationRequested)
                    {
                        return HttpError("Request aborted");
                    }
                    return HttpError("Request timed out after " + timeoutMs + " ms");
                }
                catch (BridgeException)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    AppendLog("http: exception for " + uri.Host + ": " + ex.Message);
                    return HttpError("Network request failed: " + ex.Message);
                }
        }

        private JToken HandleHttpAbort(JObject p)
        {
            string requestId = GetString(p, "requestId", null);
            bool aborted = false;
            if (!string.IsNullOrEmpty(requestId))
            {
                CancellationTokenSource cts = null;
                TaskCompletionSource<bool> signal = null;
                lock (_httpRequests)
                {
                    _httpRequests.TryGetValue(requestId, out cts);
                }
                lock (_httpAbortSignals)
                {
                    _httpAbortSignals.TryGetValue(requestId, out signal);
                }
                if (cts != null)
                {
                    try
                    {
                        cts.Cancel();
                        aborted = true;
                    }
                    catch
                    {
                    }
                }
                if (signal != null)
                {
                    try
                    {
                        signal.TrySetResult(true);
                        aborted = true;
                    }
                    catch
                    {
                    }
                }
            }
            return new JObject { ["aborted"] = aborted, ["requestId"] = requestId ?? "" };
        }

        // ------------------------------------------------------------------------------------------------
        // files.download / files.cancelDownload
        // ------------------------------------------------------------------------------------------------

        private static string SanitizeFileName(string name)
        {
            if (string.IsNullOrWhiteSpace(name))
            {
                return "download.bin";
            }
            name = name.Trim().Trim('"');
            int slash = Math.Max(name.LastIndexOf('/'), name.LastIndexOf('\\'));
            if (slash >= 0)
            {
                name = name.Substring(slash + 1);
            }
            var sb = new StringBuilder(name.Length);
            char[] invalid = System.IO.Path.GetInvalidFileNameChars();
            foreach (char c in name)
            {
                sb.Append(Array.IndexOf(invalid, c) >= 0 || c < 32 ? '_' : c);
            }
            string result = sb.ToString().Trim().TrimEnd('.');
            if (result.Length == 0 || result == "." || result == "..")
            {
                return "download.bin";
            }
            if (result.Length > 120)
            {
                string ext = System.IO.Path.GetExtension(result);
                if (ext.Length > 20)
                {
                    ext = "";
                }
                result = result.Substring(0, 120 - ext.Length) + ext;
            }
            return result;
        }

        private static string NameFromUrl(Uri uri)
        {
            try
            {
                if (uri.Segments != null && uri.Segments.Length > 0)
                {
                    string last = uri.Segments[uri.Segments.Length - 1];
                    string decoded = Uri.UnescapeDataString(last).Trim('/');
                    if (!string.IsNullOrEmpty(decoded))
                    {
                        return SanitizeFileName(decoded);
                    }
                }
            }
            catch
            {
            }
            return "download.bin";
        }

        private static string NameFromResponse(HttpResponseMessage response, Uri uri, string suggestedName)
        {
            if (!string.IsNullOrWhiteSpace(suggestedName))
            {
                return SanitizeFileName(suggestedName);
            }
            try
            {
                HttpContentDispositionHeaderValue cd = response.Content.Headers.ContentDisposition;
                if (cd != null)
                {
                    string name = cd.FileNameStar;
                    if (string.IsNullOrWhiteSpace(name))
                    {
                        name = cd.FileName;
                    }
                    if (!string.IsNullOrWhiteSpace(name))
                    {
                        return SanitizeFileName(name);
                    }
                }
            }
            catch
            {
            }
            return NameFromUrl(uri);
        }

        private static async Task<StorageFile> CreateDownloadFileAsync(JObject p, string name, string jobId)
        {
            // Resolve the destination path. The path may be omitted (local:/downloads), a folder path
            // (trailing slash or existing folder) or an explicit file path.
            string explicitPath = GetString(p, "path", null);
            string folderId = GetString(p, "folderId", null);

            if (!string.IsNullOrEmpty(explicitPath))
            {
                string trimmed = explicitPath.TrimEnd(' ', '\t');
                bool folderHint = trimmed.EndsWith("/", StringComparison.Ordinal) || trimmed.EndsWith("\\", StringComparison.Ordinal);
                ResolvedPath rp = ParsePath(trimmed);
                if (folderHint)
                {
                    StorageFolder folder = await GetFolderAsync(rp, true);
                    return await folder.CreateFileAsync(name, CreationCollisionOption.ReplaceExisting);
                }
                StorageItemRef existing = await ResolveItemAsync(rp);
                if (existing != null && existing.IsFolder)
                {
                    return await existing.Folder.CreateFileAsync(name, CreationCollisionOption.ReplaceExisting);
                }
                StorageFile file = await GetFileAsync(rp, true, true);
                return file;
            }

            if (!string.IsNullOrEmpty(folderId))
            {
                ResolvedPath folderRp = ParsePath(folderId);
                StorageFolder folder = await GetFolderAsync(folderRp, true);
                return await folder.CreateFileAsync(name, CreationCollisionOption.ReplaceExisting);
            }

            ResolvedPath downloadsRp = ParsePath("local:/downloads");
            StorageFolder downloads = await GetFolderAsync(downloadsRp, true);
            return await downloads.CreateFileAsync(name, CreationCollisionOption.ReplaceExisting);
        }

        private static string VirtualPathForDownload(JObject p, StorageFile file)
        {
            string explicitPath = GetString(p, "path", null);
            string folderId = GetString(p, "folderId", null);
            if (!string.IsNullOrEmpty(explicitPath))
            {
                string trimmed = explicitPath.TrimEnd(' ', '\t');
                ResolvedPath rp = ParsePath(trimmed);
                if (trimmed.EndsWith("/", StringComparison.Ordinal) || trimmed.EndsWith("\\", StringComparison.Ordinal))
                {
                    return rp.VirtualPath.TrimEnd('/') + "/" + file.Name;
                }
                // Explicit path may have pointed at an existing folder; detect by comparing the leaf.
                if (rp.LeafName != file.Name)
                {
                    return rp.VirtualPath.TrimEnd('/') + "/" + file.Name;
                }
                return rp.VirtualPath;
            }
            if (!string.IsNullOrEmpty(folderId))
            {
                ResolvedPath folderRp = ParsePath(folderId);
                return folderRp.VirtualPath.TrimEnd('/') + "/" + file.Name;
            }
            return "local:/downloads/" + file.Name;
        }

        private async Task<JToken> HandleFilesDownloadAsync(JObject p)
        {
            string url = GetString(p, "url", null);
            if (string.IsNullOrWhiteSpace(url))
            {
                throw new BridgeException("EINVAL", "files.download requires 'url'.");
            }
            Uri uri;
            if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out uri) || (uri.Scheme != "http" && uri.Scheme != "https"))
            {
                throw new BridgeException("EINVAL", "files.download only supports absolute http/https URLs.");
            }

            string jobId = GetString(p, "jobId", null);
            if (string.IsNullOrWhiteSpace(jobId))
            {
                jobId = "dl-" + Guid.NewGuid().ToString("N");
            }
            string suggestedName = GetString(p, "suggestedName", null);
            long timeoutMs = GetLong(p, "timeoutMs", 0);
            bool useProxy = GetBool(p, "useProxy", false);
            JObject headers = p["headers"] as JObject;

            var job = new DownloadJob { JobId = jobId, Cancel = new CancellationTokenSource() };
            if (timeoutMs > 0)
            {
                job.Cancel.CancelAfter(TimeSpan.FromMilliseconds(Math.Min(timeoutMs, int.MaxValue)));
            }
            lock (_downloads)
            {
                _downloads[jobId] = job;
            }

            StorageFile destFile = null;
            bool completed = false;
            try
            {
                var filter = new HttpBaseProtocolFilter();
                filter.AllowAutoRedirect = true;
                filter.UseProxy = useProxy;
                using (var client = new HttpClient(filter))
                using (var request = new HttpRequestMessage(HttpMethod.Get, uri))
                {
                    string contentType = null;
                    ApplyRequestHeaders(request, headers, ref contentType);
                    if (headers == null || headers["user-agent"] == null)
                    {
                        try
                        {
                            request.Headers.TryAppendWithoutValidation("User-Agent", DefaultUserAgent);
                        }
                        catch
                        {
                        }
                    }

                    using (HttpResponseMessage response = await client.SendRequestAsync(request, HttpCompletionOption.ResponseHeadersRead).AsTask(job.Cancel.Token).ConfigureAwait(true))
                    {
                        int status = (int)response.StatusCode;
                        string name = NameFromResponse(response, uri, suggestedName);
                        if (status < 200 || status >= 300)
                        {
                            return new JObject
                            {
                                ["statusCode"] = status,
                                ["bytesWritten"] = 0,
                                ["path"] = JValue.CreateNull(),
                                ["name"] = name,
                                ["jobId"] = jobId,
                                ["error"] = "HTTP " + status + " " + (response.ReasonPhrase ?? "")
                            };
                        }

                        destFile = await CreateDownloadFileAsync(p, name, jobId).ConfigureAwait(true);
                        string virtualPath = VirtualPathForDownload(p, destFile);
                        long? contentLength = null;
                        try
                        {
                            if (response.Content.Headers.ContentLength.HasValue)
                            {
                                contentLength = (long)response.Content.Headers.ContentLength.Value;
                            }
                        }
                        catch
                        {
                        }

                        long total = 0;
                        var sw = Stopwatch.StartNew();
                        long lastReport = 0;

                        using (IInputStream input = await response.Content.ReadAsInputStreamAsync().AsTask(job.Cancel.Token).ConfigureAwait(true))
                        using (IRandomAccessStream fileStream = await destFile.OpenAsync(FileAccessMode.ReadWrite).AsTask().ConfigureAwait(true))
                        {
                            fileStream.Size = 0;
                            using (IOutputStream output = fileStream.GetOutputStreamAt(0))
                            {
                                var writer = new DataWriter(output);
                                var reader = new DataReader(input);
                                try
                                {
                                    while (true)
                                    {
                                        job.Cancel.Token.ThrowIfCancellationRequested();
                                        uint loaded = await reader.LoadAsync(DownloadChunkSize).AsTask(job.Cancel.Token).ConfigureAwait(true);
                                        if (loaded == 0)
                                        {
                                            break;
                                        }
                                        byte[] chunk = new byte[loaded];
                                        reader.ReadBytes(chunk);
                                        writer.WriteBytes(chunk);
                                        await writer.StoreAsync().AsTask(job.Cancel.Token).ConfigureAwait(true);
                                        total += loaded;

                                        long now = sw.ElapsedMilliseconds;
                                        if (now - lastReport >= DownloadProgressIntervalMs)
                                        {
                                            lastReport = now;
                                            var progress = new JObject
                                            {
                                                ["jobId"] = jobId,
                                                ["bytesWritten"] = total,
                                                ["contentLength"] = contentLength.HasValue ? (JToken)contentLength.Value : JValue.CreateNull()
                                            };
                                            _ = EmitEventAsync("download.progress", progress);
                                        }
                                    }
                                    await writer.FlushAsync().AsTask(job.Cancel.Token).ConfigureAwait(true);
                                }
                                finally
                                {
                                    try
                                    {
                                        writer.DetachStream();
                                    }
                                    catch
                                    {
                                    }
                                    try
                                    {
                                        reader.DetachStream();
                                    }
                                    catch
                                    {
                                    }
                                }
                            }
                        }

                        completed = true;
                        var finalProgress = new JObject
                        {
                            ["jobId"] = jobId,
                            ["bytesWritten"] = total,
                            ["contentLength"] = contentLength.HasValue ? (JToken)contentLength.Value : JValue.CreateNull()
                        };
                        _ = EmitEventAsync("download.progress", finalProgress);

                        return new JObject
                        {
                            ["statusCode"] = status,
                            ["bytesWritten"] = total,
                            ["path"] = virtualPath,
                            ["name"] = destFile.Name,
                            ["jobId"] = jobId,
                            ["contentLength"] = contentLength.HasValue ? (JToken)contentLength.Value : JValue.CreateNull()
                        };
                    }
                }
            }
            catch (OperationCanceledException)
            {
                bool timedOut = timeoutMs > 0 && job.Cancel.IsCancellationRequested;
                return new JObject
                {
                    ["statusCode"] = 0,
                    ["bytesWritten"] = 0,
                    ["path"] = JValue.CreateNull(),
                    ["name"] = suggestedName ?? "",
                    ["jobId"] = jobId,
                    ["cancelled"] = true,
                    ["error"] = timedOut ? "Download cancelled or timed out" : "Download cancelled"
                };
            }
            catch (BridgeException ex)
            {
                return new JObject
                {
                    ["statusCode"] = 0,
                    ["bytesWritten"] = 0,
                    ["path"] = JValue.CreateNull(),
                    ["name"] = suggestedName ?? "",
                    ["jobId"] = jobId,
                    ["error"] = ex.Message
                };
            }
            catch (Exception ex)
            {
                return new JObject
                {
                    ["statusCode"] = 0,
                    ["bytesWritten"] = 0,
                    ["path"] = JValue.CreateNull(),
                    ["name"] = suggestedName ?? "",
                    ["jobId"] = jobId,
                    ["error"] = "Download failed: " + ex.Message
                };
            }
            finally
            {
                lock (_downloads)
                {
                    DownloadJob existing;
                    if (_downloads.TryGetValue(jobId, out existing) && ReferenceEquals(existing, job))
                    {
                        _downloads.Remove(jobId);
                    }
                }
                if (!completed && destFile != null)
                {
                    try
                    {
                        await destFile.DeleteAsync(StorageDeleteOption.PermanentDelete).AsTask().ConfigureAwait(true);
                    }
                    catch
                    {
                    }
                }
                try
                {
                    job.Cancel.Dispose();
                }
                catch
                {
                }
            }
        }

        private Task<JToken> HandleFilesCancelDownloadAsync(JObject p)
        {
            string jobId = GetString(p, "jobId", null);
            bool cancelled = false;
            if (!string.IsNullOrEmpty(jobId))
            {
                DownloadJob job = null;
                lock (_downloads)
                {
                    _downloads.TryGetValue(jobId, out job);
                }
                if (job != null)
                {
                    try
                    {
                        job.Cancel.Cancel();
                        cancelled = true;
                    }
                    catch
                    {
                    }
                }
            }
            return Task.FromResult<JToken>(new JObject { ["cancelled"] = cancelled, ["jobId"] = jobId ?? "" });
        }
    }
}
