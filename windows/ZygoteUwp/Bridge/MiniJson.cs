using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace ZygoteUwp
{
    // A small, dependency-free JSON DOM used by the bridge.
    //
    // Why not Newtonsoft.Json? Newtonsoft.Json 11.0.2, 12.0.3 and 13.0.3 all fail in this UWP
    // process with "MethodAccessException: ... EnumUtils.InitializeValuesAndNames ... Enumerable.Cast<
    // EnumMemberAttribute>" when JToken.ToString() first initialises JsonWriter. Windows.Data.Json is
    // usable but awkward for dynamic shapes; this DOM is self-contained and behaves identically in
    // Debug (CoreCLR) and Release on desktop and Windows 10 Mobile.

    internal enum JTokenType
    {
        Null,
        Object,
        Array,
        Integer,
        Float,
        String,
        Boolean
    }

    internal enum Formatting
    {
        None,
        Indented
    }

    internal abstract class JToken
    {
        public abstract JTokenType Type { get; }

        public abstract JToken DeepClone();

        public abstract void WriteTo(StringBuilder sb);

        /// <summary>Compact JSON representation of this token.</summary>
        public string ToString(Formatting formatting)
        {
            var sb = new StringBuilder();
            WriteTo(sb);
            return sb.ToString();
        }

        /// <summary>Raw text for primitives, JSON for objects/arrays (mirrors Newtonsoft's JToken.ToString()).</summary>
        public override string ToString()
        {
            var value = this as JValue;
            if (value != null)
            {
                object raw = value.Value;
                if (raw == null)
                {
                    return "";
                }
                if (raw is string)
                {
                    return (string)raw;
                }
                if (raw is bool)
                {
                    return ((bool)raw) ? "true" : "false";
                }
                if (raw is long)
                {
                    return ((long)raw).ToString(CultureInfo.InvariantCulture);
                }
                if (raw is int)
                {
                    return ((int)raw).ToString(CultureInfo.InvariantCulture);
                }
                if (raw is double)
                {
                    return ((double)raw).ToString("R", CultureInfo.InvariantCulture);
                }
            }
            return ToString(Formatting.None);
        }

        public static implicit operator JToken(string value)
        {
            return value == null ? (JToken)JValue.CreateNull() : new JValue(value);
        }

        public static implicit operator JToken(bool value)
        {
            return new JValue(value);
        }

        public static implicit operator JToken(int value)
        {
            return new JValue((long)value);
        }

        public static implicit operator JToken(long value)
        {
            return new JValue(value);
        }

        public static implicit operator JToken(double value)
        {
            return new JValue(value);
        }

        public static explicit operator string(JToken value)
        {
            if (value == null)
            {
                return null;
            }
            var jv = value as JValue;
            if (jv != null)
            {
                object raw = jv.Value;
                if (raw == null)
                {
                    return null;
                }
                if (raw is string)
                {
                    return (string)raw;
                }
                return jv.ToString();
            }
            return value.ToString(Formatting.None);
        }

        public static explicit operator bool(JToken value)
        {
            var jv = value as JValue;
            if (jv != null && jv.Value is bool)
            {
                return (bool)jv.Value;
            }
            if (jv != null && jv.Value is string)
            {
                bool b;
                if (bool.TryParse((string)jv.Value, out b))
                {
                    return b;
                }
            }
            return false;
        }

        public static explicit operator long(JToken value)
        {
            var jv = value as JValue;
            if (jv != null)
            {
                if (jv.Value is long)
                {
                    return (long)jv.Value;
                }
                if (jv.Value is int)
                {
                    return (int)jv.Value;
                }
                if (jv.Value is double)
                {
                    return (long)(double)jv.Value;
                }
                long l;
                if (jv.Value is string && long.TryParse((string)jv.Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out l))
                {
                    return l;
                }
            }
            return 0;
        }

        public static explicit operator double(JToken value)
        {
            var jv = value as JValue;
            if (jv != null)
            {
                if (jv.Value is double)
                {
                    return (double)jv.Value;
                }
                if (jv.Value is long)
                {
                    return (long)jv.Value;
                }
                if (jv.Value is int)
                {
                    return (int)jv.Value;
                }
                double d;
                if (jv.Value is string && double.TryParse((string)jv.Value, NumberStyles.Float, CultureInfo.InvariantCulture, out d))
                {
                    return d;
                }
            }
            return 0;
        }
    }

    internal sealed class JProperty
    {
        public string Name { get; private set; }
        public JToken Value { get; private set; }

        public JProperty(string name, JToken value)
        {
            Name = name;
            Value = value;
        }
    }

    internal sealed class JValue : JToken
    {
        private readonly object _value;

        public JValue(object value)
        {
            _value = value;
        }

        public object Value
        {
            get { return _value; }
        }

        public static JValue CreateNull()
        {
            return new JValue(null);
        }

        public override JTokenType Type
        {
            get
            {
                if (_value == null)
                {
                    return JTokenType.Null;
                }
                if (_value is string)
                {
                    return JTokenType.String;
                }
                if (_value is bool)
                {
                    return JTokenType.Boolean;
                }
                if (_value is long || _value is int)
                {
                    return JTokenType.Integer;
                }
                if (_value is double || _value is float)
                {
                    return JTokenType.Float;
                }
                return JTokenType.String;
            }
        }

        public override JToken DeepClone()
        {
            return new JValue(_value);
        }

        public override void WriteTo(StringBuilder sb)
        {
            JsonText.WriteValue(sb, _value);
        }
    }

    internal sealed class JObject : JToken
    {
        private readonly List<string> _order = new List<string>();
        private readonly Dictionary<string, JToken> _values = new Dictionary<string, JToken>(StringComparer.Ordinal);

        public override JTokenType Type
        {
            get { return JTokenType.Object; }
        }

        public JToken this[string key]
        {
            get
            {
                JToken value;
                return _values.TryGetValue(key, out value) ? value : null;
            }
            set
            {
                if (key == null)
                {
                    throw new ArgumentNullException("key");
                }
                JToken stored = value ?? JValue.CreateNull();
                if (!_values.ContainsKey(key))
                {
                    _order.Add(key);
                }
                _values[key] = stored;
            }
        }

        public int Count
        {
            get { return _order.Count; }
        }

        public bool ContainsKey(string key)
        {
            return _values.ContainsKey(key);
        }

        public IEnumerable<JProperty> Properties()
        {
            foreach (string key in _order)
            {
                yield return new JProperty(key, _values[key]);
            }
        }

        public static JObject Parse(string json)
        {
            JToken token = JsonText.Parse(json);
            var obj = token as JObject;
            if (obj == null)
            {
                throw new FormatException("JSON root is not an object.");
            }
            return obj;
        }

        public override JToken DeepClone()
        {
            var clone = new JObject();
            foreach (string key in _order)
            {
                clone[key] = _values[key].DeepClone();
            }
            return clone;
        }

        public override void WriteTo(StringBuilder sb)
        {
            sb.Append('{');
            bool first = true;
            foreach (string key in _order)
            {
                if (!first)
                {
                    sb.Append(',');
                }
                first = false;
                JsonText.WriteString(sb, key);
                sb.Append(':');
                _values[key].WriteTo(sb);
            }
            sb.Append('}');
        }
    }

    internal sealed class JArray : JToken, IEnumerable<JToken>
    {
        private readonly List<JToken> _items = new List<JToken>();

        public JArray()
        {
        }

        public JArray(params JToken[] items)
        {
            if (items != null)
            {
                foreach (JToken item in items)
                {
                    Add(item);
                }
            }
        }

        public override JTokenType Type
        {
            get { return JTokenType.Array; }
        }

        public int Count
        {
            get { return _items.Count; }
        }

        public JToken this[int index]
        {
            get { return _items[index]; }
            set { _items[index] = value ?? JValue.CreateNull(); }
        }

        public void Add(JToken item)
        {
            _items.Add(item ?? JValue.CreateNull());
        }

        public IEnumerator<JToken> GetEnumerator()
        {
            return _items.GetEnumerator();
        }

        IEnumerator IEnumerable.GetEnumerator()
        {
            return GetEnumerator();
        }

        public override JToken DeepClone()
        {
            var clone = new JArray();
            foreach (JToken item in _items)
            {
                clone.Add(item.DeepClone());
            }
            return clone;
        }

        public override void WriteTo(StringBuilder sb)
        {
            sb.Append('[');
            for (int i = 0; i < _items.Count; i++)
            {
                if (i > 0)
                {
                    sb.Append(',');
                }
                _items[i].WriteTo(sb);
            }
            sb.Append(']');
        }
    }

    /// <summary>JSON text writer helpers shared by the DOM and parser.</summary>
    internal static class JsonText
    {
        public static void WriteString(StringBuilder sb, string value)
        {
            sb.Append('"');
            if (value != null)
            {
                foreach (char c in value)
                {
                    switch (c)
                    {
                        case '"':
                            sb.Append("\\\"");
                            break;
                        case '\\':
                            sb.Append("\\\\");
                            break;
                        case '\b':
                            sb.Append("\\b");
                            break;
                        case '\f':
                            sb.Append("\\f");
                            break;
                        case '\n':
                            sb.Append("\\n");
                            break;
                        case '\r':
                            sb.Append("\\r");
                            break;
                        case '\t':
                            sb.Append("\\t");
                            break;
                        default:
                            if (c < 0x20 || c == '\u2028' || c == '\u2029')
                            {
                                sb.Append("\\u");
                                sb.Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                            }
                            else
                            {
                                sb.Append(c);
                            }
                            break;
                    }
                }
            }
            sb.Append('"');
        }

        public static void WriteValue(StringBuilder sb, object raw)
        {
            if (raw == null)
            {
                sb.Append("null");
                return;
            }
            if (raw is string)
            {
                WriteString(sb, (string)raw);
                return;
            }
            if (raw is bool)
            {
                sb.Append(((bool)raw) ? "true" : "false");
                return;
            }
            if (raw is long)
            {
                sb.Append(((long)raw).ToString(CultureInfo.InvariantCulture));
                return;
            }
            if (raw is int)
            {
                sb.Append(((int)raw).ToString(CultureInfo.InvariantCulture));
                return;
            }
            if (raw is double)
            {
                double d = (double)raw;
                if (double.IsNaN(d) || double.IsInfinity(d))
                {
                    sb.Append("null");
                }
                else
                {
                    sb.Append(d.ToString("R", CultureInfo.InvariantCulture));
                }
                return;
            }
            if (raw is float)
            {
                float f = (float)raw;
                if (float.IsNaN(f) || float.IsInfinity(f))
                {
                    sb.Append("null");
                }
                else
                {
                    sb.Append(f.ToString("R", CultureInfo.InvariantCulture));
                }
                return;
            }
            WriteString(sb, raw.ToString());
        }

        public static JToken Parse(string json)
        {
            if (json == null)
            {
                throw new FormatException("JSON input is null.");
            }
            int pos = 0;
            SkipWhitespace(json, ref pos);
            JToken value = ParseValue(json, ref pos, 0);
            SkipWhitespace(json, ref pos);
            if (pos != json.Length)
            {
                throw new FormatException("Unexpected trailing characters in JSON at position " + pos + ".");
            }
            return value;
        }

        private static void SkipWhitespace(string s, ref int pos)
        {
            while (pos < s.Length)
            {
                char c = s[pos];
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\uFEFF')
                {
                    pos++;
                }
                else
                {
                    break;
                }
            }
        }

        private static JToken ParseValue(string s, ref int pos, int depth)
        {
            if (depth > 128)
            {
                throw new FormatException("JSON nesting is too deep.");
            }
            if (pos >= s.Length)
            {
                throw new FormatException("Unexpected end of JSON input.");
            }
            char c = s[pos];
            switch (c)
            {
                case '{':
                    return ParseObject(s, ref pos, depth);
                case '[':
                    return ParseArray(s, ref pos, depth);
                case '"':
                    return new JValue(ParseString(s, ref pos));
                case 't':
                    ExpectLiteral(s, ref pos, "true");
                    return new JValue(true);
                case 'f':
                    ExpectLiteral(s, ref pos, "false");
                    return new JValue(false);
                case 'n':
                    ExpectLiteral(s, ref pos, "null");
                    return JValue.CreateNull();
                default:
                    if (c == '-' || (c >= '0' && c <= '9'))
                    {
                        return ParseNumber(s, ref pos);
                    }
                    throw new FormatException("Unexpected character '" + c + "' in JSON at position " + pos + ".");
            }
        }

        private static void ExpectLiteral(string s, ref int pos, string literal)
        {
            if (pos + literal.Length > s.Length || string.CompareOrdinal(s, pos, literal, 0, literal.Length) != 0)
            {
                throw new FormatException("Invalid JSON literal at position " + pos + ".");
            }
            pos += literal.Length;
        }

        private static JObject ParseObject(string s, ref int pos, int depth)
        {
            var obj = new JObject();
            pos++; // {
            SkipWhitespace(s, ref pos);
            if (pos < s.Length && s[pos] == '}')
            {
                pos++;
                return obj;
            }
            while (true)
            {
                SkipWhitespace(s, ref pos);
                if (pos >= s.Length || s[pos] != '"')
                {
                    throw new FormatException("Expected a property name in JSON object at position " + pos + ".");
                }
                string key = ParseString(s, ref pos);
                SkipWhitespace(s, ref pos);
                if (pos >= s.Length || s[pos] != ':')
                {
                    throw new FormatException("Expected ':' in JSON object at position " + pos + ".");
                }
                pos++;
                SkipWhitespace(s, ref pos);
                obj[key] = ParseValue(s, ref pos, depth + 1);
                SkipWhitespace(s, ref pos);
                if (pos >= s.Length)
                {
                    throw new FormatException("Unterminated JSON object.");
                }
                if (s[pos] == ',')
                {
                    pos++;
                    continue;
                }
                if (s[pos] == '}')
                {
                    pos++;
                    return obj;
                }
                throw new FormatException("Expected ',' or '}' in JSON object at position " + pos + ".");
            }
        }

        private static JArray ParseArray(string s, ref int pos, int depth)
        {
            var arr = new JArray();
            pos++; // [
            SkipWhitespace(s, ref pos);
            if (pos < s.Length && s[pos] == ']')
            {
                pos++;
                return arr;
            }
            while (true)
            {
                SkipWhitespace(s, ref pos);
                arr.Add(ParseValue(s, ref pos, depth + 1));
                SkipWhitespace(s, ref pos);
                if (pos >= s.Length)
                {
                    throw new FormatException("Unterminated JSON array.");
                }
                if (s[pos] == ',')
                {
                    pos++;
                    continue;
                }
                if (s[pos] == ']')
                {
                    pos++;
                    return arr;
                }
                throw new FormatException("Expected ',' or ']' in JSON array at position " + pos + ".");
            }
        }

        private static string ParseString(string s, ref int pos)
        {
            var sb = new StringBuilder();
            pos++; // opening quote
            while (true)
            {
                if (pos >= s.Length)
                {
                    throw new FormatException("Unterminated JSON string.");
                }
                char c = s[pos++];
                if (c == '"')
                {
                    return sb.ToString();
                }
                if (c != '\\')
                {
                    sb.Append(c);
                    continue;
                }
                if (pos >= s.Length)
                {
                    throw new FormatException("Unterminated JSON escape sequence.");
                }
                char esc = s[pos++];
                switch (esc)
                {
                    case '"':
                        sb.Append('"');
                        break;
                    case '\\':
                        sb.Append('\\');
                        break;
                    case '/':
                        sb.Append('/');
                        break;
                    case 'b':
                        sb.Append('\b');
                        break;
                    case 'f':
                        sb.Append('\f');
                        break;
                    case 'n':
                        sb.Append('\n');
                        break;
                    case 'r':
                        sb.Append('\r');
                        break;
                    case 't':
                        sb.Append('\t');
                        break;
                    case 'u':
                        if (pos + 4 > s.Length)
                        {
                            throw new FormatException("Invalid \\u escape in JSON string.");
                        }
                        int code;
                        if (!int.TryParse(s.Substring(pos, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out code))
                        {
                            throw new FormatException("Invalid \\u escape in JSON string.");
                        }
                        sb.Append((char)code);
                        pos += 4;
                        break;
                    default:
                        throw new FormatException("Invalid escape sequence '\\" + esc + "' in JSON string.");
                }
            }
        }

        private static JToken ParseNumber(string s, ref int pos)
        {
            int start = pos;
            if (s[pos] == '-')
            {
                pos++;
            }
            while (pos < s.Length && s[pos] >= '0' && s[pos] <= '9')
            {
                pos++;
            }
            bool isFloat = false;
            if (pos < s.Length && s[pos] == '.')
            {
                isFloat = true;
                pos++;
                while (pos < s.Length && s[pos] >= '0' && s[pos] <= '9')
                {
                    pos++;
                }
            }
            if (pos < s.Length && (s[pos] == 'e' || s[pos] == 'E'))
            {
                isFloat = true;
                pos++;
                if (pos < s.Length && (s[pos] == '+' || s[pos] == '-'))
                {
                    pos++;
                }
                while (pos < s.Length && s[pos] >= '0' && s[pos] <= '9')
                {
                    pos++;
                }
            }
            string text = s.Substring(start, pos - start);
            if (!isFloat)
            {
                long l;
                if (long.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out l))
                {
                    return new JValue(l);
                }
            }
            double d;
            if (double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out d))
            {
                return new JValue(d);
            }
            throw new FormatException("Invalid JSON number '" + text + "'.");
        }
    }
}
