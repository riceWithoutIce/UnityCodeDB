#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <node_api.h>
#include <new>
#include "qpc-clock.h"

#if !defined(_WIN64) || NAPI_VERSION != 6
#error This clock artifact requires Windows x64 and NAPI_VERSION=6.
#endif

namespace {
using codedb_qpc::Clock;
using codedb_qpc::Status;

bool frequency(std::int64_t* value) {
  LARGE_INTEGER raw{};
  if (!QueryPerformanceFrequency(&raw)) return false;
  *value = raw.QuadPart;
  return true;
}
bool counter(std::int64_t* value) {
  LARGE_INTEGER raw{};
  if (!QueryPerformanceCounter(&raw)) return false;
  *value = raw.QuadPart;
  return true;
}

bool checked(napi_env env, napi_status status) {
  if (status == napi_ok) return true;
  // Preserve an existing JS exception; never replace it with a fake reading.
  if (status != napi_pending_exception) {
    (void)napi_throw_error(env, "ERR_CODEDB_QPC_NAPI", "Clock Node-API operation failed");
  }
  return false;
}
void finalize(napi_env, void* data, void*) { delete static_cast<Clock*>(data); }

napi_value read(napi_env env, napi_callback_info info) {
  std::size_t argc = 1;
  napi_value argument;
  void* data = nullptr;
  if (!checked(env, napi_get_cb_info(env, info, &argc, &argument, nullptr, &data))) return nullptr;
  if (argc != 0) {
    (void)napi_throw_type_error(env, "ERR_CODEDB_QPC_ARGUMENTS", "Clock read() requires no arguments");
    return nullptr;
  }
  auto* clock = static_cast<Clock*>(data);
  std::int64_t ticks = 0;
  const auto status = clock->read(&ticks);
  if (status != Status::ok) {
    const char* code = status == Status::counter_regressed
        ? "ERR_CODEDB_QPC_REGRESSED" : "ERR_CODEDB_QPC_UNAVAILABLE";
    (void)napi_throw_error(env, code, "Clock reader is unavailable");
    return nullptr;
  }
  napi_value result, js_ticks, js_frequency;
  if (!checked(env, napi_create_object(env, &result)) ||
      !checked(env, napi_create_bigint_int64(env, ticks, &js_ticks)) ||
      !checked(env, napi_create_bigint_int64(env, clock->frequency(), &js_frequency)) ||
      !checked(env, napi_set_named_property(env, result, "ticks", js_ticks)) ||
      !checked(env, napi_set_named_property(env, result, "frequency", js_frequency))) return nullptr;
  return result;
}

napi_value initialize(napi_env env, napi_value exports) {
  auto* clock = new (std::nothrow) Clock();
  if (!clock) {
    (void)napi_throw_error(env, "ERR_CODEDB_QPC_ALLOC", "Clock allocation failed");
    return nullptr;
  }
  if (clock->initialize(frequency, counter) != Status::ok) {
    delete clock;
    (void)napi_throw_error(env, "ERR_CODEDB_QPC_FREQUENCY", "QPC frequency unavailable or invalid");
    return nullptr;
  }
  napi_value function;
  if (!checked(env, napi_create_function(env, "read", NAPI_AUTO_LENGTH, read, clock, &function))) {
    delete clock;
    return nullptr;
  }
  // The function, including a caller-retained copy, owns its native state.
  // A failed finalizer registration leaves ownership here, not with JS.
  if (!checked(env, napi_add_finalizer(env, function, clock, finalize, nullptr, nullptr))) {
    delete clock;
    return nullptr;
  }
  if (!checked(env, napi_set_named_property(env, exports, "read", function))) return nullptr;
  return exports;
}
}  // namespace

NAPI_MODULE(codedb_qpc, initialize)
