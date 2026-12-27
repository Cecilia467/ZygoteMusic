const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

test('closed drawer backdrop is never pressable (real clicks reach the page)', () => {
  const root = path.resolve(__dirname, '..')
  const drawer = fs.readFileSync(path.join(root, 'src/components/common/DrawerLayoutFixed.tsx'), 'utf8')
  assert.match(drawer, /onDismiss=\{isOpen \? closeDrawer : undefined\}/)
  assert.match(drawer, /pointerEvents=\{isOpen \? 'auto' : 'none'\}/)
  const backdrop = fs.readFileSync(path.join(root, 'src/components/ui/backdrop.tsx'), 'utf8')
  assert.match(backdrop, /\{onDismiss && <Pressable/)
  assert.match(backdrop, /pointerEvents=\{onDismiss \? 'auto' : 'none'\}/)
})
