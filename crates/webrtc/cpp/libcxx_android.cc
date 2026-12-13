#include <functional>

_LIBCPP_BEGIN_NAMESPACE_STD

[[gnu::visibility("hidden")]] size_t __hash_memory(const void *ptr, size_t size) noexcept {
  return __murmur2_or_cityhash<size_t>()(ptr, size);
}

_LIBCPP_END_NAMESPACE_STD
