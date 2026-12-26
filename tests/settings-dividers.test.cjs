const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const src = path.resolve(__dirname, '../src')
const settingDir = 'screens/Home/Views/Setting'
const jsx = require('react/jsx-runtime')
const react = { memo: fn => fn }
const reactNative = { View: 'View' }
const utils = { cn: (...values) => values.filter(Boolean).join(' ') }

function load(file, imports) {
  const filename = path.join(src, file)
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, {
    exports,
    require: name => {
      if (Object.hasOwn(imports, name)) return imports[name]
      throw new Error(`unexpected import: ${name}`)
    },
  }, { filename })
  return exports
}

test('settings checkbox rows and input rows render without dividers', () => {
  const { default: CheckBoxItem } = load(`${settingDir}/components/CheckBoxItem.tsx`, {
    react,
    'react/jsx-runtime': jsx,
    'react-native': reactNative,
    '@/components/ui/checkbox': { CheckBox: 'CheckBox' },
  })
  for (const props of [
    { check: true, label: 'choice', onChange() {} },
    { check: false, label: 'toggle', onChange() {} },
  ]) {
    const row = CheckBoxItem(props)
    assert.equal(row.type, 'View')
    assert.match(row.props.className, /py-2\.5/)
    assert.doesNotMatch(row.props.className, /\bborder\b|border-b|border-divider/)
    assert.equal(row.props.children.type, 'CheckBox')
  }

  const inputItem = fs.readFileSync(path.join(src, settingDir, 'components/InputItem.tsx'), 'utf8')
  assert.doesNotMatch(inputItem, /from ['"]@\/components\/ui\/row['"]|<Row\b|\bRow\b|border-b|border-divider/)
  assert.match(inputItem, /<View className="py-2\.5">/)

  const checkboxItem = fs.readFileSync(path.join(src, settingDir, 'components/CheckBoxItem.tsx'), 'utf8')
  assert.doesNotMatch(checkboxItem, /ui\/row|<Row\b|\bRow\b|border-b|border-divider/)
})

test('section titles keep their spacing without drawing a separator line', () => {
  const { default: SubTitle } = load(`${settingDir}/components/SubTitle.tsx`, {
    react,
    'react/jsx-runtime': jsx,
    'react-native': reactNative,
    '@/components/ui/text': { Text: 'Text' },
  })
  const title = SubTitle({ title: 'Heading', children: 'content' })
  const [label, spacer, content] = title.props.children
  assert.equal(title.type, 'View')
  assert.equal(title.props.className, 'py-3')
  assert.equal(label.type, 'Text')
  assert.equal(label.props.children, 'Heading')
  assert.equal(spacer.type, 'View')
  assert.equal(spacer.props.className, 'my-2 h-px')
  assert.equal(content, 'content')

  const source = fs.readFileSync(path.join(src, settingDir, 'components/SubTitle.tsx'), 'utf8')
  assert.doesNotMatch(source, /Separator|bg-border|bg-divider|border-b|border-divider/)
})

test('ordinary list rows keep their divider for lists outside settings options', () => {
  const { Row } = load('components/ui/row.tsx', {
    'react/jsx-runtime': jsx,
    'react-native': reactNative,
    './utils': utils,
  })
  const row = Row({ children: 'row' })
  assert.match(row.props.className, /border-b border-divider/)
})

test('every settings option group renders its choices without inline divider lines', () => {
  const optionGroups = [
    'settings/Basic/ShareType.tsx',
    'settings/Basic/Language.tsx',
    'settings/Basic/FontSize.tsx',
    'settings/Basic/DrawerLayoutPosition.tsx',
    'settings/Basic/Source.tsx',
    'settings/Player/PlayHighQuality.tsx',
    'settings/List/AddMusicLocationType.tsx',
    'settings/Download/MaxDownloadNum.tsx',
    'settings/Download/FileName.tsx',
    'settings/Download/LyricFormat.tsx',
    'settings/LyricDesktop/TextPositionX.tsx',
    'settings/LyricDesktop/TextPositionY.tsx',
  ]
  for (const file of optionGroups) {
    const text = fs.readFileSync(path.join(src, settingDir, file), 'utf8')
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
    const dividers = []
    const visit = node => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const name = node.tagName.getText(source)
        if (name == 'Row' || name == 'Separator') dividers.push(name)
      }
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const specifier = node.moduleSpecifier.text
        if (specifier.endsWith('/row') || specifier.endsWith('/separator')) dividers.push(specifier)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    assert.deepEqual(dividers, [], `${file}: option group still renders a divider`)
    assert.doesNotMatch(text, /\bborder-b\b|\bborder-divider\b/, `${file}: contains an inline divider`)
    assert.match(text, /CheckBoxItem/, `${file}: choices should use the borderless settings checkbox row`)
  }

  const safeArea = fs.readFileSync(path.join(src, settingDir, 'settings/Basic/SafeArea.tsx'), 'utf8')
  assert.doesNotMatch(safeArea, /from ['"]@\/components\/ui\/row['"]|<Row\b|<Separator\b|border-b|border-divider/)

  const lrcAlign = fs.readFileSync(path.join(src, 'screens/PlayDetail/components/SettingPopup/settings/SettingLrcAlign.tsx'), 'utf8')
  assert.doesNotMatch(lrcAlign, /CheckBoxItem|\bRow\b|\bSeparator\b|border-b|border-divider/)
})

test('shared settings components no longer pull in the list row or separator primitives', () => {
  for (const file of ['CheckBoxItem.tsx', 'InputItem.tsx', 'SubTitle.tsx']) {
    const text = fs.readFileSync(path.join(src, settingDir, 'components', file), 'utf8')
    assert.doesNotMatch(text, /@\/components\/ui\/(row|separator)/, `${file}: still imports a divider primitive`)
    assert.doesNotMatch(text, /border-b|border-divider|\bSeparator\b|\bRow\b/, `${file}: still draws a divider`)
  }
})
