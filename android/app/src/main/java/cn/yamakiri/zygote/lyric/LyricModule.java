package cn.yamakiri.zygote.lyric;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;

public class LyricModule extends ReactContextBaseJavaModule {
  private final ReactApplicationContext reactContext;
  Lyric lyric;
  // final Map<String, Object> constants = new HashMap<>();

  boolean isShowTranslation = false;
  boolean isShowRoma = false;
  float playbackRate = 1;

  private int listenerCount = 0;

  LyricModule(ReactApplicationContext reactContext) {
    super(reactContext);
    this.reactContext = reactContext;

    // constants.put("THEME_GREEN", "#07c556");
    // constants.put("THEME_YELLOW", "#fffa12");
    // constants.put("THEME_BLUE", "#19b5fe");
    // constants.put("THEME_RED", "#ff1222");
    // constants.put("THEME_PINK", "#f1828d");
    // constants.put("THEME_PURPLE", "#c851d4");
    // constants.put("THEME_ORANGE", "#fffa12");
    // constants.put("THEME_GREY", "#bdc3c7");
  }

  @Override
  public String getName() {
    return "LyricModule";
  }

  @Override
  public void invalidate() {
    try {
      Lyric current = lyric;
      lyric = null;
      if (current != null) current.releaseOnLyricThread();
    } catch (Exception e) {
      Log.e("Lyric", "invalidate failed", e);
    }
    super.invalidate();
  }

//  @Override
//  public Map<String, Object> getConstants() {
//    return constants;
//  }

  @ReactMethod
  public void addListener(String eventName) {
    if (listenerCount == 0) {
      // Set up any upstream listeners or background tasks as necessary
    }

    listenerCount += 1;
  }

  @ReactMethod
  public void removeListeners(Integer count) {
    listenerCount -= count;
    if (listenerCount == 0) {
      // Remove upstream listeners, stop unnecessary background tasks
    }
  }

  private void runAndSettle(Promise promise, Runnable action) {
    try {
      action.run();
    } catch (Exception e) {
      Log.e("Lyric", "native lyric call failed", e);
      try {
        promise.reject(e);
      } catch (Exception ignored) {}
      return;
    }
    promise.resolve(null);
  }

  @ReactMethod
  public void showDesktopLyric(ReadableMap data, Promise promise) {
    try {
      if (lyric == null) lyric = new Lyric(reactContext, isShowTranslation, isShowRoma, playbackRate);
      lyric.showDesktopLyric(Arguments.toBundle(data), promise);
    } catch (Exception e) {
      // 兜底：任何未预期异常都必须让 JS 侧的 Promise settle，避免调用方永久挂起
      Log.e("Lyric", "showDesktopLyric failed", e);
      try {
        promise.reject(e);
      } catch (Exception ignored) {}
    }
  }

  @ReactMethod
  public void hideDesktopLyric(Promise promise) {
    try {
      if (lyric != null) lyric.hideDesktopLyric();
    } catch (Exception e) {
      Log.e("Lyric", "hideDesktopLyric failed", e);
    } finally {
      promise.resolve(null);
    }
  }

  @ReactMethod
  public void setSendLyricTextEvent(boolean isSend, Promise promise) {
    runAndSettle(promise, () -> {
      if (lyric == null) lyric = new Lyric(reactContext, isShowTranslation, isShowRoma, playbackRate);
      lyric.setSendLyricTextEvent(isSend);
    });
  }


  @ReactMethod
  public void setLyric(String lyric, String translation, String romaLyric, Promise promise) {
    // Log.d("Lyric", "set lyric: " + lyric);
    // Log.d("Lyric", "set lyric translation: " + translation);
    runAndSettle(promise, () -> {
      if (this.lyric != null) this.lyric.setLyric(lyric, translation, romaLyric);
    });
  }

  @ReactMethod
  public void setPlaybackRate(float playbackRate, Promise promise) {
    if (Float.isNaN(playbackRate) || Float.isInfinite(playbackRate) || playbackRate <= 0) {
      try {
        promise.reject("PLAYBACK_RATE_ERROR", "playbackRate must be a finite positive number");
      } catch (Exception ignored) {}
      return;
    }
    this.playbackRate = playbackRate;
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.setPlaybackRate(playbackRate);
    });
  }

  @ReactMethod
  public void toggleTranslation(boolean isShowTranslation, Promise promise) {
    this.isShowTranslation = isShowTranslation;
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.toggleTranslation(isShowTranslation);
    });
  }

  @ReactMethod
  public void toggleRoma(boolean isShowRoma, Promise promise) {
    this.isShowRoma = isShowRoma;
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.toggleRoma(isShowRoma);
    });
  }

  @ReactMethod
  public void play(int time, Promise promise) {
    Log.d("Lyric", "play lyric: " + time);
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.play(time);
    });
  }

  @ReactMethod
  public void pause(Promise promise) {
    Log.d("Lyric", "play pause");
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.pauseLyric();
    });
  }

  @ReactMethod
  public void toggleLock(boolean isLock, Promise promise) {
    runAndSettle(promise, () -> {
      if (lyric != null) {
        if (isLock) {
          lyric.lockLyric();
        } else {
          lyric.unlockLyric();
        }
      }
    });
  }

  @ReactMethod
  public void setColor(String unplayColor, String playedColor, String shadowColor, Promise promise) {
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.setPlayedColor(unplayColor, playedColor, shadowColor);
    });
  }

  @ReactMethod
  public void setAlpha(float alpha, Promise promise) {
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.setAlpha(alpha);
    });
  }

  @ReactMethod
  public void setTextSize(float size, Promise promise) {
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.setTextSize(size);
    });
  }

  @ReactMethod
  public void setMaxLineNum(int maxLineNum, Promise promise) {
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.setMaxLineNum(maxLineNum);
    });
  }

  @ReactMethod
  public void setSingleLine(boolean singleLine, Promise promise) {
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.setSingleLine(singleLine);
    });
  }

  @ReactMethod
  public void setShowToggleAnima(boolean showToggleAnima, Promise promise) {
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.setShowToggleAnima(showToggleAnima);
    });
  }

  @ReactMethod
  public void setWidth(int width, Promise promise) {
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.setWidth(width);
    });
  }

  @ReactMethod
  public void setLyricTextPosition(String positionX, String positionY, Promise promise) {
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.setLyricTextPosition(positionX, positionY);
    });
  }

  @ReactMethod
  public void setPosition(float x, float y, Promise promise) {
    runAndSettle(promise, () -> {
      if (lyric != null) lyric.setPosition(x, y);
    });
  }

  @ReactMethod
  public void checkOverlayPermission(Promise promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(reactContext)) {
        promise.reject(new Exception("Permission denied"));
        return;
      }
      promise.resolve(null);
    } catch (Exception e) {
      try {
        promise.reject(e);
      } catch (Exception ignored) {}
    }
  }

  @ReactMethod
  public void openOverlayPermissionActivity(Promise promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(reactContext)) {
        Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + reactContext.getPackageName()));
        // 目标页面属于系统设置，必须作为新任务启动；优先使用当前 Activity，避免从 Application Context
        // 调 startActivityForResult 触发 AndroidRuntimeException 崩溃
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity currentActivity = reactContext.getCurrentActivity();
        if (currentActivity != null) {
          currentActivity.startActivity(intent);
        } else {
          reactContext.startActivity(intent);
        }
      }
      promise.resolve(null);
    } catch (Exception e) {
      Log.e("Lyric", "openOverlayPermissionActivity failed", e);
      try {
        promise.reject(e);
      } catch (Exception ignored) {}
    }
  }

}
