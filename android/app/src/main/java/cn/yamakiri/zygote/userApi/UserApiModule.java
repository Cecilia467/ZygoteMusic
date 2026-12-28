package cn.yamakiri.zygote.userApi;

import android.os.Bundle;
import android.os.Handler;
import android.os.Message;
import android.util.Log;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import java.lang.Thread;

public class UserApiModule extends ReactContextBaseJavaModule {
  private volatile JavaScriptThread javaScriptThread;
  private final ReactApplicationContext reactContext;
  private UtilsEvent utilsEvent;
  private volatile boolean invalidated = false;

  private int listenerCount = 0;

  UserApiModule(ReactApplicationContext reactContext) {
    super(reactContext);
    this.javaScriptThread = null;
    this.utilsEvent = null;
    this.reactContext = reactContext;
  }

  @Override
  public String getName() {
    return "UserApiModule";
  }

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

  @ReactMethod
  public void loadScript(ReadableMap data) {
    if (invalidated) return;
    if (this.utilsEvent == null) this.utilsEvent = new UtilsEvent(this.reactContext);
    if (this.javaScriptThread != null) destroy();
    Bundle info = Arguments.toBundle(data);
    final JavaScriptThread currentThread = new JavaScriptThread(this.reactContext, info);
    String scriptId = info != null ? info.getString("id", "") : "";
    JsHandler jsHandler = new JsHandler(
        this.reactContext.getMainLooper(),
        this.utilsEvent,
        scriptId,
        () -> !invalidated && !currentThread.isStopped());
    try {
      currentThread.prepareHandler(jsHandler);
    } catch (Exception e) {
      currentThread.stopThread();
      String message = e.getMessage() == null ? e.toString() : e.getMessage();
      Log.e("UserApi", "prepare JavaScriptThread failed: " + message, e);
      if (!invalidated && this.utilsEvent != null) {
        Handler failHandler = new JsHandler(this.reactContext.getMainLooper(), this.utilsEvent, scriptId);
        failHandler.sendMessage(failHandler.obtainMessage(HandlerWhat.INIT_FAILED, message));
      }
      return;
    }
    if (invalidated) {
      currentThread.stopThread();
      return;
    }
    this.javaScriptThread = currentThread;
    // Install the handler before INIT can run, and capture the local thread
    // instead of the mutable module field (destroy() nulls the field).
    currentThread.setUncaughtExceptionHandler((thread, ex) -> {
      String message = ex.getMessage() == null ? ex.toString() : ex.getMessage();
      Handler threadHandler = currentThread.getHandler();
      if (threadHandler != null) {
        Message msg = threadHandler.obtainMessage();
        msg.what = HandlerWhat.LOG;
        msg.obj = new Object[]{"error", "Uncaught exception in JavaScriptThread: " + message};
        threadHandler.sendMessage(msg);
      }
      Handler mainHandler = currentThread.getMainHandler();
      if (mainHandler != null && !currentThread.isInitResultSent() && !currentThread.isStopped()) {
        mainHandler.sendMessage(mainHandler.obtainMessage(HandlerWhat.INIT_FAILED, message));
      }
      Log.e("JavaScriptThread", "Uncaught exception in JavaScriptThread: " + message);
    });
    currentThread.getHandler().sendEmptyMessage(HandlerWhat.INIT);
    Log.d("UserApi", "Module Thread id: " + Thread.currentThread().getId());
  }

  @ReactMethod
  public void sendAction(String action, String info) {
    if (invalidated) return;
    JavaScriptThread javaScriptThread = this.javaScriptThread;
    if (javaScriptThread == null || javaScriptThread.isStopped()) return;
    Handler jsHandler = javaScriptThread.getHandler();
    if (jsHandler == null) return;
    Message message = jsHandler.obtainMessage();
    message.what = HandlerWhat.ACTION;
    message.obj = new Object[]{action, info};
    jsHandler.sendMessage(message);
  }

  @ReactMethod
  public void destroy() {
    JavaScriptThread javaScriptThread = this.javaScriptThread;
    this.javaScriptThread = null;
    if (javaScriptThread == null) return;
    Handler handler = javaScriptThread.getHandler();
    if (handler != null) handler.sendEmptyMessage(HandlerWhat.DESTROY);
    javaScriptThread.stopThread();
  }

  @Override
  public void invalidate() {
    invalidated = true;
    destroy();
    super.invalidate();
  }
}
