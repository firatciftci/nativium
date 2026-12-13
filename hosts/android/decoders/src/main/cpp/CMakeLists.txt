cmake_minimum_required(VERSION 3.22)
project(nativium_decoders C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(DECODERS ${SN_NATIVE_DIR}/decoders)
set(DECODERS_ABI ${DECODERS}/${ANDROID_ABI})
set(MEDIA3_JNI ${DECODERS}/media3)

add_library(cpufeatures STATIC ${ANDROID_NDK}/sources/android/cpufeatures/cpu-features.c)
target_include_directories(cpufeatures PUBLIC ${ANDROID_NDK}/sources/android/cpufeatures)

file(WRITE ${CMAKE_CURRENT_BINARY_DIR}/vpx.c "")
add_library(vpx SHARED ${CMAKE_CURRENT_BINARY_DIR}/vpx.c)
target_link_options(vpx PRIVATE -Wl,--whole-archive ${DECODERS_ABI}/lib/libvpx.a -Wl,--no-whole-archive)

add_library(vpxV2JNI SHARED ${MEDIA3_JNI}/decoder_vp9/src/main/jni/vpx_jni.cc)
target_include_directories(vpxV2JNI PRIVATE ${DECODERS_ABI}/include)
target_compile_options(vpxV2JNI PRIVATE -O2 -fvisibility=hidden)
target_link_libraries(vpxV2JNI vpx cpufeatures android log m)

set(BUILD_TESTING OFF CACHE BOOL "" FORCE)
set(BUILD_EXECUTABLE OFF CACHE BOOL "" FORCE)
set(ENABLE_INSTALL OFF CACHE BOOL "" FORCE)
add_subdirectory(${DECODERS}/cpu_features ${CMAKE_CURRENT_BINARY_DIR}/cpu_features EXCLUDE_FROM_ALL)

add_library(dav1dJNI SHARED ${MEDIA3_JNI}/decoder_av1/src/main/jni/dav1d_jni.cc ${MEDIA3_JNI}/decoder_av1/src/main/jni/cpu_info.cc)
target_include_directories(dav1dJNI PRIVATE ${DECODERS_ABI}/include)
target_compile_options(dav1dJNI PRIVATE -O2 -fvisibility=hidden -ffunction-sections -fdata-sections)
target_link_options(dav1dJNI PRIVATE -Wl,--gc-sections -Wl,--exclude-libs,ALL)
target_link_libraries(dav1dJNI cpu_features ${DECODERS_ABI}/lib/libdav1d.a android log)

add_library(nativium_video SHARED video.cpp)
target_compile_options(nativium_video PRIVATE -O2 -Werror -fvisibility=hidden)
target_link_libraries(nativium_video android)
