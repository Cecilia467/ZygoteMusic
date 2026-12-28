package cn.yamakiri.zygote.utils;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Rect;
import android.net.Uri;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

import androidx.annotation.Nullable;
import androidx.core.app.LocaleManagerCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.os.LocaleListCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.bridge.WritableNativeArray;
import com.facebook.react.common.LifecycleState;

import java.io.File;
import java.util.Arrays;
import java.util.Locale;
import java.util.Objects;

import cn.yamakiri.zygote.MainActivity;

public class UtilsModule extends ReactContextBaseJavaModule {
  private final ReactApplicationContext reactContext;

  private MainActivity observingActivity;
  private int listenerCount;
  private volatile BroadcastReceiver screenOnOffReceiver;
  private volatile boolean insetEventActive;
  private volatile boolean invalidated;
  @Nullable private double[] lastInsetsSnapshot;
  private final LifecycleEventListener insetLifecycleListener = new LifecycleEventListener() {
    @Override public void onHostResume() {
      updateInsetsObserver();
    }

    @Override public void onHostPause() {
      bindInsetsObserver(null);
    }

    @Override public void onHostDestroy() {
      bindInsetsObserver(null);
    }
  };

  UtilsEvent utilsEvent;

  UtilsModule(ReactApplicationContext reactContext) {
    super(reactContext);
    this.reactContext = reactContext;
    utilsEvent = new UtilsEvent(reactContext);
    registerScreenBroadcastReceiver();
  }

  @Override
  public void initialize() {
    super.initialize();
    reactContext.addLifecycleEventListener(insetLifecycleListener);
  }

  @Override
  public void invalidate() {
    invalidated = true;
    reactContext.removeLifecycleEventListener(insetLifecycleListener);
    unregisterScreenBroadcastReceiver();
    UiThreadUtil.runOnUiThread(() -> bindInsetsObserver(null));
    super.invalidate();
  }

  private void bindInsetsObserver(@Nullable MainActivity activity) {
    if (observingActivity == activity) return;
    if (observingActivity != null) observingActivity.setInsetsChangedListener(null);
    observingActivity = activity;
    lastInsetsSnapshot = null;
    if (activity != null) activity.setInsetsChangedListener(this::emitInsetsSnapshot);
  }

  private void updateInsetsObserver() {
    Activity activity = reactContext.getCurrentActivity();
    boolean shouldObserve = !invalidated && insetEventActive
        && reactContext.getLifecycleState() == LifecycleState.RESUMED;
    bindInsetsObserver(shouldObserve && activity instanceof MainActivity ? (MainActivity) activity : null);
  }

  private void emitInsetsSnapshot() {
    if (invalidated || !insetEventActive || !reactContext.hasActiveReactInstance()
        || observingActivity != reactContext.getCurrentActivity()) return;
    double[] snapshot = readSystemBarInsets(observingActivity);
    if (snapshot != null && !Arrays.equals(lastInsetsSnapshot, snapshot)) {
      lastInsetsSnapshot = snapshot;
      utilsEvent.sendEvent(UtilsEvent.SYSTEM_BAR_INSETS_CHANGED, toInsetsMap(snapshot));
    }
  }

  @Nullable
  private double[] readSystemBarInsets(@Nullable Activity activity) {
    if (activity == null) return null;
    View decor = activity.getWindow().getDecorView();
    WindowInsetsCompat wi = ViewCompat.getRootWindowInsets(decor);
    if (wi == null) return null;

    Insets navigation = wi.getInsets(WindowInsetsCompat.Type.navigationBars());
    Insets cutout = wi.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.displayCutout());
    Insets statusVisible = wi.getInsets(WindowInsetsCompat.Type.statusBars());
    Insets statusStable = wi.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars());
    boolean keyboardVisible = wi.isVisible(WindowInsetsCompat.Type.ime());
    double density = decor.getResources().getDisplayMetrics().density;

    // RNN resizes for the IME, so omit bottom navigation padding while typing.
    int bottom = keyboardVisible ? 0 : Math.max(navigation.bottom, cutout.bottom);
    return new double[] {
        Math.max(navigation.left, cutout.left) / density,
        Math.max(navigation.right, cutout.right) / density,
        bottom / density,
        statusVisible.top / density,
        statusStable.top / density,
        cutout.top / density,
        keyboardVisible ? 1 : 0 // Detect IME visibility even when bottom padding was already zero.
    };
  }

  private WritableMap toInsetsMap(double[] snapshot) {
    WritableMap result = Arguments.createMap();
    result.putDouble("left", snapshot[0]);
    result.putDouble("right", snapshot[1]);
    result.putDouble("bottom", snapshot[2]);
    result.putDouble("statusBarTop", snapshot[3]);
    result.putDouble("stableStatusBarTop", snapshot[4]);
    result.putDouble("cutoutTop", snapshot[5]);
    return result;
  }

  @Override
  public String getName() {
    return "UtilsModule";
  }

  @ReactMethod
  public void addListener(String eventName) {
    // Kept for NativeEventEmitter compatibility. Inset activation is explicit
    // via setSystemBarInsetsEventActive so removing one event cannot leave the
    // other event's global count holding the inset observer alive.
  }

  @ReactMethod
  public void removeListeners(Integer count) {
    // See addListener: no global counter is used to gate the inset observer.
  }

  @ReactMethod
  public void setSystemBarInsetsEventActive(boolean active) {
    reactContext.runOnUiQueueThread(() -> {
      if (invalidated) return;
      insetEventActive = active;
      updateInsetsObserver();
    });
  }

  private void unregisterScreenBroadcastReceiver() {
    if (screenOnOffReceiver == null) return;
    try {
      reactContext.unregisterReceiver(screenOnOffReceiver);
    } catch (Exception e) {
      Log.w("Utils", "Failed to unregister screen receiver: " + String.valueOf(e.getMessage()));
    }
    screenOnOffReceiver = null;
  }

  private void registerScreenBroadcastReceiver() {
    final IntentFilter theFilter = new IntentFilter();
    /** System Defined Broadcast */
    theFilter.addAction(Intent.ACTION_SCREEN_ON);
    theFilter.addAction(Intent.ACTION_SCREEN_OFF);

    screenOnOffReceiver = new BroadcastReceiver() {
      @Override
      public void onReceive(Context context, Intent intent) {
        if (invalidated || !reactContext.hasActiveReactInstance()) return;
        String strAction = intent.getAction();

        WritableMap params = Arguments.createMap();

        switch (Objects.requireNonNull(strAction)) {
          case Intent.ACTION_SCREEN_OFF:

            params.putString("state", "OFF");
            utilsEvent.sendEvent(utilsEvent.SCREEN_STATE, params);
            break;
          case Intent.ACTION_SCREEN_ON:
            params.putString("state", "ON");
            utilsEvent.sendEvent(utilsEvent.SCREEN_STATE, params);
            break;
        }
      }
    };

    reactContext.registerReceiver(screenOnOffReceiver, theFilter);
  }

  @ReactMethod
  public void exitApp() {
    // https://github.com/wumke/react-native-exit-app/blob/master/android/src/main/java/com/github/wumke/RNExitApp/RNExitAppModule.java
    // android.os.Process.killProcess(android.os.Process.myPid());

    // https://stackoverflow.com/questions/6330200/how-to-quit-android-application-programmatically
    Activity currentActivity = reactContext.getCurrentActivity();
    Log.d("Utils", "Exit app...");
    if (currentActivity == null) {
      Log.d("Utils", "killProcess");
      android.os.Process.killProcess(android.os.Process.myPid());
    } else {
      currentActivity.finishAndRemoveTask();
      System.exit(0);
    }
  }

  @ReactMethod
  public void getSystemBarInsets(Promise promise) {
    reactContext.runOnUiQueueThread(() -> {
      double[] snapshot = readSystemBarInsets(reactContext.getCurrentActivity());
      promise.resolve(snapshot != null ? toInsetsMap(snapshot) : null);
    });
  }

  @ReactMethod
  public void setNavigationBarStyle(boolean darkIcons) {
    reactContext.runOnUiQueueThread(() -> {
      Activity activity = reactContext.getCurrentActivity();
      if (activity != null) {
        new androidx.core.view.WindowInsetsControllerCompat(activity.getWindow(), activity.getWindow().getDecorView())
            .setAppearanceLightNavigationBars(darkIcons);
      }
    });
  }

  @ReactMethod
  public void getSupportedAbis(Promise promise) {
    // https://github.com/react-native-device-info/react-native-device-info/blob/ff8f672cb08fa39a887567d6e23e2f08778e8340/android/src/main/java/com/learnium/RNDeviceInfo/RNDeviceModule.java#L877
    WritableArray array = new WritableNativeArray();
    for (String abi : Build.SUPPORTED_ABIS) {
      array.pushString(abi);
    }
    promise.resolve(array);
  }

  @ReactMethod
  public void installApk(String filePath, String fileProviderAuthority, Promise promise) {
    // https://github.com/mikehardy/react-native-update-apk/blob/master/android/src/main/java/net/mikehardy/rnupdateapk/RNUpdateAPK.java
    File file = new File(filePath);
    if (!file.exists()) {
      Log.e("Utils", "installApk: file doe snot exist '" + filePath + "'");
      // FIXME this should take a promise and fail it
      promise.reject("Utils", "installApk: file doe snot exist '" + filePath + "'");
      return;
    }

    if (Build.VERSION.SDK_INT >= 24) {
      // API24 and up has a package installer that can handle FileProvider content:// URIs
      Uri contentUri;
      try {
        contentUri = FileProvider.getUriForFile(getReactApplicationContext(), fileProviderAuthority, file);
      } catch (Exception e) {
        // FIXME should be a Promise.reject really
        Log.e("Utils", "installApk exception with authority name '" + fileProviderAuthority + "'", e);
        promise.reject("Utils", "installApk exception with authority name '" + fileProviderAuthority + "'");
        return;
        // throw e;
      }
      Intent installApp = new Intent(Intent.ACTION_INSTALL_PACKAGE);
      installApp.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      installApp.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      installApp.setData(contentUri);
      installApp.putExtra(Intent.EXTRA_INSTALLER_PACKAGE_NAME, reactContext.getApplicationInfo().packageName);
      try {
        reactContext.startActivity(installApp);
        promise.resolve(null);
      } catch (Exception e) {
        Log.e("Utils", "installApk startActivity failed: " + String.valueOf(e.getMessage()), e);
        promise.reject("Utils", "installApk startActivity failed: " + String.valueOf(e.getMessage()), e);
      }
    } else {
      // Old APIs do not handle content:// URIs, so use an old file:// style
      String cmd = "chmod 777 " + file;
      try {
        Runtime.getRuntime().exec(cmd);
      } catch (Exception e) {
        // e.printStackTrace();
        Log.e("Utils", "installApk exception : " + e.getMessage(), e);
        promise.reject("Utils", e.getMessage());
        return;
      }
      Intent intent = new Intent(Intent.ACTION_VIEW);
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      intent.setDataAndType(Uri.parse("file://" + file), "application/vnd.android.package-archive");
      try {
        reactContext.startActivity(intent);
        promise.resolve(null);
      } catch (Exception e) {
        Log.e("Utils", "installApk startActivity failed: " + String.valueOf(e.getMessage()), e);
        promise.reject("Utils", "installApk startActivity failed: " + String.valueOf(e.getMessage()), e);
      }
    }
  }

  @ReactMethod
  public void screenkeepAwake() {
    // https://github.com/corbt/react-native-keep-awake/blob/master/android/src/main/java/com/corbt/keepawake/KCKeepAwake.java
    final Activity activity = getCurrentActivity();

    if (activity != null) {
      activity.runOnUiThread(() -> {
        activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      });
    }
  }

  @ReactMethod
  public void screenUnkeepAwake() {
    // https://github.com/corbt/react-native-keep-awake/blob/master/android/src/main/java/com/corbt/keepawake/KCKeepAwake.java
    final Activity activity = getCurrentActivity();

    if (activity != null) {
      activity.runOnUiThread(() -> {
        activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      });
    }
  }

  /**
   Gets the device's WiFi interface IP address
   @return device's WiFi IP if connected to WiFi, else '0.0.0.0'
   */
  @ReactMethod
  public void getWIFIIPV4Address(final Promise promise) throws Exception {
    // https://github.com/pusherman/react-native-network-info/blob/master/android/src/main/java/com/pusherman/networkinfo/RNNetworkInfo.java
    WifiManager wifi = (WifiManager) reactContext.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
    new Thread(new Runnable() {
      public void run() {
        try {
          WifiInfo info = wifi.getConnectionInfo();
          int ipAddress = info.getIpAddress();
          @SuppressLint("DefaultLocale") String stringip = String.format("%d.%d.%d.%d", (ipAddress & 0xff), (ipAddress >> 8 & 0xff),
            (ipAddress >> 16 & 0xff), (ipAddress >> 24 & 0xff));
          promise.resolve(stringip);
        }catch (Exception e) {
          promise.resolve(null);
        }
      }
    }).start();
  }

  // https://stackoverflow.com/a/26117646
  @ReactMethod
  public void getDeviceName(final Promise promise) {
    String manufacturer = Build.MANUFACTURER;
    String model = Build.MODEL;
    if (model.startsWith(manufacturer)) {
      promise.resolve(capitalize(model));
    } else {
      promise.resolve(capitalize(manufacturer) + " " + model);
    }
  }
  private String capitalize(String s) {
    if (s == null || s.isEmpty()) {
      return "";
    }
    char first = s.charAt(0);
    if (Character.isUpperCase(first)) {
      return s;
    } else {
      return Character.toUpperCase(first) + s.substring(1);
    }
  }

  @ReactMethod
  public void isNotificationsEnabled(final Promise promise) {
    new Thread(() -> {
      boolean enabled = NotificationPermissionUtil.isNotificationsEnabled(
        reactContext.getApplicationContext());
      promise.resolve(enabled);
    }).start();
  }

  @ReactMethod
  public void openNotificationPermissionActivity(Promise promise) {
    new Thread(() -> {
      boolean result = NotificationPermissionUtil.openNotificationPermissionActivity(
        reactContext.getApplicationContext());
      promise.resolve(result);
    }).start();
  }

  @ReactMethod
  public void shareText(String shareTitle, String title, String text) {
    Intent shareIntent = new Intent(Intent.ACTION_SEND);
    shareIntent.setType("text/plain");
    shareIntent.putExtra(Intent.EXTRA_TEXT,text);
    shareIntent.putExtra(Intent.EXTRA_SUBJECT, title);
    try {
      Activity activity = reactContext.getCurrentActivity();
      Intent chooser = Intent.createChooser(shareIntent, shareTitle);
      if (activity != null) {
        activity.startActivity(chooser);
      } else {
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        reactContext.startActivity(chooser);
      }
    } catch (Exception e) {
      Log.e("Utils", "shareText failed: " + String.valueOf(e.getMessage()), e);
    }
  }

  // https://stackoverflow.com/questions/73463341/in-per-app-language-how-to-get-app-locale-in-api-33-if-system-locale-is-diffe
  @ReactMethod
  public void getSystemLocales(Promise promise) {
    Locale locale = null;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      LocaleListCompat list = LocaleManagerCompat.getSystemLocales(reactContext);
      if (!list.isEmpty()) {
        locale = list.get(0);
      } else {
        promise.resolve(null);
        return;
      }
    } else {
      locale = Locale.getDefault();
    }
    if (locale == null) {
      promise.resolve("");
      return;
    }

    // 格式化成 zh_cn、en_us 等
    String language = locale.getLanguage(); // zh, en
    String country = locale.getCountry();   // CN, US
    String localeStr;

    if (!country.isEmpty()) {
      localeStr = language.toLowerCase(Locale.ROOT) + "_" + country.toLowerCase(Locale.ROOT);
    } else {
      localeStr = language.toLowerCase(Locale.ROOT);
    }

    promise.resolve(localeStr);
  }

  // https://github.com/Anthonyzou/react-native-full-screen/blob/master/android/src/main/java/com/rn/full/screen/FullScreen.java
  //  @ReactMethod
  //  public void onFullScreen() {
  //    UiThreadUtil.runOnUiThread(() -> {
  //      Activity currentActivity = reactContext.getCurrentActivity();
  //      if (currentActivity == null) return;
  //      currentActivity.getWindow().getDecorView().setSystemUiVisibility(
  //        View.SYSTEM_UI_FLAG_LAYOUT_STABLE
  //          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
  //          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
  //          | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION // hide nav bar
  //          | View.SYSTEM_UI_FLAG_FULLSCREEN // hide status bar
  //          | View.SYSTEM_UI_FLAG_IMMERSIVE
  //      );
  //    });
  //  }
  //  @ReactMethod
  //  public void offFullScreen() {
  //    UiThreadUtil.runOnUiThread(() -> {
  //      Activity currentActivity = reactContext.getCurrentActivity();
  //      if (currentActivity == null) return;
  //      currentActivity.getWindow().getDecorView().setSystemUiVisibility(
  //        View.SYSTEM_UI_FLAG_LAYOUT_STABLE
  //          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
  //          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
  //      );
  //    });
  //  }

  @ReactMethod
  public void getWindowSize(Promise promise) {
    WritableMap params = Arguments.createMap();

    Activity currentActivity = reactContext.getCurrentActivity();
    if (currentActivity == null) {
      params.putInt("width", 0);
      params.putInt("height", 0);
      promise.resolve(params);
      return;
    }
    // 获取当前应用可用区域大小
    Window window = currentActivity.getWindow();
    Rect rect = new Rect();
    window.getDecorView().getWindowVisibleDisplayFrame(rect);
    // View decorView = window.getDecorView();
    // int width = decorView.getMeasuredWidth();
    // int height = decorView.getMeasuredHeight();
    params.putInt("width", rect.width());
    params.putInt("height", rect.height());
    promise.resolve(params);
  }

  @ReactMethod
  public void isIgnoringBatteryOptimization(Promise promise) {
    new Thread(() -> {
      boolean result = BatteryOptimizationUtil.isIgnoringBatteryOptimization(
        reactContext.getApplicationContext(),
        reactContext.getPackageName()
      );
      promise.resolve(result);
    }).start();
  }

  @ReactMethod
  public void requestIgnoreBatteryOptimization(Promise promise) {
    new Thread(() -> {
      try {
        boolean result = BatteryOptimizationUtil.requestIgnoreBatteryOptimization(
          reactContext.getApplicationContext(),
          reactContext.getPackageName()
        );
        promise.resolve(result);
      } catch (Exception e) {
        promise.reject("ERROR", e);
      }
    }).start();
  }
}
