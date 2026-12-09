#import "AppDelegate.h"
#import <React/RCTBundleURLProvider.h>

@interface LxMusicMobileReactNativeDelegate : RCTDefaultReactNativeFactoryDelegate
@end

@implementation LxMusicMobileReactNativeDelegate

- (NSURL *)bundleURL
{
#if DEBUG
  return [[RCTBundleURLProvider sharedSettings] jsBundleURLForBundleRoot:@"index"];
#else
  return [[NSBundle mainBundle] URLForResource:@"main" withExtension:@"jsbundle"];
#endif
}

@end

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions
{
  self.reactNativeDelegate = [LxMusicMobileReactNativeDelegate new];
  return [super application:application didFinishLaunchingWithOptions:launchOptions];
}

@end
