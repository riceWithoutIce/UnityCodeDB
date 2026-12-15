#pragma once
#include <cstdint>

namespace codedb_qpc {
using Reader = bool (*)(std::int64_t*);
enum class Status { ok, frequency_unavailable, counter_unavailable, counter_regressed };

// Owned by one JS function in one environment; no cross-thread/global state.
class Clock final {
 public:
  Status initialize(Reader frequency, Reader counter) noexcept {
    if (!frequency || !counter || !frequency(&frequency_) || frequency_ <= 0) {
      status_ = Status::frequency_unavailable;
    } else {
      counter_ = counter;
      status_ = Status::ok;
    }
    return status_;
  }

  Status read(std::int64_t* ticks) noexcept {
    if (status_ != Status::ok) return status_;
    std::int64_t current = 0;
    if (!counter_(&current) || current < 0) {
      status_ = Status::counter_unavailable;
    } else if (has_previous_ && current < previous_) {
      status_ = Status::counter_regressed;
    } else {
      previous_ = current;
      has_previous_ = true;
      *ticks = current;
    }
    return status_;
  }

  std::int64_t frequency() const noexcept { return frequency_; }

 private:
  Reader counter_ = nullptr;
  std::int64_t frequency_ = 0;
  std::int64_t previous_ = 0;
  bool has_previous_ = false;
  Status status_ = Status::frequency_unavailable;
};
}  // namespace codedb_qpc
