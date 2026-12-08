package app.therrmobile

import android.app.Application
import android.util.Log
import app.therrmobile.modules.EdgeToEdgePackage
import app.therrmobile.modules.HabitsWidgetPackage
import app.therrmobile.modules.InitialIntentPackage
import app.therrmobile.modules.InstallReferrerPackage
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.load
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlags
import com.facebook.react.internal.featureflags.ReactNativeNewArchitectureFeatureFlagsDefaults
import com.facebook.soloader.SoLoader
import com.facebook.react.soloader.OpenSourceMergedSoMapping

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost
    get() = getDefaultReactHost(
        context = applicationContext,
        packageList = PackageList(this).packages
            + listOf(EdgeToEdgePackage(), InitialIntentPackage(), InstallReferrerPackage(), HabitsWidgetPackage()),
        jsMainModulePath = "index",
        useDevSupport = BuildConfig.DEBUG,
    )

  override fun onCreate() {
    super.onCreate()
    SoLoader.init(this, OpenSourceMergedSoMapping)
    if (BuildConfig.IS_NEW_ARCHITECTURE_ENABLED) {
      // If you opted-in for the New Architecture, we load the native entry point for this app.
      load()
      overrideFeatureFlags()
    }
  }

  /**
   * Turns on React Native fixes that 0.86.3 ships disabled.
   *
   * `fixFindShadowNodeByTagRaceCondition`: with it off, Android's focus search
   * (FabricUIManagerBinding.findNextFocusableElement → findShadowNodeByTag_DEPRECATED) walks the
   * shadow tree through a raw root pointer that a concurrent JS commit can free, a SIGSEGV in
   * libreactnative.so seen in Crashlytics. RN 0.88 removed the flag and made this path
   * unconditional. Delete this override when upgrading past 0.86.
   *
   * `load()` has already called `ReactNativeFeatureFlags.override` with the stable OSS set, and a
   * second `override` throws, so this force-replaces it with the same set (the stable OSS overrides
   * are exactly `ReactNativeNewArchitectureFeatureFlagsDefaults`) plus our flags. It must run before
   * anything reads a flag, i.e. before the ReactHost is created.
   */
  private fun overrideFeatureFlags() {
    val accessedBeforeOverride = ReactNativeFeatureFlags.dangerouslyForceOverride(
        object : ReactNativeNewArchitectureFeatureFlagsDefaults() {
          override fun fixFindShadowNodeByTagRaceCondition(): Boolean = true
        }
    )
    if (accessedBeforeOverride != null) {
      Log.w(TAG, "Feature flags read before override: $accessedBeforeOverride")
    }
  }

  private companion object {
    const val TAG = "MainApplication"
  }
}
