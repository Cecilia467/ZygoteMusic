package cn.yamakiri.zygote.userApi;

import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Message;
import android.util.Log;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.ReactApplicationContext;

public class JavaScriptThread extends HandlerThread {
  private Handler handler;
  private Handler mainHandler;
  private QuickJS javaScriptExecutor;
  private final ReactApplicationContext reactContext;
  private final Bundle scriptInfo;
  private volatile boolean initResultSent = false;
  private volatile boolean stopped = false;

  JavaScriptThread(ReactApplicationContext context, Bundle info) {
    super("JavaScriptThread");
    this.reactContext = context;
    this.scriptInfo = info;
  }

  public void prepareHandler(final Handler mainHandler) {
    this.mainHandler = mainHandler;
    start();
    Log.d("UserApi [thread]", "running 2");
    this.handler = new Handler(getLooper()) {
      @Override
      public void handleMessage(@NonNull Message message) {
        if (javaScriptExecutor == null) {
          javaScriptExecutor = new QuickJS(reactContext, mainHandler);
          Log.d("UserApi [thread]", "javaScript executor created");
          try {
            String result = javaScriptExecutor.loadScript(scriptInfo);
            if ("".equals(result)) {
              Log.d("UserApi [thread]", "script loaded");
              initResultSent = true;
              mainHandler.sendEmptyMessage(HandlerWhat.INIT_SUCCESS);
            } else {
              Log.w("UserApi [thread]", "script load failed: " + result);
              initResultSent = true;
              mainHandler.sendMessage(mainHandler.obtainMessage(HandlerWhat.INIT_FAILED, result));
              destroyExecutor();
            }
          } catch (Throwable err) {
            String errorMessage = err.getMessage() == null ? err.toString() : err.getMessage();
            Log.e("UserApi [thread]", "script init failed: " + errorMessage, err);
            initResultSent = true;
            mainHandler.sendMessage(mainHandler.obtainMessage(HandlerWhat.INIT_FAILED, errorMessage));
            destroyExecutor();
          }
        }
        switch (message.what) {
          case HandlerWhat.INIT: break;
          case HandlerWhat.ACTION: {
            Object[] data = (Object[]) message.obj;
            // Log.d("UserApi [handler]", "handler action: " + data[0]);
            if (javaScriptExecutor != null) javaScriptExecutor.callJS((String) data[0], data[1]);
            return;
          }
          case HandlerWhat.DESTROY:
            destroyExecutor();
            break;
          default:
            Log.w("UserApi [handler]", "Unknown message what: " + message.what);
            break;
        }
      }
    };
  }

  private void destroyExecutor() {
    QuickJS executor = this.javaScriptExecutor;
    this.javaScriptExecutor = null;
    if (executor == null) return;
    try {
      executor.destroy();
    } catch (Throwable err) {
      Log.w("UserApi [thread]", "destroy QuickJS failed: " + String.valueOf(err.getMessage()));
    }
  }

  public Handler getHandler() {
    return this.handler;
  }

  public Handler getMainHandler() {
    return this.mainHandler;
  }

  public boolean isInitResultSent() {
    return initResultSent;
  }

  public boolean isStopped() {
    return stopped;
  }

  public void stopThread() {
    stopped = true;
    // quitSafely processes already-due messages (including DESTROY) before
    // terminating, so QuickJS.destroy() actually runs when switching sources.
    quitSafely();
  }
}
