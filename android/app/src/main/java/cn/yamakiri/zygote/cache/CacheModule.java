package cn.yamakiri.zygote.cache;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import java.io.File;

import static cn.yamakiri.zygote.cache.Utils.clearCacheFolder;
import static cn.yamakiri.zygote.cache.Utils.getDirSize;
import static cn.yamakiri.zygote.cache.Utils.isMethodsCompat;

// https://github.com/midas-gufei/react-native-clear-app-cache/tree/master/android/src/main/java/com/learnta/clear
public class CacheModule extends ReactContextBaseJavaModule {
  private final CacheModule cacheModule;

  CacheModule(ReactApplicationContext reactContext) {
    super(reactContext);
    this.cacheModule = this;
  }

  @Override
  public String getName() {
    return "CacheModule";
  }


  @ReactMethod
  public void getAppCacheSize(Promise promise) {
    // Recursive directory scanning can be slow on large caches or external
    // storage; never block the shared native-modules queue.
    new Thread(() -> {
      try {
        long fileSize = 0;
        File cacheDir = getReactApplicationContext().getCacheDir();
        fileSize += getDirSize(cacheDir);
        if (isMethodsCompat(android.os.Build.VERSION_CODES.FROYO)) {
          File externalCacheDir = Utils.getExternalCacheDir(getReactApplicationContext());
          fileSize += getDirSize(externalCacheDir);
        }
        promise.resolve(String.valueOf(fileSize));
      } catch (Throwable e) {
        promise.reject("CACHE_SIZE_ERROR", e.getMessage(), e);
      }
    }, "zygote-cache-size").start();
  }

  //清除缓存
  @ReactMethod
  public void clearAppCache(Promise promise) {
    CacheClearAsyncTask asyncTask = new CacheClearAsyncTask(cacheModule, promise);
    asyncTask.execute(10);
  }

  /**
   * 清除app缓存
   */
  public void clearCache() {

    getReactApplicationContext().deleteDatabase("webview.db");
    getReactApplicationContext().deleteDatabase("webview.db-shm");
    getReactApplicationContext().deleteDatabase("webview.db-wal");
    getReactApplicationContext().deleteDatabase("webviewCache.db");
    getReactApplicationContext().deleteDatabase("webviewCache.db-shm");
    getReactApplicationContext().deleteDatabase("webviewCache.db-wal");
    //清除数据缓存
    // clearCacheFolder(getReactApplicationContext().getFilesDir(), System.currentTimeMillis());
    clearCacheFolder(getReactApplicationContext().getCacheDir(), System.currentTimeMillis());
    //2.2版本才有将应用缓存转移到sd卡的功能
    if (isMethodsCompat(android.os.Build.VERSION_CODES.FROYO)) {
      clearCacheFolder(Utils.getExternalCacheDir(getReactApplicationContext()), System.currentTimeMillis());
    }

  }

}
