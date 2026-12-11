// 基于 lyswhut/react-native-track-player@755501dfcc82ca0b3ffc90f9a8a9fc3f4240a8c9。
// Git 依赖 prepare/build 生成 lib 后执行；DEPENDENCIES_ROOT 可指定临时 node_modules 目录。
const fs = require('node:fs/promises')
const path = require('node:path')

const dependencyRoot = path.resolve(process.env.DEPENDENCIES_ROOT || path.join(__dirname, 'node_modules'))
const trackPlayerRoot = path.join(dependencyRoot, 'react-native-track-player')
const servicePath = 'android/src/main/java/com/guichaguri/trackplayer/service/MusicService.java'
const metadataPath = 'android/src/main/java/com/guichaguri/trackplayer/service/metadata/MetadataManager.java'

const patches = [
  // 使用普通 Service，移除仅属于 HeadlessJsTaskService 的方法和导入。
  [servicePath, 'import android.content.Intent;', 'import android.app.Service;\nimport android.content.Intent;'],
  [
    servicePath,
    `import com.facebook.react.ReactInstanceManager;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactContext;
import com.facebook.react.jstasks.HeadlessJsTaskConfig;`,
    `import com.facebook.react.ReactApplication;
import com.facebook.react.ReactHost;
import com.facebook.react.bridge.ReactContext;`,
  ],
  [
    servicePath,
    'public class MusicService extends HeadlessJsTaskService {',
    'public class MusicService extends Service {',
  ],
  [
    servicePath,
    `    @Nullable
    @Override
    protected HeadlessJsTaskConfig getTaskConfig(Intent intent) {
        return new HeadlessJsTaskConfig("TrackPlayer", Arguments.createMap(), 0, true);
    }

    @Override
    public void onHeadlessJsTaskFinish(int taskId) {
        // Overridden to prevent the service from being terminated
    }

    public void emit(String event, Bundle data) {`,
    `    // Playback uses the foreground service; no React Native headless task is needed.
    public void emit(String event, Bundle data) {`,
  ],
  // RN 0.88 新架构通过 ReactHost 获取上下文；Service 不再提供 getReactNativeHost。
  [
    servicePath,
    `            ReactInstanceManager reactInstanceManager = getReactNativeHost().getReactInstanceManager();
            ReactContext reactContext = reactInstanceManager.getCurrentReactContext();`,
    `            ReactContext reactContext = null;
            if (getApplication() instanceof ReactApplication) {
                ReactHost reactHost = ((ReactApplication) getApplication()).getReactHost();
                reactContext = reactHost != null ? reactHost.getCurrentReactContext() : null;
            }`,
  ],
  // android.app.Service.onBind 是抽象方法，不能调用 super.onBind。
  [servicePath, '        return super.onBind(intent);', '        return null;'],
  [
    metadataPath,
    'PendingIntent.getActivity(context, 0, openApp, PendingIntent.FLAG_CANCEL_CURRENT)',
    'PendingIntent.getActivity(context, 0, openApp, PendingIntent.FLAG_CANCEL_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0))',
  ],
  [
    metadataPath,
    `    public void updateTitles(Bundle data) {
      if (prevMetadata == null) return;
      if (data.containsKey("title")) {
        prevMetadata.putString(METADATA_KEY_TITLE, data.getString("title"));
      }
      if (data.containsKey("artist")) {
        prevMetadata.putString(METADATA_KEY_ARTIST, data.getString("artist"));
      }
      if (data.containsKey("album")) {
        prevMetadata.putString(METADATA_KEY_ALBUM, data.getString("album"));
      }
      if (data.containsKey("lyric")) {
        prevMetadata.putString("android.media.metadata.LYRICS", data.getString("lyric"));
      }
      session.setMetadata(prevMetadata.build());
      updatePlaybackState(manager.getPlayback());
    }`,
    `    public void updateTitles(Bundle data) {
      if (prevMetadata == null) return;
      if (data.containsKey("title")) {
        String title = data.getString("title");
        prevMetadata.putString(METADATA_KEY_TITLE, title);
        // Android 13 以下的通知栏内容由应用构建，需要同步更新通知内容才能显示歌词
        builder.setContentTitle(title);
      }
      if (data.containsKey("artist")) {
        String artist = data.getString("artist");
        prevMetadata.putString(METADATA_KEY_ARTIST, artist);
        builder.setContentText(artist);
      }
      if (data.containsKey("album")) {
        String album = data.getString("album");
        prevMetadata.putString(METADATA_KEY_ALBUM, album);
        builder.setSubText(album);
      }
      if (data.containsKey("lyric")) {
        prevMetadata.putString("android.media.metadata.LYRICS", data.getString("lyric"));
      }
      session.setMetadata(prevMetadata.build());
      updatePlaybackState(manager.getPlayback());
      // 刷新通知以显示歌词，避免频繁触发提示音/横幅。
      builder.setOnlyAlertOnce(true);
      updateNotification();
      builder.setOnlyAlertOnce(false);
    }`,
  ],
  // 同时兼容 CommonJS 函数导出和 RN 0.88 的 default 导出。
  [
    'lib/trackPlayer.js',
    'var resolveAssetSource = require("react-native/Libraries/Image/resolveAssetSource");',
    'var resolveAssetSource = require("react-native/Libraries/Image/resolveAssetSource");\n' +
      'if (typeof resolveAssetSource !== "function" && resolveAssetSource && typeof resolveAssetSource.default === "function") resolveAssetSource = resolveAssetSource.default;',
  ],
]

const normalize = text => text.replace(/\r\n?/g, '\n')
const occurrences = (text, fragment) => text.split(fragment).length - 1

async function main() {
  const files = new Map()
  // 先验证全部上下文，避免缺文件或源码漂移时留下部分源码补丁。
  for (const [relativePath, from, to] of patches) {
    let file = files.get(relativePath)
    if (!file) {
      const original = await fs.readFile(path.join(trackPlayerRoot, relativePath), 'utf8')
      file = { original, patched: normalize(original) }
      files.set(relativePath, file)
    }
    const fromText = normalize(from)
    const toText = normalize(to)
    const appliedCount = occurrences(file.patched, toText)
    // 必须先检查完整目标：from 可能仍是 to 的子串（例如 import 和 require）。
    if (appliedCount === 1) continue
    if (appliedCount > 1) throw new Error(`${relativePath}: duplicate patched context: ${toText.split('\n')[0]}`)
    const sourceCount = occurrences(file.patched, fromText)
    if (sourceCount !== 1) {
      throw new Error(`${relativePath}: expected one source context, found ${sourceCount}: ${fromText.split('\n')[0]}`)
    }
    file.patched = file.patched.replace(fromText, toText)
  }
  const modificationNotice = '// Modified by Zygote for Android playback integration.'
  for (const [relativePath, { original, patched }] of files) {
    const source = patched.includes(modificationNotice) ? patched : `${modificationNotice}\n${patched}`
    if (original === source) {
      console.log(`Already patched: ${relativePath}`)
    } else {
      await fs.writeFile(path.join(trackPlayerRoot, relativePath), source, 'utf8')
      console.log(`Patched: ${relativePath}`)
    }
  }
  console.log('Dependencies patch finished.')
}

main().catch(error => {
  console.error(`Dependencies patch failed: ${error.message}`)
  process.exitCode = 1
})
