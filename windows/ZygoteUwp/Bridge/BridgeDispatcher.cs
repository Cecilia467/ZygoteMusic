using System;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace ZygoteUwp
{
    /// <summary>Error surfaced to the web app as {ok:false, error:{code,message}}.</summary>
    internal sealed class BridgeException : Exception
    {
        public string Code { get; private set; }

        public BridgeException(string code, string message) : base(message)
        {
            Code = code;
        }
    }

    /// <summary>
    /// Transport-agnostic JSON-RPC style dispatcher for the WebView bridge.
    /// Request:  {id, method, params}
    /// Response: {id, ok:true, result} | {id, ok:false, error:{code, message}}
    /// Event:    {event, payload}
    /// </summary>
    internal sealed class BridgeDispatcher
    {
        private readonly Dictionary<string, Func<JObject, Task<JToken>>> _handlers =
            new Dictionary<string, Func<JObject, Task<JToken>>>(StringComparer.Ordinal);
        private readonly Func<string, Task> _send;
        private readonly Action<string> _log;

        public BridgeDispatcher(Func<string, Task> send, Action<string> log)
        {
            _send = send;
            _log = log;
        }

        public void Register(string method, Func<JObject, Task<JToken>> handler)
        {
            _handlers[method] = handler;
        }

        public bool HasHandler(string method)
        {
            return _handlers.ContainsKey(method);
        }

        public async Task HandleNotifyAsync(string raw)
        {
            string id = null;
            JToken idToken = null;
            try
            {
                if (string.IsNullOrWhiteSpace(raw))
                {
                    return;
                }

                JObject request;
                try
                {
                    request = JObject.Parse(raw);
                }
                catch (Exception ex)
                {
                    _log("bridge: invalid JSON request: " + ex.Message);
                    return;
                }

                idToken = request["id"];
                if (idToken != null && idToken.Type != JTokenType.Null)
                {
                    id = idToken.Type == JTokenType.String ? (string)idToken : idToken.ToString(Formatting.None);
                }

                string method = request["method"] != null && request["method"].Type == JTokenType.String
                    ? (string)request["method"]
                    : null;
                JObject parameters = request["params"] as JObject ?? new JObject();

                if (string.IsNullOrEmpty(method))
                {
                    await SendErrorAsync(idToken, id, "EINVAL", "Missing bridge method.").ConfigureAwait(true);
                    return;
                }

                Func<JObject, Task<JToken>> handler;
                if (!_handlers.TryGetValue(method, out handler))
                {
                    _log("bridge: unknown method " + method);
                    await SendErrorAsync(idToken, id, "ENOSUCHMETHOD", "Unknown bridge method: " + method).ConfigureAwait(true);
                    return;
                }

                _log("bridge: request " + method + " id=" + (id ?? "null"));
                JToken result;
                try
                {
                    result = await handler(parameters).ConfigureAwait(true);
                }
                catch (BridgeException bex)
                {
                    _log("bridge: " + method + " -> error " + bex.Code + ": " + bex.Message);
                    await SendErrorAsync(idToken, id, bex.Code, bex.Message).ConfigureAwait(true);
                    return;
                }
                catch (Exception ex)
                {
                    _log("bridge: " + method + " failed: " + ex);
                    await SendErrorAsync(idToken, id, "EINTERNAL", ex.Message).ConfigureAwait(true);
                    return;
                }

                if (idToken != null && idToken.Type != JTokenType.Null)
                {
                    var response = new JObject
                    {
                        ["id"] = idToken.DeepClone(),
                        ["ok"] = true,
                        ["result"] = result ?? JValue.CreateNull()
                    };
                    string responseJson = response.ToString(Formatting.None);
                    _log("bridge: " + method + " -> ok (" + responseJson.Length + " chars)");
                    await _send(responseJson).ConfigureAwait(true);
                }
            }
            catch (Exception ex)
            {
                _log("bridge: unhandled dispatch error: " + ex);
                try
                {
                    await SendErrorAsync(idToken, id, "EINTERNAL", ex.Message).ConfigureAwait(true);
                }
                catch
                {
                    // Nothing else we can do.
                }
            }
        }

        private Task SendErrorAsync(JToken idToken, string id, string code, string message)
        {
            if (idToken == null || idToken.Type == JTokenType.Null)
            {
                return Task.CompletedTask;
            }

            var response = new JObject
            {
                ["id"] = idToken.DeepClone(),
                ["ok"] = false,
                ["error"] = new JObject
                {
                    ["code"] = code ?? "EINTERNAL",
                    ["message"] = message ?? "Unknown bridge error."
                }
            };
            return _send(response.ToString(Formatting.None));
        }
    }
}
