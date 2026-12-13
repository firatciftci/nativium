-keep class dev.nativium.NativeHost { *; }
-keep class dev.nativium.CanvasBridge { *; }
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
