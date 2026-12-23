#import "AppDelegate.h"

#import <RCTDefaultReactNativeFactoryDelegate.h>
#import <RCTReactNativeFactory.h>
#import <React/RCTBundleURLProvider.h>
#import <React/RCTLinkingManager.h>
#import <ReactAppDependencyProvider/RCTAppDependencyProvider.h>

#import <Firebase.h>
#import <GoogleMaps/GoogleMaps.h>
#import <RNCConfig.h>
// Not linked in every brand's app (react-native.config.js).
#if __has_include(<TSBackgroundFetch/TSBackgroundFetch.h>)
#import <TSBackgroundFetch/TSBackgroundFetch.h>
#define HAS_BACKGROUND_FETCH 1
#endif
#import "RNBootSplash.h"

@interface ReactNativeDelegate : RCTDefaultReactNativeFactoryDelegate
@end

@implementation ReactNativeDelegate

- (NSURL *)sourceURLForBridge:(RCTBridge *)bridge
{
  return [self bundleURL];
}

- (NSURL *)bundleURL
{
#if DEBUG
  return [[RCTBundleURLProvider sharedSettings] jsBundleURLForBundleRoot:@"index"];
#else
  return [[NSBundle mainBundle] URLForResource:@"main" withExtension:@"jsbundle"];
#endif
}

// The new architecture calls only this hook. createRootViewWithBridge: never runs,
// so a splash screen set up there is silently missing.
- (void)customizeRootView:(RCTRootView *)rootView
{
  [super customizeRootView:rootView];
  [RNBootSplash initWithStoryboard:@"BootSplash" rootView:(UIView *)rootView];
}

@end

@interface AppDelegate ()

// RCTReactNativeFactory holds its delegate weakly, so both are retained here.
@property (nonatomic, strong) ReactNativeDelegate *reactNativeDelegate;
@property (nonatomic, strong) RCTReactNativeFactory *reactNativeFactory;

@end

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions
{
  // Before React starts: the RNFirebase modules expect a configured default app.
  if ([FIRApp defaultApp] == nil) {
    [FIRApp configure];
  }

  NSString *googleMapsApiKey = [RNCConfig envFor:@"GOOGLE_APIS_IOS_KEY"];
#if DEBUG
  // An empty key otherwise shows up only as a blank map, with no error.
  NSAssert(googleMapsApiKey.length > 0,
           @"GOOGLE_APIS_IOS_KEY is empty. Set it in TherrMobile/.env and rebuild (docs/IOS_BUILDOUT_PLAN.md).");
#endif
  [GMSServices provideAPIKey:googleMapsApiKey];

#ifdef HAS_BACKGROUND_FETCH
  // [REQUIRED] Register BackgroundFetch
  [[TSBackgroundFetch sharedInstance] didFinishLaunching];
#endif

  self.reactNativeDelegate = [ReactNativeDelegate new];
  self.reactNativeDelegate.dependencyProvider = [RCTAppDependencyProvider new];
  self.reactNativeFactory = [[RCTReactNativeFactory alloc] initWithDelegate:self.reactNativeDelegate];

  self.window = [[UIWindow alloc] initWithFrame:[UIScreen mainScreen].bounds];
  [self.reactNativeFactory startReactNativeWithModuleName:@"Therr"
                                                 inWindow:self.window
                                            launchOptions:launchOptions];

  return YES;
}

// Custom URL schemes (therrapp://).
- (BOOL)application:(UIApplication *)application
            openURL:(NSURL *)url
            options:(NSDictionary<UIApplicationOpenURLOptionsKey, id> *)options
{
  return [RCTLinkingManager application:application openURL:url options:options];
}

// Universal Links (https://www.therr.com/...).
- (BOOL)application:(UIApplication *)application
    continueUserActivity:(NSUserActivity *)userActivity
      restorationHandler:(void (^)(NSArray<id<UIUserActivityRestoring>> *_Nullable))restorationHandler
{
  return [RCTLinkingManager application:application
                   continueUserActivity:userActivity
                     restorationHandler:restorationHandler];
}

// APNS registration observability.
//
// Firebase's method swizzling (enabled by default — no
// FirebaseAppDelegateProxyEnabled=NO in Info.plist) still intercepts these
// callbacks and forwards the token to FIRMessaging for us, so we only log
// here; we do not set APNSToken manually. The goal is making silent APNS
// registration failures visible in device logs / Console.app so we can
// diagnose "why doesn't this iPhone get pushes" without guessing.
//
// Token contents are not logged — only the byte count — so device logs stay
// shareable.
- (void)application:(UIApplication *)application
    didRegisterForRemoteNotificationsWithDeviceToken:(NSData *)deviceToken {
  NSLog(@"[APNS] Registered for remote notifications. Token length: %lu bytes",
        (unsigned long)deviceToken.length);
}

- (void)application:(UIApplication *)application
    didFailToRegisterForRemoteNotificationsWithError:(NSError *)error {
  NSLog(@"[APNS] Failed to register for remote notifications. Domain=%@ Code=%ld Description=%@",
        error.domain, (long)error.code, error.localizedDescription);
}

@end
