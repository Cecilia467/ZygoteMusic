// 修补依赖源码以使构建的依赖恢复正常工作

const fs = require('node:fs')
const path = require('node:path')

const rootPath = path.join(__dirname, './')

const trackPlayerMetadataPath = path.join(rootPath, 'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/service/metadata/MetadataManager.java')

const trackPlayerServicePath = path.join(rootPath, 'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/service/MusicService.java')

const trackPlayerBinderPath = path.join(rootPath, 'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/service/MusicBinder.java')

const trackPlayerModulePath = path.join(rootPath, 'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/module/MusicModule.java')

const trackPlayerLocalPlaybackPath = path.join(rootPath, 'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/service/player/LocalPlayback.java')

const trackPlayerJsPath = path.join(rootPath, 'node_modules/react-native-track-player/lib/trackPlayer.js')

const patchs = [
  // RN 0.88 不再适合让 TrackPlayer 的服务继承 HeadlessJsTaskService：
  // 该基类依赖 RN 自有 headless task 注册，启动失败会让播放相关 Promise 永不返回（表现为“卡在获取链接”）。
  // TrackPlayer v2 只需普通 Service + 前台通知即可维持后台播放。
  [
    trackPlayerServicePath,
    'public class MusicService extends HeadlessJsTaskService {',
    'public class MusicService extends Service {',
  ],
  [
    trackPlayerServicePath,
    'import android.content.Intent;',
    'import android.app.Service;\nimport android.content.Intent;',
  ],
  [
    trackPlayerServicePath,
    `    @Nullable
    @Override
    protected HeadlessJsTaskConfig getTaskConfig(Intent intent) {
        return new HeadlessJsTaskConfig("TrackPlayer", Arguments.createMap(), 0, true);
    }

    @Override
    public void onHeadlessJsTaskFinish(int taskId) {
        // Overridden to prevent the service from being terminated
    }

`,
    `    // 不继承 React Native 的 HeadlessJsTaskService，后台保活交给前台通知。
`,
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
  // RN 0.88 下 resolveAssetSource 以 ESM 互操作形式导出（{ default: fn }），
  // TrackPlayer 直接调用会抛 “Object is not a function”，导致 add 等调用静默失败（表现为一直卡在获取链接）。
  [
    trackPlayerJsPath,
    'var resolveAssetSource = require("react-native/Libraries/Image/resolveAssetSource");',
    'var resolveAssetSource = require("react-native/Libraries/Image/resolveAssetSource");\n'
      + 'if (typeof resolveAssetSource !== "function" && resolveAssetSource && typeof resolveAssetSource.default === "function") resolveAssetSource = resolveAssetSource.default;',
  ],
  // 服务建立主线程 Handler 与 MusicManager 必须在 onCreate 阶段完成，
  // 否则模块侧的 binder.post 可能落到未初始化的实例上，播放相关 Promise 永不返回。
  [
    trackPlayerServicePath,
    'import android.os.Handler;',
    'import android.os.Handler;\nimport android.os.Looper;',
  ],
  [
    trackPlayerServicePath,
    '        super.onCreate();\n        String channel = Utils.getNotificationChannel(this);',
    '        super.onCreate();\n        handler = new Handler(Looper.getMainLooper());\n        if (manager == null) manager = new MusicManager(this);\n        String channel = Utils.getNotificationChannel(this);',
  ],
  [
    trackPlayerServicePath,
    '        manager = new MusicManager(this);\n        handler = new Handler();',
    '        if (manager == null) manager = new MusicManager(this);',
  ],
  // MusicManager 可能因服务重建而为空，惰性创建避免主线程抛异常导致应用崩溃。
  [
    trackPlayerBinderPath,
    '    private final MusicManager manager;',
    '    private MusicManager manager;',
  ],
  [
    trackPlayerBinderPath,
    '    public ExoPlayback getPlayback() {\n        ExoPlayback playback = manager.getPlayback();',
    '    public ExoPlayback getPlayback() {\n        if (manager == null) manager = new MusicManager(service);\n        ExoPlayback playback = manager.getPlayback();',
  ],
  // 上一次绑定失效时（服务被系统重建、bind 返回 false 后 connecting 卡死），
  // 需要重新解绑并绑定，保证 onServiceConnected 一定回调，冲刷排队的调用。
  [
    trackPlayerModulePath,
    `    private void waitForConnection(Runnable r) {
        if(binder != null) {
            binder.post(r);
            return;
        } else {
            initCallbacks.add(r);
        }

        if(connecting) return;

        ReactApplicationContext context = getReactApplicationContext();

        // Binds the service to get a MediaWrapper instance
        Intent intent = new Intent(context, MusicService.class);
        context.startService(intent);
        intent.setAction(Utils.CONNECT_INTENT);
        context.bindService(intent, this, 0);

        connecting = true;
    }`,
    `    private void waitForConnection(Runnable r) {
        if(binder != null) {
            binder.post(r);
            return;
        }

        initCallbacks.add(r);

        ReactApplicationContext context = getReactApplicationContext();

        try {
            context.unbindService(this);
        } catch (Exception ignored) {
        }

        Intent intent = new Intent(context, MusicService.class);
        context.startService(intent);
        intent.setAction(Utils.CONNECT_INTENT);
        connecting = context.bindService(intent, this, 0);
    }`,
  ],
  // 播放器未就绪时不要把异常抛到主线程，改为拒绝 Promise，交给 JS 层提示。
  [
    trackPlayerModulePath,
    '            List<Track> queue = binder.getPlayback().getQueue();',
    `            List<Track> queue;
            try {
                queue = binder.getPlayback().getQueue();
            } catch (Exception ex) {
                callback.reject("playback_unavailable", ex);
                return;
            }`,
  ],
  [
    trackPlayerLocalPlaybackPath,
    `        for(Track track : tracks) {
            trackList.add(track.toMediaSource(context, this));
        }`,
    `        for(Track track : tracks) {
            try {
                trackList.add(track.toMediaSource(context, this));
            } catch (Exception ex) {
                promise.reject("to_media_source_failed", ex);
                return;
            }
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

