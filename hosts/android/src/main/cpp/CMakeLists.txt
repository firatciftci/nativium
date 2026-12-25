cmake_minimum_required(VERSION 3.22)
project(nativium CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(hermes-engine REQUIRED CONFIG)

set(JSI_DIR ${SN_NATIVE_DIR}/jsi/${SN_HERMES_VERSION})
add_library(jsi SHARED ${JSI_DIR}/jsi/jsi.cpp)
target_include_directories(jsi PUBLIC ${JSI_DIR})
target_compile_options(jsi PRIVATE -O2 -fexceptions -frtti)

add_library(nativium_core STATIC IMPORTED)
set_target_properties(nativium_core PROPERTIES
  IMPORTED_LOCATION ${SN_NATIVE_DIR}/${ANDROID_ABI}/libnativium_core.a
  INTERFACE_INCLUDE_DIRECTORIES ${SN_CORE_INCLUDE})

add_library(nativium SHARED host.cpp canvas.cpp tracks.cpp)
target_compile_options(nativium PRIVATE -O2 -Werror -fexceptions -frtti -fvisibility=hidden -ffunction-sections -fdata-sections)
target_link_options(nativium PRIVATE -Wl,--gc-sections -Wl,--exclude-libs,ALL)
target_compile_definitions(nativium PRIVATE $<$<CONFIG:Debug>:NATIVIUM_CDP> $<$<BOOL:${SN_JS_THREAD}>:NATIVIUM_JS_THREAD>)
target_link_libraries(nativium hermes-engine::hermesvm jsi nativium_core android nativewindow log)
