#include "qualification-win32.h"
#include <node_api.h>

#if !defined(_WIN64) || NAPI_VERSION != 6
#error This qualification artifact requires Windows x64 and NAPI_VERSION=6.
#endif

namespace {
namespace core = codedb_qualification;
bool check(napi_env env, napi_status status) {
  if (status == napi_ok) return true;
  if (status != napi_pending_exception)
    (void)napi_throw_error(env, "ERR_CODEDB_QUALIFICATION_NAPI", "Qualification result wrapping failed");
  return false;
}
bool object(napi_env env, napi_value* value) { return check(env, napi_create_object(env, value)); }
bool text(napi_env env, const char* value, napi_value* result) {
  return check(env, napi_create_string_utf8(env, value, NAPI_AUTO_LENGTH, result));
}
bool wide(napi_env env, const wchar_t* value, napi_value* result) {
  static_assert(sizeof(wchar_t) == sizeof(char16_t), "Windows UTF-16 required");
  return check(env, napi_create_string_utf16(env, reinterpret_cast<const char16_t*>(value),
      std::wcslen(value), result));
}
bool number(napi_env env, std::uint32_t value, napi_value* result) {
  return check(env, napi_create_uint32(env, value, result));
}
bool boolean(napi_env env, bool value, napi_value* result) { return check(env, napi_get_boolean(env, value, result)); }
bool null(napi_env env, napi_value* result) { return check(env, napi_get_null(env, result)); }
bool set(napi_env env, napi_value target, const char* name, napi_value value) {
  napi_property_descriptor property{};
  property.utf8name = name;
  property.value = value;
  property.attributes = static_cast<napi_property_attributes>(napi_writable | napi_enumerable | napi_configurable);
  return check(env, napi_define_properties(env, target, 1, &property));
}
bool set_text(napi_env e, napi_value target, const char* key, const char* value) {
  napi_value v; return text(e, value, &v) && set(e, target, key, v);
}
bool set_number(napi_env e, napi_value target, const char* key, std::uint32_t value) {
  napi_value v; return number(e, value, &v) && set(e, target, key, v);
}
bool set_wide(napi_env e, napi_value target, const char* key, const wchar_t* value) {
  napi_value v; return wide(e, value, &v) && set(e, target, key, v);
}
bool wrap_file(napi_env env, const core::Result& result, napi_value* output) {
  if (!result.has_file) return null(env, output);
  napi_value size;
  return object(env, output) &&
      set_wide(env, *output, "path", result.file.path) &&
      set_text(env, *output, "volumeId", result.file.volume) &&
      set_text(env, *output, "fileId", result.file.id) &&
      check(env, napi_create_bigint_uint64(env, result.file.size, &size)) && set(env, *output, "size", size) &&
      set_text(env, *output, "sha256", result.file.sha256);
}
bool wrap_policy(napi_env env, napi_value* output) {
  return object(env, output) && set_text(env, *output, "id", core::policy_id) &&
      set_number(env, *output, "wintrustFlags", core::trust_flags) &&
      set_number(env, *output, "revocationChecks", core::revocation_checks) &&
      set_number(env, *output, "rootFlags", core::root_flags) &&
      set_text(env, *output, "catalogAlgorithm", "SHA256") &&
      set_number(env, *output, "maxCatalogs", static_cast<std::uint32_t>(core::max_catalogs)) &&
      set_number(env, *output, "maxChain", static_cast<std::uint32_t>(core::max_chain)) &&
      set_number(env, *output, "maxSignatures", static_cast<std::uint32_t>(core::max_signatures));
}
bool wrap_signature(napi_env env, const core::Result& result, napi_value* output) {
  if (!result.has_signature) return null(env, output);
  const auto& signature = result.signature;
  napi_value root, chain, catalog, algorithm, wintrust;
  if (!(object(env, output) && set_text(env, *output, "source",
      signature.source == core::Source::embedded ? "embedded" : "catalog") &&
      (signature.algorithm[0] ? text(env, signature.algorithm, &algorithm) : null(env, &algorithm)) &&
      set(env, *output, "algorithm", algorithm) &&
      (signature.wintrust_checked ? number(env, signature.wintrust_status, &wintrust) : null(env, &wintrust)) &&
      set(env, *output, "wintrustStatus", wintrust) &&
      (signature.root_checked ? number(env, signature.root_policy_status, &root) : null(env, &root)) &&
      set(env, *output, "rootPolicyStatus", root) &&
      check(env, napi_create_array_with_length(env, signature.chain_count, &chain)))) return false;
  for (std::size_t i = 0; i < signature.chain_count; ++i) {
    napi_value value;
    if (!text(env, signature.chain[i], &value) || !check(env, napi_set_element(env, chain,
        static_cast<std::uint32_t>(i), value))) return false;
  }
  if (!set(env, *output, "chain", chain)) return false;
  if (signature.catalog_bound) {
    if (!object(env, &catalog) || !set_wide(env, catalog, "path", signature.catalog_path) ||
        !set_text(env, catalog, "memberTag", signature.member_tag) ||
        !set_text(env, catalog, "memberHash", signature.member_hash)) return false;
  } else if (!null(env, &catalog)) return false;
  return set(env, *output, "catalog", catalog);
}
const char* kind_name(core::Kind kind) {
  switch (kind) {
    case core::Kind::file: return "file";
    case core::Kind::catalog_file: return "catalog-file";
    case core::Kind::trust: return "trust";
    case core::Kind::catalog_admin: return "catalog-admin";
    case core::Kind::catalog_cursor: return "catalog-cursor";
  }
  return "unknown";
}
bool wrap_cleanup(napi_env env, const core::Result& result, napi_value* output) {
  napi_value closed, errors;
  if (!object(env, output) || !boolean(env, result.closed, &closed) || !set(env, *output, "closed", closed) ||
      !check(env, napi_create_array_with_length(env, result.cleanup_count, &errors))) return false;
  for (std::size_t i = 0; i < result.cleanup_count; ++i) {
    napi_value error;
    if (!object(env, &error) || !set_text(env, error, "kind", kind_name(result.cleanup_errors[i].kind)) ||
        !set_number(env, error, "code", result.cleanup_errors[i].code) ||
        !check(env, napi_set_element(env, errors, static_cast<std::uint32_t>(i), error))) return false;
  }
  return set(env, *output, "errors", errors);
}
bool wrap_failure(napi_env env, const core::Result& result, napi_value* output) {
  if (!result.failure.stage) return null(env, output);
  return object(env, output) && set_text(env, *output, "stage", result.failure.stage) &&
      set_number(env, *output, "code", result.failure.code);
}
napi_value qualify(napi_env env, napi_callback_info info) {
  std::size_t count = 1;
  napi_value argument;
  if (!check(env, napi_get_cb_info(env, info, &count, &argument, nullptr, nullptr))) return nullptr;
  if (count != 0) {
    (void)napi_throw_error(env, "ERR_CODEDB_QUALIFICATION_ARGUMENTS", "Expected no arguments");
    return nullptr;
  }
  auto* result = new (std::nothrow) core::Result();
  if (!result) {
    (void)napi_throw_error(env, "ERR_CODEDB_QUALIFICATION_MEMORY", "Qualification result allocation failed");
    return nullptr;
  }
  // Called only by an explicitly authorized qualification host, not at import.
  // WINTRUST_DATA's documented no-network contract uses the existing cache-only
  // flag; retain normal Authenticode verification and all failure/cleanup gates.
  codedb_qualification_win32::run_backend(*result);
  napi_value receipt, file, policy, signature, cleanup, failure;
  const bool ok = object(env, &receipt) && set_text(env, receipt, "schema", "companion-file-qualification/v1") &&
      set_text(env, receipt, "status", result->status == core::Status::trusted ? "TRUSTED" :
        result->status == core::Status::rejected ? "REJECTED" : "UNKNOWN") &&
      wrap_file(env, *result, &file) && set(env, receipt, "file", file) &&
      wrap_policy(env, &policy) && set(env, receipt, "policy", policy) &&
      wrap_signature(env, *result, &signature) && set(env, receipt, "signature", signature) &&
      wrap_cleanup(env, *result, &cleanup) && set(env, receipt, "cleanup", cleanup) &&
      wrap_failure(env, *result, &failure) && set(env, receipt, "failure", failure);
  delete result;
  return ok ? receipt : nullptr;
}
napi_value initialize(napi_env env, napi_value exports) {
  napi_value method;
  if (!check(env, napi_create_function(env, "qualifyFixedConsoleFile", NAPI_AUTO_LENGTH, qualify, nullptr, &method)) ||
      !set(env, exports, "qualifyFixedConsoleFile", method)) return nullptr;
  return exports;
}
} // namespace
NAPI_MODULE(NODE_GYP_MODULE_NAME, initialize)
