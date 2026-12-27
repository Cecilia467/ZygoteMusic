const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const lyricFiles = [
  'src/screens/PlayDetail/Horizontal/Lyric.tsx',
  'src/screens/PlayDetail/Vertical/Lyric.tsx',
]

test('lyric spacer follows the measured list height instead of width-based padding', () => {
  for (const file of lyricFiles) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    assert.doesNotMatch(source, /paddingTop:\s*'100%'/, `${file} must not use width-relative paddingTop: 100%`)
    assert.match(source, /onLayout=\{handleListLayout\}/, `${file} measures the lyric viewport`)
    assert.match(source, /height: listHeight/, `${file} sizes the spacer from the measured viewport height`)
    assert.match(source, /setListHeight\(/, `${file} stores the measured viewport height`)
  }
})

test('lyric active-line anchor is capped and the progress overlay follows it', () => {
  for (const file of lyricFiles) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    assert.match(source, /const MAX_ANCHOR_OFFSET = 180/)
    assert.match(source, /Math\.min\(listHeight \* 0\.42, MAX_ANCHOR_OFFSET\)/)
    assert.match(source, /scrollToOffset\(\{ offset: target, animated: false \}\)/)
    assert.match(source, /anchorOffset=\{listHeight > 0 \? getAnchorOffset\(listHeight\) : undefined\}/)
  }
  const playLine = fs.readFileSync(path.join(root, 'src/screens/PlayDetail/components/PlayLine.tsx'), 'utf8')
  assert.match(playLine, /anchorOffset\?: number/)
  assert.match(playLine, /top: anchorOffset/)
  assert.match(playLine, /anchorOffset \?\? scrollInfo\.layoutMeasurement\.height \* 0\.4/)
})
