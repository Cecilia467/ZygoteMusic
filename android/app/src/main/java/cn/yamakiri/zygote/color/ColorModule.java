package cn.yamakiri.zygote.color;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Extracts a stable seed colour from album artwork (or the Android 12+ Monet
 * accent) for Material dynamic colour. The JS layer runs the seed through
 * material-color-utilities, so only one #RRGGBB value crosses the bridge.
 */
public class ColorModule extends ReactContextBaseJavaModule {
  private static final String USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
  private static final int HUE_BUCKETS = 18;
  private final ExecutorService extractExecutor = Executors.newSingleThreadExecutor(r -> {
    Thread thread = new Thread(r, "zygote-color-extract");
    thread.setDaemon(true);
    return thread;
  });
  private final AtomicInteger extractGeneration = new AtomicInteger();

  ColorModule(ReactApplicationContext reactContext) {
    super(reactContext);
  }

  @Override
  public String getName() {
    return "ColorModule";
  }

  @Override
  public void invalidate() {
    extractExecutor.shutdownNow();
    super.invalidate();
  }

  @ReactMethod
  public void extractSeed(String url, Promise promise) {
    if (url == null || url.trim().isEmpty()) {
      promise.resolve(null);
      return;
    }
    final String target = url.trim();
    final int generation = extractGeneration.incrementAndGet();
    try {
      extractExecutor.execute(() -> {
      Bitmap bitmap = null;
      try {
        if (generation != extractGeneration.get()) {
          promise.resolve(null);
          return;
        }
        bitmap = loadBitmap(target);
        if (generation != extractGeneration.get()) {
          promise.resolve(null);
          return;
        }
        String seed = bitmap == null ? null : extractSeedFromBitmap(bitmap);
        promise.resolve(seed);
      } catch (Exception err) {
        promise.resolve(null);
      } finally {
        if (bitmap != null) bitmap.recycle();
      }
      });
    } catch (Exception err) {
      promise.resolve(null);
    }
  }

  @ReactMethod
  public void getSystemSeed(Promise promise) {
    try {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        promise.resolve(null);
        return;
      }
      int color = getReactApplicationContext().getResources().getColor(android.R.color.system_accent1_500, null);
      promise.resolve(String.format(Locale.US, "#%06X", 0xFFFFFF & color));
    } catch (Exception err) {
      promise.resolve(null);
    }
  }

  private Bitmap loadBitmap(String url) throws Exception {
    BitmapFactory.Options options = new BitmapFactory.Options();
    options.inSampleSize = 4;
    options.inPreferredConfig = Bitmap.Config.RGB_565;
    if (url.startsWith("file://")) {
      // Do not use Uri.getPath() here: JS builds "file://" + raw path without
      // encoding, so a literal '#'/'?' in the filename would be parsed as a
      // fragment/query and truncated. Strip the scheme ourselves, then decode
      // percent escapes for callers that do provide an encoded URI.
      String rest = url.substring("file://".length());
      if (rest.startsWith("localhost/")) {
        rest = rest.substring("localhost".length());
      } else if (!rest.startsWith("/")) {
        int slash = rest.indexOf('/');
        if (slash >= 0) rest = rest.substring(slash);
      }
      String decoded = rest;
      try {
        decoded = Uri.decode(rest);
      } catch (Exception e) {
        decoded = rest;
      }
      // JS builds "file://" + raw path. Only decode when the raw path does not
      // exist and the decoded one does; otherwise a literal "%20" in a real
      // filename would be turned into a space and the file would be missed.
      String path = rest;
      if (!decoded.equals(rest) && !new File(rest).exists()) path = decoded;
      return BitmapFactory.decodeFile(path, options);
    }
    if (url.startsWith("/")) {
      return BitmapFactory.decodeFile(url, options);
    }
    String currentUrl = url;
    for (int redirects = 0; redirects < 5; redirects++) {
      HttpURLConnection connection = openHttpConnection(currentUrl);
      try {
        int code = connection.getResponseCode();
        if (code >= 300 && code < 400) {
          String location = connection.getHeaderField("Location");
          if (location == null || location.trim().isEmpty()) return null;
          URL base = new URL(currentUrl);
          URL next = new URL(base, location.trim());
          String protocol = next.getProtocol();
          boolean sameProtocol = base.getProtocol().equalsIgnoreCase(protocol);
          boolean upgrade = "http".equalsIgnoreCase(base.getProtocol()) && "https".equalsIgnoreCase(protocol);
          if ((!sameProtocol && !upgrade) || (!"http".equalsIgnoreCase(protocol) && !"https".equalsIgnoreCase(protocol))) {
            return null;
          }
          currentUrl = next.toString();
          continue;
        }
        if (code < 200 || code >= 300) return null;
        try (InputStream stream = connection.getInputStream()) {
          return BitmapFactory.decodeStream(stream, null, options);
        }
      } finally {
        connection.disconnect();
      }
    }
    return null;
  }

  private HttpURLConnection openHttpConnection(String target) throws Exception {
    URL parsed = new URL(target);
    HttpURLConnection connection = (HttpURLConnection) parsed.openConnection();
    connection.setConnectTimeout(8000);
    connection.setReadTimeout(10000);
    connection.setInstanceFollowRedirects(false);
    connection.setRequestProperty("User-Agent", USER_AGENT);
    connection.setRequestProperty("Accept", "image/*");
    String host = parsed.getHost();
    if (host != null && (host.endsWith("hdslb.com") || host.endsWith("bilibili.com") || host.endsWith("biliimg.com"))) {
      connection.setRequestProperty("Referer", "https://www.bilibili.com/");
    }
    return connection;
  }

  private String extractSeedFromBitmap(Bitmap bitmap) {
    int width = bitmap.getWidth();
    int height = bitmap.getHeight();
    if (width <= 0 || height <= 0) return null;
    int step = Math.max(1, Math.min(width, height) / 96);
    double[] weights = new double[HUE_BUCKETS];
    double[] reds = new double[HUE_BUCKETS];
    double[] greens = new double[HUE_BUCKETS];
    double[] blues = new double[HUE_BUCKETS];
    double totalWeight = 0;
    double totalRed = 0;
    double totalGreen = 0;
    double totalBlue = 0;
    float[] hsv = new float[3];
    for (int y = 0; y < height; y += step) {
      for (int x = 0; x < width; x += step) {
        int pixel = bitmap.getPixel(x, y);
        if (Color.alpha(pixel) < 128) continue;
        int red = Color.red(pixel);
        int green = Color.green(pixel);
        int blue = Color.blue(pixel);
        Color.RGBToHSV(red, green, blue, hsv);
        float hue = hsv[0];
        float saturation = hsv[1];
        float value = hsv[2];
        // Ignore white/black/grey backgrounds; they dominate covers but make
        // poor Material seeds. Weight vivid mid-tones more heavily.
        if (value < 0.12f || value > 0.97f || saturation < 0.12f) continue;
        double weight = saturation * (1.0 - Math.abs(value - 0.55) * 0.9);
        if (weight <= 0) continue;
        int bucket = Math.min(HUE_BUCKETS - 1, (int) (hue / 360f * HUE_BUCKETS));
        weights[bucket] += weight;
        reds[bucket] += red * weight;
        greens[bucket] += green * weight;
        blues[bucket] += blue * weight;
        totalWeight += weight;
        totalRed += red * weight;
        totalGreen += green * weight;
        totalBlue += blue * weight;
      }
    }
    int best = -1;
    for (int i = 0; i < HUE_BUCKETS; i++) {
      if (weights[i] > 0 && (best < 0 || weights[i] > weights[best])) best = i;
    }
    if (best < 0) return null;
    // Prefer the dominant hue bucket, but blend in a little of the whole image
    // so a tiny accent does not override the cover's overall mood.
    double weight = weights[best];
    double red = reds[best] / weight;
    double green = greens[best] / weight;
    double blue = blues[best] / weight;
    if (totalWeight > 0) {
      red = red * 0.82 + (totalRed / totalWeight) * 0.18;
      green = green * 0.82 + (totalGreen / totalWeight) * 0.18;
      blue = blue * 0.82 + (totalBlue / totalWeight) * 0.18;
    }
    int color = Color.rgb(clamp(red), clamp(green), clamp(blue));
    return String.format(Locale.US, "#%06X", 0xFFFFFF & color);
  }

  private static int clamp(double value) {
    return (int) Math.max(0, Math.min(255, Math.round(value)));
  }
}
