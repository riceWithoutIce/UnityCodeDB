#ifndef CODEDB_COMPANION_QUALIFICATION_CORE_H
#define CODEDB_COMPANION_QUALIFICATION_CORE_H

#include <cstddef>
#include <cstdint>

// Portable, injected one-shot orchestration and ownership. No Windows or NAPI.
namespace codedb_qualification {
constexpr std::size_t max_path = 4096;
constexpr std::size_t max_catalogs = 8;
constexpr std::size_t max_chain = 16;
constexpr std::size_t max_signatures = 1;
constexpr std::size_t max_resources = 32;
constexpr std::uint32_t trust_flags = 0x3080;
constexpr std::uint32_t revocation_checks = 1;
constexpr std::uint32_t root_flags = 0x40000;
constexpr const char* policy_id = "windows-console-cache-only:v1";
enum class Status { trusted, rejected, unknown };
enum class Source { embedded, catalog };
enum class Decision { trusted, rejected, unknown, no_signature };
enum class Kind { file, catalog_file, trust, catalog_admin, catalog_cursor };
using Resource = std::uintptr_t;
using Release = std::uint32_t (*)(void*, Kind, Resource);
struct Error { const char* stage = nullptr; std::uint32_t code = 0; };
struct File {
  wchar_t path[max_path + 1]{};
  char volume[17]{};
  char id[33]{};
  std::uint64_t size = 0;
  char sha256[65]{};
};
struct Signature {
  Source source = Source::embedded;
  char algorithm[128]{};
  bool wintrust_checked = false;
  std::uint32_t wintrust_status = 0;
  bool root_checked = false;
  std::uint32_t root_policy_status = 0;
  std::size_t chain_count = 0;
  char chain[max_chain][65]{};
  bool catalog_bound = false;
  wchar_t catalog_path[max_path + 1]{};
  char member_tag[65]{};
  char member_hash[65]{};
};
struct CleanupError { Kind kind = Kind::file; std::uint32_t code = 0; };
struct Result {
  Status status = Status::unknown;
  bool has_file = false;
  File file;
  bool has_signature = false;
  Signature signature;
  bool closed = true;
  std::size_t cleanup_count = 0;
  CleanupError cleanup_errors[max_resources + 1]{};
  Error failure;
};
struct Slot { Kind kind = Kind::file; Resource resource = 0; bool attempted = false; };

class Ownership {
 public:
  Ownership(void* context, Release release, Result& result)
      : context_(context), release_(release), result_(result) {}
  Ownership(const Ownership&) = delete;
  Ownership& operator=(const Ownership&) = delete;
  ~Ownership() { close_since(0); }
  std::size_t mark() const { return count_; }
  bool add(Kind kind, Resource resource) {
    if (!resource) return true;
    if (count_ == max_resources) {
      // Even a resource obtained immediately before capacity failure gets its
      // one explicit release. Never abandon it because the ledger is full.
      fail("resource-capacity", 8);
      const auto error = release_(context_, kind, resource);
      if (error) record(kind, error);
      return false;
    }
    slots_[count_++] = {kind, resource, false};
    return true;
  }
  bool close_since(std::size_t first, Error earlier = {}) {
    // Capture an already returned operation failure before CLOSE can fail.
    if (earlier.stage) fail(earlier.stage, earlier.code);
    for (std::size_t n = count_; n > first; --n) {
      auto& slot = slots_[n - 1];
      if (!slot.resource || slot.attempted) continue;
      slot.attempted = true;
      const auto error = release_(context_, slot.kind, slot.resource);
      if (error) record(slot.kind, error);
      else slot.resource = 0;
    }
    return result_.closed;
  }
  void fail(const char* stage, std::uint32_t code) {
    if (!result_.failure.stage) result_.failure = {stage, code};
  }
 private:
  void record(Kind kind, std::uint32_t error) {
    result_.closed = false;
    if (result_.cleanup_count < max_resources + 1)
      result_.cleanup_errors[result_.cleanup_count++] = {kind, error};
    fail("cleanup", error);
  }
  void* context_;
  Release release_;
  Result& result_;
  std::size_t count_ = 0;
  Slot slots_[max_resources]{};
};

struct Fact { Decision decision = Decision::unknown; Error failure; };
struct Operations {
  void* context;
  Release release;
  bool (*timely)(void*);
  Error (*acquire)(void*, Ownership&, File&);
  Fact (*verify)(void*, Ownership&, const File&, Source, Signature&);
};

inline bool timely(const Operations& ops, Ownership& owned) {
  if (ops.timely(ops.context)) return true;
  owned.fail("deadline", 1460);
  return false;
}
inline void run(const Operations& ops, Result& result) {
  Ownership owned(ops.context, ops.release, result);
  if (timely(ops, owned)) {
    const auto error = ops.acquire(ops.context, owned, result.file);
    if (error.stage) owned.fail(error.stage, error.code);
    else result.has_file = true;
    // Acquisition retained its partial resources before this deadline check.
    timely(ops, owned);
  }
  if (!result.failure.stage) {
    const auto mark = owned.mark();
    result.has_signature = true;
    auto fact = ops.verify(ops.context, owned, result.file, Source::embedded, result.signature);
    if (fact.failure.stage) owned.fail(fact.failure.stage, fact.failure.code);
    timely(ops, owned);
    // Embedded state is closed even for no-signature. Failed cleanup prevents
    // fallback, while any original validation error remains the first cause.
    owned.close_since(mark);
    if (fact.decision == Decision::no_signature && !result.failure.stage) {
      result.signature = Signature{};
      result.signature.source = Source::catalog;
      fact = ops.verify(ops.context, owned, result.file, Source::catalog, result.signature);
      if (fact.failure.stage) owned.fail(fact.failure.stage, fact.failure.code);
      timely(ops, owned);
    }
    result.status = fact.decision == Decision::trusted ? Status::trusted :
      fact.decision == Decision::rejected ? Status::rejected : Status::unknown;
  }
  owned.close_since(0);
  if (!result.closed || (result.failure.stage && result.status == Status::trusted))
    result.status = Status::unknown;
}

} // namespace codedb_qualification
#endif
