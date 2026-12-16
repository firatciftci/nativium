#include <atomic>
#include <cstdint>

namespace llvh {
namespace sys {

void MemoryFence() {
  std::atomic_thread_fence(std::memory_order_seq_cst);
}

uint32_t CompareAndSwap(volatile uint32_t *ptr, uint32_t new_value,
                        uint32_t old_value) {
  return __sync_val_compare_and_swap(ptr, old_value, new_value);
}

} // namespace sys
} // namespace llvh
