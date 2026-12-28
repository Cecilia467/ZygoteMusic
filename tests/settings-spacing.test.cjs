const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8')

test('settings secondary pages use tighter shared row and section spacing', () => {
  const section = read('src/screens/Home/Views/Setting/components/Section.tsx')
  assert.match(section, /CardContent className="px-4 py-1"/)

  for (const file of [
    'src/screens/Home/Views/Setting/components/CheckBoxItem.tsx',
    'src/screens/Home/Views/Setting/components/OptionItem.tsx',
    'src/screens/Home/Views/Setting/components/InputItem.tsx',
  ]) {
    const source = read(file)
    assert.match(source, /py-1\.5/, `${file} should use compact row padding`)
    assert.doesNotMatch(source, /py-2\.5/, `${file} still has the old larger row padding`)
  }

  const subTitle = read('src/screens/Home/Views/Setting/components/SubTitle.tsx')
  assert.match(subTitle, /className="py-2"/)
  assert.match(subTitle, /theme\['b-row-divider'\]/)
  assert.match(subTitle, /my-1\.5 h-px/)

  const inputItem = read('src/screens/Home/Views/Setting/components/InputItem.tsx')
  assert.match(inputItem, /mb-1 text-sm/)
})
