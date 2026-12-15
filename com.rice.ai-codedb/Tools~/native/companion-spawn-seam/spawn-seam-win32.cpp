#include "spawn-seam-win32.h"
#include <vector>

namespace codedb_spawn_seam_win32 {
namespace {
HANDLE held(const core::Session& s, core::Kind k) { return reinterpret_cast<HANDLE>(s.live(k)); }
core::Resource raw(HANDLE h) { return reinterpret_cast<core::Resource>(h); }
}
std::uint32_t release(void* api, core::Resource handle) {
  return static_cast<Api*>(api)->close(reinterpret_cast<HANDLE>(handle)) ? 0 : GetLastError();
}
core::Error create(const core::Request& request, const Api& api, core::Session& owner, Identity& identity) {
  identity = {};
  core::Prepared prepared;
  const auto valid = core::prepare(request, prepared);
  if (valid.stage) return valid; // invalid input performs no OS work
  if (!owner.begin()) return {"create-capacity", ERROR_INVALID_STATE};
  // Allocate before acquiring any handle. Setup failures consume the attempt.
  SIZE_T attribute_bytes = 0;
  SetLastError(ERROR_SUCCESS);
  if (api.init(nullptr, 1, 0, &attribute_bytes) || GetLastError() != ERROR_INSUFFICIENT_BUFFER ||
      attribute_bytes == 0 || attribute_bytes > 65536) return {"attribute-size", ERROR_INVALID_DATA};
  std::vector<ULONG_PTR> storage((attribute_bytes + sizeof(ULONG_PTR) - 1) / sizeof(ULONG_PTR));
  auto* attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage.data());
  bool initialized = false;
  auto setup_failure = [&](core::Error error) {
    if (initialized) api.destroy(attributes);
    (void)owner.dispose(); // independent sticky cleanup errors remain in receipt
    return error;
  };
  if (!api.init(attributes, 1, 0, &attribute_bytes)) return setup_failure({"attribute-init", GetLastError()});
  initialized = true;
  SECURITY_ATTRIBUTES inheritable{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
  const HANDLE input = api.file(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
      &inheritable, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (input == INVALID_HANDLE_VALUE) return setup_failure({"stdin", GetLastError()});
  owner.attach(core::Kind::stdin_null, raw(input));
  for (const auto write : {core::Kind::stdout_write, core::Kind::stderr_write}) {
    const auto read = write == core::Kind::stdout_write ? core::Kind::stdout_read : core::Kind::stderr_read;
    HANDLE r = nullptr, w = nullptr;
    const BOOL ok = api.pipe(&r, &w, &inheritable, 0);
    const DWORD error = ok ? 0 : GetLastError();
    if (r) owner.attach(read, raw(r));
    if (w) owner.attach(write, raw(w));
    if (!ok) return setup_failure({"pipe", error});
    if (!r || !w) return setup_failure({"pipe-handles", ERROR_INVALID_HANDLE});
    if (!api.inherit(r, HANDLE_FLAG_INHERIT, 0)) return setup_failure({"pipe-inherit", GetLastError()});
  }
  HANDLE inherited[] = {input, held(owner, core::Kind::stdout_write), held(owner, core::Kind::stderr_write)};
  if (!api.update(attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherited, sizeof(inherited), nullptr, nullptr))
    return setup_failure({"attribute-handles", GetLastError()});
  STARTUPINFOEXW startup{};
  startup.StartupInfo.cb = sizeof(startup);
  startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  startup.StartupInfo.hStdInput = inherited[0];
  startup.StartupInfo.hStdOutput = inherited[1];
  startup.StartupInfo.hStdError = inherited[2];
  startup.lpAttributeList = attributes;
  PROCESS_INFORMATION process{};
  const DWORD flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT;
  const BOOL created = api.create(request.executable.c_str(), prepared.command.data(), nullptr, nullptr, TRUE,
      flags, prepared.environment.data(), request.cwd.c_str(), &startup.StartupInfo, &process);
  const DWORD error = created ? 0 : GetLastError();
  // No allocation or fallible capacity transfer here. Retain original handles
  // BEFORE local cleanup, identity queries, or returning any post-create fault.
  if (process.hProcess) owner.attach(core::Kind::process, raw(process.hProcess));
  if (process.hThread) owner.attach(core::Kind::thread, raw(process.hThread));
  api.destroy(attributes); initialized = false;
  if (!created) { (void)owner.dispose(); return {"create-process", error}; }
  const auto close_error = owner.close_child_ends(); // attempts all three
  if (close_error.stage) return close_error;
  FILETIME birth{}, end{}, kernel{}, user{};
  if (!api.times(process.hProcess, &birth, &end, &kernel, &user)) return {"process-times", GetLastError()};
  identity.pid = process.dwProcessId;
  identity.creation = (static_cast<std::uint64_t>(birth.dwHighDateTime) << 32) | birth.dwLowDateTime;
  DWORD length = static_cast<DWORD>(core::max_path_units);
  if (!api.image(process.hProcess, 0, identity.image_path, &length)) return {"process-image", GetLastError()};
  if (length == 0 || length > core::max_path_units) return {"process-image-size", ERROR_INVALID_DATA};
  identity.image_path[length] = 0;
  return {};
}

core::Error poll(const Api& api, const core::Session& owner, PollResult& result) {
  result = {};
  const HANDLE process = held(owner, core::Kind::process);
  if (!process) return {"process-handle", ERROR_INVALID_HANDLE};
  const auto state = api.wait(process, 0);
  if (state == WAIT_TIMEOUT) return {};
  if (state != WAIT_OBJECT_0) return {"process-wait", state == WAIT_FAILED ? GetLastError() : ERROR_INVALID_DATA};
  DWORD exit_code = 0;
  if (!api.exit(process, &exit_code)) return {"process-exit", GetLastError()};
  result = {true, exit_code}; return {};
}
core::Error read_pipe(const Api& api, core::Session& owner, core::Kind kind, void* buffer,
    std::size_t capacity, ReadResult& result) {
  result = {};
  if ((kind != core::Kind::stdout_read && kind != core::Kind::stderr_read) || !buffer ||
      capacity == 0 || capacity > core::max_read_bytes) return {"read-input", ERROR_INVALID_PARAMETER};
  const auto index = kind == core::Kind::stdout_read ? 0 : 1;
  const HANDLE pipe = held(owner, kind);
  if (!pipe) return {"read-handle", ERROR_INVALID_HANDLE};
  if (owner.eof[index]) { result.eof = true; return {}; }
  DWORD available = 0;
  if (!api.peek(pipe, nullptr, 0, nullptr, &available, nullptr)) {
    const DWORD error = GetLastError();
    if (error == ERROR_BROKEN_PIPE) { owner.eof[index] = true; result.eof = true; return {}; }
    return {"pipe-peek", error};
  }
  if (!available) return {}; // temporary emptiness is not EOF
  const auto remaining = core::max_stream_bytes - owner.bytes[index];
  if (available > remaining) return {"stream-capacity", ERROR_BUFFER_OVERFLOW};
  const DWORD count = available < capacity ? available : static_cast<DWORD>(capacity);
  DWORD bytes = 0;
  if (!api.read(pipe, buffer, count, &bytes, nullptr)) return {"pipe-read", GetLastError()};
  if (bytes == 0 || bytes > count) return {"pipe-read-size", ERROR_INVALID_DATA};
  owner.bytes[index] += bytes; result.bytes = bytes; return {};
}
core::Error terminate_once(const Api& api, core::Session& owner) {
  if (!owner.terminate_once()) return {"terminate-capacity", ERROR_INVALID_STATE};
  return api.terminate(held(owner, core::Kind::process), 193) ? core::Error{} : core::Error{"terminate", GetLastError()};
}
core::Error streams_and_exit(const Api& api, const core::Session& owner, bool& complete) {
  complete = false; PollResult process;
  const auto error = poll(api, owner, process);
  if (error.stage) return error;
  complete = process.signaled && owner.eof[0] && owner.eof[1]; return {};
}
}
