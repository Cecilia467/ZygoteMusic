require 'fileutils'
require 'json'

# RNN 8.9.0 ships iOS code written for older React Native APIs. Stage a local
# pod so CocoaPods builds the patched source without modifying node_modules.
def prepare_rnn_89_pod(ios_dir)
  rnn_manifest = Pod::Executable.execute_command('node', ['-p',
    'require.resolve("react-native-navigation/package.json", {paths: [process.argv[1]]})',
    ios_dir]).strip
  source_package = File.dirname(rnn_manifest)
  return unless JSON.parse(File.read(rnn_manifest))['version'] == '8.9.0'

  patched_files = {
    'ios/RNNAppDelegate.mm' => [
      ['#import <ReactNativeNavigation/ReactNativeNavigation.h>', '#import "ReactNativeNavigation.h"'],
      ['    RCTAppSetupPrepareApp(application, YES);', '    // RCTReactNativeFactory handles app setup on React Native 0.88.'],
      [/^(    RCTEnableTurboModuleInterop\(YES\);\n)    RCTEnableTurboModuleInteropBridgeProxy\(YES\);(?=\n[ \t]*\n    self\.reactNativeFactory)/, "#ifndef RCT_REMOVE_LEGACY_MODULE_INTEROP\n\\1#endif"]
    ],
    'ios/RNNReactView.mm' => [["#import <React/RCTRootContentView.h>\n", '']],
    'ios/RNNViewLocation.mm' => [["#import <React/RCTSafeAreaView.h>\n", '']],
    'ReactNativeNavigation.podspec' => [
      ["  s.dependency 'HMSegmentedControl'", [
        "  s.dependency 'HMSegmentedControl'",
        "  s.dependency 'React-RCTAppDelegate'",
        "  s.dependency 'ReactAppDependencyProvider'",
        "  s.dependency 'React-RCTLinking'",
        "  s.dependency 'React-RuntimeApple'"
      ].join("\n")]
    ]
  }

  patched_sources = patched_files.map do |path, replacements|
    source = File.binread(File.join(source_package, path))
    replacements.each do |before, after|
      unless source.sub!(before, after)
        raise "Cannot apply the React Native 0.88 compatibility patch to RNN 8.9.0's #{path}."
      end
    end
    [path, source]
  end

  pod_path = 'build/rnn-8.9.0-rn-0.88'
  destination = File.join(ios_dir, pod_path)
  FileUtils.mkdir_p(File.join(destination, 'ios'))
  FileUtils.cp_r(File.join(source_package, 'ios', '.'), File.join(destination, 'ios'))
  FileUtils.cp(rnn_manifest, File.join(destination, 'package.json'))
  patched_sources.each do |path, source|
    File.binwrite(File.join(destination, path), source)
  end
  pod_path
end
