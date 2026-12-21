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

test('lyric scrolling stays in bounds for short content, stale offsets and out-of-range targets', () => {
  const code = ts.transpileModule(fs.readFileSync(path.join(src, 'utils/scroll.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const api = {}
  const frames = []
  vm.runInNewContext(code, { exports: api, setTimeout: fn => frames.push(fn) })
  for (const [height, y, target, expected] of [[80, 0, 50, 0], [300, -30, 80, 80], [300, 270, -50, 0], [300, 30, 500, 200]]) {
    const offsets = []
    let finished = 0
    api.scrollTo({ scrollToOffset: ({ offset }) => offsets.push(offset) }, {
      contentSize: { height }, layoutMeasurement: { height: 100 }, contentOffset: { y },
    }, target, 100, () => finished++)
    while (frames.length) frames.shift()()
    assert.equal(finished, 1)
    assert.ok(offsets.every(offset => offset >= 0 && offset <= Math.max(0, height - 100)))
    assert.equal(offsets.at(-1) ?? y, expected)
  }
})
