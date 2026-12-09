package cn.yamakiri.zygote;

import com.reactnativenavigation.NavigationActivity;

public class MainActivity extends NavigationActivity {
    @Override
    protected void enableEdgeToEdge() {
        // Keep system bars transparent on every supported Android version.
        activateEdgeToEdge();
    }
}
