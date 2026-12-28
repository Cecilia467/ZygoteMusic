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
const theme = {
  'b-row-divider': 1,
  'c-divider': '#333333',
  'w-title': 600,
  'c-selected-border': 'transparent',
}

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

function jsxInfo(file) {
  const text = fs.readFileSync(path.join(src, settingDir, file), 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
  const elements = []
  const imports = []
  const visit = node => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      imports.push(node.moduleSpecifier.text)
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      elements.push(node.tagName.getText(source))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { text, elements, imports }
}

test('standalone setting rows keep their bottom divider', () => {
  const { default: CheckBoxItem } = load(`${settingDir}/components/CheckBoxItem.tsx`, {
    react,
    'react/jsx-runtime': jsx,
    'react-native': reactNative,
    '@/components/ui/checkbox': { CheckBox: 'CheckBox' },
    '@/components/ui/row': { Row: 'Row' },
  })
  for (const props of [
    { check: true, label: 'choice', onChange() {} },
    { check: false, label: 'toggle', onChange() {} },
  ]) {
    const row = CheckBoxItem(props)
    assert.equal(row.type, 'Row')
    assert.match(row.props.className, /py-1\.5/)
    assert.equal(row.props.children.type, 'CheckBox')
  }

  const checkboxItem = jsxInfo('components/CheckBoxItem.tsx')
  assert.ok(checkboxItem.imports.some(name => name.endsWith('/row')), 'CheckBoxItem should use the shared Row divider')

  const inputItem = jsxInfo('components/InputItem.tsx')
  assert.ok(inputItem.imports.some(name => name.endsWith('/row')), 'InputItem should use the shared Row divider')
  assert.ok(inputItem.elements.includes('Row'), 'InputItem should render Row')
  assert.doesNotMatch(inputItem.text, /border-b-0|\bborder-b\b|\bborder-divider\b/)
})

test('choices of one multi-choice setting render without dividers between them', () => {
  const { default: OptionItem } = load(`${settingDir}/components/OptionItem.tsx`, {
    react,
    'react/jsx-runtime': jsx,
    'react-native': reactNative,
    '@/components/ui/checkbox': { CheckBox: 'CheckBox' },
  })
  const option = OptionItem({ check: true, label: 'choice', onChange() {} })
  assert.equal(option.type, 'View')
  assert.equal(option.props.className, 'justify-center py-1.5')
  assert.doesNotMatch(option.props.className, /\bborder\b|border-b|border-divider/)
  assert.equal(option.props.children.type, 'CheckBox')

  const source = fs.readFileSync(path.join(src, settingDir, 'components/OptionItem.tsx'), 'utf8')
  assert.doesNotMatch(source, /ui\/row|<Row\b|\bRow\b|border-b|border-divider/)
})

test('each setting block closes with one divider while its heading keeps compact spacing', () => {
  const { default: SubTitle } = load(`${settingDir}/components/SubTitle.tsx`, {
    react,
    'react/jsx-runtime': jsx,
    'react-native': reactNative,
    '@/components/ui/text': { Text: 'Text' },
    '@/store/theme/hook': { useTheme: () => theme },
  })
  const title = SubTitle({ title: 'Heading', children: 'content' })
  const [label, spacer, content] = title.props.children
  assert.equal(title.type, 'View')
  assert.equal(title.props.className, 'py-2')
  assert.equal(title.props.style.borderBottomWidth, 1)
  assert.equal(title.props.style.borderBottomColor, theme['c-divider'])
  assert.equal(label.type, 'Text')
  assert.equal(label.props.children, 'Heading')
  assert.equal(spacer.type, 'View')
  assert.equal(spacer.props.className, 'my-1.5 h-px')
  assert.equal(content, 'content')

  const source = fs.readFileSync(path.join(src, settingDir, 'components/SubTitle.tsx'), 'utf8')
  assert.doesNotMatch(source, /Separator|bg-border|bg-divider|border-t\b/)
})

test('ordinary list rows keep their divider for lists outside settings', () => {
  const { Row } = load('components/ui/row.tsx', {
    'react/jsx-runtime': jsx,
    'react-native': reactNative,
    './utils': utils,
    '@/store/theme/hook': { useTheme: () => theme },
  })
  const row = Row({ children: 'row' })
  assert.equal(row.props.style[0].borderBottomWidth, 1)
  assert.equal(row.props.style[0].borderBottomColor, theme['c-divider'])
  assert.doesNotMatch(row.props.className, /border-b/)
})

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

test('single-choice settings use borderless sub-items under one closing block divider', () => {
  for (const file of optionGroups) {
    const { text, elements, imports } = jsxInfo(file)
    assert.ok(elements.includes('OptionItem'), `${file}: choices should use OptionItem`)
    assert.ok(elements.includes('SubTitle'), `${file}: the setting block should be headed by SubTitle`)
    assert.ok(!elements.includes('CheckBoxItem'), `${file}: choices must not use the standalone CheckBoxItem divider`)
    assert.ok(!elements.includes('Row') && !elements.includes('Separator'), `${file}: contains a row divider`)
    assert.ok(!imports.some(name => name.endsWith('/row') || name.endsWith('/separator')), `${file}: imports a divider primitive`)
    assert.doesNotMatch(text, /\bborder-b\b|\bborder-divider\b/, `${file}: contains an inline divider`)
  }
})

test('independent toggles, inputs and SafeArea keep single-setting dividers; inline alignment stays borderless', () => {
  for (const file of [
    'settings/Basic/index.tsx',
    'settings/Download/EmbedData.tsx',
    'settings/Download/Lyric.tsx',
    'settings/Player/IsSavePlayTime.tsx',
  ]) {
    const { elements, imports } = jsxInfo(file)
    assert.ok(imports.some(name => name.endsWith('/CheckBoxItem')), `${file}: standalone toggles keep CheckBoxItem`)
    assert.ok(elements.includes('CheckBoxItem'), `${file}: standalone toggles render CheckBoxItem`)
  }

  const safeArea = jsxInfo('settings/Basic/SafeArea.tsx')
  assert.ok(safeArea.elements.includes('SubTitle'), 'SafeArea is one setting block closed by SubTitle')
  assert.ok(!safeArea.elements.includes('OptionItem') && !safeArea.elements.includes('CheckBoxItem'))
  assert.doesNotMatch(safeArea.text, /\bRow\b|\bSeparator\b|border-b|border-divider/)

  const lrcAlign = fs.readFileSync(path.join(src, 'screens/PlayDetail/components/SettingPopup/settings/SettingLrcAlign.tsx'), 'utf8')
  assert.doesNotMatch(lrcAlign, /CheckBoxItem|\bRow\b|\bSeparator\b|border-b|border-divider/)
})
