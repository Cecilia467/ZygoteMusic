(function () {
  'use strict';
  try {
    var ua = navigator.userAgent || '';
    var mobile = /Windows Phone|Windows\.Mobile|IEMobile|Mobile/i.test(ua);
    if (navigator.userAgentData && typeof navigator.userAgentData.mobile === 'boolean') {
      mobile = navigator.userAgentData.mobile;
    }
var capabilities = ['app', 'window', 'system', 'device', 'locale', 'clipboard', 'share', 'notifications', 'storage', 'secure', 'files', 'http', 'download', 'audio', 'log'];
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
        window.__ZYGOTE_DRAIN_OUTBOX_BATCH__ = function () {
          var q = window.__ZYGOTE_UWP_OUTBOX__;
          return (q && q.length) ? JSON.stringify(q.splice(0, Math.min(q.length, 64))) : '[]';
        };
      }
    } catch (x) {}

    // EdgeHTML may expose window.external.notify only while the document is being parsed. If it is
    // available here (this classic script runs synchronously in <head>), capture it so the bridge can
    // keep using direct ScriptNotify. Otherwise the bridge uses the outbox drain above.
    try {
      if (window.external && typeof window.external.notify === 'function') {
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
  } catch (e) {
    // Never let the host marker break the app boot.
  }
})();
