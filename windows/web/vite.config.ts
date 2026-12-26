import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { rnw } from 'vite-plugin-rnw'
import { uniwind } from 'uniwind/vite'
import { defineConfig, type Plugin } from 'vite'
// EdgeHTML-safe CSS pipeline (legacy owner): flattens layers, @property,
// :where()/:is(), color-mix(), logical properties, range media queries and
// adds flex-gap fallbacks. Replaces the earlier flatten-only plugin in
// shims/native/edgehtml-css.ts (still exported for its unit tests).
import { legacyEdgeHtmlCss } from './legacy/edgehtml-css.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')
const shims = path.resolve(here, 'shims')

/**
 * The app source targets React Native. A handful of files import symbols that
 * react-native-web does not export (ToastAndroid, DevMenu, ...). Redirect just
 * those files to a small compatibility module that re-exports react-native
 * plus the missing web implementations. Keeping this as a transform (instead
 * of a global `react-native` alias) lets uniwind's own web resolver keep
 * wrapping the RNW primitives for `className` support.
 */
function rnExtras(): Plugin {
  const targets = new Set([
    path.resolve(repoRoot, 'src/utils/tools.ts'),
    path.resolve(repoRoot, 'src/utils/debugger.ts'),
  ].map(p => p.replace(/\\/g, '/')))
  const target = path.resolve(shims, 'rn-extras.ts').replace(/\\/g, '/')
  return {
    name: 'zygote-rn-extras',
    enforce: 'pre',
    transform(code, id) {
      const cleanId = id.split('?')[0].replace(/\\/g, '/')
      if (!targets.has(cleanId)) return null
      if (!/from\s+['"]react-native['"]/.test(code)) return null
      return {
        code: code.replace(/(from\s+['"])react-native(['"])/g, `$1${target}$2`),
        map: null,
      }
    },
  }
}

/**
 * Vite always emits `<script type="module">` for the entry, even when the
 * output format is IIFE. EdgeHTML 15 (Windows 10 Mobile 1703) ignores module
 * scripts entirely, so rewrite the tag to a classic deferred script. The
 * bundle itself is already a single self-contained IIFE with no import.meta.
 */
function classicScriptForEdgeHtml(): Plugin {
  return {
    name: 'zygote-classic-script',
    enforce: 'post',
    transformIndexHtml(html) {
      return html
        .replace(/<script\s+type="module"\s+crossorigin\s+src="([^"]+)"><\/script>/g, '<script defer src="$1"></script>')
        .replace(/<script\s+type="module"\s+src="([^"]+)"><\/script>/g, '<script defer src="$1"></script>')
        .replace(/<link\s+rel="modulepreload"[^>]*>\s*/g, '')
        .replace(/\s+crossorigin(?=[\s>])/g, '')
    },
  }
}

/**
 * react-native-web 0.22 imports `./createOrderedCSSStyleSheet.js` (with the
 * extension) from its dom StyleSheet module, while uniwind's Vite resolver only
 * matches the extension-less form. Without this patch RNW injects its atomic
 * rules unlayered, so they beat Tailwind's `@layer utilities` rules (black
 * text, transparent buttons, broken layout). Point RNW at uniwind's wrapper,
 * which emits the rules inside `@layer rnw` and lets the utility classes win.
 */
function rnwOrderedStyleSheetPatch(): Plugin {
  return {
    name: 'zygote-rnw-ordered-stylesheet-patch',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer) return null
      const normImporter = importer.replace(/\\/g, '/')
      if (!normImporter.includes('react-native-web/dist/exports/StyleSheet/dom/')) return null
      // legacy/createOrderedCSSStyleSheet.ts = native's wrapper + RNW gap-atom
      // interception on the EdgeHTML branch (flex gap is unsupported there).
      if (source === './createOrderedCSSStyleSheet.js' || source === './createOrderedCSSStyleSheet') return path.resolve(here, 'legacy/createOrderedCSSStyleSheet.ts')
      return null
    },
  }
}

export default defineConfig({
  root: here,
  base: './',
  plugins: [
    rnwOrderedStyleSheetPatch(),
    rnExtras(),
    rnw({
      exclude: /\/node_modules\/(?!react-native|@react-native|expo|@expo|uniwind|lucide-react-native|react-native-svg)/,
    }),
    tailwindcss(),
    uniwind({
      cssEntryFile: './global.css',
      dtsFile: './src/uniwind-types.d.ts',
    }),
    classicScriptForEdgeHtml(),
    legacyEdgeHtmlCss(),
  ],
  resolve: {
    alias: [
      // uniwind's patched StyleSheet wrapper imports RNW's original file
      // without the .js extension; resolve it explicitly for Rolldown.
      { find: /^react-native-web\/dist\/exports\/StyleSheet\/dom\/createOrderedCSSStyleSheet$/, replacement: path.resolve(repoRoot, 'node_modules/react-native-web/dist/exports/StyleSheet/dom/createOrderedCSSStyleSheet.js') },
      // Exact app-file overrides must come before the generic `@/` alias.
      { find: /^@\/utils\/debugger$/, replacement: path.resolve(shims, 'debugger.ts') },
      { find: /^@\/components\/common\/Image$/, replacement: path.resolve(shims, 'ui/image.tsx') },
      { find: /^@\/utils\/nativeModules\/lyricDesktop$/, replacement: path.resolve(shims, 'player/lyricDesktop.ts') },
      { find: /^@\//, replacement: path.resolve(repoRoot, 'src') + '/' },
      { find: /^@web\//, replacement: here + '/' },
      { find: /^react-native-navigation$/, replacement: path.resolve(shims, 'react-native-navigation.ts') },
      { find: /^react-native-track-player$/, replacement: path.resolve(shims, 'react-native-track-player.ts') },
      { find: /^react-native-background-timer$/, replacement: path.resolve(shims, 'react-native-background-timer.ts') },
      { find: /^react-native-svg$/, replacement: path.resolve(shims, 'ui/react-native-svg.tsx') },
      { find: /^@react-native-community\/slider$/, replacement: path.resolve(shims, 'ui/slider.tsx') },
      { find: /^react-native-pager-view$/, replacement: path.resolve(shims, 'ui/pager-view.tsx') },
      { find: /^react-native-fs$/, replacement: path.resolve(shims, 'native/react-native-fs.ts') },
      { find: /^react-native-file-system$/, replacement: path.resolve(shims, 'native/react-native-file-system.ts') },
      { find: /^react-native-local-media-metadata$/, replacement: path.resolve(shims, 'native/react-native-local-media-metadata.ts') },
      { find: /^react-native-quick-md5$/, replacement: path.resolve(shims, 'native/react-native-quick-md5.ts') },
      { find: /^react-native-quick-base64$/, replacement: path.resolve(shims, 'native/react-native-quick-base64.ts') },
      { find: /^@react-native-async-storage\/async-storage$/, replacement: path.resolve(shims, 'native/async-storage.ts') },
      { find: /^@react-native-clipboard\/clipboard$/, replacement: path.resolve(shims, 'native/clipboard.ts') },
      { find: /^react-native-inset-shadow$/, replacement: path.resolve(shims, 'native/inset-shadow.ts') },
      { find: /^react-native-extra-dimensions-android$/, replacement: path.resolve(shims, 'native/extra-dimensions.ts') },
      { find: /^zygote-logbox-data$/, replacement: path.resolve(shims, 'native/logbox-data.ts') },
      // Node polyfills for libraries that were written for Metro/Node.
      { find: /^buffer$/, replacement: path.resolve(repoRoot, 'node_modules/buffer/index.js') },
      { find: /^stream$/, replacement: path.resolve(repoRoot, 'shims/stream.js') },
    ],
  },
  define: {
    __DEV__: 'false',
    global: 'globalThis',
    'process.env.NODE_ENV': '"production"',
  },
  optimizeDeps: {
    include: ['react-native-web', 'react-dom', 'react-dom/client'],
    exclude: ['react-native', 'uniwind', 'lucide-react-native', 'react-native-svg'],
  },
  server: {
    host: '127.0.0.1',
    port: 5199,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2015',
    minify: 'esbuild',
    cssCodeSplit: false,
    cssMinify: false,
    modulePreload: false,
    sourcemap: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 8000,
    rollupOptions: {
      output: {
        // Windows 10 Mobile 1703 ships EdgeHTML 15, which does not execute
        // `<script type="module">` at all. Emit one classic IIFE script (with
        // all dynamic imports inlined) so the same bundle boots on 15063 and
        // on every later desktop Windows.
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'assets/app.js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
})
