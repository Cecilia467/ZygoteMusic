const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const src = path.join(__dirname, '../src')

test('all app scroll containers opt out of Android and iOS edge effects', () => {
  const missing = []
  let count = 0
  for (const file of fs.readdirSync(src, { recursive: true })) {
    if (!/\.[jt]sx$/.test(file)) continue
    const text = fs.readFileSync(path.join(src, file), 'utf8')
    if (!/(ScrollView|FlatList|SectionList|VirtualizedList)/.test(text)) continue
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
    function visit(node) {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        /^(?:Animated\.)?(?:ScrollView|FlatList|SectionList|VirtualizedList)$/.test(node.tagName.getText(source))) {
        count++
        const attrs = node.attributes.properties.filter(ts.isJsxAttribute)
        const prop = name => attrs.find(a => a.name.getText(source) === name)?.initializer
        if (prop('overScrollMode')?.text !== 'never' || prop('bounces')?.expression?.kind !== ts.SyntaxKind.FalseKeyword) {
          missing.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  assert.ok(count > 0)
  assert.deepEqual(missing, [])
})

function loadScroll() {
  const code = ts.transpileModule(fs.readFileSync(path.join(src, 'utils/scroll.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  let now = 0
  let frameSeed = 0
  let timerSeed = 0
  const frames = new Map()
  const timers = new Map()
  const api = {}
  vm.runInNewContext(code, {
    exports: api,
    Date: { now: () => now },
    requestAnimationFrame: callback => {
      const id = ++frameSeed
      frames.set(id, callback)
      return id
    },
    cancelAnimationFrame: id => { frames.delete(id) },
    setTimeout: (callback, delay) => {
      const id = ++timerSeed
      timers.set(id, { callback, at: now + delay })
      return id
    },
    clearTimeout: id => { timers.delete(id) },
  })
  const advance = ms => {
    now += ms
    for (const [id, timer] of [...timers]) {
      if (timer.at > now) continue
      timers.delete(id)
      timer.callback()
    }
    const due = [...frames]
    frames.clear()
    for (const [, callback] of due) callback(now)
  }
  return { api, advance, frames, timers }
}

test('lyric scrolling stays in bounds for short content, stale offsets and out-of-range targets', () => {
  const { api, advance, frames } = loadScroll()
  for (const [height, y, target, expected] of [[80, 0, 50, 0], [300, -30, 80, 80], [300, 270, -50, 0], [300, 30, 500, 200]]) {
    const offsets = []
    let finished = 0
    api.scrollTo({ scrollToOffset: ({ offset }) => offsets.push(offset) }, {
      contentSize: { height }, layoutMeasurement: { height: 100 }, contentOffset: { y },
    }, target, 100, () => finished++)
    for (let frame = 0; frame < 20 && frames.size; frame++) advance(16)
    assert.equal(finished, 1)
    assert.ok(offsets.every(offset => offset >= 0 && offset <= Math.max(0, height - 100)))
    assert.equal(offsets.at(-1) ?? y, expected)
  }
})

test('lyric scrolling follows wall-clock elapsed time so delayed frames do not stretch the animation', () => {
  const { api, advance, frames } = loadScroll()
  const offsets = []
  let finished = 0
  api.scrollTo({ scrollToOffset: ({ offset }) => offsets.push(offset) }, {
    contentSize: { height: 1000 }, layoutMeasurement: { height: 100 }, contentOffset: { y: 0 },
  }, 100, 100, () => finished++)
  assert.equal(frames.size, 1)
  assert.deepEqual(offsets, [])
  // Jittery frame delivery: 37ms, then 41ms, then 50ms (total 128ms > 100ms duration).
  advance(37)
  assert.equal(offsets.at(-1), 27)
  assert.equal(finished, 0)
  advance(41)
  assert.equal(offsets.at(-1), 90)
  assert.equal(finished, 0)
  advance(50)
  assert.equal(offsets.at(-1), 100)
  assert.equal(finished, 1)
  assert.equal(frames.size, 0)
})

test('cancelling a lyric scroll stops pending frames and callbacks', () => {
  const { api, advance, frames } = loadScroll()
  const offsets = []
  let finished = 0
  const cancel = api.scrollTo({ scrollToOffset: ({ offset }) => offsets.push(offset) }, {
    contentSize: { height: 1000 }, layoutMeasurement: { height: 100 }, contentOffset: { y: 0 },
  }, 200, 100, () => finished++)
  advance(32)
  const seen = offsets.length
  assert.ok(seen > 0)
  cancel()
  assert.equal(frames.size, 0)
  advance(200)
  assert.equal(offsets.length, seen)
  assert.equal(finished, 0)
})
