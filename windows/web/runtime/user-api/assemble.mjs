// Assembles the self-contained LX user-script sandbox source.
//
// The sandbox is a single classic script (no ES modules, no imports) because
// it is executed as a Blob-URL Web Worker on EdgeHTML 15 and, as a fallback,
// inside a sandboxed iframe. It is:
//
//   vendor/lx-user-api-preload.js   (byte-identical Android preload)
//        -> preload-compat.mjs      (EdgeHTML 15 syntax fixes)
//   worker/crypto.cjs               (md5/base64/AES/RSA, pure ES5)
//   vendor/regenerator-runtime.js   (regeneratorRuntime for Babel-IE11 async
//                                    output on the legacy eval fallback)
//   generated/quickjs-runtime.generated.cjs
//                                   (QuickJS compiled to WebAssembly, built by
//                                    build-quickjs.mjs; defines __LXQuickJS__)
//   worker/sandbox.cjs              (bootstrap: native hooks, lx_setup, QuickJS
//                                    or legacy eval engine, postMessage
//                                    protocol, console/log capture)
//
// Output: generated/sandbox-source.generated.cjs, imported by index.ts with
// Vite's `?raw` loader. Run `node windows/web/runtime/user-api/assemble.mjs`
// after editing any worker source; the tests fail if the generated file is
// stale or if the vendored preload drifts from the Android asset.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPreloadCompat } from './preload-compat.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
export const RUNTIME_DIR = here
export const REPO_ROOT = path.resolve(here, '../../../..')
export const ANDROID_PRELOAD_PATH = path.join(REPO_ROOT, 'android/app/src/main/assets/script/user-api-preload.js')
export const VENDOR_PRELOAD_PATH = path.join(here, 'vendor/lx-user-api-preload.js')
export const WORKER_CRYPTO_PATH = path.join(here, 'worker/crypto.cjs')
export const WORKER_SANDBOX_PATH = path.join(here, 'worker/sandbox.cjs')
export const VENDOR_REGENERATOR_PATH = path.join(here, 'vendor/regenerator-runtime.js')
export const QUICKJS_BUNDLE_PATH = path.join(here, 'generated/quickjs-runtime.generated.cjs')
export const GENERATED_PATH = path.join(here, 'generated/sandbox-source.generated.cjs')

const GENERATED_HEADER = [
  '/* AUTO-GENERATED FILE - DO NOT EDIT.',
  ' * Built by windows/web/runtime/user-api/assemble.mjs from:',
  ' *   vendor/lx-user-api-preload.js  (copy of android/app/src/main/assets/script/user-api-preload.js, EdgeHTML-15 compat applied)',
  ' *   worker/crypto.cjs',
  ' *   vendor/regenerator-runtime.js  (regenerator-runtime@0.13.11, MIT; Babel-IE11 async helper global)',
  ' *   generated/quickjs-runtime.generated.cjs  (QuickJS WASM engine; run build-quickjs.mjs first)',
  ' *   worker/sandbox.cjs',
  ' * Run `node windows/web/runtime/user-api/assemble.mjs` after changing those files.',
  ' */',
].join('\n')

/**
 * Read the vendored preload and return the EdgeHTML-15 compatible text.
 * @param {{ preloadPath?: string }} [opts]
 * @returns {string}
 */
export function readCompatPreload(opts = {}) {
  const raw = fs.readFileSync(opts.preloadPath || VENDOR_PRELOAD_PATH, 'utf8')
  return buildPreloadCompat(raw)
}

/**
 * Assemble the full sandbox script (classic script; contains the compat
 * preload embedded as a JSON string literal).
 * @param {{ preloadPath?: string }} [opts]
 * @returns {string}
 */
export function assembleSandboxSource(opts = {}) {
  const preloadCompat = readCompatPreload(opts)
  const crypto = fs.readFileSync(WORKER_CRYPTO_PATH, 'utf8')
  const regenerator = fs.readFileSync(VENDOR_REGENERATOR_PATH, 'utf8')
  const quickjs = fs.readFileSync(QUICKJS_BUNDLE_PATH, 'utf8')
  const sandbox = fs.readFileSync(WORKER_SANDBOX_PATH, 'utf8')
  return [
    GENERATED_HEADER,
    '(function () {',
    "'use strict';",
    'var __LX_PRELOAD_SOURCE__ = ' + JSON.stringify(preloadCompat) + ';',
    crypto,
    regenerator,
    quickjs,
    sandbox,
    '})();',
    '',
  ].join('\n')
}

/** Write generated/sandbox-source.generated.cjs. @returns {{ path: string, bytes: number }} */
export function writeGenerated() {
  const source = assembleSandboxSource()
  fs.mkdirSync(path.dirname(GENERATED_PATH), { recursive: true })
  fs.writeFileSync(GENERATED_PATH, source, 'utf8')
  return { path: GENERATED_PATH, bytes: Buffer.byteLength(source) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = writeGenerated()
  console.log(`[lx-user-api] wrote ${path.relative(REPO_ROOT, out.path)} (${out.bytes} bytes)`)
}
