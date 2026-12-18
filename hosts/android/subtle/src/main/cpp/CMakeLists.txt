cmake_minimum_required(VERSION 3.22)
project(nativium_subtle C)

add_library(nativium_subtle SHARED subtle.c)
target_link_options(nativium_subtle PRIVATE
  -Wl,--gc-sections
  -Wl,--version-script=${CMAKE_CURRENT_SOURCE_DIR}/exports.map
  -Wl,--whole-archive ${SN_NATIVE_DIR}/${ANDROID_ABI}/libnativium_crypto.a -Wl,--no-whole-archive)
target_link_libraries(nativium_subtle dl log m)
