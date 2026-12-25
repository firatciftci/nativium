-keep class dev.nativium.NativeHost { *; }
-keepclassmembers class dev.nativium.Halves {
  void wakeUi();
  void crash(java.lang.Throwable);
}
-keep class dev.nativium.CanvasBridge { *; }
-keep class dev.nativium.TrackBridge { *; }
-keep class dev.nativium.TrackSurface { void resized(int, int); }
-keep,allowobfuscation @interface com.facebook.proguard.annotations.DoNotStrip
-keep,allowobfuscation @interface com.facebook.jni.annotations.DoNotStrip
-keep @com.facebook.proguard.annotations.DoNotStrip class *
-keep @com.facebook.jni.annotations.DoNotStrip class *
-keepclassmembers class * {
  @com.facebook.proguard.annotations.DoNotStrip *;
  @com.facebook.jni.annotations.DoNotStrip *;
}
-keep class com.facebook.jni.** { *; }
-keep class com.facebook.hermes.unicode.** { *; }
-keep class com.facebook.hermes.intl.** { *; }
-keepclassmembers class * extends dev.nativium.NativeModule {
  *** __sn*(...);
  public void nativeObserve(int, boolean);
}
-dontwarn androidx.media3.**
