// 修补依赖源码以使构建的依赖恢复正常工作

const fs = require('node:fs')
const path = require('node:path')

const rootPath = path.join(__dirname, './')

const trackPlayerMetadataPath = path.join(rootPath, 'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/service/metadata/MetadataManager.java')

const trackPlayerServicePath = path.join(rootPath, 'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/service/MusicService.java')

const patchs = [
  [
    trackPlayerServicePath,
    'extends HeadlessJsTaskService',
    'extends com.facebook.react.HeadlessJsTaskService',
  ],
  [
    trackPlayerServicePath,
    `            ReactInstanceManager reactInstanceManager = getReactNativeHost().getReactInstanceManager();
            ReactContext reactContext = reactInstanceManager.getCurrentReactContext();`,
    '            ReactContext reactContext = getReactContext();',
  ],
  [
    trackPlayerMetadataPath,
    'PendingIntent.getActivity(context, 0, openApp, PendingIntent.FLAG_CANCEL_CURRENT)',
    'PendingIntent.getActivity(context, 0, openApp, PendingIntent.FLAG_CANCEL_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0))',
  ],
  [
    trackPlayerMetadataPath,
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
      // 重新提交通知，让 Android 13 以下设备也能在通知栏显示更新后的歌词
      // 歌词行会频繁刷新，使用 onlyAlertOnce 避免每次都触发提示音/横幅
      builder.setOnlyAlertOnce(true);
      updateNotification();
      builder.setOnlyAlertOnce(false);
    }`,
  ],
]

;(async() => {
  for (const [filePath, fromStr, toStr] of patchs) {
    console.log(`Patching ${filePath.replace(rootPath, '')}`)
    try {
      const file = (await fs.promises.readFile(filePath)).toString()
      if (!file.includes(fromStr)) {
        console.log('  already patched or source changed, skipped')
        continue
      }
      await fs.promises.writeFile(filePath, file.replace(fromStr, toStr))
    } catch (err) {
      console.error(`Patch ${filePath.replace(rootPath, '')} failed: ${err.message}`)
    }
  }
  console.log('\nDependencies patch finished.\n')
})()
