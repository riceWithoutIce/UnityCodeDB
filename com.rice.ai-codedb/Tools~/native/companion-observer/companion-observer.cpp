#include "observer-win32.h"
#include <node_api.h>
#include <cmath>
#include <new>

#if !defined(_WIN64) || NAPI_VERSION != 6
#error This observer artifact requires Windows x64 and NAPI_VERSION=6.
#endif

namespace {
namespace core = codedb_observer;
namespace win = codedb_observer_win32;
struct NativeState {
  explicit NativeState(napi_env owner) : env(owner), resources(nullptr, win::release) {}
  napi_env env;
  std::size_t references = 1;
  core::Session resources;
  // The address, never its contents or an OS handle, is the opaque token.
  unsigned char tokens[3]{};
};
void retain(NativeState* state) { ++state->references; }
void release(NativeState* state) { if (!--state->references) delete state; }
void finalize_owner(napi_env, void* data, void*) { release(static_cast<NativeState*>(data)); }
void finalize_token(napi_env, void*, void* hint) { release(static_cast<NativeState*>(hint)); }
bool checked(napi_env env, napi_status status) {
  if (status == napi_ok) return true;
  if (status != napi_pending_exception)
    (void)napi_throw_error(env, "ERR_CODEDB_OBSERVER_NAPI", "Observer Node-API operation failed");
  return false;
}
napi_value fail(napi_env env, const char* code, const char* message) {
  (void)napi_throw_error(env, code, message);
  return nullptr;
}
bool set(napi_env env, napi_value object, const char* key, napi_value value) {
  // Own data properties avoid invoking an inherited setter while a token/result
  // is only partially wrapped (and therefore avoid reentrant disposal there).
  napi_property_descriptor property{};
  property.utf8name = key;
  property.value = value;
  property.attributes = static_cast<napi_property_attributes>(
      napi_writable | napi_enumerable | napi_configurable);
  return checked(env, napi_define_properties(env, object, 1, &property));
}
bool js_bool(napi_env env, bool value, napi_value* output) {
  return checked(env, napi_get_boolean(env, value, output));
}
bool js_u32(napi_env env, std::uint32_t value, napi_value* output) {
  return checked(env, napi_create_uint32(env, value, output));
}
bool js_u64(napi_env env, std::uint64_t value, napi_value* output) {
  return checked(env, napi_create_bigint_uint64(env, value, output));
}
bool js_wide(napi_env env, const wchar_t* value, napi_value* output) {
  static_assert(sizeof(wchar_t) == sizeof(char16_t), "Windows UTF-16 required");
  return checked(env, napi_create_string_utf16(env, reinterpret_cast<const char16_t*>(value),
      std::wcslen(value), output));
}
bool js_text(napi_env env, const char* value, napi_value* output) {
  return checked(env, napi_create_string_utf8(env, value, NAPI_AUTO_LENGTH, output));
}
napi_value os_fail(napi_env env, DWORD error, NTSTATUS crypto_status = 0) {
  napi_value code, message, exception, number;
  if (!js_text(env, "ERR_CODEDB_OBSERVER_OS", &code) ||
      !js_text(env, "Observer native operation failed; no identity or exit proof granted", &message) ||
      !checked(env, napi_create_error(env, code, message, &exception)) ||
      !js_u32(env, error, &number) || !set(env, exception, "win32Code", number)) return nullptr;
  if (crypto_status < 0 && (!js_u32(env, static_cast<std::uint32_t>(crypto_status), &number) ||
      !set(env, exception, "ntStatus", number))) return nullptr;
  (void)napi_throw(env, exception);
  return nullptr;
}
bool arguments(napi_env env, napi_callback_info info, std::size_t expected,
    napi_value* argument, NativeState** state) {
  // Capacity 2 detects extra arguments for every zero/one-argument method.
  std::size_t count = 2;
  napi_value values[2]{};
  void* data = nullptr;
  if (!checked(env, napi_get_cb_info(env, info, &count, values, nullptr, &data))) return false;
  if (count != expected) {
    fail(env, "ERR_CODEDB_OBSERVER_ARGUMENTS", "Observer method argument count mismatch");
    return false;
  }
  *state = static_cast<NativeState*>(data);
  if (!*state || (*state)->env != env) {
    fail(env, "ERR_CODEDB_OBSERVER_SESSION", "Foreign observer environment");
    return false;
  }
  if (expected) *argument = values[0];
  return true;
}
bool reserve(napi_env env, NativeState* state, core::Kind kind, std::size_t* index) {
  const auto status = state->resources.reserve(kind, index);
  if (status == core::Status::ok) return true;
  fail(env, status == core::Status::disposed ? "ERR_CODEDB_OBSERVER_DISPOSED" :
      "ERR_CODEDB_OBSERVER_CAPACITY", "Observer lifetime acquisition budget unavailable");
  return false;
}
bool token_index(napi_env env, NativeState* state, napi_value token,
    core::Kind kind, std::size_t* index) {
  napi_valuetype type;
  if (!checked(env, napi_typeof(env, token, &type))) return false;
  void* pointer = nullptr;
  if (type != napi_external) {
    fail(env, "ERR_CODEDB_OBSERVER_TOKEN", "Expected opaque observer token");
    return false;
  }
  if (!checked(env, napi_get_value_external(env, token, &pointer))) return false;
  // Compare addresses before dereferencing anything provided by another addon.
  for (std::size_t i = 0; i < 3; ++i) {
    if (pointer == &state->tokens[i] && state->resources.live(i, kind)) {
      *index = i;
      return true;
    }
  }
  fail(env, "ERR_CODEDB_OBSERVER_TOKEN", "Foreign, wrong-kind, closed, or disposed token");
  return false;
}
bool make_token(napi_env env, NativeState* state, std::size_t index, napi_value* output) {
  retain(state);
  if (!checked(env, napi_create_external(env, &state->tokens[index], finalize_token, state, output))) {
    release(state);
    return false;
  }
  return true;
}
bool file_identity(napi_env env, const win::FileIdentity& identity, napi_value* output) {
  napi_value value;
  return checked(env, napi_create_object(env, output)) &&
      js_wide(env, identity.path, &value) && set(env, *output, "path", value) &&
      js_text(env, identity.volume, &value) && set(env, *output, "volumeId", value) &&
      js_text(env, identity.id, &value) && set(env, *output, "fileId", value) &&
      js_u64(env, identity.size, &value) && set(env, *output, "size", value) &&
      js_text(env, identity.sha256, &value) && set(env, *output, "sha256", value);
}
bool process_identity(napi_env env, const win::ProcessIdentity& identity, napi_value* output) {
  napi_value value;
  return checked(env, napi_create_object(env, output)) &&
      js_u32(env, identity.pid, &value) && set(env, *output, "pid", value) &&
      js_u64(env, identity.creation, &value) && set(env, *output, "creation", value) &&
      js_wide(env, identity.image_path, &value) && set(env, *output, "imagePath", value) &&
      js_bool(env, identity.signaled, &value) && set(env, *output, "signaled", value);
}
// Attach before wrapping JS values. Any partial OS acquisition or JS allocation
// failure is then owned by the session, including a failed close receipt.
void acquisition_failure(NativeState* state, std::size_t index, core::Resource raw) {
  if (raw) {
    (void)state->resources.acquired(index, raw);
    (void)state->resources.close(index);
  } else (void)state->resources.failed(index);
}
napi_value open_file(napi_env env, napi_callback_info info) {
  NativeState* state;
  napi_value path_value;
  if (!arguments(env, info, 1, &path_value, &state)) return nullptr;
  napi_valuetype type;
  if (!checked(env, napi_typeof(env, path_value, &type))) return nullptr;
  if (type != napi_string) return fail(env, "ERR_CODEDB_OBSERVER_ARGUMENTS", "Path must be a string");
  std::size_t length = 0;
  if (!checked(env, napi_get_value_string_utf16(env, path_value, nullptr, 0, &length))) return nullptr;
  std::size_t index;
  if (!reserve(env, state, core::Kind::file, &index)) return nullptr;
  if (length > win::max_path_units) {
    (void)state->resources.failed(index);
    return os_fail(env, ERROR_BAD_PATHNAME);
  }
  wchar_t path[win::max_path_units + 1]{};
  std::size_t copied = 0;
  if (!checked(env, napi_get_value_string_utf16(env, path_value,
      reinterpret_cast<char16_t*>(path), win::max_path_units + 1, &copied))) {
    (void)state->resources.failed(index);
    return nullptr;
  }
  if (copied != length || std::wcslen(path) != length) {
    (void)state->resources.failed(index);
    return os_fail(env, ERROR_BAD_PATHNAME);
  }
  core::Resource raw = 0;
  win::FileIdentity identity;
  NTSTATUS crypto_status = 0;
  const DWORD error = win::open_file(path, length, &raw, &identity, &crypto_status);
  if (error) {
    acquisition_failure(state, index, raw);
    return os_fail(env, error, crypto_status);
  }
  (void)state->resources.acquired(index, raw);
  napi_value result, token, value;
  if (!checked(env, napi_create_object(env, &result)) ||
      !make_token(env, state, index, &token) || !set(env, result, "token", token) ||
      !file_identity(env, identity, &value) || !set(env, result, "identity", value)) {
    (void)state->resources.close(index);
    return nullptr;
  }
  return result;
}
napi_value open_process(napi_env env, napi_callback_info info) {
  NativeState* state;
  napi_value pid_value;
  if (!arguments(env, info, 1, &pid_value, &state)) return nullptr;
  napi_valuetype type;
  double pid;
  if (!checked(env, napi_typeof(env, pid_value, &type))) return nullptr;
  if (type != napi_number) return fail(env, "ERR_CODEDB_OBSERVER_ARGUMENTS", "PID must be uint32");
  if (!checked(env, napi_get_value_double(env, pid_value, &pid))) return nullptr;
  if (!std::isfinite(pid) || pid < 1 || pid > 4294967295.0 || std::floor(pid) != pid)
    return fail(env, "ERR_CODEDB_OBSERVER_ARGUMENTS", "PID must be nonzero uint32");
  std::size_t index;
  if (!reserve(env, state, core::Kind::process, &index)) return nullptr;
  core::Resource raw = 0;
  win::ProcessIdentity identity;
  const DWORD error = win::open_process(static_cast<DWORD>(pid), &raw, &identity);
  if (error) {
    acquisition_failure(state, index, raw);
    return os_fail(env, error);
  }
  (void)state->resources.acquired(index, raw);
  napi_value result, token, value;
  if (!checked(env, napi_create_object(env, &result)) ||
      !make_token(env, state, index, &token) || !set(env, result, "token", token) ||
      !process_identity(env, identity, &value) || !set(env, result, "identity", value)) {
    (void)state->resources.close(index);
    return nullptr;
  }
  return result;
}
napi_value inspect_process(napi_env env, napi_callback_info info) {
  NativeState* state;
  napi_value token;
  std::size_t index;
  if (!arguments(env, info, 1, &token, &state) ||
      !token_index(env, state, token, core::Kind::process, &index)) return nullptr;
  auto* raw = reinterpret_cast<win::ProcessResource*>(state->resources.slot(index)->resource);
  win::ProcessIdentity identity;
  const DWORD error = win::inspect(raw, &identity);
  if (error) return os_fail(env, error);
  napi_value result;
  return process_identity(env, identity, &result) ? result : nullptr;
}
napi_value poll_exit(napi_env env, napi_callback_info info) {
  NativeState* state;
  napi_value token;
  std::size_t index;
  if (!arguments(env, info, 1, &token, &state) ||
      !token_index(env, state, token, core::Kind::process, &index)) return nullptr;
  auto* raw = reinterpret_cast<win::ProcessResource*>(state->resources.slot(index)->resource);
  win::ExitFact fact;
  const DWORD error = win::poll(raw, &fact);
  if (error) return os_fail(env, error);
  napi_value result, value;
  if (!checked(env, napi_create_object(env, &result)) ||
      !js_bool(env, fact.signaled, &value) || !set(env, result, "signaled", value)) return nullptr;
  if (fact.signaled) {
    if (!js_u32(env, fact.exit_code, &value)) return nullptr;
  } else if (!checked(env, napi_get_null(env, &value))) return nullptr;
  return set(env, result, "exitCode", value) ? result : nullptr;
}
napi_value close(napi_env env, napi_callback_info info, core::Kind kind) {
  NativeState* state;
  napi_value token;
  std::size_t index;
  if (!arguments(env, info, 1, &token, &state) || !token_index(env, state, token, kind, &index))
    return nullptr;
  const auto receipt = state->resources.close(index);
  napi_value result, value;
  if (!checked(env, napi_create_object(env, &result)) ||
      !js_bool(env, receipt.closed, &value) || !set(env, result, "closed", value)) return nullptr;
  if (receipt.error) {
    if (!js_u32(env, receipt.error, &value)) return nullptr;
  } else if (!checked(env, napi_get_null(env, &value))) return nullptr;
  return set(env, result, "error", value) ? result : nullptr;
}
napi_value close_file(napi_env env, napi_callback_info info) { return close(env, info, core::Kind::file); }
napi_value close_process(napi_env env, napi_callback_info info) { return close(env, info, core::Kind::process); }
napi_value dispose(napi_env env, napi_callback_info info) {
  NativeState* state;
  if (!arguments(env, info, 0, nullptr, &state)) return nullptr;
  const auto receipt = state->resources.dispose();
  napi_value result, value, errors;
  if (!checked(env, napi_create_object(env, &result)) ||
      !js_bool(env, receipt.closed, &value) || !set(env, result, "closed", value) ||
      !checked(env, napi_create_array(env, &errors))) return nullptr;
  std::uint32_t count = 0;
  for (std::size_t i = 0; i < 3; ++i) {
    if (!receipt.errors[i]) continue;
    napi_value entry;
    if (!checked(env, napi_create_object(env, &entry)) ||
        !js_text(env, i == 0 ? "file" : "process", &value) || !set(env, entry, "kind", value) ||
        !js_u32(env, static_cast<std::uint32_t>(i), &value) || !set(env, entry, "index", value) ||
        !js_u32(env, receipt.errors[i], &value) || !set(env, entry, "error", value)) return nullptr;
    const char key[] = {static_cast<char>('0' + count++), 0};
    if (!set(env, errors, key, entry)) return nullptr;
  }
  return set(env, result, "errors", errors) ? result : nullptr;
}
bool method(napi_env env, napi_value object, const char* name, napi_callback callback,
    NativeState* state) {
  napi_value function;
  if (!checked(env, napi_create_function(env, name, NAPI_AUTO_LENGTH, callback, state, &function)))
    return false;
  retain(state);
  if (!checked(env, napi_add_finalizer(env, function, state, finalize_owner, nullptr, nullptr))) {
    release(state);
    return false;
  }
  return set(env, object, name, function);
}
napi_value create_observer(napi_env env, napi_callback_info info) {
  std::size_t count = 1;
  napi_value argument;
  if (!checked(env, napi_get_cb_info(env, info, &count, &argument, nullptr, nullptr))) return nullptr;
  if (count) return fail(env, "ERR_CODEDB_OBSERVER_ARGUMENTS", "createObserver takes no arguments");
  auto* state = new (std::nothrow) NativeState(env);
  if (!state) return fail(env, "ERR_CODEDB_OBSERVER_ALLOC", "Observer allocation failed");
  napi_value object;
  if (!checked(env, napi_create_object(env, &object))) { release(state); return nullptr; }
  if (!checked(env, napi_add_finalizer(env, object, state, finalize_owner, nullptr, nullptr))) {
    release(state);
    return nullptr;
  }
  if (!method(env, object, "openFileIdentity", open_file, state) ||
      !method(env, object, "openProcess", open_process, state) ||
      !method(env, object, "inspectProcess", inspect_process, state) ||
      !method(env, object, "pollExit", poll_exit, state) ||
      !method(env, object, "closeFile", close_file, state) ||
      !method(env, object, "closeProcess", close_process, state) ||
      !method(env, object, "dispose", dispose, state)) return nullptr;
  return object;
}
napi_value initialize(napi_env env, napi_value exports) {
  napi_value function;
  if (!checked(env, napi_create_function(env, "createObserver", NAPI_AUTO_LENGTH,
      create_observer, nullptr, &function)) || !set(env, exports, "createObserver", function)) return nullptr;
  return exports;
}
}  // namespace
NAPI_MODULE(codedb_companion_observer, initialize)
