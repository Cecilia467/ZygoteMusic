const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const lyricFiles = [
  'src/screens/PlayDetail/Horizontal/Lyric.tsx',
  'src/screens/PlayDetail/Vertical/Lyric.tsx',
]

test('lyric list reserves symmetric half-viewport spacers so first and last lines can reach the center', () => {
  for (const file of lyricFiles) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    assert.doesNotMatch(source, /paddingTop:\s*'100%'/, `${file} must not use width-relative paddingTop: 100%`)
    assert.match(source, /onLayout=\{handleListLayout\}/, `${file} measures the lyric viewport`)
    assert.match(source, /const anchorOffset = listHeight > 0 \? getAnchorOffset\(listHeight\) : 0/)
    assert.match(source, /height: anchorOffset/, `${file} spacers must reserve the center-anchor space`)
    assert.match(source, /ListHeaderComponent=\{headerSpace\}/, `${file} must reserve half a viewport above the first line`)
    assert.match(source, /ListFooterComponent=\{footerSpace\}/)
    assert.doesNotMatch(source, /ListHeaderComponent=\{spaceComponent\}/)
    assert.match(source, /setListHeight\(/, `${file} stores the measured viewport height`)
    assert.match(source, /listLayoutInfoRef\.current\.spaceHeight = anchor/, `${file} records the header height for the progress overlay`)
  }
})

test('lyric active-line center lands on the viewport center and the progress overlay follows it', () => {
  for (const file of lyricFiles) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    assert.match(source, /const getAnchorOffset = \(listHeight: number\) => listHeight \* 0\.5/)
    assert.match(source, /const headerHeight = layoutInfo\.spaceHeight > 0 \? layoutInfo\.spaceHeight : anchor/)
    assert.match(source, /offset \+= currentHeight \/ 2/)
    assert.match(source, /target = Math\.max\(0, offset - anchor\)/)
    assert.match(source, /scrollToOffset\(\{ offset: target, animated: false \}\)/)
    assert.match(source, /anchorOffset=\{listHeight > 0 \? getAnchorOffset\(listHeight\) : undefined\}/)
  }
  const playLine = fs.readFileSync(path.join(root, 'src/screens/PlayDetail/components/PlayLine.tsx'), 'utf8')
  assert.match(playLine, /anchorOffset\?: number/)
  assert.match(playLine, /top: anchorOffset/)
  assert.match(playLine, /anchorOffset \?\? scrollInfo\.layoutMeasurement\.height \* 0\.5/)
})
