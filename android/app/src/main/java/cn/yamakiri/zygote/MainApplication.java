package cn.yamakiri.zygote;

import com.facebook.react.PackageList;
import com.facebook.react.ReactHost;
import com.facebook.react.ReactNativeHost;
import com.facebook.react.ReactPackage;
import com.facebook.react.defaults.DefaultReactHost;
import com.reactnativenavigation.NavigationApplication;
import com.reactnativenavigation.react.NavigationReactNativeHost;
import java.util.List;

import cn.yamakiri.zygote.cache.CachePackage;
import cn.yamakiri.zygote.color.ColorPackage;
import cn.yamakiri.zygote.crypto.CryptoPackage;
import cn.yamakiri.zygote.lyric.LyricPackage;
import cn.yamakiri.zygote.userApi.UserApiPackage;
import cn.yamakiri.zygote.utils.UtilsPackage;

public class MainApplication extends NavigationApplication {
  private final ReactNativeHost reactNativeHost = new NavigationReactNativeHost(this) {
    @Override
    public boolean getUseDeveloperSupport() {
      return BuildConfig.DEBUG;
    }

    @Override
    protected List<ReactPackage> getPackages() {
      List<ReactPackage> packages = new PackageList(this).getPackages();
      packages.add(new CachePackage());
      packages.add(new LyricPackage());
      packages.add(new UtilsPackage());
      packages.add(new CryptoPackage());
      packages.add(new UserApiPackage());
      packages.add(new ColorPackage());
      return packages;
    }

    @Override
    protected String getJSMainModuleName() {
      return "index";
    }
  };

  @Override
  public ReactNativeHost getReactNativeHost() {
    return reactNativeHost;
  }

  @Override
  public ReactHost getReactHost() {
    return DefaultReactHost.getDefaultReactHost(this, reactNativeHost, null);
  }
}
