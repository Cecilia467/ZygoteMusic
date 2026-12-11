'use strict'

const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const outputPath = path.join(root, 'src', 'config', 'about.generated.json')

function generateAboutMetadata() {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
  const licenseText = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8')
  const dependencies = Object.keys(manifest.dependencies ?? {}).sort().map(name => {
    const locked = lock.packages?.[`node_modules/${name}`]
    if (typeof locked?.version !== 'string') {
      throw new Error(`Missing locked version for ${name}. Update package-lock.json.`)
    }

    const commit = typeof locked.resolved === 'string' ? locked.resolved.match(/#([0-9a-f]{7,64})$/i)?.[1] : undefined
    return { name, version: locked.version, ...(commit == null ? {} : { commit }) }
  })

  const reactNativeVersion = dependencies.find(item => item.name === 'react-native')?.version
  if (reactNativeVersion == null) throw new Error('Missing locked version for react-native.')

  const metadata = {
    packageVersion: manifest.version,
    appVersion: manifest.versionName ?? manifest.version,
    appVersionCode: manifest.versionCode ?? null,
    reactNativeVersion,
    dependencies,
    licenseText,
  }
  const output = `${JSON.stringify(metadata, null, 2)}\n`
  if (!fs.existsSync(outputPath) || fs.readFileSync(outputPath, 'utf8') !== output) {
    fs.writeFileSync(outputPath, output)
  }
}

module.exports = generateAboutMetadata

if (require.main === module) generateAboutMetadata()
