cmake_minimum_required(VERSION 3.22)
project(sveltenative_gpu CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(JSI_DIR ${SN_NATIVE_DIR}/jsi/${SN_HERMES_VERSION})
add_library(jsi SHARED ${JSI_DIR}/jsi/jsi.cpp)
target_include_directories(jsi PUBLIC ${JSI_DIR})
target_compile_options(jsi PRIVATE -O2 -fexceptions -frtti)

add_library(sveltenative_gpu_rust STATIC IMPORTED)
set_target_properties(sveltenative_gpu_rust PROPERTIES
  IMPORTED_LOCATION ${SN_NATIVE_DIR}/${ANDROID_ABI}/libsveltenative_gpu.a
  INTERFACE_INCLUDE_DIRECTORIES ${SN_GPU_DIR}/include)

add_library(dawn STATIC IMPORTED)
set_target_properties(dawn PROPERTIES IMPORTED_LOCATION ${SN_DAWN_DIR}/android-${ANDROID_ABI}/libwebgpu_dawn.a)

add_library(sveltenative_gpu SHARED ${SN_GPU_DIR}/cpp/sveltenative_gpu_unit.cpp)
target_compile_options(sveltenative_gpu PRIVATE -O2 -fexceptions -frtti -fvisibility=hidden -ffunction-sections -fdata-sections)
target_link_options(sveltenative_gpu PRIVATE -Wl,--gc-sections -Wl,--exclude-libs,ALL)
target_link_libraries(sveltenative_gpu jsi sveltenative_gpu_rust dawn android dl log)
