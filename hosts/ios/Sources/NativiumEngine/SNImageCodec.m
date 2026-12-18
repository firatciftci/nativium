#import "SNImageCodec.h"

#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#import <dlfcn.h>
#import <NativiumCore/nativium.h>

static CGImageRef orientedImage(CGImageSourceRef source) {
  NSDictionary *properties = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL));
  NSNumber *width = properties[(id)kCGImagePropertyPixelWidth];
  NSNumber *height = properties[(id)kCGImagePropertyPixelHeight];
  if (width == nil || height == nil) return NULL;
  NSDictionary *options = @{
    (id)kCGImageSourceCreateThumbnailFromImageAlways : @YES,
    (id)kCGImageSourceCreateThumbnailWithTransform : @YES,
    (id)kCGImageSourceShouldCacheImmediately : @YES,
    (id)kCGImageSourceThumbnailMaxPixelSize : @(MAX(width.integerValue, height.integerValue)),
  };
  return CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)options);
}

static bool decodeImage(void *context, const uint8_t *data, size_t length, SnImageSink *sink) {
  @autoreleasepool {
    NSData *bytes = [NSData dataWithBytesNoCopy:(void *)data length:length freeWhenDone:NO];
    CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)bytes, NULL);
    if (source == NULL) return false;
    CGImageRef image = orientedImage(source);
    CFRelease(source);
    if (image == NULL) return false;
    size_t width = CGImageGetWidth(image);
    size_t height = CGImageGetHeight(image);
    NSMutableData *pixels = [NSMutableData dataWithLength:width * height * 4];
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef bitmap = CGBitmapContextCreate(pixels.mutableBytes, width, height, 8, width * 4, space,
                                                kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(space);
    if (bitmap == NULL) {
      CGImageRelease(image);
      return false;
    }
    CGContextSetBlendMode(bitmap, kCGBlendModeCopy);
    CGContextSetInterpolationQuality(bitmap, kCGInterpolationNone);
    CGContextDrawImage(bitmap, CGRectMake(0, 0, width, height), image);
    CGContextRelease(bitmap);
    CGImageRelease(image);
    sn_image_sink_fill(sink, (uint32_t)width, (uint32_t)height, pixels.bytes, pixels.length);
    return true;
  }
}

typedef uint8_t *(*SNWebPEncode)(const uint8_t *, uint32_t, uint32_t, float, size_t *);
typedef void (*SNWebPFree)(uint8_t *, size_t);

static bool encodeWebP(const uint8_t *rgba, uint32_t width, uint32_t height, float quality, SnImageSink *sink) {
  static SNWebPEncode encode;
  static SNWebPFree release;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    void *unit = dlopen("@rpath/NativiumWebP.framework/NativiumWebP", RTLD_NOW | RTLD_LOCAL);
    if (unit == NULL) return;
    encode = (SNWebPEncode)dlsym(unit, "sn_webp_encode");
    release = (SNWebPFree)dlsym(unit, "sn_webp_free");
  });
  if (encode == NULL || release == NULL) return false;
  size_t length = 0;
  uint8_t *bytes = encode(rgba, width, height, quality, &length);
  if (bytes == NULL) return false;
  sn_image_sink_fill(sink, width, height, bytes, length);
  release(bytes, length);
  return true;
}

static bool encodeImage(void *context, const uint8_t *rgba, uint32_t width, uint32_t height, uint8_t kind,
                        float quality, SnImageSink *sink) {
  if (kind == 2 && encodeWebP(rgba, width, height, quality, sink)) return true;
  @autoreleasepool {
    BOOL isJPEG = kind == 1;
    NSData *pixels = [NSData dataWithBytes:rgba length:(size_t)width * height * 4];
    CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)pixels);
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGBitmapInfo info = (isJPEG ? kCGImageAlphaNoneSkipLast : kCGImageAlphaPremultipliedLast) | kCGBitmapByteOrder32Big;
    CGImageRef image = CGImageCreate(width, height, 8, 32, (size_t)width * 4, space, info, provider, NULL, false,
                                     kCGRenderingIntentDefault);
    CGColorSpaceRelease(space);
    CGDataProviderRelease(provider);
    if (image == NULL) return false;
    NSMutableData *output = [NSMutableData data];
    CFStringRef type = isJPEG ? CFSTR("public.jpeg") : kind == 3 ? CFSTR("com.compuserve.gif") : CFSTR("public.png");
    CGImageDestinationRef destination =
        CGImageDestinationCreateWithData((__bridge CFMutableDataRef)output, type, 1, NULL);
    if (destination == NULL) {
      CGImageRelease(image);
      return false;
    }
    NSDictionary *options =
        isJPEG && quality >= 0 && quality <= 1 ? @{(id)kCGImageDestinationLossyCompressionQuality : @(quality)} : @{};
    CGImageDestinationAddImage(destination, image, (__bridge CFDictionaryRef)options);
    BOOL isWritten = CGImageDestinationFinalize(destination);
    CFRelease(destination);
    CGImageRelease(image);
    if (!isWritten) return false;
    sn_image_sink_fill(sink, width, height, output.bytes, output.length);
    return true;
  }
}

void SNInstallImageCodec(void) {
  sn_canvas_set_codec((SnImageCodec){.context = NULL, .decode = decodeImage, .encode = encodeImage});
}
