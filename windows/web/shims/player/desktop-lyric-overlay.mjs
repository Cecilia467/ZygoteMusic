// In-app desktop-lyric overlay for the web/UWP port.
//
// The Android app renders desktop lyrics in a native always-on-top overlay
// window. A UWP WebView cannot create an always-on-top OS window portably
// (especially not on Windows 10 Mobile 1703), so this module provides a
// floating, draggable lyric layer inside the app window and installs the
// `window.__ZYGOTE_DESKTOP_LYRIC__` bridge that shims/player/lyricDesktop.ts
// already expects. It implements the same option/event contract as the Android
// LyricModule: show/hide, LRC + translation + romanization, play/pause/rate,
// colours, opacity, font size, width, max lines, single line, lock, text
// alignment and drag-position persistence (`set-position` event).
//
// No DOM work happens until showDesktopLyricView() is called (desktop lyric is
// off by default), so it does not affect normal app startup or E2E tests.

var DEFAULTS = {
  isShowToggleAnima: true,
  isSingleLine: false,
  isLock: false,
  unplayColor: 'rgba(255, 255, 255, 1)',
  playedColor: '#ffffff',
  shadowColor: 'rgba(0, 0, 0, 0.6)',
  opacity: 1,
  textSize: 18,
  width: 100,
  maxLineNum: 5,
  positionX: 0,
  positionY: 0,
  textPositionX: 'left',
  textPositionY: 'top',
}

function clamp(value, min, max) {
  var n = Number(value)
  if (!isFinite(n)) n = min
  return Math.max(min, Math.min(max, n))
}

// App settings use 0–100 for opacity and 100–500 (tenths of a px) for font size.
// Normalized callers (tests / other hosts) pass 0–1 and 8–60. Accept both so the
// sliders work and raw app values no longer clamp to "fully opaque, 72px".
function normalizeOpacity(value) {
  var n = Number(value)
  if (!isFinite(n)) return 1
  if (n > 1) n = n / 100
  return clamp(n, 0, 1)
}

function normalizeTextSize(value) {
  var n = Number(value)
  if (!isFinite(n) || n <= 0) return 18
  if (n >= 80) n = n / 10
  return clamp(n, 8, 60)
}

function normalizePositionX(value) {
  var v = String(value == null ? 'left' : value).toLowerCase()
  return v === 'center' || v === 'right' ? v : 'left'
}

function normalizePositionY(value) {
  var v = String(value == null ? 'top' : value).toLowerCase()
  return v === 'center' || v === 'bottom' ? v : 'top'
}

function fracToMs(frac) {
  frac = frac || ''
  var ms = 0
  if (frac.length === 1) ms = parseInt(frac, 10) * 100
  else if (frac.length === 2) ms = parseInt(frac, 10) * 10
  else if (frac.length === 3) ms = parseInt(frac, 10)
  return ms
}

function parseLrc(text) {
  var map = {}
  var raw = String(text || '')
  var lines = raw.split(/\r?\n/)
  var offset = 0
  // [offset:+/-ms] shifts lyric display; positive means the line appears earlier
  // (same convention as lrc-file-parser: effective time = lineTime - offset).
  for (var oi = 0; oi < lines.length; oi++) {
    var om = /^\s*\[offset:\s*([+-]?\d+)\s*\]/i.exec(lines[oi])
    if (om) {
      var parsedOffset = parseInt(om[1], 10)
      if (isFinite(parsedOffset)) offset = parsedOffset
    }
  }
  var hourRe = /\[(\d{1,3}):(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
  var minRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i]
    var tags = []
    var m
    hourRe.lastIndex = 0
    while ((m = hourRe.exec(line))) {
      tags.push(((parseInt(m[1], 10) || 0) * 3600 + (parseInt(m[2], 10) || 0) * 60 + (parseInt(m[3], 10) || 0)) * 1000 + fracToMs(m[4]))
    }
    line = line.replace(hourRe, '')
    minRe.lastIndex = 0
    while ((m = minRe.exec(line))) {
      tags.push(((parseInt(m[1], 10) || 0) * 60 + (parseInt(m[2], 10) || 0)) * 1000 + fracToMs(m[3]))
    }
    line = line.replace(minRe, '')
    if (!tags.length) continue
    var body = line.trim()
    for (var j = 0; j < tags.length; j++) {
      var key = Math.max(0, Math.round(tags[j] - offset))
      if (!(key in map) || map[key] === '') map[key] = body
      else if (body && map[key] !== body && map[key].split('\n').indexOf(body) < 0) map[key] += '\n' + body
    }
  }
  var times = Object.keys(map).map(Number).sort(function (a, b) { return a - b })
  return times.map(function (t) { return { t: t, text: map[t] } })
}

function nearestText(list, time) {
  if (!list || !list.length) return ''
  var lo = 0
  var hi = list.length - 1
  while (lo < hi) {
    var mid = (lo + hi) >> 1
    if (list[mid].t < time) lo = mid + 1
    else hi = mid
  }
  var best = list[lo]
  if (lo > 0 && Math.abs(list[lo - 1].t - time) < Math.abs(best.t - time)) best = list[lo - 1]
  if (Math.abs(best.t - time) <= 160) return best.text || ''
  return ''
}

export function installDesktopLyricOverlay(globalObject) {
  var g = globalObject || (typeof globalThis !== 'undefined' ? globalThis : null)
  if (!g || !g.document) return null
  if (g.__ZYGOTE_DESKTOP_LYRIC__) return g.__ZYGOTE_DESKTOP_LYRIC__

  var doc = g.document
  var opts = {}
  for (var k in DEFAULTS) opts[k] = DEFAULTS[k]
  var visible = false
  var root = null
  var textEl = null
  var timer = null
  var resizeBound = false
  var dragCleanup = null
  var draggingNow = false
  var mainLines = []
  var tlLines = []
  var rlLines = []
  var entries = []
  var currentIndex = -1
  var playing = false
  var baseTime = 0
  var baseStamp = 0
  var rate = 1
  var sendText = false
  var listeners = { 'set-position': [], 'lyric-line-play': [] }

  function emit(eventName, payload) {
    var list = listeners[eventName]
    if (!list || !list.length) return
    for (var i = 0; i < list.length; i++) {
      try { list[i](payload) } catch (err) {}
    }
  }

  function now() {
    if (!playing) return baseTime
    return baseTime + (Date.now() - baseStamp) * rate
  }

  function rebuildEntries() {
    var out = []
    for (var i = 0; i < mainLines.length; i++) {
      var item = mainLines[i]
      out.push({
        t: item.t,
        text: item.text,
        tl: opts.showTranslation ? nearestText(tlLines, item.t) : '',
        rl: opts.showRoma ? nearestText(rlLines, item.t) : '',
      })
    }
    entries = out
    var idx = -1
    var t = now()
    for (var j = 0; j < entries.length; j++) {
      if (entries[j].t <= t) idx = j
      else break
    }
    if (idx !== currentIndex) {
      currentIndex = idx
      emitLine()
    }
  }

  function emitLine() {
    if (!sendText) return
    var entry = currentIndex >= 0 ? entries[currentIndex] : null
    var ext = []
    if (entry) {
      if (entry.tl) ext.push(entry.tl)
      if (entry.rl) ext.push(entry.rl)
    }
    emit('lyric-line-play', { text: entry ? entry.text : '', extendedLyrics: ext })
  }

  function viewport() {
    var de = doc.documentElement || {}
    var body = doc.body || {}
    return {
      w: Number(g.innerWidth || de.clientWidth || body.clientWidth || 393),
      h: Number(g.innerHeight || de.clientHeight || body.clientHeight || 852),
    }
  }

  function applyLayout() {
    if (!root) return
    if (draggingNow) return
    var vp = viewport()
    var widthPx = Math.max(160, Math.round(vp.w * clamp(opts.width, 10, 100) / 100))
    root.style.width = widthPx + 'px'
    root.style.maxHeight = Math.max(40, vp.h - 8) + 'px'
    var heightPx = root.offsetHeight || 0
    var x = clamp(opts.positionX, 0, 100)
    var y = clamp(opts.positionY, 0, 100)
    root.style.left = Math.round((vp.w - widthPx) * x / 100) + 'px'
    root.style.top = Math.round(Math.max(0, vp.h - heightPx) * y / 100) + 'px'
  }

  function applyRootStyle() {
    if (!root) return
    root.style.opacity = String(clamp(opts.opacity, 0, 1))
    root.style.pointerEvents = opts.isLock ? 'none' : 'auto'
    root.style.cursor = opts.isLock ? 'default' : 'move'
  }

  function fontSizePx() {
    return clamp(Math.round(Number(opts.textSize || 18) * 1.35), 12, 72)
  }

  function render() {
    if (!visible || !root || !textEl) return
    var fs = fontSizePx()
    var lh = Math.round(fs * 1.38)
    var align = normalizePositionX(opts.textPositionX)
    textEl.style.fontSize = fs + 'px'
    textEl.style.lineHeight = lh + 'px'
    textEl.style.textAlign = align
    textEl.style.whiteSpace = opts.isSingleLine ? 'nowrap' : 'normal'
    while (textEl.firstChild) textEl.removeChild(textEl.firstChild)

    function addRow(text, color, isCurrent, small) {
      var parts = String(text == null ? '' : text).split('\n')
      for (var p = 0; p < parts.length; p++) {
        var row = doc.createElement('div')
        // Normal mode wraps long lines so the whole lyric is readable; single-line
        // mode intentionally keeps one ellipsized row.
        if (opts.isSingleLine) {
          row.style.whiteSpace = 'nowrap'
          row.style.overflow = 'hidden'
          row.style.textOverflow = 'ellipsis'
        } else {
          row.style.whiteSpace = 'normal'
          row.style.wordBreak = 'break-word'
          row.style.overflowWrap = 'break-word'
          row.style.overflow = 'visible'
        }
        row.style.color = color
        row.style.fontWeight = isCurrent ? '700' : '500'
        row.style.fontSize = (small ? Math.round(fs * 0.72) : fs) + 'px'
        row.style.lineHeight = (small ? Math.round(fs * 0.72 * 1.35) : lh) + 'px'
        row.style.textShadow = '0 1px 3px ' + (opts.shadowColor || 'rgba(0,0,0,0.6)')
        row.style.minHeight = (small ? Math.round(fs * 0.72 * 1.35) : lh) + 'px'
        if (parts[p]) row.textContent = parts[p]
        else row.textContent = '\u00a0'
        textEl.appendChild(row)
      }
    }

    if (!entries.length) {
      var empty = '暂无歌词'
      try {
        if (g.i18n && typeof g.i18n.t === 'function') {
          var localized = g.i18n.t('lyric_empty')
          if (localized) empty = String(localized)
        }
      } catch (err) {}
      addRow(empty, opts.unplayColor || '#ffffff', false, false)
      applyLayout()
      return
    }

    var played = opts.playedColor || '#ffffff'
    var unplayed = opts.unplayColor || 'rgba(255,255,255,1)'
    var idx = currentIndex
    if (opts.isSingleLine) {
      var cur = idx >= 0 ? entries[idx] : entries[0]
      if (cur) {
        addRow(cur.text, played, true, false)
        if (cur.tl) addRow(cur.tl, played, false, true)
        if (cur.rl) addRow(cur.rl, played, false, true)
      }
      applyLayout()
      return
    }

    var maxLines = clamp(opts.maxLineNum, 1, 12)
    var start = 0
    if (idx >= 0) {
      var posY = normalizePositionY(opts.textPositionY)
      if (posY === 'top') start = idx
      else if (posY === 'center') start = idx - Math.floor((maxLines - 1) / 2)
      else start = idx - (maxLines - 1)
      start = Math.max(0, Math.min(Math.max(0, entries.length - maxLines), start))
    }
    var end = Math.min(entries.length, start + maxLines)
    for (var i = start; i < end; i++) {
      var entry = entries[i]
      var isCurrent = i === idx
      var color = i <= idx ? played : unplayed
      addRow(entry.text, color, isCurrent, false)
      if (entry.tl) addRow(entry.tl, color, false, true)
      if (entry.rl) addRow(entry.rl, color, false, true)
    }
    applyLayout()
  }

  function tick() {
    if (!visible || !playing || !entries.length) return
    var t = now()
    var idx = -1
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].t <= t) idx = i
      else break
    }
    if (idx !== currentIndex) {
      currentIndex = idx
      emitLine()
      if (opts.isShowToggleAnima && textEl) {
        // Fade the old line out, swap the rows, fade back in. No per-frame JS.
        textEl.style.opacity = '0'
        g.setTimeout(function () {
          if (!visible) return
          render()
          if (textEl) textEl.style.opacity = '1'
        }, 120)
      } else {
        render()
      }
    }
  }

  function startTimer() {
    if (timer != null) return
    timer = g.setInterval(tick, 100)
  }

  function stopTimer() {
    if (timer == null) return
    g.clearInterval(timer)
    timer = null
  }

  function onResize() {
    applyLayout()
  }

  function bindResize() {
    if (resizeBound) return
    resizeBound = true
    g.addEventListener('resize', onResize)
  }

  function unbindResize() {
    if (!resizeBound) return
    resizeBound = false
    g.removeEventListener('resize', onResize)
  }

  function bindDrag() {
    if (!root || dragCleanup) return
    var usePointer = typeof g.PointerEvent !== 'undefined'
    var downName = usePointer ? 'pointerdown' : 'mousedown'
    var moveName = usePointer ? 'pointermove' : 'mousemove'
    var upName = usePointer ? 'pointerup' : 'mouseup'
    var dragging = false
    var startX = 0
    var startY = 0
    var origLeft = 0
    var origTop = 0

    function onDown(e) {
      if (opts.isLock) return
      if (e.button != null && e.button !== 0) return
      dragging = true
      draggingNow = true
      startX = e.clientX
      startY = e.clientY
      var rect = root.getBoundingClientRect()
      origLeft = rect.left
      origTop = rect.top
      try { e.preventDefault() } catch (err) {}
      try { e.stopPropagation() } catch (err) {}
    }
    function onMove(e) {
      if (!dragging) return
      var vp = viewport()
      var widthPx = root.offsetWidth || 0
      var heightPx = root.offsetHeight || 0
      var left = clamp(origLeft + (e.clientX - startX), 0, Math.max(0, vp.w - widthPx))
      var top = clamp(origTop + (e.clientY - startY), 0, Math.max(0, vp.h - heightPx))
      root.style.left = Math.round(left) + 'px'
      root.style.top = Math.round(top) + 'px'
      // Keep the persisted position in sync while dragging: a lyric-line change
      // or pause can call render()/applyLayout() mid-drag and must not snap back.
      opts.positionX = vp.w - widthPx > 0 ? clamp(left / (vp.w - widthPx) * 100, 0, 100) : 0
      opts.positionY = vp.h - heightPx > 0 ? clamp(top / (vp.h - heightPx) * 100, 0, 100) : 0
      try { e.preventDefault() } catch (err) {}
    }
    function onUp(e) {
      if (!dragging) return
      dragging = false
      draggingNow = false
      var vp = viewport()
      var widthPx = root.offsetWidth || 0
      var heightPx = root.offsetHeight || 0
      var rect = root.getBoundingClientRect()
      var px = vp.w - widthPx > 0 ? clamp(rect.left / (vp.w - widthPx) * 100, 0, 100) : 0
      var py = vp.h - heightPx > 0 ? clamp(rect.top / (vp.h - heightPx) * 100, 0, 100) : 0
      opts.positionX = Math.round(px)
      opts.positionY = Math.round(py)
      emit('set-position', { x: opts.positionX, y: opts.positionY })
      try { e.preventDefault() } catch (err) {}
    }
    // A drag can be interrupted without a matching mouseup/pointerup on the
    // window: the window loses focus, the pointer is cancelled, or the overlay
    // is hidden/destroyed mid-drag. Reset the shared drag flag in every case,
    // otherwise applyLayout() would keep returning early forever (audit S-25).
    function cancelDrag() {
      if (!dragging) return
      dragging = false
      draggingNow = false
    }

    root.addEventListener(downName, onDown)
    if (usePointer) {
      try { root.addEventListener('pointercancel', cancelDrag) } catch (err) {}
      try { g.addEventListener('pointercancel', cancelDrag) } catch (err) {}
    }
    try { g.addEventListener('blur', cancelDrag) } catch (err) {}
    g.addEventListener(moveName, onMove)
    g.addEventListener(upName, onUp)
    dragCleanup = function () {
      dragging = false
      draggingNow = false
      try { root.removeEventListener(downName, onDown) } catch (err) {}
      if (usePointer) {
        try { root.removeEventListener('pointercancel', cancelDrag) } catch (err) {}
        try { g.removeEventListener('pointercancel', cancelDrag) } catch (err) {}
      }
      try { g.removeEventListener('blur', cancelDrag) } catch (err) {}
      try { g.removeEventListener(moveName, onMove) } catch (err) {}
      try { g.removeEventListener(upName, onUp) } catch (err) {}
      dragCleanup = null
    }
  }

  function ensureRoot() {
    if (root) return
    var body = doc.body || doc.documentElement
    if (!body) return
    root = doc.createElement('div')
    root.id = 'zygote-desktop-lyric'
    root.setAttribute('data-zygote-desktop-lyric', '1')
    root.style.position = 'fixed'
    root.style.zIndex = '2147483000'
    root.style.boxSizing = 'border-box'
    root.style.left = '0px'
    root.style.top = '0px'
    root.style.padding = '10px 16px'
    root.style.borderRadius = '14px'
    root.style.background = 'rgba(10, 11, 16, 0.78)'
    root.style.border = '1px solid rgba(255, 255, 255, 0.16)'
    root.style.boxShadow = '0 6px 22px rgba(0, 0, 0, 0.38)'
    root.style.overflow = 'hidden'
    root.style.fontFamily = 'System, "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif'
    root.style.userSelect = 'none'
    root.style.msUserSelect = 'none'
    root.style.touchAction = 'none'
    root.style.webkitUserSelect = 'none'
    root.style.whiteSpace = 'normal'
    textEl = doc.createElement('div')
    textEl.setAttribute('data-zygote-desktop-lyric-text', '1')
    textEl.style.whiteSpace = 'normal'
    textEl.style.overflow = 'hidden'
    textEl.style.transition = 'opacity 120ms ease'
    root.appendChild(textEl)
    body.appendChild(root)
    bindDrag()
  }

  function destroyRoot() {
    if (dragCleanup) dragCleanup()
    // Hiding/destroying the overlay mid-drag must not leave the shared drag
    // flag set for the next show (audit S-25).
    draggingNow = false
    if (root && root.parentNode) {
      try { root.parentNode.removeChild(root) } catch (err) {}
    }
    root = null
    textEl = null
  }

  var bridge = {
    showDesktopLyricView: function (options) {
      if (options && typeof options === 'object') {
        for (var key in DEFAULTS) {
          if (options[key] !== undefined && options[key] !== null) opts[key] = options[key]
        }
      }
      opts.opacity = normalizeOpacity(opts.opacity)
      opts.textSize = normalizeTextSize(opts.textSize)
      opts.width = clamp(opts.width, 10, 100)
      opts.maxLineNum = clamp(opts.maxLineNum, 1, 12)
      opts.positionX = clamp(opts.positionX, 0, 100)
      opts.positionY = clamp(opts.positionY, 0, 100)
      opts.textPositionX = normalizePositionX(opts.textPositionX)
      opts.textPositionY = normalizePositionY(opts.textPositionY)
      visible = true
      ensureRoot()
      applyRootStyle()
      bindResize()
      rebuildEntries()
      render()
      if (playing) startTimer()
      return Promise.resolve()
    },
    hideDesktopLyricView: function () {
      visible = false
      playing = false
      stopTimer()
      unbindResize()
      destroyRoot()
      return Promise.resolve()
    },
    showDesktopLyric: function (options) { return bridge.showDesktopLyricView(options) },
    hideDesktopLyric: function () { return bridge.hideDesktopLyricView() },
    setSendLyricTextEvent: function (isSend) {
      sendText = !!isSend
      return Promise.resolve()
    },
    play: function (timeMs) {
      baseTime = Number(timeMs) || 0
      baseStamp = Date.now()
      playing = true
      if (visible) {
        startTimer()
        tick()
        render()
      }
      return Promise.resolve()
    },
    pause: function () {
      if (playing) baseTime = now()
      playing = false
      stopTimer()
      if (visible) render()
      return Promise.resolve()
    },
    seek: function (timeMs) {
      var target = Math.max(0, Number(timeMs) || 0)
      baseTime = target
      baseStamp = Date.now()
      var idx = -1
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].t <= target) idx = i
        else break
      }
      var changed = idx !== currentIndex
      currentIndex = idx
      if (visible) {
        if (changed) emitLine()
        render()
      }
      return Promise.resolve()
    },
    setLyric: function (lyric, translation, romalrc) {
      mainLines = parseLrc(lyric)
      tlLines = parseLrc(translation || '')
      rlLines = parseLrc(romalrc || '')
      currentIndex = -1
      rebuildEntries()
      if (visible) render()
      return Promise.resolve()
    },
    setPlaybackRate: function (value) {
      var next = Number(value)
      if (!isFinite(next) || next <= 0) next = 1
      var t = now()
      baseTime = t
      baseStamp = Date.now()
      rate = next
      return Promise.resolve()
    },
    toggleTranslation: function (show) {
      opts.showTranslation = !!show
      rebuildEntries()
      if (visible) render()
      return Promise.resolve()
    },
    toggleRoma: function (show) {
      opts.showRoma = !!show
      rebuildEntries()
      if (visible) render()
      return Promise.resolve()
    },
    toggleLock: function (lock) {
      opts.isLock = !!lock
      applyRootStyle()
      return Promise.resolve()
    },
    setColor: function (unplayColor, playedColor, shadowColor) {
      if (unplayColor) opts.unplayColor = unplayColor
      if (playedColor) opts.playedColor = playedColor
      if (shadowColor) opts.shadowColor = shadowColor
      if (visible) render()
      return Promise.resolve()
    },
    setAlpha: function (alpha) {
      opts.opacity = normalizeOpacity(alpha)
      applyRootStyle()
      return Promise.resolve()
    },
    setTextSize: function (size) {
      opts.textSize = normalizeTextSize(size)
      if (visible) render()
      return Promise.resolve()
    },
    setShowToggleAnima: function (show) {
      opts.isShowToggleAnima = !!show
      return Promise.resolve()
    },
    setSingleLine: function (single) {
      opts.isSingleLine = !!single
      if (visible) render()
      return Promise.resolve()
    },
    setPosition: function (x, y) {
      opts.positionX = clamp(x, 0, 100)
      opts.positionY = clamp(y, 0, 100)
      applyLayout()
      return Promise.resolve()
    },
    setMaxLineNum: function (num) {
      opts.maxLineNum = clamp(num, 1, 12)
      if (visible) render()
      return Promise.resolve()
    },
    setWidth: function (width) {
      opts.width = clamp(width, 10, 100)
      if (visible) applyLayout()
      return Promise.resolve()
    },
    setLyricTextPosition: function (x, y) {
      if (x != null) opts.textPositionX = normalizePositionX(x)
      if (y != null) opts.textPositionY = normalizePositionY(y)
      if (visible) render()
      return Promise.resolve()
    },
    checkOverlayPermission: function () { return Promise.resolve(true) },
    openOverlayPermissionActivity: function () { return Promise.resolve() },
    addListener: function (eventName, handler) {
      if (typeof handler !== 'function') return function () {}
      if (!listeners[eventName]) listeners[eventName] = []
      listeners[eventName].push(handler)
      return function () {
        var list = listeners[eventName]
        if (!list) return
        var idx = list.indexOf(handler)
        if (idx >= 0) list.splice(idx, 1)
      }
    },
  }

  g.__ZYGOTE_DESKTOP_LYRIC__ = bridge
  return bridge
}
