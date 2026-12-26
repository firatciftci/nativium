#pragma once

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <vector>

#include <nativium.h>

inline uint8_t clamp(int value) { return static_cast<uint8_t>(std::clamp(value, 0, 255)); }

inline void pixel(uint8_t* out, int y, int u, int v) {
  int c = (y - 16) * 298;
  int d = u - 128;
  int e = v - 128;
  out[0] = clamp((c + 409 * e + 128) >> 8);
  out[1] = clamp((c - 100 * d - 208 * e + 128) >> 8);
  out[2] = clamp((c + 516 * d + 128) >> 8);
  out[3] = 255;
}

inline void convert(const SnVideoFrame& frame, uint8_t* bits) {
  uint32_t width = frame.width;
  for (uint32_t row = 0; row < frame.height; row += 1) {
    uint8_t* out = bits + static_cast<size_t>(row) * width * 4;
    if (frame.format == 2 && frame.planes[0] != nullptr) {
      const uint8_t* in = frame.planes[0] + static_cast<size_t>(row) * frame.strides[0];
      for (uint32_t column = 0; column < width; column += 1) {
        out[column * 4] = in[column * 4 + 2];
        out[column * 4 + 1] = in[column * 4 + 1];
        out[column * 4 + 2] = in[column * 4];
        out[column * 4 + 3] = 255;
      }
      continue;
    }
    bool isPlanar = (frame.format == 0 || frame.format == 1) && frame.planes[0] != nullptr &&
                    frame.planes[1] != nullptr && (frame.format == 1 || frame.planes[2] != nullptr);
    if (!isPlanar) {
      for (uint32_t column = 0; column < width; column += 1) pixel(out + column * 4, 16, 128, 128);
      continue;
    }
    const uint8_t* luma = frame.planes[0] + static_cast<size_t>(row) * frame.strides[0];
    const uint8_t* first = frame.planes[1] + static_cast<size_t>(row / 2) * frame.strides[1];
    const uint8_t* second =
        frame.format == 0 ? frame.planes[2] + static_cast<size_t>(row / 2) * frame.strides[2] : nullptr;
    for (uint32_t column = 0; column < width; column += 1) {
      uint32_t half = column / 2;
      int u = frame.format == 0 ? first[half] : first[half * 2];
      int v = frame.format == 0 ? second[half] : first[half * 2 + 1];
      pixel(out + column * 4, luma[column], u, v);
    }
  }
}

struct CameraImage {
  const uint8_t* luma;
  const uint8_t* blue;
  const uint8_t* red;
  int lumaStride;
  int chromaStride;
  int chromaPixelStride;
  int width;
  int height;
};

inline uint8_t limitedLuma(uint8_t value) { return static_cast<uint8_t>(16 + ((value * 220 + 128) >> 8)); }

inline uint8_t limitedChroma(uint8_t value) {
  return static_cast<uint8_t>(128 + (((value - 128) * 225 + 128) >> 8));
}

inline SnVideoFrame cameraFrame(const CameraImage& image, int targetWidth, int targetHeight,
                                std::vector<uint8_t>& planes) {
  int width = image.width;
  int height = image.height;
  int outWidth = targetWidth > 0 ? targetWidth : width;
  int outHeight = targetHeight > 0 ? targetHeight : height;
  bool isScaled = outWidth != width || outHeight != height;
  int cropWidth = width;
  int cropHeight = height;
  if (static_cast<int64_t>(width) * outHeight > static_cast<int64_t>(height) * outWidth)
    cropWidth = static_cast<int>(static_cast<int64_t>(height) * outWidth / outHeight);
  else
    cropHeight = static_cast<int>(static_cast<int64_t>(width) * outHeight / outWidth);
  int left = (width - cropWidth) / 2;
  int top = (height - cropHeight) / 2;
  int chromaWidth = (outWidth + 1) / 2;
  int chromaHeight = (outHeight + 1) / 2;
  size_t lumaSize = static_cast<size_t>(outWidth) * outHeight;
  planes.resize(lumaSize + static_cast<size_t>(chromaWidth) * chromaHeight * 2);
  uint8_t* outLuma = planes.data();
  uint8_t* outBlue = planes.data() + lumaSize;
  uint8_t* outRed = outBlue + static_cast<size_t>(chromaWidth) * chromaHeight;
  for (int row = 0; row < outHeight; row++) {
    const uint8_t* from =
        image.luma + static_cast<size_t>(isScaled ? top + row * cropHeight / outHeight : row) * image.lumaStride;
    uint8_t* to = outLuma + static_cast<size_t>(row) * outWidth;
    if (isScaled)
      for (int column = 0; column < outWidth; column++)
        to[column] = limitedLuma(from[left + column * cropWidth / outWidth]);
    else
      for (int column = 0; column < outWidth; column++) to[column] = limitedLuma(from[column]);
  }
  for (int row = 0; row < chromaHeight; row++) {
    int sourceRow = isScaled ? (top + row * 2 * cropHeight / outHeight) / 2 : row;
    const uint8_t* fromBlue = image.blue + static_cast<size_t>(sourceRow) * image.chromaStride;
    const uint8_t* fromRed = image.red + static_cast<size_t>(sourceRow) * image.chromaStride;
    for (int column = 0; column < chromaWidth; column++) {
      int sourceColumn = isScaled ? (left + column * 2 * cropWidth / outWidth) / 2 : column;
      outBlue[row * chromaWidth + column] = limitedChroma(fromBlue[sourceColumn * image.chromaPixelStride]);
      outRed[row * chromaWidth + column] = limitedChroma(fromRed[sourceColumn * image.chromaPixelStride]);
    }
  }
  SnVideoFrame frame{};
  frame.format = 0;
  frame.width = static_cast<uint32_t>(outWidth);
  frame.height = static_cast<uint32_t>(outHeight);
  frame.planes[0] = outLuma;
  frame.planes[1] = outBlue;
  frame.planes[2] = outRed;
  frame.strides[0] = outWidth;
  frame.strides[1] = chromaWidth;
  frame.strides[2] = chromaWidth;
  return frame;
}
