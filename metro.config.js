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
      // RN 0.88 未公开日志订阅和选中接口。仅在构建时定位 RN 自己使用的 LogBox 单例，
      // 避免在应用模块中深层导入；升级 RN 时在此核对路径和接口。
      'zygote-logbox-data': require.resolve('react-native/Libraries/LogBox/Data/LogBoxData'),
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
