const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const src = path.resolve(__dirname, '../src')
const jsx = require('react/jsx-runtime')

function transpile(file) {
  const filename = path.join(src, file)
  return ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
}

function load(file, imports = {}) {
  const exports = {}
  vm.runInNewContext(transpile(file), {
    exports,
    require: name => {
      if (Object.hasOwn(imports, name)) return imports[name]
      throw new Error(`unexpected import: ${name}`)
    },
  }, { filename: file })
  return exports
}

function read(file) {
  return fs.readFileSync(path.join(src, file), 'utf8')
}

test('all page and secondary header bars share one 48dp height token', () => {
  const constants = load('config/constant.ts')
  assert.equal(constants.HEADER_HEIGHT, 48)
  assert.equal(constants.SECONDARY_HEADER_HEIGHT, 48)
  assert.equal(constants.SECONDARY_HEADER_HEIGHT, constants.HEADER_HEIGHT)
})

test('shared secondary header primitives render one panel bar, one tab style and one action style', () => {
  const theme = {
    'h-secondary': 48,
    'c-appbar': '#1C1B1F',
    'b-header-border': 0,
    'c-appbar-border': 'transparent',
    'c-tab-active': '#D0BCFF',
    'c-tab-inactive': '#CAC4D0',
    'w-button': 500,
    'b-tab-indicator': 1,
    's-header-icon': 24,
  }
  const api = load('components/common/SecondaryHeader.tsx', {
    react: { forwardRef: fn => fn },
    'react/jsx-runtime': jsx,
    'react-native': { View: 'View' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/icon': { Icon: 'Icon' },
    '@/components/ui/text': { Text: 'Text' },
    '@/components/ui/utils': { cn: (...values) => values.filter(Boolean).join(' ') },
    '@/config/constant': { SECONDARY_HEADER_HEIGHT: 48 },
    '@/store/theme/hook': { useTheme: () => theme },
  })

  const bar = api.SecondaryHeader({ children: 'content' })
  assert.equal(bar.type, 'View')
  assert.equal(bar.props.style[0].height, 48)
  assert.equal(bar.props.style[0].backgroundColor, theme['c-appbar'])
  assert.equal(bar.props.style[0].borderBottomWidth, 0)
  assert.match(bar.props.className, /\bshrink-0 flex-row items-center px-2\b/)
  assert.equal(bar.props.children, 'content')

  const activeTab = api.HeaderTab({ label: 'Hot', selected: true, onPress() {} })
  assert.equal(activeTab.type, 'Button')
  assert.equal(activeTab.props.variant, 'ghost')
  assert.equal(activeTab.props.size, null)
  assert.equal(activeTab.props.role, 'tab')
  assert.match(activeTab.props.className, /\bh-11\b/)
  assert.equal(activeTab.props.accessibilityState.selected, true)
  assert.equal(activeTab.props.children.type, 'View')
  const activeChildren = Array.from(activeTab.props.children.props.children)
  assert.equal(activeChildren[0].type, 'Text')
  assert.equal(activeChildren[0].props.size, 14)
  assert.equal(activeChildren[0].props.color, theme['c-tab-active'])
  assert.equal(activeChildren[1].type, 'View')

  const idleTab = api.HeaderTab({ label: 'New', selected: false })
  assert.equal(idleTab.props.accessibilityState.selected, false)
  const idleChildren = Array.from(idleTab.props.children.props.children)
  assert.equal(idleChildren[0].props.color, theme['c-tab-inactive'])
  assert.equal(idleChildren[1], null)

  const iconAction = api.HeaderIconButton({ icon: 'dots-vertical', label: 'Actions', onPress() {} })
  assert.equal(iconAction.type, 'Button')
  assert.equal(iconAction.props.variant, 'ghost')
  assert.equal(iconAction.props.size, 'icon')
  assert.match(iconAction.props.className, /\bsize-11\b/)
  assert.equal(iconAction.props.accessibilityLabel, 'Actions')
  assert.equal(iconAction.props.children.type, 'Icon')
  assert.equal(iconAction.props.children.props.rawSize, 24)

  const textAction = api.HeaderTextButton({ label: 'Cancel', onPress() {} })
  assert.equal(textAction.type, 'Button')
  assert.equal(textAction.props.variant, 'ghost')
  assert.equal(textAction.props.size, null)
  assert.match(textAction.props.className, /\bh-11 shrink-0 px-2\b/)
  assert.equal(textAction.props.children, 'Cancel')
})

test('every secondary top bar uses the shared height and surface tokens', () => {
  const discovery = read('screens/Home/Views/DiscoveryHeader.tsx')
  assert.match(discovery, /SecondaryHeader/)
  assert.doesNotMatch(discovery, /min-h-\[38px\]|\bRow\b/)

  const download = read('screens/Home/Views/Download/index.tsx')
  assert.match(download, /<SecondaryHeader>/)
  assert.match(download, /<HeaderIconButton[^>]*icon="dots-vertical"/)
  assert.match(download, /<HeaderTab\b/)
  assert.doesNotMatch(download, /scaleSizeH\(HEADER_HEIGHT\)|ListRowAction onPress=\{handleShowBatchMenu\}/)

  const activeList = read('screens/Home/Views/Mylist/MusicList/ActiveList.tsx')
  assert.match(activeList, /<SecondaryHeader\b/)
  assert.match(activeList, /<HeaderIconButton\b/)
  assert.doesNotMatch(activeList, /height:\s*36|height:\s*scaleSizeH/)

  const searchBar = read('screens/Home/Views/Mylist/MusicList/ListSearchBar.tsx')
  assert.match(searchBar, /<HeaderTextButton\b/)
  assert.match(searchBar, /theme\['c-appbar'\]/)
  assert.match(searchBar, /theme\['b-header-border'\]/)
  assert.doesNotMatch(searchBar, /\bRow\b/)

  const modeBar = read('components/OnlineList/MultipleModeBar.tsx')
  assert.match(modeBar, /<HeaderTab\b/)
  assert.match(modeBar, /<HeaderTextButton\b/)
  assert.match(modeBar, /SECONDARY_HEADER_HEIGHT/)
  assert.doesNotMatch(modeBar, /scaleSizeH\(40\)|size=\{12\}/)

  const commentTabs = read('screens/Comment/index.tsx')
  assert.match(commentTabs, /<SecondaryHeader>/)
  assert.match(commentTabs, /<HeaderTab\b/)
  assert.match(commentTabs, /<HeaderIconButton\b/)
  assert.doesNotMatch(commentTabs, /BAR_HEIGHT|scaleSizeH\(34\)/)

  const commentHeader = read('screens/Comment/components/Header.tsx')
  assert.match(commentHeader, /theme\['h-header'\]/)
  assert.match(commentHeader, /comment_title/)
  assert.doesNotMatch(commentHeader, /chevron-left|t\('back'\)/)
  assert.doesNotMatch(commentHeader, /HEADER_HEIGHT|scaleSizeH/)

  const homeHeader = read('screens/Home/Header.tsx')
  assert.match(homeHeader, /theme\['h-header'\]/)
  assert.doesNotMatch(homeHeader, /min-h-12/)
})

test('same-position items inside discovery bars use the same label, tab and action primitives', () => {
  for (const file of [
    'screens/Home/Views/Search/HeaderBar/index.tsx',
    'screens/Home/Views/SongList/HeaderBar/index.tsx',
    'screens/Home/Views/Leaderboard/Vertical/HeaderBar/index.tsx',
    'screens/Home/Views/Leaderboard/Horizontal/LeftBar.tsx',
  ]) {
    assert.match(read(file), /DiscoveryHeader/, `${file}: should use the shared discovery header`)
  }

  const dropdown = read('components/common/DropdownLabel.tsx')
  assert.match(dropdown, /h-11/)
  assert.match(dropdown, /font-semibold/)
  assert.match(dropdown, /size=\{14\}/)

  const sortTab = read('screens/Home/Views/SongList/HeaderBar/SortTab.tsx')
  assert.match(sortTab, /<HeaderTab\b/)
  assert.doesNotMatch(sortTab, /<Button\b|size="compact"/)

  const tag = read('screens/Home/Views/SongList/HeaderBar/Tag/CurrentTagBtn.tsx')
  assert.match(tag, /h-11/)
  assert.match(tag, /size=\{14\}/)
  assert.match(tag, /font-semibold/)

  const openList = read('screens/Home/Views/SongList/HeaderBar/OpenList/index.tsx')
  assert.match(openList, /<HeaderTextButton\b/)
  assert.doesNotMatch(openList, /<Button\b/)

  const listName = read('screens/Home/Views/Leaderboard/Vertical/HeaderBar/ActiveListName.tsx')
  assert.match(listName, /h-11/)
  assert.match(listName, /font-semibold/)
  assert.match(listName, /size=\{14\}/)
})
