const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports, events) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, global: { state_event: events }, require: name => imports[name] })
  return exports
}

test('dynamic background defaults off, survives settings updates and follows the current artwork only', async () => {
  const events = new EventEmitter()
  const common = { bgPic: null }
  const player = { musicInfo: { id: 'one', pic: '/one.jpg' } }
  const defaults = load('config/defaultSetting.ts', {}).default
  const store = { setting: defaults }
  const changes = []
  const imports = {
    '@/config/defaultSetting': defaults,
    '@/config/constant': { isMusicToggleMode: () => true },
    '@/store/setting/state': store,
    '@/store/player/state': player,
    '@/store/common/state': common,
    '@/core/common': { setBgPic(pic) { common.bgPic = pic; changes.push(pic) } },
  }
  const { updateSetting } = load('config/setting.ts', imports)
  const update = patch => {
    const result = updateSetting(patch)
    store.setting = result.setting
    events.emit('configUpdated', result.updatedSettingKeys)
  }
  await load('core/init/common.ts', imports, events).default(store.setting)
  assert.equal(common.bgPic, null)
  update({ 'theme.dynamicBg': true })
  update({ 'player.volume': 0.5 })
  assert.equal(updateSetting(store.setting, true).setting['theme.dynamicBg'], true)
  assert.equal(common.bgPic, '/one.jpg')
  for (const pic of [null, '   ', 'https://example.org/two.jpg', 'https://example.org/two.jpg']) {
    player.musicInfo = { id: 'two', pic }
    events.emit('playerMusicInfoChanged', player.musicInfo)
  }
  update({ 'theme.dynamicBg': false })
  assert.deepEqual(changes, ['/one.jpg', null, 'https://example.org/two.jpg', null])
})

test('artwork removes control fills but preserves page, outlines and foreground contrast', () => {
  const { colors, artworkColors, cssVariables } = load('theme/index.ts', {})
  const css = fs.readFileSync(path.join(__dirname, '../global.css'), 'utf8')
  const roles = new Map(Array.from(css.matchAll(/--color-([\w-]+): var\((--[\w-]+)\)/g), match => [match[1], match[2]]))
  for (const palette of [colors, artworkColors]) {
    const vars = cssVariables(palette)
    for (const [role, name] of roles) assert.ok(vars[name], `missing token for ${role}`)
    const color = role => vars[roles.get(role)]
    assert.equal(color('background'), colors['c-content-background'])
    assert.notEqual(color('background'), 'transparent')
    assert.notEqual(color('primary-foreground'), color('primary'))
    if (palette === colors) {
      assert.notEqual(color('card'), 'transparent')
      assert.equal(color('primary-foreground'), color('background'))
      continue
    }
    for (const role of ['panel', 'card', 'popover', 'primary', 'secondary', 'input', 'muted', 'selected']) {
      assert.equal(color(role), 'transparent', role)
    }
    assert.equal(color('primary-foreground'), color('foreground'))
    for (const role of ['border', 'ghost-line', 'primary-line', 'secondary-line', 'selected-line']) {
      assert.notEqual(color(role), 'transparent', role)
    }
    assert.notEqual(color('selected-line'), color('border'))
    assert.notEqual(color('primary-line'), color('ghost-line'))
  }
})

test('theme provider switches native and Uniwind colors together without remounting children', () => {
  let pic = null
  const palette = load('theme/index.ts', {})
  const { default: Provider } = load('store/Provider/ThemeProvider.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'),
    uniwind: { ScopedVariables: 'ScopedVariables' },
    '@/theme': palette,
    '../theme/state': { ThemeContext: { Provider: 'ThemeContext' } },
    '../common/hook': { useBgPic: () => pic },
  })
  const children = {}
  const render = () => {
    const root = Provider({ children })
    const scope = root.props.children
    assert.equal(scope.props.children, children)
    assert.equal(scope.key, null)
    const expected = pic ? palette.artworkColors : palette.colors
    assert.equal(root.props.value, expected)
    assert.deepEqual(scope.props.variables, palette.cssVariables(expected))
    return scope.props.variables
  }
  const fallback = render()
  pic = 'one.jpg'
  const artwork = render()
  pic = 'two.jpg'
  assert.equal(render(), artwork)
  pic = null
  assert.equal(render(), fallback)
})
