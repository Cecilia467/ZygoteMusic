using System;
using System.Text;
using System.Threading.Tasks;

namespace ZygoteUwp
{
    /// <summary>
    /// Text codec bridge (text.*). Used by the web metadata reader to decode legacy
    /// Chinese tags: ID3v1 fields and ID3v2 encoding-0 ("ISO-8859-1") text are written
    /// as GBK/GB2312 bytes by many taggers, which the WebView's UTF-8/Latin-1 decoders
    /// cannot read correctly.
    ///
    /// text.decode
    ///   params: { data: base64 string, encoding?: string }
    ///     encoding: gbk | gb2312 | gb18030 | big5 | shift_jis | euc-kr |
    ///               windows-1252 | utf-8 | utf-16le | utf-16be   (default: gbk)
    ///   result: { text: string, encoding: string, bytes: number }
    ///
    /// Register by calling RegisterTextHandlers() from BridgeHost.RegisterHandlers()
    /// and add BridgeHost.Text.cs to ZygoteUwp.csproj. GBK (code page 936) and
    /// GB18030 (54936) need the CodePagesEncodingProvider; it is registered lazily.
    /// </summary>
    internal sealed partial class BridgeHost
    {
        private static readonly object TextEncodingGate = new object();
        private static bool _textEncodingProviderRegistered;

        private void RegisterTextHandlers()
        {
            RegAsync("text.decode", HandleTextDecodeAsync);
        }

        private static void EnsureTextEncodingProvider()
        {
            if (_textEncodingProviderRegistered) return;
            lock (TextEncodingGate)
            {
                if (_textEncodingProviderRegistered) return;
                try
                {
                    Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
                }
                catch
                {
                    // Older runtimes may already have the code pages available without a provider.
                }
                _textEncodingProviderRegistered = true;
            }
        }

        private static string NormalizeTextEncodingName(string name)
        {
            string key = (name ?? "").Trim().ToLowerInvariant().Replace("_", "-");
            switch (key)
            {
                case "":
                case "gbk":
                case "cp936":
                case "ms936":
                case "windows-936":
                case "x-gbk":
                case "gb2312":
                case "gb-2312":
                case "csgb2312":
                    return "gbk";
                case "gb18030":
                    return "gb18030";
                case "big5":
                case "cp950":
                    return "big5";
                case "shift-jis":
                case "sjis":
                case "cp932":
                    return "shift_jis";
                case "euc-kr":
                case "cp949":
                    return "euc-kr";
                case "windows-1252":
                case "cp1252":
                    return "windows-1252";
                case "iso-8859-1":
                case "latin1":
                case "latin-1":
                    return "iso-8859-1";
                case "utf-8":
                case "utf8":
                    return "utf-8";
                case "utf-16le":
                case "utf16le":
                    return "utf-16le";
                case "utf-16be":
                case "utf16be":
                    return "utf-16be";
                default:
                    return key;
            }
        }

        private static Encoding CreateTextEncoding(string normalized)
        {
            switch (normalized)
            {
                case "gbk":
                    EnsureTextEncodingProvider();
                    return Encoding.GetEncoding(936, EncoderFallback.ReplacementFallback, new DecoderReplacementFallback("\uFFFD"));
                case "gb18030":
                    EnsureTextEncodingProvider();
                    return Encoding.GetEncoding(54936, EncoderFallback.ReplacementFallback, new DecoderReplacementFallback("\uFFFD"));
                case "big5":
                    EnsureTextEncodingProvider();
                    return Encoding.GetEncoding(950, EncoderFallback.ReplacementFallback, new DecoderReplacementFallback("\uFFFD"));
                case "shift_jis":
                    EnsureTextEncodingProvider();
                    return Encoding.GetEncoding(932, EncoderFallback.ReplacementFallback, new DecoderReplacementFallback("\uFFFD"));
                case "euc-kr":
                    EnsureTextEncodingProvider();
                    return Encoding.GetEncoding(949, EncoderFallback.ReplacementFallback, new DecoderReplacementFallback("\uFFFD"));
                case "windows-1252":
                    EnsureTextEncodingProvider();
                    return Encoding.GetEncoding(1252);
                case "iso-8859-1":
                    EnsureTextEncodingProvider();
                    return Encoding.GetEncoding(28591);
                case "utf-8":
                    return new UTF8Encoding(false, false);
                case "utf-16le":
                    return Encoding.Unicode;
                case "utf-16be":
                    return Encoding.BigEndianUnicode;
                default:
                    return null;
            }
        }

        private Task<JToken> HandleTextDecodeAsync(JObject p)
        {
            string data = GetString(p, "data", null);
            if (data == null)
            {
                throw new BridgeException("EINVAL", "text.decode requires base64 'data'.");
            }
            string requested = GetString(p, "encoding", "gbk");
            string normalized = NormalizeTextEncodingName(requested);
            Encoding encoding;
            try
            {
                encoding = CreateTextEncoding(normalized);
            }
            catch (Exception ex)
            {
                throw new BridgeException("ENOTSUP", "text.decode: encoding '" + normalized + "' is not available: " + ex.Message);
            }
            if (encoding == null)
            {
                throw new BridgeException("EINVAL", "text.decode: unsupported encoding '" + requested + "'.");
            }
            byte[] bytes;
            try
            {
                bytes = Convert.FromBase64String(data);
            }
            catch (FormatException)
            {
                throw new BridgeException("EINVAL", "text.decode: 'data' is not valid base64.");
            }
            string text = encoding.GetString(bytes);
            return Task.FromResult<JToken>(new JObject
            {
                ["text"] = text,
                ["encoding"] = normalized,
                ["bytes"] = bytes.Length
            });
        }
    }
}
