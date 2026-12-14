#include "nativium_v8.h"

#include <cstring>
#include <pthread.h>
#include <memory>
#include <v8.h>

namespace {

napi_value toNapi(v8::Local<v8::Value> value) {
  napi_value result;
  static_assert(sizeof(result) == sizeof(value));
  std::memcpy(static_cast<void *>(&result), &value, sizeof(value));
  return result;
}

v8::Local<v8::Value> fromNapi(napi_value value) {
  v8::Local<v8::Value> local;
  std::memcpy(static_cast<void *>(&local), &value, sizeof(value));
  return local;
}

v8::Local<v8::Value> detachKey(v8::Isolate *isolate) {
  return v8::Symbol::ForApi(isolate, v8::String::NewFromUtf8Literal(isolate, "nativium.detachKey"));
}

v8::Local<v8::Private> nonDetachable(v8::Isolate *isolate) {
  return v8::Private::ForApi(isolate, v8::String::NewFromUtf8Literal(isolate, "nativium.nonDetachable"));
}

bool isMarked(v8::Isolate *isolate, v8::Local<v8::ArrayBuffer> buffer) {
  return buffer->HasPrivate(isolate->GetCurrentContext(), nonDetachable(isolate)).FromMaybe(false);
}

struct Release {
  NativiumRelease release;
  void *context;
};

thread_local v8::Isolate *resizeIsolate = nullptr;
thread_local v8::Eternal<v8::Function> originalResize;
thread_local v8::Eternal<v8::Function> originalGrow;
thread_local v8::Eternal<v8::Function> sharedConstructor;

v8::MaybeLocal<v8::Function> functionOf(v8::Local<v8::Context> context, v8::Local<v8::Object> object,
                                        const char *name) {
  v8::Isolate *isolate = v8::Isolate::GetCurrent();
  v8::Local<v8::Value> value;
  v8::Local<v8::String> key;
  if (!v8::String::NewFromUtf8(isolate, name).ToLocal(&key) || !object->Get(context, key).ToLocal(&value) ||
      !value->IsFunction())
    return {};
  return value.As<v8::Function>();
}

v8::MaybeLocal<v8::Function> resizeOf(v8::Isolate *isolate, v8::Local<v8::Context> context,
                                      v8::Local<v8::ArrayBuffer> buffer) {
  if (resizeIsolate == isolate) return originalResize.Get(isolate);
  v8::Local<v8::Value> resize;
  if (!buffer->Get(context, v8::String::NewFromUtf8Literal(isolate, "resize")).ToLocal(&resize) ||
      !resize->IsFunction())
    return {};
  return resize.As<v8::Function>();
}

} // namespace

struct NativiumResizableBuffer {
  std::shared_ptr<v8::BackingStore> store;
  v8::Global<v8::Context> context;
  v8::Global<v8::ArrayBuffer> buffer;
  v8::Global<v8::Function> resize;
};

extern "C" napi_value nativium_v8_external_shared_array_buffer(uint8_t *data, size_t length, NativiumRelease release,
                                                               void *context) {
  v8::Isolate *isolate = v8::Isolate::GetCurrent();
  std::unique_ptr<v8::BackingStore> store = v8::SharedArrayBuffer::NewBackingStore(
      data, length,
      [](void *, size_t, void *owner) {
        std::unique_ptr<Release> handle(static_cast<Release *>(owner));
        handle->release(handle->context);
      },
      new Release{release, context});
  return toNapi(v8::SharedArrayBuffer::New(isolate, std::move(store)));
}

extern "C" napi_value nativium_v8_borrowed_array_buffer(uint8_t *data, size_t length) {
  v8::Isolate *isolate = v8::Isolate::GetCurrent();
  std::unique_ptr<v8::BackingStore> store =
      v8::ArrayBuffer::NewBackingStore(data, length, [](void *, size_t, void *) {}, nullptr);
  return toNapi(v8::ArrayBuffer::New(isolate, std::move(store)));
}

extern "C" bool nativium_v8_set_detachable(napi_value value, bool detachable) {
  v8::Local<v8::Value> local = fromNapi(value);
  if (!local->IsArrayBuffer()) return false;
  v8::Isolate *isolate = v8::Isolate::GetCurrent();
  v8::Local<v8::Context> context = isolate->GetCurrentContext();
  v8::Local<v8::ArrayBuffer> buffer = local.As<v8::ArrayBuffer>();
  if (detachable) {
    buffer->SetDetachKey(v8::Undefined(isolate));
    return buffer->DeletePrivate(context, nonDetachable(isolate)).FromMaybe(false);
  }
  buffer->SetDetachKey(detachKey(isolate));
  return buffer->SetPrivate(context, nonDetachable(isolate), v8::True(isolate)).FromMaybe(false);
}

extern "C" bool nativium_v8_is_detachable(napi_value value) {
  v8::Local<v8::Value> local = fromNapi(value);
  return !local->IsArrayBuffer() || !isMarked(v8::Isolate::GetCurrent(), local.As<v8::ArrayBuffer>());
}

extern "C" bool nativium_v8_detach(napi_value value) {
  v8::Local<v8::Value> local = fromNapi(value);
  if (!local->IsArrayBuffer()) return false;
  v8::Isolate *isolate = v8::Isolate::GetCurrent();
  v8::Local<v8::ArrayBuffer> buffer = local.As<v8::ArrayBuffer>();
  v8::Local<v8::Value> key = isMarked(isolate, buffer) ? detachKey(isolate) : v8::Undefined(isolate).As<v8::Value>();
  return buffer->Detach(key).FromMaybe(false);
}

extern "C" NativiumResizableBuffer *nativium_v8_resizable_buffer_new(size_t length, size_t max_length) {
  if (length > max_length || max_length > v8::ArrayBuffer::kMaxByteLength) return nullptr;
  v8::Isolate *isolate = v8::Isolate::GetCurrent();
  v8::HandleScope scope(isolate);
  v8::Local<v8::Context> context = isolate->GetCurrentContext();
  std::shared_ptr<v8::BackingStore> store = v8::ArrayBuffer::NewResizableBackingStore(length, max_length);
  v8::Local<v8::ArrayBuffer> buffer = v8::ArrayBuffer::New(isolate, store);
  v8::Local<v8::Function> resize;
  if (!resizeOf(isolate, context, buffer).ToLocal(&resize)) return nullptr;
  auto *result = new NativiumResizableBuffer;
  result->store = std::move(store);
  result->context.Reset(isolate, context);
  result->buffer.Reset(isolate, buffer);
  result->resize.Reset(isolate, resize);
  return result;
}

extern "C" void nativium_v8_capture_resize(void) {
  v8::Isolate *isolate = v8::Isolate::GetCurrent();
  if (resizeIsolate == isolate) return;
  v8::HandleScope scope(isolate);
  v8::Local<v8::Context> context = isolate->GetCurrentContext();
  v8::Local<v8::Function> resize;
  v8::Local<v8::Function> grow;
  v8::Local<v8::Function> constructor;
  v8::Local<v8::SharedArrayBuffer> shared = v8::SharedArrayBuffer::New(isolate, 0);
  if (!resizeOf(isolate, context, v8::ArrayBuffer::New(isolate, 0)).ToLocal(&resize) ||
      !functionOf(context, shared, "grow").ToLocal(&grow) ||
      !functionOf(context, shared, "constructor").ToLocal(&constructor))
    return;
  originalResize.Set(isolate, resize);
  originalGrow.Set(isolate, grow);
  sharedConstructor.Set(isolate, constructor);
  resizeIsolate = isolate;
}

static v8::Local<v8::ArrayBuffer> current(NativiumResizableBuffer *buffer, v8::Isolate *isolate) {
  v8::Local<v8::ArrayBuffer> value = buffer->buffer.Get(isolate);
  if (!value->WasDetached()) return value;
  value = v8::ArrayBuffer::New(isolate, buffer->store);
  buffer->buffer.Reset(isolate, value);
  return value;
}

extern "C" napi_value nativium_v8_resizable_buffer_value(NativiumResizableBuffer *buffer) {
  return toNapi(current(buffer, v8::Isolate::GetCurrent()));
}

extern "C" uint8_t *nativium_v8_resizable_buffer_data(const NativiumResizableBuffer *buffer) {
  return static_cast<uint8_t *>(buffer->store->Data());
}

extern "C" size_t nativium_v8_resizable_buffer_length(const NativiumResizableBuffer *buffer) {
  return buffer->store->ByteLength();
}

extern "C" bool nativium_v8_resizable_buffer_resize(NativiumResizableBuffer *buffer, size_t length) {
  v8::Isolate *isolate = v8::Isolate::GetCurrent();
  v8::HandleScope scope(isolate);
  v8::Local<v8::Context> context = buffer->context.Get(isolate);
  v8::Context::Scope contextScope(context);
  v8::TryCatch tryCatch(isolate);
  v8::Local<v8::Value> argument = v8::Number::New(isolate, static_cast<double>(length));
  return !buffer->resize.Get(isolate)
              ->Call(context, current(buffer, isolate), 1, &argument)
              .IsEmpty();
}

extern "C" void nativium_v8_resizable_buffer_free(NativiumResizableBuffer *buffer) {
  delete buffer;
}

struct NativiumGrowableShared {
  std::shared_ptr<v8::BackingStore> store;
};

extern "C" NativiumGrowableShared *nativium_v8_growable_shared_new(size_t length, size_t max_length) {
  v8::Isolate *isolate = v8::Isolate::GetCurrent();
  if (resizeIsolate != isolate || length > max_length) return nullptr;
  v8::HandleScope scope(isolate);
  v8::Local<v8::Context> context = isolate->GetCurrentContext();
  v8::Local<v8::Object> options = v8::Object::New(isolate);
  v8::Local<v8::Value> arguments[] = {v8::Number::New(isolate, static_cast<double>(length)), options};
  v8::Local<v8::Object> created;
  if (options
          ->Set(context, v8::String::NewFromUtf8Literal(isolate, "maxByteLength"),
                v8::Number::New(isolate, static_cast<double>(max_length)))
          .IsNothing() ||
      !sharedConstructor.Get(isolate)->NewInstance(context, 2, arguments).ToLocal(&created) ||
      !created->IsSharedArrayBuffer())
    return nullptr;
  return new NativiumGrowableShared{created.As<v8::SharedArrayBuffer>()->GetBackingStore()};
}

extern "C" napi_value nativium_v8_growable_shared_value(const NativiumGrowableShared *buffer) {
  return toNapi(v8::SharedArrayBuffer::New(v8::Isolate::GetCurrent(), buffer->store));
}

extern "C" uint8_t *nativium_v8_growable_shared_data(const NativiumGrowableShared *buffer) {
  return static_cast<uint8_t *>(buffer->store->Data());
}

extern "C" bool nativium_v8_growable_shared_grow(const NativiumGrowableShared *buffer, size_t length) {
  v8::Isolate *isolate = v8::Isolate::GetCurrent();
  if (isolate == nullptr || resizeIsolate != isolate) return false;
  v8::HandleScope scope(isolate);
  v8::Local<v8::Context> context = isolate->GetCurrentContext();
  v8::TryCatch tryCatch(isolate);
  v8::Local<v8::Value> argument = v8::Number::New(isolate, static_cast<double>(length));
  return !originalGrow.Get(isolate)
              ->Call(context, v8::SharedArrayBuffer::New(isolate, buffer->store), 1, &argument)
              .IsEmpty();
}

extern "C" void nativium_v8_growable_shared_free(NativiumGrowableShared *buffer) {
  delete buffer;
}

namespace {

bool onThreadStack() {
  char probe = 0;
  auto here = reinterpret_cast<uintptr_t>(&probe);
#if defined(__APPLE__)
  pthread_t self = pthread_self();
  auto top = reinterpret_cast<uintptr_t>(pthread_get_stackaddr_np(self));
  return here <= top && here > top - pthread_get_stacksize_np(self);
#else
  pthread_attr_t attributes;
  if (pthread_getattr_np(pthread_self(), &attributes) != 0) return false;
  void *low = nullptr;
  size_t size = 0;
  pthread_attr_getstack(&attributes, &low, &size);
  pthread_attr_destroy(&attributes);
  auto bottom = reinterpret_cast<uintptr_t>(low);
  return here >= bottom && here < bottom + size;
#endif
}

v8::MaybeLocal<v8::Value> callAtomics(v8::Isolate *isolate, const char *name, uint8_t *address, bool is64,
                                      v8::Local<v8::Value> third, v8::Local<v8::Value> fourth) {
  v8::Local<v8::Context> context = isolate->GetCurrentContext();
  v8::Local<v8::Value> atomics;
  v8::Local<v8::Function> method;
  if (!context->Global()->Get(context, v8::String::NewFromUtf8Literal(isolate, "Atomics")).ToLocal(&atomics) ||
      !atomics->IsObject() || !functionOf(context, atomics.As<v8::Object>(), name).ToLocal(&method))
    return {};
  size_t width = is64 ? 8 : 4;
  std::unique_ptr<v8::BackingStore> store =
      v8::SharedArrayBuffer::NewBackingStore(address, width, v8::BackingStore::EmptyDeleter, nullptr);
  v8::Local<v8::SharedArrayBuffer> buffer = v8::SharedArrayBuffer::New(isolate, std::move(store));
  v8::Local<v8::Value> view = is64 ? v8::BigInt64Array::New(buffer, 0, 1).As<v8::Value>()
                                   : v8::Int32Array::New(buffer, 0, 1).As<v8::Value>();
  v8::Local<v8::Value> arguments[] = {view, v8::Integer::New(isolate, 0), third, fourth};
  return method->Call(context, atomics, fourth.IsEmpty() ? 3 : 4, arguments);
}

} // namespace

extern "C" int32_t nativium_v8_wait(uint8_t *address, uint64_t expected, bool is64, double timeout) {
  v8::Isolate *isolate = v8::Isolate::TryGetCurrent();
  if (isolate == nullptr || !onThreadStack()) return -1;
  v8::HandleScope scope(isolate);
  v8::TryCatch tryCatch(isolate);
  v8::Local<v8::Value> value =
      is64 ? v8::BigInt::New(isolate, static_cast<int64_t>(expected)).As<v8::Value>()
           : v8::Integer::New(isolate, static_cast<int32_t>(static_cast<uint32_t>(expected))).As<v8::Value>();
  v8::Local<v8::Value> result;
  if (!callAtomics(isolate, "wait", address, is64, value, v8::Number::New(isolate, timeout)).ToLocal(&result))
    return -1;
  v8::String::Utf8Value text(isolate, result);
  if (*text == nullptr) return -1;
  if (std::strcmp(*text, "ok") == 0) return 0;
  if (std::strcmp(*text, "not-equal") == 0) return 1;
  if (std::strcmp(*text, "timed-out") == 0) return 2;
  return -1;
}

extern "C" int64_t nativium_v8_notify(uint8_t *address, uint32_t count) {
  v8::Isolate *isolate = v8::Isolate::TryGetCurrent();
  if (isolate == nullptr || !onThreadStack()) return -1;
  v8::HandleScope scope(isolate);
  v8::TryCatch tryCatch(isolate);
  v8::Local<v8::Value> result;
  if (!callAtomics(isolate, "notify", address, false, v8::Number::New(isolate, count), {}).ToLocal(&result) ||
      !result->IsNumber())
    return -1;
  return static_cast<int64_t>(result.As<v8::Number>()->Value());
}
