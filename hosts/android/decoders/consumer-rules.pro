-keep class dev.nativium.decoders.Decoders {
  public static java.util.List renderers(long, android.os.Handler, androidx.media3.exoplayer.video.VideoRendererEventListener);
}
-keepclasseswithmembernames class dev.nativium.decoders.** {
  native <methods>;
}
-keep,includedescriptorclasses class androidx.media3.decoder.vp9.** {
  native <methods>;
}
-keep,includedescriptorclasses class androidx.media3.decoder.av1.** {
  native <methods>;
}
-keep class androidx.media3.decoder.VideoDecoderOutputBuffer { *; }
-keep class androidx.media3.decoder.DecoderInputBuffer { *; }
-keep class androidx.media3.decoder.av1.Dav1dDecoder { *; }
