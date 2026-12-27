const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8')

function readVersionState() {
  const pkg = JSON.parse(read('package.json'))
  const pbxproj = read('ios/LxMusicMobile.xcodeproj/project.pbxproj')
  const manifest = read('windows/ZygoteUwp/Package.appxmanifest')
  const assembly = read('windows/ZygoteUwp/Properties/AssemblyInfo.cs')
  const testPlist = read('ios/LxMusicMobileTests/Info.plist')
  const infoPlist = read('ios/LxMusicMobile/Info.plist')
  const identity = manifest.match(/<Identity[\s\S]*?\bVersion="([^"]+)"/)
  const assemblyVersion = assembly.match(/AssemblyVersion\("([^"]+)"\)/)
  const assemblyFileVersion = assembly.match(/AssemblyFileVersion\("([^"]+)"\)/)
  const marketingVersions = [...pbxproj.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map(match => match[1].trim())
  const projectVersions = [...pbxproj.matchAll(/CURRENT_PROJECT_VERSION = ([^;]+);/g)].map(match => match[1].trim())
  const testPlistVersion = testPlist.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)
  const testPlistBuild = testPlist.match(/<key>CFBundleVersion<\/key>\s*<string>([^<]+)<\/string>/)
  return {
    pkg,
    identity: identity?.[1],
    assemblyVersion: assemblyVersion?.[1],
    assemblyFileVersion: assemblyFileVersion?.[1],
    marketingVersions,
    projectVersions,
    testPlistVersion: testPlistVersion?.[1],
    testPlistBuild: testPlistBuild?.[1],
    infoPlist,
  }
}

test('Android、iOS、UWP 与 package.json 使用同一套版本名和版本号', () => {
  const state = readVersionState()
  const { pkg } = state
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/, 'package.json version 应为三段 semver')
  assert.equal(pkg.versionName, pkg.version, 'versionName 应与 semver version 一致')
  assert.ok(Number.isInteger(pkg.versionCode) && pkg.versionCode > 0, 'versionCode 应为正整数')

  const expectedUwpVersion = `${pkg.versionName}.${pkg.versionCode}`
  assert.equal(state.identity, expectedUwpVersion, 'UWP Identity Version 应为 versionName.versionCode')
  assert.equal(state.assemblyVersion, expectedUwpVersion, 'AssemblyVersion 应与 UWP 包版本一致')
  assert.equal(state.assemblyFileVersion, expectedUwpVersion, 'AssemblyFileVersion 应与 UWP 包版本一致')

  assert.ok(state.marketingVersions.length > 0, '未找到 iOS MARKETING_VERSION')
  assert.deepEqual(new Set(state.marketingVersions), new Set([pkg.versionName]), 'iOS MARKETING_VERSION 应与 versionName 一致')
  assert.ok(state.projectVersions.length > 0, '未找到 iOS CURRENT_PROJECT_VERSION')
  assert.deepEqual(new Set(state.projectVersions), new Set([String(pkg.versionCode)]), 'iOS CURRENT_PROJECT_VERSION 应与 versionCode 一致')
  assert.equal(state.testPlistVersion, pkg.versionName, 'iOS 测试 target 的 CFBundleShortVersionString 应同步')
  assert.equal(state.testPlistBuild, String(pkg.versionCode), 'iOS 测试 target 的 CFBundleVersion 应同步')

  assert.match(state.infoPlist, /<key>CFBundleShortVersionString<\/key>\s*<string>\$\(MARKETING_VERSION\)<\/string>/)
  assert.match(state.infoPlist, /<key>CFBundleVersion<\/key>\s*<string>\$\(CURRENT_PROJECT_VERSION\)<\/string>/)

  const gradle = read('android/app/build.gradle')
  assert.match(gradle, /npmPackageJson\["versionName"\]/)
  assert.match(gradle, /npmPackageJson\["versionCode"\]/)
})

test('Android 分架构 versionCode 不会溢出 32 位整数', () => {
  const { pkg } = readVersionState()
  // android/app/build.gradle: versionCode * 1000 + abiCode (abiCode <= 4)
  assert.ok(pkg.versionCode * 1000 + 4 <= 2147483647, 'versionCode * 1000 + 4 超出 Android int 范围')
})

test('关于页生成的元数据与 package.json 同步', () => {
  const { pkg } = readVersionState()
  const metadataPath = path.join(root, 'src/config/about.generated.json')
  if (!fs.existsSync(metadataPath)) return
  const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'))
  assert.equal(metadata.appVersion, pkg.versionName)
  assert.equal(metadata.appVersionCode, pkg.versionCode)
  assert.equal(metadata.packageVersion, pkg.version)
})
