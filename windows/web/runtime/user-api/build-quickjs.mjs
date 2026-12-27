// Builds the QuickJS (WebAssembly) user-script engine bundle that is embedded
// into the sandbox worker source.
//
//   worker/quickjs-entry.mjs  +  quickjs-emscripten-core@0.27.0
//   + @jitl/quickjs-wasmfile-release-sync@0.27.0 (emscripten glue + wasm)
//        -> esbuild IIFE (ES2017, wasm inlined as base64, no network)
//        -> generated/quickjs-runtime.generated.cjs
//
// `assemble.mjs` concatenates the generated bundle into the self-contained
// sandbox script. Run this script after editing worker/quickjs-entry.mjs or
// bumping the QuickJS packages, then run assemble.mjs:
//
//   node windows/web/runtime/user-api/build-quickjs.mjs
//   node windows/web/runtime/user-api/assemble.mjs
//
// Pinned to 0.27.0 on purpose: its wasm is a pre-bulk-memory (MVP) build that
// EdgeHTML 18's WebAssembly decoder accepts. 0.32.x emits a DataCount section
// (id 12) and memory.init/copy/fill opcodes, which EdgeHTML 18 rejects with
// "Invalid known section opcode 12" (verified on the real UWP WebView).
//
// The output is deterministic (esbuild is pinned in devDependencies) and is
// committed so neither `npm run web:build` nor the UWP build needs to run
// esbuild again.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
export const QUICKJS_ENTRY_PATH = path.join(here, 'worker/quickjs-entry.mjs')
export const QUICKJS_GENERATED_PATH = path.join(here, 'generated/quickjs-runtime.generated.cjs')

// EdgeHTML 18 has WebAssembly but no BigInt64Array/BigUint64Array. Newer
// emscripten glue (0.32.x) creates those typed-array *views* (never BigInt
// data) in its heap-refresh helper; 0.27.0 does not. Drop the two constructors
// when present so either glue stays runnable on EdgeHTML 18.
const BIGINT_VIEW_CREATE = 'new BigInt64Array(a);new BigUint64Array(a)'
const BIGINT_VIEW_REPLACEMENT = 'void 0'

const BANNER = [
  '/* AUTO-GENERATED FILE - DO NOT EDIT.',
  ' * QuickJS WASM user-script engine for the LX sandbox.',
  ' * Built by windows/web/runtime/user-api/build-quickjs.mjs from:',
  ' *   worker/quickjs-entry.mjs',
  ' *   quickjs-emscripten-core@0.27.0',
  ' *   @jitl/quickjs-wasmfile-release-sync@0.27.0 (emscripten glue + wasm, inlined as base64)',
  ' * Run `node windows/web/runtime/user-api/build-quickjs.mjs` after changing the entry or packages.',
  ' */',
].join('\n')

/**
 * Bundle the QuickJS engine. Returns the generated source without writing it
 * when `opts.write` is false (used by the freshness test).
 * @param {{ outfile?: string, write?: boolean }} [opts]
 * @returns {Promise<{ path: string, code: string, bytes: number }>}
 */
export async function buildQuickJSBundle(opts = {}) {
  const outfile = opts.outfile || QUICKJS_GENERATED_PATH
  const write = opts.write !== false
  const result = await esbuild.build({
    entryPoints: [QUICKJS_ENTRY_PATH],
    ...(write ? { outfile } : {}),
    bundle: true,
    format: 'iife',
    globalName: '__LXQuickJS__',
    platform: 'browser',
    target: ['es2017'],
    minify: true,
    legalComments: 'none',
    charset: 'ascii',
    loader: { '.wasm': 'base64' },
    logLevel: 'silent',
    banner: { js: BANNER },
    write,
    plugins: [
      {
        name: 'edgehtml-quickjs-patches',
        setup(build) {
          build.onLoad({ filter: /quickjs-wasmfile-release-sync[\\/]dist[\\/]emscripten-module\.browser\.mjs$/ }, async (args) => {
            let contents = await fs.promises.readFile(args.path, 'utf8')
            if (contents.includes(BIGINT_VIEW_CREATE)) contents = contents.replace(BIGINT_VIEW_CREATE, BIGINT_VIEW_REPLACEMENT)
            return { contents, loader: 'js' }
          })
        },
      },
    ],
  })
  const code = write ? fs.readFileSync(outfile, 'utf8') : ((result.outputFiles && result.outputFiles[0] && result.outputFiles[0].text) || '')
  return { path: outfile, code, bytes: Buffer.byteLength(code) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = await buildQuickJSBundle()
  console.log(`[lx-user-api] wrote ${path.relative(path.resolve(here, '../../../..'), out.path)} (${out.bytes} bytes)`)
}
