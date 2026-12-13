cmake_minimum_required(VERSION 3.22)
project(nativium_wasm CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(hermes-engine REQUIRED CONFIG)

set(JSI_DIR ${SN_NATIVE_DIR}/jsi/${SN_HERMES_VERSION})
add_library(jsi SHARED ${JSI_DIR}/jsi/jsi.cpp)
target_include_directories(jsi PUBLIC ${JSI_DIR})
target_compile_options(jsi PRIVATE -O2 -fexceptions -frtti)

add_library(nativium_wasm_rust STATIC IMPORTED)
set_target_properties(nativium_wasm_rust PROPERTIES
  IMPORTED_LOCATION ${SN_NATIVE_DIR}/${ANDROID_ABI}/libnativium_wasm.a
  INTERFACE_INCLUDE_DIRECTORIES ${SN_WASM_DIR}/include)

add_library(nativium_wasm SHARED ${SN_WASM_DIR}/cpp/nativium_wasm_unit.cpp)
target_compile_options(nativium_wasm PRIVATE -O2 -fexceptions -frtti -fvisibility=hidden -ffunction-sections -fdata-sections)
target_link_options(nativium_wasm PRIVATE -Wl,--gc-sections -Wl,--exclude-libs,ALL)
target_link_libraries(nativium_wasm hermes-engine::hermesvm jsi nativium_wasm_rust android dl log)
