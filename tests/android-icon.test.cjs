const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const res = path.join(root, 'android/app/src/main/res')
const iconNames = ['ic_launcher.xml', 'ic_launcher_round.xml']

test('Android 12+ launcher icons use adaptive layers for both launcher and round icons', () => {
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8')
  assert.match(manifest, /android:icon="@mipmap\/ic_launcher"/)
  assert.match(manifest, /android:roundIcon="@mipmap\/ic_launcher_round"/)

  for (const name of iconNames) {
    const icon = fs.readFileSync(path.join(res, 'mipmap-anydpi-v26', name), 'utf8')
    assert.match(icon, /<adaptive-icon\b/)
    assert.match(icon, /<background[^>]*android:drawable="@color\/ic_launcher_background"/)
    assert.match(icon, /<foreground[^>]*android:drawable="@drawable\/ic_launcher_foreground"/)
  }
})

test('Android 13+ themed icons use a dedicated filled monochrome layer', () => {
  for (const name of iconNames) {
    const icon = fs.readFileSync(path.join(res, 'mipmap-anydpi-v33', name), 'utf8')
    assert.match(icon, /<monochrome[^>]*android:drawable="@drawable\/ic_launcher_monochrome"/)
  }

  const monochrome = fs.readFileSync(path.join(res, 'drawable/ic_launcher_monochrome.xml'), 'utf8')
  assert.match(monochrome, /<vector\b/)
  assert.match(monochrome, /android:fillColor="#FFFFFFFF"/)
  assert.doesNotMatch(monochrome, /android:strokeColor/)
})
