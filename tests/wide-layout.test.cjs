const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadTs } = require('./flows-a-helpers.cjs')

const { isWideLayout, isHorizontalMode } = loadTs('src/utils/layoutMode.ts', {})

test('wide layout: phones keep the compact layout in both orientations', () => {
  assert.equal(isWideLayout(393, 852), false)
  assert.equal(isWideLayout(360, 640), false)
  assert.equal(isWideLayout(852, 393), false)
  assert.equal(isWideLayout(320, 568), false)
})

test('wide layout: tablets and desktop windows get the side navigation rail', () => {
  assert.equal(isWideLayout(1024, 768), true) // landscape tablet
  assert.equal(isWideLayout(1139, 732), true) // desktop window (UWP audit size)
  assert.equal(isWideLayout(1920, 1200), true) // maximized desktop / Continuum
  assert.equal(isWideLayout(1280, 800), true)
  assert.equal(isWideLayout(800, 1280), true) // portrait tablet
  assert.equal(isWideLayout(700, 1000), true)
  assert.equal(isWideLayout(650, 1000), false)
  assert.equal(isWideLayout(0, 0), false)
  assert.equal(isWideLayout(Number.NaN, 800), false)
})

test('horizontal player layout threshold is unchanged', () => {
  assert.equal(isHorizontalMode(1139, 732), true)
  assert.equal(isHorizontalMode(800, 1280), false)
})

test('wide layout wires the side rail and pinned sidebars', () => {
  const root = path.resolve(__dirname, '..')
  const home = fs.readFileSync(path.join(root, 'src/screens/Home/index.tsx'), 'utf8')
  assert.match(home, /<SideNav activeId=\{activeId\} \/>/)
  assert.match(home, /isWide \? null : <BottomNav activeId=\{activeId\} \/>/)
  const songlist = fs.readFileSync(path.join(root, 'src/screens/Home/Views/SongList/index.tsx'), 'utf8')
  assert.match(songlist, /<TagList source=\{tagInfo\.source\} activeTagId=\{tagInfo\.tagId\} pinned \/>/)
  const mylist = fs.readFileSync(path.join(root, 'src/screens/Home/Views/Mylist/index.tsx'), 'utf8')
  assert.match(mylist, /<MyList pinned \/>/)
  const online = fs.readFileSync(path.join(root, 'src/components/OnlineList/index.tsx'), 'utf8')
  assert.match(online, /maxWidth: 1100/)
})
