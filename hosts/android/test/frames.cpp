#include "../src/main/cpp/frames.hpp"

#include <cstdio>
#include <cstdlib>
#include <vector>

int main(int count, char** arguments) {
  if (count != 3) return 2;
  int width = std::atoi(arguments[1]);
  int height = std::atoi(arguments[2]);
  int stride = width / 2;
  size_t size = static_cast<size_t>(width) * height;
  std::vector<uint8_t> image(size + size / 2);
  if (std::fread(image.data(), 1, image.size(), stdin) != image.size()) return 3;
  const uint8_t* blue = image.data() + size;
  std::vector<uint8_t> planes;
  SnVideoFrame frame =
      cameraFrame({image.data(), blue, blue + size / 4, width, stride, 1, width, height}, 0, 0, planes);
  std::vector<uint8_t> pixels(size * 4);
  convert(frame, pixels.data());
  std::fwrite(planes.data(), 1, planes.size(), stdout);
  std::fwrite(pixels.data(), 1, pixels.size(), stdout);
  return 0;
}
