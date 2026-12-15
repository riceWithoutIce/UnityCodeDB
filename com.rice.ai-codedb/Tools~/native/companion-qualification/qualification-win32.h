#ifndef CODEDB_COMPANION_QUALIFICATION_WIN32_H
#define CODEDB_COMPANION_QUALIFICATION_WIN32_H

#include "qualification-core.h"
#include "../companion-observer/observer-win32.h"
#include <wintrust.h>
#include <softpub.h>
#include <mscat.h>
#include <cstring>

namespace codedb_qualification_win32 {
namespace core = codedb_qualification;
namespace file_api = codedb_observer_win32;
static_assert(core::trust_flags == (WTD_CACHE_ONLY_URL_RETRIEVAL |
    WTD_REVOCATION_CHECK_CHAIN_EXCLUDE_ROOT | WTD_DISABLE_MD2_MD4), "Policy drift");
static_assert(core::root_flags == MICROSOFT_ROOT_CERT_CHAIN_POLICY_DISABLE_FLIGHT_ROOT_FLAG,
    "No test/application roots or flight roots permitted");
struct Trust {
  bool invoked = false;
  WINTRUST_DATA data{};
  WINTRUST_FILE_INFO file{};
  WINTRUST_CATALOG_INFO catalog{};
  WINTRUST_SIGNATURE_SETTINGS settings{};
};
struct Cursor { HCATADMIN admin = nullptr; HCATINFO current = nullptr; };
struct Backend {
  file_api::FileResource* file = nullptr;
  HCATADMIN admin = nullptr;
  BYTE member_hash[32]{};
  wchar_t member_tag[65]{};
  wchar_t catalog_path[core::max_path + 1]{};
};

inline std::uint32_t release(void*, core::Kind kind, core::Resource raw) {
  if (kind == core::Kind::file || kind == core::Kind::catalog_file)
    return file_api::release(nullptr, codedb_observer::Kind::file, raw);
  if (kind == core::Kind::trust) {
    auto* trust = reinterpret_cast<Trust*>(raw);
    if (!trust->invoked) { delete trust; return 0; }
    trust->data.dwStateAction = WTD_STATEACTION_CLOSE;
    GUID action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    const LONG status = WinVerifyTrust(reinterpret_cast<HWND>(INVALID_HANDLE_VALUE), &action, &trust->data);
    // A CLOSE failure remains explicitly unconfirmed; do not reissue CLOSE.
    if (status != ERROR_SUCCESS) return static_cast<DWORD>(status);
    delete trust;
    return 0;
  }
  if (kind == core::Kind::catalog_cursor) {
    auto* cursor = reinterpret_cast<Cursor*>(raw);
    if (cursor->current && !CryptCATAdminReleaseCatalogContext(cursor->admin, cursor->current, 0))
      return GetLastError();
    delete cursor;
    return 0;
  }
  return CryptCATAdminReleaseContext(reinterpret_cast<HCATADMIN>(raw), 0)
      ? ERROR_SUCCESS : GetLastError();
}
inline core::Error acquire(void* context, core::Ownership& owned, core::File& output) {
  auto& state = *static_cast<Backend*>(context);
  wchar_t path[core::max_path + 1]{};
  const UINT size = GetSystemDirectoryW(path, static_cast<UINT>(core::max_path + 1));
  if (!size) return {"system-directory", GetLastError()};
  constexpr wchar_t suffix[] = L"\\conhost.exe";
  if (size + std::wcslen(suffix) > core::max_path) return {"system-directory", ERROR_BUFFER_OVERFLOW};
  if (wcscat_s(path, core::max_path + 1, suffix) != 0)
    return {"system-directory", ERROR_BUFFER_OVERFLOW};
  codedb_observer::Resource raw = 0;
  file_api::FileIdentity identity;
  NTSTATUS crypto = 0;
  const DWORD error = file_api::open_file(path, std::wcslen(path), &raw, &identity, &crypto);
  // open_file exposes partial ownership even when identity/hash acquisition fails.
  if (raw) {
    state.file = reinterpret_cast<file_api::FileResource*>(raw);
    if (!owned.add(core::Kind::file, raw)) return {"resource-capacity", ERROR_NOT_ENOUGH_MEMORY};
  }
  if (crypto < 0) return {"file-crypto-ntstatus", static_cast<std::uint32_t>(crypto)};
  if (error) return {"file-identity", error};
  if (!identity.size) return {"empty-file", ERROR_FILE_INVALID};
  std::wmemcpy(output.path, identity.path, std::wcslen(identity.path) + 1);
  std::memcpy(output.volume, identity.volume, sizeof(output.volume));
  std::memcpy(output.id, identity.id, sizeof(output.id));
  output.size = identity.size;
  std::memcpy(output.sha256, identity.sha256, sizeof(output.sha256));
  return {};
}
inline core::Decision classify(DWORD status) {
  if (status == static_cast<DWORD>(TRUST_E_BAD_DIGEST) ||
      status == static_cast<DWORD>(CERT_E_REVOKED) ||
      status == static_cast<DWORD>(TRUST_E_EXPLICIT_DISTRUST)) return core::Decision::rejected;
  return core::Decision::unknown;
}
inline core::Fact failure(const char* stage, DWORD code) {
  return {classify(code), {stage, code}};
}
inline core::Error catalog(Backend& state, core::Ownership& owned, core::Signature& signature) {
  if (!CryptCATAdminAcquireContext2(&state.admin, nullptr, BCRYPT_SHA256_ALGORITHM, nullptr, 0))
    return {"catalog-admin", GetLastError()};
  if (!owned.add(core::Kind::catalog_admin, reinterpret_cast<core::Resource>(state.admin)))
    return {"resource-capacity", ERROR_NOT_ENOUGH_MEMORY};
  const HANDLE file = state.file->handles[state.file->count - 1];
  LARGE_INTEGER start{};
  if (!SetFilePointerEx(file, start, nullptr, FILE_BEGIN)) return {"catalog-seek", GetLastError()};
  DWORD bytes = sizeof(state.member_hash);
  if (!CryptCATAdminCalcHashFromFileHandle2(state.admin, file, &bytes, state.member_hash, 0))
    return {"catalog-member-hash", GetLastError()};
  if (bytes != sizeof(state.member_hash)) return {"catalog-member-hash-size", ERROR_INVALID_DATA};
  file_api::hex_bytes(state.member_hash, bytes, signature.member_hash);
  const wchar_t* digits = L"0123456789ABCDEF";
  for (std::size_t i = 0; i < bytes; ++i) {
    state.member_tag[i * 2] = digits[state.member_hash[i] >> 4];
    state.member_tag[i * 2 + 1] = digits[state.member_hash[i] & 15];
    signature.member_tag[i * 2] = static_cast<char>(state.member_tag[i * 2]);
    signature.member_tag[i * 2 + 1] = static_cast<char>(state.member_tag[i * 2 + 1]);
  }
  auto* cursor = new (std::nothrow) Cursor();
  if (!cursor) return {"catalog-cursor-allocation", ERROR_NOT_ENOUGH_MEMORY};
  cursor->admin = state.admin;
  if (!owned.add(core::Kind::catalog_cursor, reinterpret_cast<core::Resource>(cursor)))
    return {"resource-capacity", ERROR_NOT_ENOUGH_MEMORY};
  std::size_t count = 0;
  for (;;) {
    // The enum API consumes the previous context while advancing. Cursor owns
    // only the current returned context; no stale previous handle is released.
    SetLastError(ERROR_SUCCESS);
    const HCATINFO next = CryptCATAdminEnumCatalogFromHash(state.admin, state.member_hash,
        bytes, 0, &cursor->current);
    const DWORD error = GetLastError();
    cursor->current = next;
    if (!next) {
      if (error != ERROR_SUCCESS && error != ERROR_NOT_FOUND)
        return {"catalog-enumeration", error};
      break;
    }
    if (++count > core::max_catalogs) return {"catalog-capacity", ERROR_MORE_DATA};
    CATALOG_INFO info{};
    info.cbStruct = sizeof(info);
    if (!CryptCATCatalogInfoFromContext(next, &info, 0)) return {"catalog-path", GetLastError()};
    if (count == 1) {
      const auto length = std::wcslen(info.wszCatalogFile);
      if (length > core::max_path) return {"catalog-path", ERROR_BUFFER_OVERFLOW};
      std::wmemcpy(state.catalog_path, info.wszCatalogFile, length + 1);
    }
  }
  if (!count) return {"catalog-not-found", static_cast<DWORD>(TRUST_E_NOSIGNATURE)};
  // First profile is deliberately unique-catalog only. Multiple matches are
  // UNKNOWN, never a silent search for whichever trust policy happens to pass.
  if (count != 1) return {"catalog-ambiguous", ERROR_INVALID_DATA};
  codedb_observer::Resource raw = 0;
  file_api::FileIdentity identity;
  NTSTATUS crypto = 0;
  const DWORD error = file_api::open_file(state.catalog_path, std::wcslen(state.catalog_path),
      &raw, &identity, &crypto);
  if (raw && !owned.add(core::Kind::catalog_file, raw))
    return {"resource-capacity", ERROR_NOT_ENOUGH_MEMORY};
  if (crypto < 0) return {"catalog-file-ntstatus", static_cast<std::uint32_t>(crypto)};
  if (error) return {"catalog-file", error};
  std::wmemcpy(signature.catalog_path, identity.path, std::wcslen(identity.path) + 1);
  signature.catalog_bound = true;
  return {};
}
inline Trust* make_trust(Backend& state, core::Ownership& owned, const core::File& file,
    core::Source source, DWORD settings_flags) {
  auto* trust = new (std::nothrow) Trust();
  if (!trust) { owned.fail("trust-allocation", ERROR_NOT_ENOUGH_MEMORY); return nullptr; }
  trust->data.cbStruct = sizeof(trust->data);
  trust->data.dwUIChoice = WTD_UI_NONE;
  trust->data.fdwRevocationChecks = core::revocation_checks;
  trust->data.dwProvFlags = core::trust_flags;
  trust->data.dwStateAction = WTD_STATEACTION_VERIFY;
  trust->settings.cbStruct = sizeof(trust->settings);
  trust->settings.dwIndex = 0;
  trust->settings.dwFlags = settings_flags;
  trust->data.pSignatureSettings = &trust->settings;
  if (source == core::Source::embedded) {
    trust->data.dwUnionChoice = WTD_CHOICE_FILE;
    trust->file.cbStruct = sizeof(trust->file);
    trust->file.pcwszFilePath = file.path;
    trust->file.hFile = state.file->handles[state.file->count - 1];
    trust->data.pFile = &trust->file;
  } else {
    trust->data.dwUnionChoice = WTD_CHOICE_CATALOG;
    trust->catalog.cbStruct = sizeof(trust->catalog);
    trust->catalog.pcwszCatalogFilePath = state.catalog_path;
    trust->catalog.pcwszMemberTag = state.member_tag;
    trust->catalog.pcwszMemberFilePath = file.path;
    trust->catalog.hMemberFile = state.file->handles[state.file->count - 1];
    trust->catalog.pbCalculatedFileHash = state.member_hash;
    trust->catalog.cbCalculatedFileHash = sizeof(state.member_hash);
    trust->catalog.hCatAdmin = state.admin;
    trust->data.pCatalog = &trust->catalog;
  }
  // Ledger owns this state before the API is invoked, including failure returns.
  if (!owned.add(core::Kind::trust, reinterpret_cast<core::Resource>(trust))) return nullptr;
  return trust;
}
inline DWORD trust_call(Trust* trust) {
  GUID action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
  trust->invoked = true;
  return static_cast<DWORD>(WinVerifyTrust(reinterpret_cast<HWND>(INVALID_HANDLE_VALUE), &action, &trust->data));
}
inline core::Fact verify(void* context, core::Ownership& owned, const core::File& file,
    core::Source source, core::Signature& signature) {
  auto& state = *static_cast<Backend*>(context);
  signature.source = source;
  if (source == core::Source::catalog) {
    const auto error = catalog(state, owned, signature);
    if (error.stage) return {core::Decision::unknown, error};
  }
  LARGE_INTEGER start{};
  if (!SetFilePointerEx(state.file->handles[state.file->count - 1], start, nullptr, FILE_BEGIN))
    return failure("trust-seek", GetLastError());
  const auto query_mark = owned.mark();
  Trust* query = make_trust(state, owned, file, source, WSS_GET_SECONDARY_SIG_COUNT);
  if (!query) return failure("trust-allocation", ERROR_NOT_ENOUGH_MEMORY);
  const DWORD query_status = trust_call(query);
  signature.wintrust_checked = true;
  signature.wintrust_status = query_status;
  const DWORD secondary = query->settings.cSecondarySigs;
  core::Error query_error;
  if (query_status != ERROR_SUCCESS && !(query_status == static_cast<DWORD>(TRUST_E_NOSIGNATURE) &&
      source == core::Source::embedded)) query_error = {"trust-signature-query", query_status};
  if (!owned.close_since(query_mark, query_error)) return failure("cleanup", ERROR_INVALID_HANDLE);
  if (query_status == static_cast<DWORD>(TRUST_E_NOSIGNATURE) && source == core::Source::embedded)
    return {core::Decision::no_signature, {}};
  if (query_status != ERROR_SUCCESS) return failure("trust-signature-query", query_status);
  if (secondary >= core::max_signatures) return failure("signature-capacity", ERROR_MORE_DATA);
  Trust* trust = make_trust(state, owned, file, source, WSS_VERIFY_SPECIFIC);
  if (!trust) return failure("trust-allocation", ERROR_NOT_ENOUGH_MEMORY);
  signature.wintrust_status = trust_call(trust);
  if (signature.wintrust_status != ERROR_SUCCESS)
    return failure("wintrust", signature.wintrust_status);
  const auto* provider = WTHelperProvDataFromStateData(trust->data.hWVTStateData);
  if (!provider || provider->csSigners != 1)
    return failure("provider-signers", ERROR_INVALID_DATA);
  auto* signer = WTHelperGetProvSignerFromChain(const_cast<CRYPT_PROVIDER_DATA*>(provider), 0, FALSE, 0);
  if (!signer || !signer->pChainContext || !signer->psSigner || signer->dwError)
    return failure("provider-chain", signer && signer->dwError ? signer->dwError : ERROR_INVALID_DATA);
  const char* algorithm = signer->psSigner->HashAlgorithm.pszObjId;
  if (!algorithm || std::strlen(algorithm) >= sizeof(signature.algorithm))
    return failure("digest-algorithm", ERROR_INVALID_DATA);
  if (strcpy_s(signature.algorithm, sizeof(signature.algorithm), algorithm) != 0)
    return failure("digest-algorithm", ERROR_INVALID_DATA);
  if (std::strcmp(algorithm, "2.16.840.1.101.3.4.2.1") != 0 &&
      std::strcmp(algorithm, "2.16.840.1.101.3.4.2.2") != 0 &&
      std::strcmp(algorithm, "2.16.840.1.101.3.4.2.3") != 0)
    return {core::Decision::rejected, {"digest-algorithm", ERROR_NOT_SUPPORTED}};
  const auto* chain = signer->pChainContext;
  if (chain->cChain != 1 || !chain->rgpChain || !chain->rgpChain[0] ||
      !chain->rgpChain[0]->cElement || chain->rgpChain[0]->cElement > core::max_chain)
    return failure("chain-capacity", ERROR_MORE_DATA);
  const auto* simple = chain->rgpChain[0];
  for (DWORD i = 0; i < simple->cElement; ++i) {
    if (!simple->rgpElement || !simple->rgpElement[i] || !simple->rgpElement[i]->pCertContext)
      return failure("chain-element", ERROR_INVALID_DATA);
    const auto* certificate = simple->rgpElement[i]->pCertContext;
    if (!certificate->cbCertEncoded || certificate->cbCertEncoded > 1024 * 1024)
      return failure("certificate-capacity", ERROR_MORE_DATA);
    BYTE bytes[32]{};
    DWORD count = sizeof(bytes);
    if (!CryptHashCertificate2(BCRYPT_SHA256_ALGORITHM, 0, nullptr, certificate->pbCertEncoded,
        certificate->cbCertEncoded, bytes, &count)) return failure("certificate-hash", GetLastError());
    if (count != sizeof(bytes)) return failure("certificate-hash-size", ERROR_INVALID_DATA);
    file_api::hex_bytes(bytes, sizeof(bytes), signature.chain[signature.chain_count++]);
  }
  CERT_CHAIN_POLICY_PARA parameters{};
  parameters.cbSize = sizeof(parameters);
  parameters.dwFlags = core::root_flags;
  CERT_CHAIN_POLICY_STATUS status{};
  status.cbSize = sizeof(status);
  if (!CertVerifyCertificateChainPolicy(CERT_CHAIN_POLICY_MICROSOFT_ROOT, chain, &parameters, &status))
    return failure("root-policy-api", GetLastError());
  signature.root_checked = true;
  signature.root_policy_status = status.dwError;
  if (status.dwError) return {core::Decision::rejected, {"microsoft-root-policy", status.dwError}};
  // Chain and certificate pointers are borrowed from this exact WinTrust state;
  // the ledger closes the state after evidence extraction. Never free them.
  return {core::Decision::trusted, {}};
}
inline bool no_local_deadline(void*) { return true; }
inline void run_backend(core::Result& result) {
  Backend backend;
  core::run({&backend, release, no_local_deadline, acquire, verify}, result);
}
} // namespace codedb_qualification_win32
#endif
