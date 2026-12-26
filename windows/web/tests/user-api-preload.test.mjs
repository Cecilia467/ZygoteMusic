// Static / build-integrity checks for the LX user-script sandbox:
//  - the vendored preload is byte-identical to the Android asset
//  - the raw preload is NOT ES2017-parseable (EdgeHTML 15 rejects it) while
//    the compat transform output IS
//  - the generated sandbox source is fresh, self-consistent, and ES2017-only
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import * as acorn from 'acorn'
import {
  assembleSandboxSource,
  ANDROID_PRELOAD_PATH,
  VENDOR_PRELOAD_PATH,
  WORKER_CRYPTO_PATH,
  WORKER_SANDBOX_PATH,
  GENERATED_PATH,
  readCompatPreload,
} from '../runtime/user-api/assemble.mjs'
import { buildPreloadCompat, PRELOAD_PATCHES, COMPAT_MARKERS } from '../runtime/user-api/preload-compat.mjs'

const sha256 = (data) => createHash('sha256').update(data).digest('hex')
const parseEs2017 = (code, label) => acorn.parse(code, { ecmaVersion: 2017, sourceType: 'script', allowHashBang: false, locations: false })
const toLF = (text) => text.replace(/\r\n/g, '\n')
const rawPreloadFile = fs.readFileSync(ANDROID_PRELOAD_PATH, 'utf8')
// Line endings are normalized for the transform/tests: the Android asset uses
// CRLF, git may normalize the vendored copy on checkout, and generated output
// must be identical either way.
const rawPreload = toLF(rawPreloadFile)
const compatPreload = readCompatPreload()

test('vendored preload matches android/app/src/main/assets/script/user-api-preload.js (byte-identical up to CRLF/LF normalization)', () => {
  const vendoredBytes = fs.readFileSync(VENDOR_PRELOAD_PATH)
  const androidBytes = fs.readFileSync(ANDROID_PRELOAD_PATH)
  const vendored = vendoredBytes.toString('utf8')
  const android = androidBytes.toString('utf8')
  assert.equal(toLF(vendored), toLF(android), 'vendor/lx-user-api-preload.js drifted from the Android preload')
  // In this working tree the copy is byte-identical (same SHA-256, CRLF preserved).
  // A git checkout with autocrlf may normalize the vendored copy to LF; that is
  // the only permitted difference.
  assert.ok(vendoredBytes.equals(androidBytes) || toLF(vendored) === toLF(android))
  if (vendoredBytes.equals(androidBytes)) assert.equal(sha256(vendoredBytes), sha256(androidBytes))
  assert.ok(androidBytes.length > 20000, 'preload unexpectedly small')
})

test('raw preload uses post-ES2017 syntax that EdgeHTML 15 cannot parse', () => {
  assert.match(rawPreload, /60_000/, 'expected numeric separator in raw preload')
  assert.match(rawPreload, /\.\.\.options \}/, 'expected object spread in raw preload')
  assert.match(rawPreload, /\{ \.\.\.config \}/, 'expected object rest in raw preload')
  assert.throws(() => parseEs2017(rawPreload, 'raw preload'), 'raw preload should not parse as ES2017')
})

test('compat preload parses as ES2017 and rewrites only the three documented spots', () => {
  assert.doesNotThrow(() => parseEs2017(compatPreload, 'compat preload'))
  assert.equal(compatPreload.length, rawPreload.length + PRELOAD_PATCHES.reduce((n, p) => n + p.replace.length - p.find.length, 0))
  assert.ok(compatPreload.includes(COMPAT_MARKERS.numericSeparator))
  assert.ok(compatPreload.includes(COMPAT_MARKERS.spread))
  assert.ok(compatPreload.includes(COMPAT_MARKERS.rest))
  assert.ok(!/\d_\d/.test(compatPreload))
  assert.ok(!/\{ \.\.\.config \}/.test(compatPreload))
  // Protocol surface must survive the transform untouched.
  for (const needle of [
    "globalThis.lx_setup = (key, id, name, description, version, author, homepage, rawScript) => {",
    '__lx_native_call__utils_str2b64',
    '__lx_native_call__utils_b642buf',
    '__lx_native_call__utils_str2md5',
    '__lx_native_call__utils_aes_encrypt',
    '__lx_native_call__utils_rsa_encrypt',
    '__lx_native_call__set_timeout',
    "Object.defineProperty(globalThis, '__lx_native__'",
    "globalThis.lx = {",
    "version: '2.0.0'",
    "env: 'mobile'",
    "EVENT_NAMES",
    "showUpdateAlert",
    "Preload finished.",
  ]) {
    assert.ok(compatPreload.includes(needle), `compat preload lost ${needle}`)
  }
  // The rewritten lines keep their original line count (only one inserted line
  // for the destructuring rewrite is expected).
  const rawLines = rawPreload.split('\n').length
  const compatLines = compatPreload.split('\n').length
  assert.equal(compatLines, rawLines + 1)
})

test('preload compat fails loudly if the upstream preload changes shape', () => {
  const broken1 = rawPreload.replace('Math.min(timeout, 60_000)', 'Math.min(timeout, 60001)')
  assert.throws(() => buildPreloadCompat(broken1), /numeric-separator-60000.*did not match/)
  const broken2 = rawPreload.replace('{ method, body, form, formData, ...options }', '{ ...options }')
  assert.throws(() => buildPreloadCompat(broken2), /object-spread-request-options.*did not match/)
  const broken3 = rawPreload.replace('{ ...config }', 'config')
  assert.throws(() => buildPreloadCompat(broken3), /object-rest-descriptor.*did not match/)
  assert.throws(() => buildPreloadCompat('too short'), /missing or too short/)
})

test('generated sandbox source is up to date with assemble.mjs', () => {
  const fresh = assembleSandboxSource()
  const onDisk = fs.readFileSync(GENERATED_PATH, 'utf8')
  assert.equal(onDisk, fresh, 'generated/sandbox-source.generated.cjs is stale; run `node windows/web/runtime/user-api/assemble.mjs`')
})

test('assembled sandbox and worker sources are ES2017-only (EdgeHTML 15 parseable)', () => {
  const assembled = fs.readFileSync(GENERATED_PATH, 'utf8')
  assert.doesNotThrow(() => parseEs2017(assembled, 'assembled sandbox'))
  const crypto = fs.readFileSync(WORKER_CRYPTO_PATH, 'utf8')
  const sandbox = fs.readFileSync(WORKER_SANDBOX_PATH, 'utf8')
  assert.doesNotThrow(() => parseEs2017(crypto, 'worker/crypto.cjs'))
  assert.doesNotThrow(() => parseEs2017(sandbox, 'worker/sandbox.cjs'))
  // No BigInt / async / await / optional chaining in the raw worker runtime.
  for (const [name, code] of [['crypto.cjs', crypto], ['sandbox.cjs', sandbox]]) {
    assert.ok(!/\bBigInt\s*\(/.test(code), `${name} must not call BigInt()`)
    assert.ok(!/\basync\s+function\b/.test(code), `${name} must not use async functions`)
    assert.ok(!/\bawait\b/.test(code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), `${name} must not use await`)
    assert.ok(!/=>/.test(code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), `${name} should stay arrow-free ES5 for EdgeHTML 15`)
    assert.ok(!/\bclass\s+\w+/.test(code), `${name} must not use class syntax`)
  }
  // The preload is embedded as a JSON string literal and must be the compat text.
  assert.ok(assembled.includes(JSON.stringify(compatPreload)), 'assembled sandbox does not embed the compat preload')
  assert.ok(assembled.startsWith('/* AUTO-GENERATED FILE - DO NOT EDIT.'))
})

test('preload embedded in the sandbox still contains the original protocol hooks after JSON round-trip', () => {
  const assembled = fs.readFileSync(GENERATED_PATH, 'utf8')
  const m = /^var __LX_PRELOAD_SOURCE__ = (".*");$/m.exec(assembled)
  assert.ok(m, 'embedded preload literal not found')
  const embedded = JSON.parse(m[1])
  assert.equal(embedded, compatPreload)
  // EdgeHTML 15 compat: no numeric separators survive inside the embedded string either.
  assert.ok(!/\d_\d/.test(embedded))
})
