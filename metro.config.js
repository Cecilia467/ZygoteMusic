const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config')
const generateAboutMetadata = require('./scripts/generate-about-metadata')

generateAboutMetadata()

/**
 * Metro configuration
 * https://facebook.github.io/metro/docs/configuration
 *
 * @type {import('metro-config').MetroConfig}
 */
const config = {
  resolver: {
    extraNodeModules: {
      // crypto: require.resolve('react-native-quick-crypto'),
      // iconv-lite 内部会尝试 require('stream')，这里提供一个空实现，避免打包失败
      stream: require.resolve('./shims/stream.js'),
      buffer: require.resolve('@craftzdog/react-native-buffer'),
    },
  },
}

const { withUniwindConfig } = require('uniwind/metro')

module.exports = withUniwindConfig(mergeConfig(getDefaultConfig(__dirname), config), {
  cssEntryFile: './global.css',
  dtsFile: './src/uniwind-types.d.ts',
})
