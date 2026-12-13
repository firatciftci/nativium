cmake_minimum_required(VERSION 3.22)
project(nativium_webrtc CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(JSI_DIR ${SN_NATIVE_DIR}/jsi/${SN_HERMES_VERSION})
add_library(jsi SHARED ${JSI_DIR}/jsi/jsi.cpp)
target_include_directories(jsi PUBLIC ${JSI_DIR})
target_compile_options(jsi PRIVATE -O2 -fexceptions -frtti)

if(ANDROID_ABI STREQUAL "arm64-v8a")
  set(SN_WEBRTC_SLICE android-arm64)
  set(SN_WEBRTC_ARCH WEBRTC_ARCH_ARM64 WEBRTC_HAS_NEON)
else()
  set(SN_WEBRTC_SLICE android-x64)
  set(SN_WEBRTC_ARCH WEBRTC_ARCH_X86_64)
endif()
set(SN_WEBRTC_CACHE ${SN_WEBRTC_DIR}/${SN_WEBRTC_SLICE})
if(NOT EXISTS ${SN_WEBRTC_CACHE}/libwebrtc.a)
  message(WARNING "libwebrtc isn't built for ${ANDROID_ABI}, so RTCPeerConnection is unavailable there; run pnpm webrtc:build")
  return()
endif()

add_library(nativium_webrtc SHARED
  ${SN_REPO_DIR}/crates/webrtc/cpp/engine.cc
  ${SN_REPO_DIR}/crates/webrtc/cpp/platform_generic.cc
  ${SN_REPO_DIR}/crates/webrtc/cpp/libcxx_android.cc
  ${SN_REPO_DIR}/crates/webrtc/cpp/unit.cc)
target_include_directories(nativium_webrtc PRIVATE
  ${SN_REPO_DIR}/crates/webrtc/include
  ${SN_REPO_DIR}/crates/core/include
  ${SN_WEBRTC_CACHE}/include
  ${SN_WEBRTC_CACHE}/include/third_party/abseil-cpp
  ${SN_WEBRTC_CACHE}/include/third_party/libyuv/include)
target_compile_definitions(nativium_webrtc PRIVATE
  NDEBUG WEBRTC_ENABLE_PROTOBUF=0 WEBRTC_STRICT_FIELD_TRIALS=0 RTC_ENABLE_VP9 WEBRTC_HAVE_SCTP
  WEBRTC_POSIX WEBRTC_LINUX WEBRTC_ANDROID WEBRTC_NON_STATIC_TRACE_EVENT_HANDLERS=0 ABSL_ALLOCATOR_NOTHROW=1
  ${SN_WEBRTC_ARCH})
target_compile_options(nativium_webrtc PRIVATE -O2 -fexceptions -fno-rtti -fvisibility=hidden -ffunction-sections -fdata-sections)
target_link_options(nativium_webrtc PRIVATE -Wl,--gc-sections -Wl,--exclude-libs,ALL)
target_link_libraries(nativium_webrtc jsi
  ${SN_WEBRTC_CACHE}/libwebrtc.a ${SN_WEBRTC_CACHE}/libwebrtc_extras.a
  android dl log OpenSLES)
