#ifndef CODEDB_COMPANION_SPAWN_SEAM_CORE_H
#define CODEDB_COMPANION_SPAWN_SEAM_CORE_H
#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace codedb_spawn_seam {
constexpr std::size_t max_path_units = 4096;
constexpr std::size_t max_command_units = 32766; // excludes NUL
constexpr std::size_t max_environment_units = 32767; // includes both NULs
constexpr std::size_t max_read_bytes = 65536;
constexpr std::uint64_t max_stream_bytes = 4 * 1024 * 1024;
enum class Kind : std::size_t { stdin_null, stdout_write, stderr_write, stdout_read, stderr_read, thread, process, count };
constexpr std::size_t slot_count = static_cast<std::size_t>(Kind::count);
enum class State { unused, live, closed, close_failed };
using Resource = std::uintptr_t;
using Release = std::uint32_t (*)(void*, Resource);
struct Error { const char* stage = nullptr; std::uint32_t code = 0; };
struct Slot { Resource resource = 0; State state = State::unused; std::uint32_t error = 0; };
struct CloseResult { bool closed = false; std::uint32_t error = 0; };
struct DisposeResult { bool closed = true; std::array<std::uint32_t, slot_count> errors{}; };

// Internal C++ owner, not an exposed Node token. One lifetime create attempt.
class Session {
 public:
  Session(void* context, Release release) : context_(context), release_(release) {}
  Session(const Session&) = delete;
  Session& operator=(const Session&) = delete;
  ~Session() {
    // Local release only. Never kill, wait, or retry failed closes in finalizers.
    for (std::size_t i = 0; i < slot_count; ++i)
      if (slots_[i].state == State::live) (void)close(static_cast<Kind>(i));
  }
  bool begin() {
    if (attempted_ || disposed_) return false;
    attempted_ = true; return true;
  }
  // Internal acquisition path only, unused slots established by begin().
  // No allocation or fallible capacity transfer after OS acquisition.
  void attach(Kind kind, Resource raw) noexcept {
    slots_[static_cast<std::size_t>(kind)] = {raw, State::live, 0};
  }
  const Slot& slot(Kind kind) const { return slots_[static_cast<std::size_t>(kind)]; }
  Resource live(Kind kind) const {
    const auto& s = slot(kind); return s.state == State::live ? s.resource : 0;
  }
  CloseResult close(Kind kind) {
    auto& s = slots_[static_cast<std::size_t>(kind)];
    if (s.state == State::closed || s.state == State::unused) return {true, 0};
    if (s.state == State::close_failed) return {false, s.error};
    s.error = release_(context_, s.resource);
    if (s.error) { s.state = State::close_failed; return {false, s.error}; }
    s.resource = 0; s.state = State::closed; return {true, 0};
  }
  // Attempt all parent copies of child endpoints, independent of earlier errors.
  // Keep the process/thread/read handles for containment after creation.
  Error close_child_ends() {
    Error first;
    for (auto k : {Kind::stdin_null, Kind::stdout_write, Kind::stderr_write}) {
      const auto r = close(k);
      if (!r.closed && !first.stage) first = {"child-end-close", r.error};
    }
    return first;
  }
  DisposeResult dispose() {
    DisposeResult result;
    for (std::size_t i = 0; i < slot_count; ++i) {
      const auto r = close(static_cast<Kind>(i));
      result.errors[i] = r.error;
      if (!r.closed) result.closed = false;
    }
    disposed_ = true; return result;
  }
  bool terminate_once() {
    if (termination_attempted_ || !live(Kind::process)) return false;
    termination_attempted_ = true; return true;
  }
  bool eof[2]{};
  std::uint64_t bytes[2]{};
 private:
  void* context_;
  Release release_;
  std::array<Slot, slot_count> slots_{};
  bool attempted_ = false, disposed_ = false, termination_attempted_ = false;
};

inline bool text(const std::wstring& s, std::size_t max, bool empty = false) {
  if ((!empty && s.empty()) || s.size() > max) return false;
  for (std::size_t i = 0; i < s.size(); ++i) {
    const auto c = static_cast<std::uint32_t>(s[i]);
    if (c == 0 || c > 0xffff) return false;
    if (c >= 0xd800 && c <= 0xdbff) {
      if (++i == s.size() || s[i] < 0xdc00 || s[i] > 0xdfff) return false;
    } else if (c >= 0xdc00 && c <= 0xdfff) return false;
  }
  return true;
}
inline bool ordinary_path(const std::wstring& s) {
  if (!text(s, max_path_units) || s.size() < 4 || s[1] != L':' || s[2] != L'\\' ||
      !((s[0] >= L'A' && s[0] <= L'Z') || (s[0] >= L'a' && s[0] <= L'z'))) return false;
  std::size_t start = 3;
  for (std::size_t i = 3; i <= s.size(); ++i) {
    if (i < s.size() && s[i] != L'\\') {
      if (s[i] < 32 || s[i] == 127 || std::wstring(L"/:\"<>|?*").find(s[i]) != std::wstring::npos) return false;
      continue;
    }
    if (i == start || s[i-1] == L'.' || s[i-1] == L' ') return false;
    auto component = s.substr(start, i-start);
    component = component.substr(0, component.find(L'.'));
    for (auto& c : component) if (c >= L'a' && c <= L'z') c = static_cast<wchar_t>(c - (L'a' - L'A'));
    if (component == L"CON" || component == L"PRN" || component == L"AUX" || component == L"NUL" ||
        component == L"CONIN$" || component == L"CONOUT$" ||
        (component.size() == 4 && (component.substr(0,3) == L"COM" || component.substr(0,3) == L"LPT") &&
         ((component[3] >= L'1' && component[3] <= L'9') || component[3] == L'\u00b9' || component[3] == L'\u00b2' || component[3] == L'\u00b3'))) return false;
    start = i + 1;
  }
  return true;
}
// CRT argv quoting: empty args, quotes, runs of backslashes and trailing slash.
inline std::wstring quote(const std::wstring& arg) {
  std::wstring out = L"\""; std::size_t slashes = 0;
  for (auto c : arg) {
    if (c == L'\\') { ++slashes; continue; }
    out.append(c == L'\"' ? slashes * 2 + 1 : slashes, L'\\');
    out += c; slashes = 0;
  }
  out.append(slashes * 2, L'\\'); out += L'\"'; return out;
}
struct Request {
  std::wstring executable, cwd;
  std::vector<std::wstring> argv;
  // Explicit NAME=value records. Parent environment inheritance is disallowed.
  std::vector<std::wstring> environment;
  bool shell = false, detached = false, windows_hide = true;
};
struct Prepared { std::vector<wchar_t> command, environment; };
inline Error prepare(const Request& r, Prepared& out) {
  if (!ordinary_path(r.executable) || !ordinary_path(r.cwd)) return {"path", 87};
  if (r.shell || r.detached || !r.windows_hide || r.argv.size() > 16) return {"options", 87};
  auto command = quote(r.executable);
  for (const auto& arg : r.argv) {
    if (!text(arg, max_command_units, true)) return {"argument", 87};
    command += L' '; command += quote(arg);
    if (command.size() > max_command_units) return {"command-capacity", 87};
  }
  if (r.environment.empty() || r.environment.size() > 16) return {"environment", 87};
  std::wstring block, previous;
  for (const auto& entry : r.environment) {
    const auto equal = entry.find(L'=');
    if (!text(entry, max_environment_units) || equal == 0 || equal == std::wstring::npos) return {"environment", 87};
    const auto key = entry.substr(0, equal);
    for (auto c : key) if (!((c >= L'A' && c <= L'Z') || (c >= L'0' && c <= L'9') || c == L'_')) return {"environment-key", 87};
    if (!previous.empty() && key <= previous) return {"environment-order", 87};
    previous = key; block += entry; block += L'\0';
    if (block.size() + 1 > max_environment_units) return {"environment-capacity", 87};
  }
  block += L'\0';
  out.command.assign(command.begin(), command.end()); out.command.push_back(0);
  out.environment.assign(block.begin(), block.end()); return {};
}
} // namespace codedb_spawn_seam
#endif
