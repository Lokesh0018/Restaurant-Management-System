# Release build rules (R8 shrinks and obfuscates; React Native and its libraries ship their own keep rules).

# The app's own native module, called from JavaScript by name.
-keep class com.shmtech.euphoria.** { *; }

# The WebView library is reached from JavaScript through reflection.
-keep class com.reactnativecommunity.webview.** { *; }

# Strip verbose, debug and info logging from the release build.
-assumenosideeffects class android.util.Log {
    public static int v(...);
    public static int d(...);
    public static int i(...);
}
