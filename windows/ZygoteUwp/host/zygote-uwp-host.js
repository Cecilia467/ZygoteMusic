(function () {
  'use strict';
  try {
    var ua = navigator.userAgent || '';
    var mobile = /Windows Phone|Windows\.Mobile|IEMobile|Mobile/i.test(ua);
    if (navigator.userAgentData && typeof navigator.userAgentData.mobile === 'boolean') {
      mobile = navigator.userAgentData.mobile;
    }
    var capabilities = ['app', 'window', 'system', 'device', 'locale', 'clipboard', 'share', 'notifications', 'storage', 'secure', 'files', 'http', 'download', 'log'];
    var existing = window.__ZYGOTE_UWP__;
    if (existing && existing.platform === 'uwp') {
      if (!existing.capabilities) existing.capabilities = capabilities;
      return;
    }
    window.__ZYGOTE_UWP__ = {
      version: 1,
      platform: 'uwp',
      host: 'ZygoteUwp',
      isMobile: mobile,
      isDesktop: !mobile,
      theme: 'dark',
      capabilities: capabilities,
      injected: true
    };
    window.__ZYGOTE_UWP_HOST__ = { version: 1 };
    // Outbox drain stub: the bridge transport (bundle) replaces this with its own drain once installed.
    // It lets the shell poll window.__ZYGOTE_DRAIN_OUTBOX__() safely from the very first moment.
    try {
      if (typeof window.__ZYGOTE_DRAIN_OUTBOX__ !== 'function') {
        window.__ZYGOTE_DRAIN_OUTBOX__ = function () {
          var q = window.__ZYGOTE_UWP_OUTBOX__;
          return (q && q.length) ? q.shift() : '';
        };
        window.__ZYGOTE_UWP_DRAIN_OUTBOX__ = window.__ZYGOTE_DRAIN_OUTBOX__;
      }
    } catch (x) {}
    // Diagnostic: record what the WebView exposes to the page at head-parse time. EdgeHTML has been
    // observed to expose window.external.notify only at certain lifecycle points; the shell's page probe
    // compares this with the later value.
    try {
      window.__ZYGOTE_HOST_EXT__ = {
        extType: typeof window.external,
        notify: typeof (window.external && window.external.notify),
        keys: window.external ? Object.keys(window.external).join(',') : '',
        capturedNotify: null
      };
      if (window.external && typeof window.external.notify === 'function') {
        window.__ZYGOTE_HOST_EXT__.capturedNotify = true;
        // EdgeHTML only exposes window.external.notify while the document is being parsed; it is gone
        // by the time deferred/module bundle scripts run. Capture the native method now (this classic
        // script is injected synchronously in <head>) and keep a stable bridge for the app.
        var nativeNotify = window.external.notify;
        window.__ZYGOTE_NATIVE_NOTIFY__ = function (message) {
          return nativeNotify.call(window.external, message);
        };
        try {
          window.external.notify = function (message) {
            return window.__ZYGOTE_NATIVE_NOTIFY__(message);
          };
        } catch (assignErr) {}
        try {
          Object.defineProperty(window.external, 'notify', {
            configurable: true,
            enumerable: false,
            writable: true,
            value: function (message) {
              return window.__ZYGOTE_NATIVE_NOTIFY__(message);
            }
          });
        } catch (defineErr) {}
      }
    } catch (x) {}
    // Capture parse/runtime error locations before the app bundle runs. The app's own boot handler only
    // records the message; the filename/line/column here make EdgeHTML syntax errors diagnosable.
    try {
      window.__ZYGOTE_HOST_ERRORS__ = [];
      window.addEventListener('error', function (e) {
        try {
          if (window.__ZYGOTE_HOST_ERRORS__.length < 12) {
            window.__ZYGOTE_HOST_ERRORS__.push({
              message: String((e && (e.message || (e.error && e.error.message))) || 'error'),
              filename: String((e && e.filename) || ''),
              lineno: (e && e.lineno) || 0,
              colno: (e && e.colno) || 0,
              stack: String((e && e.error && e.error.stack) || '').slice(0, 600)
            });
          }
        } catch (x) {}
      }, true);
      window.addEventListener('unhandledrejection', function (e) {
        try {
          var r = e && e.reason;
          if (window.__ZYGOTE_HOST_ERRORS__.length < 12) {
            window.__ZYGOTE_HOST_ERRORS__.push({ message: 'unhandledrejection: ' + String((r && (r.stack || r.message)) || r), filename: '', lineno: 0, colno: 0, stack: '' });
          }
        } catch (x) {}
      });
    } catch (x) {}
    // Keep a bounded console mirror so the shell's diagnostics can report swallowed errors and warnings
    // (the app's error boundaries and catch blocks log through console rather than window.onerror).
    try {
      window.__ZYGOTE_HOST_LOGS__ = [];
      (function () {
        var levels = ['log', 'info', 'warn', 'error'];
        for (var i = 0; i < levels.length; i++) {
          (function (level) {
            var original = console[level];
            if (typeof original !== 'function') return;
            console[level] = function () {
              try {
                var parts = [];
                for (var j = 0; j < arguments.length; j++) {
                  var a = arguments[j];
                  var text;
                  if (typeof a === 'string') text = a;
                  else if (a && a.stack) text = String(a.stack);
                  else { try { text = JSON.stringify(a); } catch (e) { text = String(a); } }
                  parts.push(String(text == null ? a : text));
                }
                var entry = { level: level, text: parts.join(' ').slice(0, 900) };
                var arr = window.__ZYGOTE_HOST_LOGS__;
                arr.push(entry);
                if (arr.length > 160) arr.shift();
              } catch (e) {}
              try { return original.apply(console, arguments); } catch (e) {}
            };
          })(levels[i]);
        }
      })();
    } catch (x) {}
  } catch (e) {
    // Never let the host marker break the app boot.
  }
})();
