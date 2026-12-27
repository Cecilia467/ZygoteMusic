const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

test('secondary page headers no longer render a visible back indicator', () => {
  const files = [
    'src/screens/Home/Header.tsx',
    'src/screens/Comment/components/Header.tsx',
    'src/screens/PlayDetail/Vertical/components/Header.tsx',
    'src/screens/PlayDetail/Horizontal/components/Header.tsx',
    'src/screens/SonglistDetail/ActionBar.tsx',
  ]
  for (const file of files) {
    const source = read(file)
    assert.doesNotMatch(source, /chevron-left/, `${file} must not render a back chevron`)
    assert.doesNotMatch(source, /t\('back'\)/, `${file} must not render a back label`)
  }
})

test('home child pages swipe right to their parent and keep system back support', () => {
  const source = read('src/screens/Home/index.tsx')
  assert.match(source, /const parent = getParentPage\(activeId\)/)
  assert.match(source, /useBackHandler\(handleBack\)/)
  assert.match(source, /<SwipeGestureView[\s\S]*direction="right"[\s\S]*enabled=\{parent != null\}/)
  assert.match(source, /if \(parent\) setNavActiveId\(parent\)/)
})

test('stack pages swipe right to pop and the player swipes down to pop', () => {
  for (const file of ['src/screens/Comment/index.tsx', 'src/screens/SonglistDetail/index.tsx']) {
    const source = read(file)
    assert.match(source, /<SwipeGestureView direction="right" onSwipe=\{\(\) => \{ void pop\(componentId\) \}\}>/)
  }
  const player = read('src/screens/PlayDetail/index.tsx')
  assert.match(player, /<SwipeGestureView direction="down" onSwipe=\{\(\) => \{ void pop\(componentId\) \}\}>/)
})

test('swipe detection waits for movement and only claims the configured direction', () => {
  const source = read('src/components/common/SwipeGestureView.tsx')
  assert.match(source, /onStartShouldSetPanResponder: \(\) => false/)
  assert.match(source, /isSwipeStart\(direction, gesture\.dx, gesture\.dy\)/)
  assert.match(source, /isSwipeTriggered\(direction, gesture\.dx, gesture\.dy, gesture\.vx, gesture\.vy\)/)
})

test('swipe thresholds reject short, wrong-direction and diagonal drags', () => {
  const filename = path.join(root, 'src/utils/swipeGesture.ts')
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const context = { exports: {} }
  vm.runInNewContext(code, context, { filename: 'swipeGesture.ts' })
  const { isSwipeStart, isSwipeTriggered } = context.exports

  assert.equal(isSwipeStart('right', 20, 5), true)
  assert.equal(isSwipeStart('right', 20, 30), false)
  assert.equal(isSwipeStart('right', -20, 0), false)
  assert.equal(isSwipeStart('down', 5, 20), true)
  assert.equal(isSwipeStart('down', 30, 20), false)

  assert.equal(isSwipeTriggered('right', 80, 10, 0, 0), true)
  assert.equal(isSwipeTriggered('right', 30, 10, 0.6, 0), true)
  assert.equal(isSwipeTriggered('right', 30, 10, 0.2, 0), false)
  assert.equal(isSwipeTriggered('right', 80, 100, 1, 0), false)
  assert.equal(isSwipeTriggered('down', 5, 80, 0, 0), true)
  assert.equal(isSwipeTriggered('down', 5, 30, 0, 0.6), true)
  assert.equal(isSwipeTriggered('down', 5, 30, 0, 0.2), false)
})
