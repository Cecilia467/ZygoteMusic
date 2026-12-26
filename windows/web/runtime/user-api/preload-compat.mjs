// EdgeHTML 15 compatibility transform for the Android LX user-api preload.
//
// The preload is vendored byte-for-byte at ./vendor/lx-user-api-preload.js
// (and a test asserts it still matches android/app/src/main/assets/script/
// user-api-preload.js). The Android QuickJS build accepts three pieces of
// syntax that EdgeHTML 15's Chakra parser rejects, so the build-time assembler
// rewrites exactly those spots before embedding the preload into the sandbox:
//
//   1. `60_000`            numeric separator (ES2021)   -> `60000`
//   2. `{ ...options }`    object spread (ES2018)       -> Object.assign({...}, options)
//   3. `{ ...config }`     object rest (ES2018)         -> Object.assign({}, descriptor)
//
// Each patch is anchored on an exact snippet; if the upstream preload changes
// the transform throws instead of silently emitting an EdgeHTML-incompatible
// sandbox. Tests parse both the raw and the transformed output with acorn at
// ecmaVersion 2017 to prove the raw file is NOT parseable as ES2017 and the
// transformed file is. Everything else in the preload is ES2015/ES2017 that
// EdgeHTML 15 supports (Proxy, Map/Set, Object.values/entries,
// Object.getOwnPropertyDescriptors, String.padStart, Array#includes, ...).

/** @typedef {{ name: string, find: string, replace: string }} PreloadPatch */

/** @type {PreloadPatch[]} */
export const PRELOAD_PATCHES = [
  {
    name: 'numeric-separator-60000',
    find: 'options.timeout = Math.min(timeout, 60_000)',
    replace: 'options.timeout = Math.min(timeout, 60000)',
  },
  {
    name: 'object-spread-request-options',
    find: 'let request = sendNativeRequest(url, { method, body, form, formData, ...options }, (err, resp) => {',
    replace: 'let request = sendNativeRequest(url, Object.assign({ method: method, body: body, form: form, formData: formData }, options), (err, resp) => {',
  },
  {
    name: 'object-rest-descriptor',
    find: 'for (const [name, { ...config }] of Object.entries(Object.getOwnPropertyDescriptors(obj))) {',
    replace: 'for (const [name, __lx_descriptor] of Object.entries(Object.getOwnPropertyDescriptors(obj))) {\n          const config = Object.assign({}, __lx_descriptor)',
  },
]

/**
 * Apply the documented EdgeHTML 15 patches to the raw preload source.
 * Line endings are normalized to LF first so the generated sandbox is
 * byte-for-byte stable regardless of whether the vendored copy was checked
 * out with CRLF or LF (the Android asset uses CRLF; git may normalize it).
 * @param {string} rawPreload
 * @returns {string}
 */
export function buildPreloadCompat(rawPreload) {
  if (typeof rawPreload !== 'string' || rawPreload.length < 1000) throw new Error('buildPreloadCompat: raw preload source is missing or too short')
  let out = rawPreload.replace(/\r\n/g, '\n')
  for (const patch of PRELOAD_PATCHES) {
    const first = out.indexOf(patch.find)
    if (first === -1) throw new Error(`buildPreloadCompat: preload patch "${patch.name}" did not match; the upstream preload changed and the EdgeHTML 15 compat transform must be reviewed`)
    if (out.indexOf(patch.find, first + 1) !== -1) throw new Error(`buildPreloadCompat: preload patch "${patch.name}" matched more than once`)
    out = out.slice(0, first) + patch.replace + out.slice(first + patch.find.length)
  }
  // Cheap guard against re-introducing syntax the transform exists to remove.
  const numericSeparator = /\d_\d/.exec(out)
  if (numericSeparator) throw new Error(`buildPreloadCompat: numeric separator still present near "${out.slice(Math.max(0, numericSeparator.index - 24), numericSeparator.index + 24)}"`)
  return out
}

/** Snippets that only the transformed output may contain; used by tests. */
export const COMPAT_MARKERS = {
  numericSeparator: 'Math.min(timeout, 60000)',
  spread: 'Object.assign({ method: method, body: body, form: form, formData: formData }, options)',
  rest: 'const config = Object.assign({}, __lx_descriptor)',
}
