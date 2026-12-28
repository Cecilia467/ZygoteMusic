const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

test('Bilibili is disabled by default and the experimental switch is localized', () => {
  const defaults = read('src/config/defaultSetting.ts')
  const types = read('src/types/app_setting.d.ts')
  assert.match(defaults, /'bili\.enable': false/)
  assert.match(types, /'bili\.enable': boolean/)

  const labels = {
    'src/lang/zh-cn.json': '哔哩哔哩接口（实验性）',
    'src/lang/zh-tw.json': '嗶哩嗶哩介面（實驗性）',
    'src/lang/en-us.json': 'Bilibili API (Experimental)',
  }
  for (const [file, label] of Object.entries(labels)) {
    assert.match(read(file), new RegExp(`"setting_basic_bili_enable": "${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`))
  }
})

test('Bilibili cookie setting is only rendered after enabling the experimental switch', () => {
  const lab = read('src/screens/Home/Views/Setting/settings/Lab/index.tsx')
  assert.match(lab, /useSettingValue\('bili\.enable'\)/)
  assert.match(lab, /updateSetting\(\{ 'bili\.enable': enabled \}\)/)

  const source = read('src/screens/Home/Views/Setting/settings/Source/index.tsx')
  assert.match(source, /useSettingValue\('bili\.enable'\)/)
  assert.match(source, /\{biliEnabled \? <BiliCookie \/> : null\}/)
  assert.doesNotMatch(source, /updateSetting\(\{ 'bili\.enable'/)
})

test('search sources hide Bilibili until enabled and Bilibili exposes no hot search', () => {
  const search = read('src/screens/Home/Views/Search/index.tsx')
  assert.match(search, /sources\.filter\(source => source !== 'bili'\)/)
  assert.match(search, /getVisibleSources\(type, biliEnabled\)/)
  assert.match(search, /normalizeSelection\(info\.type, info\.source, biliEnabledRef\.current\)/)

  const bili = read('src/utils/musicSdk/bili/index.js')
  assert.doesNotMatch(bili, /hotSearch/)
  assert.equal(fs.existsSync(path.join(root, 'src/utils/musicSdk/bili/hotSearch.js')), false)

  const hotState = read('src/store/hotSearch/state.ts')
  assert.match(hotState, /musicSdk\[source\.id as LX\.OnlineSource\]\?\.hotSearch/)
  const hot = read('src/core/hotSearch.ts')
  assert.doesNotMatch(hot, /'bili'/)
})

test('bottom navigation mounts the pill indicator only for the selected tab', () => {
  const nav = read('src/screens/Home/BottomNav.tsx')
  assert.match(nav, /\{selected && showIndicator \? \(/)
  assert.match(nav, /borderRadius: theme\['r-nav-indicator'\]/)
  // A single always-mounted transparent view was the source of the Android
  // square-corner regression after switching tabs.
  assert.doesNotMatch(nav, /backgroundColor: selected \? theme\['c-nav-selected-bg'\] : 'transparent'/)
})
