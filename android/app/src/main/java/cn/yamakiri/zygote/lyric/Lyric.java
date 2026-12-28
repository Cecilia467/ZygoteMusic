package cn.yamakiri.zygote.lyric;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Bundle;
import android.util.Log;

import com.facebook.react.ReactApplication;
import com.facebook.react.ReactHost;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.WritableMap;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import kotlin.Unit;
import kotlin.jvm.functions.Function0;

public class Lyric extends LyricPlayer {
  LyricView lyricView = null;
  LyricEvent lyricEvent = null;
  ReactApplicationContext reactAppContext;

  volatile boolean isRunPlayer = false;
  // String lastText = "Zygote ^-^";
  volatile int lastLine = 0;
  List lines = new ArrayList();
  boolean isShowTranslation;
  boolean isShowRoma;
  volatile boolean isShowLyricView = false;
  volatile boolean isSendLyricTextEvent = false;
  volatile boolean isScreenOff = false;
  private BroadcastReceiver screenOnOffReceiver;
  String lyricText = "";
  String translationText = "";
  String romaLyricText = "";
  private final ReactHost reactHost;
  private final Function0<Unit> beforeDestroyListener = () -> {
    releaseBeforeDestroy();
    return Unit.INSTANCE;
  };

  Lyric(ReactApplicationContext reactContext, boolean isShowTranslation, boolean isShowRoma, float playbackRate) {
    this.reactAppContext = reactContext;
    this.isShowTranslation = isShowTranslation;
    this.isShowRoma = isShowRoma;
    this.playbackRate = playbackRate;
    ReactHost host = null;
    if (reactContext.getApplicationContext() instanceof ReactApplication) {
      host = ((ReactApplication) reactContext.getApplicationContext()).getReactHost();
    }
    this.reactHost = host;
    if (this.reactHost != null) this.reactHost.addBeforeDestroyListener(beforeDestroyListener);
    registerScreenBroadcastReceiver();
    // checkA2DPConnection(reactContext);
  }

  private void registerScreenBroadcastReceiver() {
    final IntentFilter theFilter = new IntentFilter();
    /** System Defined Broadcast */
    theFilter.addAction(Intent.ACTION_SCREEN_ON);
    theFilter.addAction(Intent.ACTION_SCREEN_OFF);

    screenOnOffReceiver = new BroadcastReceiver() {
      @Override
      public void onReceive(Context context, Intent intent) {
        String strAction = intent.getAction();

        switch (Objects.requireNonNull(strAction)) {
          case Intent.ACTION_SCREEN_OFF:
            Log.d("Lyric", "ACTION_SCREEN_OFF");
            handleScreenOff();
            break;
          case Intent.ACTION_SCREEN_ON:
            Log.d("Lyric", "ACTION_SCREEN_ON");
            handleScreenOn();
            break;
        }
      }
    };

    reactAppContext.registerReceiver(screenOnOffReceiver, theFilter);
  }

  private void unregisterScreenBroadcastReceiver() {
    if (screenOnOffReceiver == null) return;
    try {
      reactAppContext.unregisterReceiver(screenOnOffReceiver);
    } catch (Exception e) {
      Log.w("Lyric", "Failed to unregister screen receiver: " + String.valueOf(e.getMessage()));
    }
    screenOnOffReceiver = null;
  }

  public void release() {
    if (reactHost != null) reactHost.removeBeforeDestroyListener(beforeDestroyListener);
    unregisterScreenBroadcastReceiver();
    // A release happens while the React instance is being torn down. Do not
    // leave a Bluetooth-lyric-only timeline running (isShowLyricView == false)
    // or keep emitting lyric events after the ReactContext has been destroyed.
    isRunPlayer = false;
    isSendLyricTextEvent = false;
    isShowLyricView = false;
    if (isPlay) pause();
    LyricView view = lyricView;
    lyricView = null;
    if (view != null) {
      try {
        view.destroy();
      } catch (Exception e) {
        Log.w("Lyric", "Failed to destroy lyric view during release: " + String.valueOf(e.getMessage()));
      }
    }
    lyricEvent = null;
  }

  public void releaseOnLyricThread() {
    LyricView view = lyricView;
    if (view != null && view.runOnLyricThread(this::release)) return;
    release();
  }

  /**
   * ReactInstance.destroy() quits the native-modules queue before invalidate()
   * runs, so a release posted only from invalidate() would race a dead looper.
   * ReactHost invokes this listener while the queue is still alive; wait for
   * the overlay-thread cleanup before the queue is torn down.
   */
  private void releaseBeforeDestroy() {
    LyricView view = lyricView;
    if (view == null) {
      release();
      return;
    }
    CountDownLatch latch = new CountDownLatch(1);
    boolean posted = view.runOnLyricThread(() -> {
      try {
        release();
      } finally {
        latch.countDown();
      }
    });
    if (!posted) {
      release();
      return;
    }
    try {
      latch.await(500, TimeUnit.MILLISECONDS);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
  }

  // private void checkA2DPConnection(Context context) {
  //   BluetoothAdapter bluetoothAdapter = BluetoothAdapter.getDefaultAdapter();

  //   if (bluetoothAdapter != null && bluetoothAdapter.isEnabled()) {
  //     bluetoothAdapter.getProfileProxy(context, new BluetoothProfile.ServiceListener() {
  //       @Override
  //       public void onServiceConnected(int profile, BluetoothProfile proxy) {
  //         if (profile == BluetoothProfile.A2DP) {
  //           List<BluetoothDevice> connectedDevices = proxy.getConnectedDevices();
  //           if (!connectedDevices.isEmpty()) {
  //             System.out.println("已连接的 A2DP 媒体设备：");
  //             for (BluetoothDevice device : connectedDevices) {
  //               System.out.println("设备名称: " + "地址: " + device.getAddress());
  //             }
  //           } else {
  //             System.out.println("没有连接的 A2DP 媒体设备");
  //           }
  //         }
  //         bluetoothAdapter.closeProfileProxy(profile, proxy);
  //       }

  //       @Override
  //       public void onServiceDisconnected(int profile) {
  //         // 服务断开时的处理
  //         System.out.println("蓝牙服务断开时的处理");
  //       }
  //     }, BluetoothProfile.A2DP);
  //   } else {
  //     System.out.println("蓝牙未开启或设备不支持蓝牙");
  //   }
  // }

  private boolean isDisableAutoPause() {
    return !isRunPlayer || isSendLyricTextEvent;
  }
  private void handleScreenOff() {
    isScreenOff = true;
    if (isDisableAutoPause()) return;
    setTempPause(true);
  }

  private void handleScreenOn() {
    isScreenOff = false;
    if (isDisableAutoPause()) return;
    final LyricView view = lyricView;
    if (view == null) return;
    // 悬浮窗由 native-modules 线程创建，所有 view 更新必须回到同一线程。
    view.runOnLyricThread(() -> {
      handleGetCurrentLyric(lastLine);
      setTempPause(false);
    });
  }

  private void pausePlayer() {
    if (!isRunPlayer || isShowLyricView || isSendLyricTextEvent) return;
    isRunPlayer = false;
    this.pause();
  }

  private void setCurrentLyric(String lyric, ArrayList<String> extendedLyrics) {
    if (isShowLyricView && !isScreenOff && lyricView != null) {
      lyricView.setLyric(lyric, extendedLyrics);
    }
    if (isSendLyricTextEvent) {
      WritableMap params = Arguments.createMap();
      params.putString("text", lyric);
      params.putArray("extendedLyrics", Arguments.makeNativeArray(extendedLyrics));
      lyricEvent.sendEvent(lyricEvent.LYRIC_Line_PLAY, params);
    }
  }
  private void handleGetCurrentLyric(int lineNum) {
    lastLine = lineNum;
    if (lineNum >= 0 && lineNum < lines.size()) {
      HashMap line = (HashMap) lines.get(lineNum);
      if (line != null) {
        setCurrentLyric((String) line.get("text"), (ArrayList<String>) line.get("extendedLyrics"));
        return;
      }
    }
    setCurrentLyric("", new ArrayList<>(0));
  }

  public void setSendLyricTextEvent(boolean isSend) {
    if (isSendLyricTextEvent == isSend) return;
    isSendLyricTextEvent = isSend;
    if (isSend) {
      if (lyricEvent == null) lyricEvent = new LyricEvent(reactAppContext);
      isRunPlayer = true;
    } else {
      pausePlayer();
    }
  }

  public void showDesktopLyric(Bundle options, Promise promise) {
    // 已经显示时也要让 Promise settle，否则 JS 侧 await 会永久挂起
    if (isShowLyricView) {
      promise.resolve(null);
      return;
    }
    try {
      if (lyricEvent == null) lyricEvent = new LyricEvent(reactAppContext);
      if (lyricView == null) lyricView = new LyricView(reactAppContext, lyricEvent);
      isShowLyricView = true;
      lyricView.showLyricView(options);
    } catch (Exception e) {
      // 显示失败必须回滚状态并清理半初始化的悬浮窗，否则后续请求会命中 isShowLyricView 永远挂起
      isShowLyricView = false;
      // 蓝牙歌词事件仍可能处于开启状态，此时 isRunPlayer 必须保持 true。
      if (!isSendLyricTextEvent) isRunPlayer = false;
      if (lyricView != null) {
        try {
          lyricView.destroy();
        } catch (Exception destroyError) {
          Log.w("Lyric", "Failed to clean up lyric view: " + String.valueOf(destroyError.getMessage()));
        }
      }
      lyricView = null;
      promise.reject(e);
      Log.e("Lyric", String.valueOf(e.getMessage()));
      return;
    }
    isRunPlayer = true;
    promise.resolve(null);
  }

  public void hideDesktopLyric() {
    if (!isShowLyricView) return;
    isShowLyricView = false;
    pausePlayer();
    LyricView view = lyricView;
    lyricView = null;
    if (view != null) {
      try {
        view.destroy();
      } catch (Exception e) {
        Log.w("Lyric", "Failed to destroy lyric view: " + String.valueOf(e.getMessage()));
      }
    }
  }

  private void refreshLyric() {
    if (!isRunPlayer) return;
    ArrayList<String> extendedLyrics = new ArrayList<>(2);
    if (isShowTranslation && !"".equals(translationText)) extendedLyrics.add(translationText);
    if (isShowRoma && !"".equals(romaLyricText)) extendedLyrics.add(romaLyricText);
    super.setLyric(lyricText, extendedLyrics);
  }

  public void setLyric(String lyric, String translation, String romaLyric) {
    lyricText = lyric;
    translationText = translation;
    romaLyricText = romaLyric;
    refreshLyric();
  }

  @Override
  public void onSetLyric(List lines) {
    this.lines = lines;
    handleGetCurrentLyric(-1);
    // for (int i = 0; i < lines.size(); i++) {
    //   HashMap line = (HashMap) lines.get(i);
    //   Log.d("Lyric", "onSetLyric: " +(String) line.get("text") + " " + line.get("extendedLyrics"));
    // }
  }

  @Override
  public void onPlay(int lineNum) {
    handleGetCurrentLyric(lineNum);
    // Log.d("Lyric", lineNum + " " + text + " " + (String) line.get("translation"));
  }

  public void pauseLyric() {
    boolean wasPlaying = isPlay;
    pause();
    if (!isRunPlayer) return;
    // 暂停后保留当前行；seek 的 play()+pause() 也依赖这里显示所点行。
    if (wasPlaying) handleGetCurrentLyric(curLineNum);
    else handleGetCurrentLyric(lastLine);
  }

  public void lockLyric() {
    if (lyricView == null) return;
    lyricView.lockView();
  }

  public void unlockLyric() {
    if (lyricView == null) return;
    lyricView.unlockView();
  }

  public void setMaxLineNum(int maxLineNum) {
    if (lyricView == null) return;
    lyricView.setMaxLineNum(maxLineNum);
  }

  public void setWidth(int width) {
    if (lyricView == null) return;
    lyricView.setWidth(width);
  }

  public void setSingleLine(boolean singleLine) {
    if (lyricView == null) return;
    lyricView.setSingleLine(singleLine);
  }

  public void setShowToggleAnima(boolean showToggleAnima) {
    if (lyricView == null) return;
    lyricView.setShowToggleAnima(showToggleAnima);
  }

  public void toggleTranslation(boolean isShowTranslation) {
    this.isShowTranslation = isShowTranslation;
    int restoreLine = lastLine;
    refreshLyric();
    if (isRunPlayer && !isPlay) handleGetCurrentLyric(restoreLine);
  }

  public void toggleRoma(boolean isShowRoma) {
    this.isShowRoma = isShowRoma;
    int restoreLine = lastLine;
    refreshLyric();
    if (isRunPlayer && !isPlay) handleGetCurrentLyric(restoreLine);
  }

  public void setPlayedColor(String unplayColor, String playedColor, String shadowColor) {
    if (lyricView == null) return;
    lyricView.setColor(unplayColor, playedColor, shadowColor);
  }

  public void setAlpha(float alpha) {
    if (lyricView == null) return;
    lyricView.setAlpha(alpha);
  }

  public void setTextSize(float size) {
    if (lyricView == null) return;
    lyricView.setTextSize(size);
  }

  public void setLyricTextPosition(String positionX, String positionY) {
    if (lyricView == null) return;
    lyricView.setLyricTextPosition(positionX, positionY);
  }

  public void setPosition(float xPercent, float yPercent) {
    if (lyricView == null) return;
    lyricView.setPosition(xPercent, yPercent);
  }
}
