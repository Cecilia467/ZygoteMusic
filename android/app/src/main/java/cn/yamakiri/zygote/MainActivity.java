package cn.yamakiri.zygote;

import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.WindowInsets;
import android.widget.FrameLayout;

import androidx.annotation.Nullable;

import com.reactnativenavigation.NavigationActivity;

import kotlin.Unit;
import kotlin.jvm.functions.Function0;

public class MainActivity extends NavigationActivity {
    // DevSettings.reload() 和开发者菜单不会经过 RNN 的双击 R 处理器。
    // 在 ReactHost 重建前移除旧页面，避免它在 JS 异步注册完成前恢复旧 Surface。
    private final Function0<Unit> beforeReactDestroy = () -> {
        onReload();
        return Unit.INSTANCE;
    };

    private View insetsObserver;
    private Runnable insetsChangedListener;
    private final ViewTreeObserver.OnGlobalLayoutListener onGlobalLayout = this::scheduleInsetsCheck;
    private final Runnable checkInsets = () -> {
        if (insetsChangedListener != null) insetsChangedListener.run();
    };

    @Override
    protected void enableEdgeToEdge() {
        // Keep system bars transparent on every supported Android version.
        activateEdgeToEdge();
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (isFinishing()) return;
        if (BuildConfig.DEBUG) {
            ((MainApplication) getApplication()).getReactHost().addBeforeDestroyListener(beforeReactDestroy);
        }

        ViewGroup content = findViewById(android.R.id.content);
        if (content == null) return;
        insetsObserver = new View(this) {
            @Override
            public WindowInsets onApplyWindowInsets(WindowInsets insets) {
                scheduleInsetsCheck();
                return insets;
            }

            @Override
            public void onWindowSystemUiVisibilityChanged(int visible) {
                super.onWindowSystemUiVisibilityChanged(visible);
                scheduleInsetsCheck();
            }
        };
        insetsObserver.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        // Keep RNN's splash at index 0. Observe before RNN adds its screen views,
        // which can stop insets dispatch to later siblings on Android 10 and below.
        content.addView(insetsObserver, new FrameLayout.LayoutParams(0, 0));
    }

    public void setInsetsChangedListener(@Nullable Runnable listener) {
        if (insetsObserver == null) return;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            // AndroidX infers legacy IME insets using the root's visible bounds.
            ViewTreeObserver tree = insetsObserver.getViewTreeObserver();
            if (insetsChangedListener != null) tree.removeOnGlobalLayoutListener(onGlobalLayout);
            if (listener != null) tree.addOnGlobalLayoutListener(onGlobalLayout);
        }
        insetsChangedListener = listener;
        insetsObserver.removeCallbacks(checkInsets);
        scheduleInsetsCheck();
    }

    private void scheduleInsetsCheck() {
        if (insetsObserver != null && insetsChangedListener != null) {
            // Sample the root after inset dispatch and layout finish.
            insetsObserver.removeCallbacks(checkInsets);
            insetsObserver.post(checkInsets);
        }
    }

    @Override
    protected void onDestroy() {
        if (BuildConfig.DEBUG) {
            ((MainApplication) getApplication()).getReactHost().removeBeforeDestroyListener(beforeReactDestroy);
        }
        setInsetsChangedListener(null);
        insetsObserver = null;
        super.onDestroy();
    }
}
