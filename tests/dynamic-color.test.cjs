const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')

function loadTheme() {
  const cache = new Map()
  const loadFile = current => {
    if (cache.has(current)) return cache.get(current).exports
    const filename = path.join(root, 'src', current)
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText
    const module = { exports: {} }
    cache.set(current, module)
    const resolveRelative = name => {
      const base = path.posix.join(path.posix.dirname(current), name)
      for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`, `${base}/index.tsx`]) {
        if (fs.existsSync(path.join(root, 'src', candidate))) return loadFile(candidate)
      }
      return null
    }
    vm.runInNewContext(code, {
      exports: module.exports,
      module,
      require: name => {
        if (name === 'react-native-paper') return require('./fixtures/paper-theme.cjs')
        if (name.startsWith('.')) {
          const relative = resolveRelative(name)
          if (relative) return relative
        }
        return require(name)
      },
    }, { filename })
    return module.exports
  }
  return loadFile('theme/index.ts')
}

test('dynamic color rebuilds Material palettes from a cover or wallpaper seed while keeping shapes', () => {
  const theme = loadTheme()
  const staticMd3 = theme.getThemePalette('md3', false)
  const staticMd3e = theme.getThemePalette('md3e', false)
  const redMd3 = theme.getThemePalette('md3', false, '#ff0000', 'cover')
  const redMd3e = theme.getThemePalette('md3e', false, '#ff0000', 'cover')
  const systemMd3 = theme.getThemePalette('md3', false, '#ff0000', 'system')

  assert.notEqual(redMd3['c-primary'], staticMd3['c-primary'])
  assert.notEqual(redMd3['c-content-background'], staticMd3['c-content-background'])
  assert.notEqual(redMd3e['c-primary'], staticMd3e['c-primary'])
  assert.notEqual(systemMd3['c-content-background'], redMd3['c-content-background'], 'TonalSpot and Content produce different dynamic surfaces')

  for (const palette of [redMd3, redMd3e, systemMd3]) {
    for (const [name, value] of Object.entries(palette)) {
      if (name.startsWith('c-') || name.startsWith('f-') || name.startsWith('a-')) assert.equal(typeof value, 'string', name)
      else assert.equal(typeof value, 'number', name)
    }
  }
  for (const token of ['r-card', 'r-control', 'r-dialog', 'r-menu', 'r-playerbar', 'r-nav-indicator', 's-nav', 'f-body']) {
    assert.equal(redMd3[token], staticMd3[token], token)
    assert.equal(redMd3e[token], staticMd3e[token], token)
  }
  assert.equal(redMd3, theme.getThemePalette('md3', false, '#FF0000', 'cover'), 'dynamic palettes are cached')
  assert.equal(theme.getThemePalette('translucent', false, '#ff0000', 'cover'), theme.colors, 'default theme ignores dynamic seeds')
  assert.equal(theme.getThemePalette('miuix', false, '#ff0000', 'cover')['c-primary'], '#277AF7')
  assert.equal(theme.getThemePalette('md3', false, 'not-a-color', 'cover'), staticMd3)
  assert.equal(theme.getThemePageColor('md3', '#ff0000', 'cover'), redMd3['c-content-background'])
})

test('player bar and bottom navigation expose rounded Material tokens', () => {
  const theme = loadTheme()
  const md3 = theme.getThemePalette('md3', false)
  const md3e = theme.getThemePalette('md3e', false)
  const miuix = theme.getThemePalette('miuix', false)
  const translucent = theme.getThemePalette('translucent', false)
  assert.equal(md3['r-playerbar'], 28)
  assert.equal(md3e['r-playerbar'], 28)
  assert.equal(miuix['r-playerbar'], 20)
  assert.equal(translucent['r-playerbar'], 0)
  assert.equal(md3['r-nav-indicator'], 9999)
  assert.equal(md3e['r-nav-indicator'], 9999)
})

test('dynamic color settings and native seed module are wired', () => {
  const defaults = fs.readFileSync(path.join(root, 'src/config/defaultSetting.ts'), 'utf8')
  assert.match(defaults, /'theme\.dynamicColor': true/)
  assert.match(defaults, /'theme\.dynamicColorSource': 'cover'/)
  const init = fs.readFileSync(path.join(root, 'src/core/init/index.ts'), 'utf8')
  assert.match(init, /initDynamicColor/)
  const sync = fs.readFileSync(path.join(root, 'src/core/init/dynamicColor.ts'), 'utf8')
  assert.match(sync, /extractColorSeed/)
  assert.match(sync, /getSystemColorSeed/)
  assert.match(sync, /setThemeSeed/)
  const provider = fs.readFileSync(path.join(root, 'src/store/Provider/ThemeProvider.tsx'), 'utf8')
  assert.match(provider, /useThemeSeed/)
  assert.match(provider, /theme\.dynamicColorSource/)
  const playerBar = fs.readFileSync(path.join(root, 'src/components/player/PlayerBar/index.tsx'), 'utf8')
  assert.match(playerBar, /r-playerbar/)
  assert.match(playerBar, /borderTopLeftRadius/)
  const bottomNav = fs.readFileSync(path.join(root, 'src/screens/Home/BottomNav.tsx'), 'utf8')
  assert.match(bottomNav, /r-nav-indicator/)
  const java = fs.readFileSync(path.join(root, 'android/app/src/main/java/cn/yamakiri/zygote/color/ColorModule.java'), 'utf8')
  assert.match(java, /extractSeed/)
  assert.match(java, /getSystemSeed/)
})
