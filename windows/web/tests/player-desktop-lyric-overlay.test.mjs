// DOM-level tests for the in-app desktop-lyric overlay (UWP/web).
// Uses a tiny fake DOM so no browser is required.
import test from 'node:test'
import assert from 'node:assert/strict'
import { installDesktopLyricOverlay } from '../shims/player/desktop-lyric-overlay.mjs'

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase()
    this.children = []
    this.parentNode = null
    this.style = {}
    this.attributes = {}
    this.listeners = new Map()
    this._text = ''
    this.id = ''
    this.className = ''
  }
  setAttribute(name, value) { this.attributes[name] = String(value) }
  getAttribute(name) { return this.attributes[name] ?? null }
  appendChild(child) { child.parentNode = this; this.children.push(child); return child }
  removeChild(child) { const i = this.children.indexOf(child); if (i >= 0) this.children.splice(i, 1); child.parentNode = null; return child }
  get firstChild() { return this.children[0] || null }
  set textContent(value) { this._text = String(value); this.children = [] }
  get textContent() { return this._text + this.children.map(c => c.textContent).join('') }
  get innerText() { return this.textContent }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn) }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn) }
  dispatch(type, event) { for (const fn of Array.from(this.listeners.get(type) || [])) fn(event) }
  get offsetWidth() { return parseFloat(this.style.width) || 0 }
  get offsetHeight() {
    if (this.children.length) return this.children.reduce((sum, row) => sum + (parseFloat(row.style.lineHeight) || 24), 0) + 20
    return 40
  }
  getBoundingClientRect() {
    const width = parseFloat(this.style.width) || 300
    const height = this.offsetHeight
    const left = parseFloat(this.style.left) || 0
    const top = parseFloat(this.style.top) || 0
    return { left, top, width, height, right: left + width, bottom: top + height }
  }
}

function setup() {
  const body = new FakeElement('body')
  const documentElement = new FakeElement('html')
  const doc = {
    body,
    documentElement,
    createElement: tag => new FakeElement(tag),
    getElementById: id => {
      const walk = el => { if (el.id === id) return el; for (const c of el.children) { const r = walk(c); if (r) return r } return null }
      return walk(body)
    },
  }
  const listeners = new Map()
  const g = {
    document: doc,
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn) },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
    dispatchWindow(type, event) { for (const fn of Array.from(listeners.get(type) || [])) fn(event) },
    setInterval, clearInterval, setTimeout, clearTimeout,
    i18n: { t: key => key === 'lyric_empty' ? 'No lyrics' : key },
  }
  const bridge = installDesktopLyricOverlay(g)
  return { g, doc, bridge }
}

const mouse = (type, x, y) => ({ type, clientX: x, clientY: y, button: 0, preventDefault() {}, stopPropagation() {} })

test('overlay normalizes app units (opacity 0–100, textSize 100–500, width 10–100)', async () => {
  const { g, doc, bridge } = setup()
  await bridge.showDesktopLyricView({ opacity: 50, textSize: 180, width: 15 })
  const root = doc.getElementById('zygote-desktop-lyric')
  const text = root.children[0]
  assert.equal(root.style.opacity, '0.5')
  assert.equal(text.style.fontSize, '24px') // 180/10*1.35
  assert.equal(root.style.width, '180px') // 15% of 1200
  await bridge.setAlpha(80)
  await bridge.setTextSize(300)
  await bridge.setWidth(10)
  assert.equal(root.style.opacity, '0.8')
  assert.equal(text.style.fontSize, '41px') // 300/10*1.35 = 40.5 -> 41
  assert.equal(root.style.width, '160px') // 10% of 1200 = 120, min 160
  // normalized values (other hosts / old tests) still work
  await bridge.setAlpha(0.3)
  await bridge.setTextSize(22)
  assert.equal(root.style.opacity, '0.3')
  assert.equal(text.style.fontSize, '30px') // 22*1.35 = 29.7 -> 30
  await bridge.hideDesktopLyricView()
})

test('overlay parses [offset:], hh:mm:ss, duplicate timestamps and seek() while paused', async () => {
  const { doc, bridge } = setup()
  await bridge.showDesktopLyricView({ opacity: 100, textSize: 180, width: 100 })
  const lrc = '[offset:500]\n[00:00.00]line0\n[00:10.00]line10\n[00:20.00]dupA\n[00:20.00]dupB\n[01:00:05.00]hour'
  await bridge.setLyric(lrc, '', '')
  await bridge.pause()
  const rows = () => doc.getElementById('zygote-desktop-lyric').children[0].children
  const bold = () => rows().filter(r => r.style.fontWeight === '700').map(r => r.textContent)
  await bridge.seek(9500) // 00:10 minus 500ms offset
  assert.deepEqual(bold(), ['line10'])
  await bridge.seek(19500) // duplicate timestamp: both lines highlighted
  assert.deepEqual(bold(), ['dupA', 'dupB'])
  await bridge.seek(3604500) // 01:00:05 minus 500ms
  assert.deepEqual(bold(), ['hour'])
  assert.equal(rows().length, 5)
  // normal (multi-line) mode wraps long rows instead of ellipsizing
  assert.equal(rows()[0].style.whiteSpace, 'normal')
  await bridge.setSingleLine(true)
  assert.equal(rows()[0].style.whiteSpace, 'nowrap')
  await bridge.hideDesktopLyricView()
})

test('dragging survives a lyric-line change and emits set-position once on release', async () => {
  const { g, doc, bridge } = setup()
  const positions = []
  bridge.addListener('set-position', p => positions.push(p))
  await bridge.showDesktopLyricView({ opacity: 100, textSize: 180, width: 50 })
  await bridge.setLyric('[00:00.00]first\n[00:10.00]second\n[00:20.00]third', '', '')
  await bridge.pause()
  const root = doc.getElementById('zygote-desktop-lyric')
  const start = root.getBoundingClientRect()
  root.dispatch('mousedown', mouse('mousedown', start.left + 30, start.top + 15))
  g.dispatchWindow('mousemove', mouse('mousemove', start.left + 130, start.top + 115))
  const movedTop = root.style.top
  assert.notEqual(movedTop, '0px')
  // A line change mid-drag re-renders; the position must not snap back.
  await bridge.seek(19500)
  assert.equal(root.style.top, movedTop)
  g.dispatchWindow('mouseup', mouse('mouseup', start.left + 130, start.top + 115))
  assert.equal(positions.length, 1)
  assert.ok(positions[0].y > 0)
  assert.equal(root.style.top, movedTop)
  await bridge.hideDesktopLyricView()
})

test('empty lyric uses localized placeholder and toggle animation fades on line change', async () => {
  const { g, doc, bridge } = setup()
  await bridge.showDesktopLyricView({ opacity: 100, textSize: 180, width: 100 })
  const text = () => doc.getElementById('zygote-desktop-lyric').children[0]
  assert.equal(text().children[0].textContent, 'No lyrics')
  await bridge.setLyric('[00:00.00]one\n[00:01.00]two', '', '')
  await bridge.play(0)
  assert.equal(text().style.opacity || '', '') // no fade until a line actually changes
  await new Promise(resolve => setTimeout(resolve, 1350))
  // fade-out then render: opacity was set to 0 and restored after 120ms
  assert.deepEqual(text().children.filter(r => r.style.fontWeight === '700').map(r => r.textContent), ['two'])
  assert.equal(text().style.opacity, '1')
  await bridge.hideDesktopLyricView()
})

test('hiding or blurring mid-drag resets the drag state so the next show/setPosition lays out the overlay (audit S-25)', async () => {
  const { g, doc, bridge } = setup()
  await bridge.showDesktopLyricView({ opacity: 100, textSize: 180, width: 50, positionX: 20, positionY: 20 })
  await bridge.setLyric('[00:00.00]line', '', '')
  await bridge.pause()
  let root = doc.getElementById('zygote-desktop-lyric')
  const start = root.getBoundingClientRect()
  root.dispatch('mousedown', mouse('mousedown', start.left + 30, start.top + 15))
  g.dispatchWindow('mousemove', mouse('mousemove', start.left + 230, start.top + 215))
  assert.notEqual(root.style.top, '0px')
  // Hide while the mouse button is still held (no mouseup ever arrives): the
  // old code kept draggingNow = true and the next show was stuck at (0,0).
  await bridge.hideDesktopLyricView()
  await bridge.showDesktopLyricView({ opacity: 100, textSize: 180, width: 50 })
  root = doc.getElementById('zygote-desktop-lyric')
  assert.ok(root, 'overlay re-created')
  assert.notEqual(root.style.top, '0px', 'position from the interrupted drag is applied after re-show')
  assert.ok(parseFloat(root.style.width) > 0, 'width is applied after re-show')
  await bridge.setPosition(0, 0)
  assert.equal(root.style.top, '0px')
  await bridge.setPosition(80, 60)
  assert.notEqual(root.style.top, '0px', 'setPosition works after re-show')
  // Losing window focus mid-drag also ends the drag: later layout updates apply.
  const r2 = root.getBoundingClientRect()
  root.dispatch('mousedown', mouse('mousedown', r2.left + 10, r2.top + 10))
  g.dispatchWindow('mousemove', mouse('mousemove', r2.left + 60, r2.top + 60))
  const movedTop = root.style.top
  g.dispatchWindow('blur', { type: 'blur' })
  await bridge.setPosition(10, 10)
  assert.notEqual(root.style.top, movedTop, 'blur ended the drag so applyLayout runs again')
  assert.ok(parseFloat(root.style.top) < parseFloat(movedTop))
  // A fresh drag after the reset still works and emits set-position on release.
  const positions = []
  bridge.addListener('set-position', p => positions.push(p))
  const r3 = root.getBoundingClientRect()
  root.dispatch('mousedown', mouse('mousedown', r3.left + 5, r3.top + 5))
  g.dispatchWindow('mousemove', mouse('mousemove', r3.left + 105, r3.top + 55))
  g.dispatchWindow('mouseup', mouse('mouseup', r3.left + 105, r3.top + 55))
  assert.equal(positions.length, 1)
  await bridge.hideDesktopLyricView()
})
