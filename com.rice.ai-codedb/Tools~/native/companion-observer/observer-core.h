#ifndef CODEDB_COMPANION_OBSERVER_CORE_H
#define CODEDB_COMPANION_OBSERVER_CORE_H

#include <cstddef>
#include <cstdint>

// Portable resource ownership only. No clock, scheduler, process creation,
// termination, signature policy, or companion role decision lives here.
namespace codedb_observer {
enum class Kind { file, process };
enum class State { unused, reserved, live, closed, acquisition_failed, close_failed };
enum class Status { ok, exhausted, disposed, invalid_slot, not_live };
using Resource = std::uintptr_t;
using Release = std::uint32_t (*)(void*, Kind, Resource);

struct Slot {
  Kind kind = Kind::file;
  State state = State::unused;
  Resource resource = 0;
  std::uint32_t close_error = 0;
};
struct CloseResult {
  Status status = Status::ok;
  bool closed = false;
  std::uint32_t error = 0;
};
struct DisposeResult {
  bool closed = true;
  std::uint32_t errors[3]{};
};

class Session {
 public:
  Session(void* context, Release release) : context_(context), release_(release) {
    slots_[0].kind = Kind::file;
    slots_[1].kind = Kind::process;
    slots_[2].kind = Kind::process;
  }
  Session(const Session&) = delete;
  Session& operator=(const Session&) = delete;
  ~Session() {
    // Last-resort local release is deliberately not an explicit close receipt.
    // At most one final attempt per remaining resource, including close failures.
    for (auto& slot : slots_) {
      if (slot.resource) (void)release_(context_, slot.kind, slot.resource);
    }
  }

  Status reserve(Kind kind, std::size_t* index) {
    if (disposed_) return Status::disposed;
    const std::size_t first = kind == Kind::file ? 0 : 1;
    const std::size_t end = kind == Kind::file ? 1 : 3;
    for (std::size_t i = first; i < end; ++i) {
      if (slots_[i].state == State::unused) {
        slots_[i].state = State::reserved;
        *index = i;
        return Status::ok;
      }
    }
    return Status::exhausted;
  }
  Status acquired(std::size_t index, Resource resource) {
    if (index >= 3 || !resource || slots_[index].state != State::reserved)
      return Status::invalid_slot;
    slots_[index].resource = resource;
    slots_[index].state = State::live;
    return Status::ok;
  }
  Status failed(std::size_t index) {
    if (index >= 3 || slots_[index].state != State::reserved)
      return Status::invalid_slot;
    slots_[index].state = State::acquisition_failed;
    return Status::ok;
  }
  const Slot* live(std::size_t index, Kind kind) const {
    if (disposed_ || index >= 3 || slots_[index].kind != kind ||
        slots_[index].state != State::live) return nullptr;
    return &slots_[index];
  }
  const Slot* slot(std::size_t index) const { return index < 3 ? &slots_[index] : nullptr; }
  CloseResult close(std::size_t index) {
    if (disposed_) return {Status::disposed, false, 0};
    if (index >= 3) return {Status::invalid_slot, false, 0};
    auto& slot = slots_[index];
    if (slot.state != State::live) return {Status::not_live, false, slot.close_error};
    const auto error = release_(context_, slot.kind, slot.resource);
    slot.close_error = error;
    if (error) {
      slot.state = State::close_failed;
      return {Status::ok, false, error};
    }
    slot.resource = 0;
    slot.state = State::closed;
    return {Status::ok, true, 0};
  }
  DisposeResult dispose() {
    if (!disposed_) {
      for (std::size_t i = 0; i < 3; ++i) {
        if (slots_[i].state == State::live) (void)close(i);
      }
      disposed_ = true;
    }
    DisposeResult result;
    for (std::size_t i = 0; i < 3; ++i) {
      result.errors[i] = slots_[i].close_error;
      if (slots_[i].state == State::close_failed) result.closed = false;
    }
    return result;
  }
  bool disposed() const { return disposed_; }

 private:
  void* context_;
  Release release_;
  Slot slots_[3]{};
  bool disposed_ = false;
};
}  // namespace codedb_observer
#endif
