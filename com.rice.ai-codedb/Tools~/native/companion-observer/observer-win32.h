#ifndef CODEDB_COMPANION_OBSERVER_WIN32_H
#define CODEDB_COMPANION_OBSERVER_WIN32_H

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0602
#endif
#include <windows.h>
#include <bcrypt.h>
#include <cstdlib>
#include <cwchar>
#include <cstdint>
#include <new>
#include "observer-core.h"

namespace codedb_observer_win32 {
constexpr std::size_t max_path_units = 4096;
constexpr std::size_t max_handles = 128;
constexpr std::uint64_t max_file_bytes = 256ull * 1024 * 1024;
constexpr DWORD process_rights = PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE;
struct FileIdentity {
  wchar_t path[max_path_units + 1]{};
  char volume[17]{};
  char id[33]{};
  std::uint64_t size = 0;
  char sha256[65]{};
};
struct ProcessIdentity {
  DWORD pid = 0;
  std::uint64_t creation = 0;
  wchar_t image_path[max_path_units + 1]{};
  bool signaled = false;
};
struct ExitFact { bool signaled = false; DWORD exit_code = 0; };
struct FileResource {
  HANDLE handles[max_handles]{};
  std::size_t count = 0;
  BCRYPT_ALG_HANDLE algorithm = nullptr;
  BCRYPT_HASH_HANDLE hash = nullptr;
  unsigned char* hash_object = nullptr;
};
struct ProcessResource { HANDLE handle = nullptr; DWORD pid = 0; };

inline std::uint32_t release(void*, codedb_observer::Kind kind, codedb_observer::Resource raw) {
  DWORD first_error = ERROR_SUCCESS;
  if (kind == codedb_observer::Kind::process) {
    auto* resource = reinterpret_cast<ProcessResource*>(raw);
    if (resource->handle && !CloseHandle(resource->handle)) return GetLastError();
    resource->handle = nullptr;
    delete resource;
  } else {
    auto* resource = reinterpret_cast<FileResource*>(raw);
    if (resource->hash) {
      const NTSTATUS status = BCryptDestroyHash(resource->hash);
      if (status < 0) first_error = static_cast<DWORD>(status);
      else resource->hash = nullptr;
    }
    // The hash owns references to this storage/provider. Retain them if its
    // destruction failed rather than freeing memory underneath a live handle.
    if (!resource->hash) {
      std::free(resource->hash_object);
      resource->hash_object = nullptr;
      if (resource->algorithm) {
        const NTSTATUS status = BCryptCloseAlgorithmProvider(resource->algorithm, 0);
        if (status < 0) {
          if (!first_error) first_error = static_cast<DWORD>(status);
        } else resource->algorithm = nullptr;
      }
    }
    // Every independently held ancestor gets its close attempt, even if an
    // earlier close failed. Retain only failed handles for finalizer fallback.
    for (std::size_t n = resource->count; n > 0; --n) {
      auto& handle = resource->handles[n - 1];
      if (handle && !CloseHandle(handle)) {
        if (!first_error) first_error = GetLastError();
      } else handle = nullptr;
    }
    if (!first_error) delete resource;
  }
  return first_error;
}
inline void hex_bytes(const unsigned char* bytes, std::size_t count, char* output) {
  const char* digits = "0123456789abcdef";
  for (std::size_t i = 0; i < count; ++i) {
    output[2 * i] = digits[bytes[i] >> 4];
    output[2 * i + 1] = digits[bytes[i] & 15];
  }
  output[2 * count] = 0;
}
inline bool reserved_component(const wchar_t* start, std::size_t count) {
  std::size_t base = 0;
  while (base < count && start[base] != L'.') ++base;
  const wchar_t* names[] = {L"CON", L"PRN", L"AUX", L"NUL", L"CONIN$", L"CONOUT$"};
  for (auto name : names) {
    if (base == std::wcslen(name) &&
        CompareStringOrdinal(start, static_cast<int>(base), name, -1, TRUE) == CSTR_EQUAL)
      return true;
  }
  if (base == 4 && (start[3] == L'1' || start[3] == L'2' || start[3] == L'3' ||
      start[3] == L'4' || start[3] == L'5' || start[3] == L'6' || start[3] == L'7' ||
      start[3] == L'8' || start[3] == L'9' || start[3] == L'\u00b9' ||
      start[3] == L'\u00b2' || start[3] == L'\u00b3')) {
    return CompareStringOrdinal(start, 3, L"COM", 3, TRUE) == CSTR_EQUAL ||
           CompareStringOrdinal(start, 3, L"LPT", 3, TRUE) == CSTR_EQUAL;
  }
  return false;
}
inline bool ordinary_path(const wchar_t* path, std::size_t length) {
  if (length < 4 || length > max_path_units || path[1] != L':' || path[2] != L'\\' ||
      !((path[0] >= L'A' && path[0] <= L'Z') || (path[0] >= L'a' && path[0] <= L'z')))
    return false;
  std::size_t first = 3;
  std::size_t components = 0;
  for (std::size_t i = 3; i <= length; ++i) {
    if (i != length && path[i] != L'\\') {
      const wchar_t ch = path[i];
      if (ch < 32 || ch == L'/' || ch == L':' || ch == L'"' || ch == L'<' ||
          ch == L'>' || ch == L'|' || ch == L'?' || ch == L'*') return false;
      continue;
    }
    if (i == first || path[i - 1] == L'.' || path[i - 1] == L' ' ||
        reserved_component(path + first, i - first) || ++components >= max_handles)
      return false;
    first = i + 1;
  }
  return true;
}
inline DWORD actual_path(HANDLE handle, wchar_t* output) {
  wchar_t raw[max_path_units + 5]{};
  const DWORD length = GetFinalPathNameByHandleW(handle, raw,
      static_cast<DWORD>(max_path_units + 5), FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
  if (!length) return GetLastError();
  if (length >= max_path_units + 5 || length < 7 ||
      std::wcsncmp(raw, L"\\\\?\\", 4) != 0 || raw[5] != L':' || raw[6] != L'\\')
    return ERROR_BAD_PATHNAME;
  std::wmemcpy(output, raw + 4, length - 4);
  output[length - 4] = 0;
  return ERROR_SUCCESS;
}
inline DWORD verify_entry(HANDLE handle, const wchar_t* expected, bool directory) {
  FILE_ATTRIBUTE_TAG_INFO tag{};
  if (!GetFileInformationByHandleEx(handle, FileAttributeTagInfo, &tag, sizeof(tag)))
    return GetLastError();
  if ((tag.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
      (((tag.FileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) != directory))
    return ERROR_REPARSE_TAG_INVALID;
  wchar_t actual[max_path_units + 1]{};
  const DWORD error = actual_path(handle, actual);
  if (error) return error;
  // Reject substituted drives, short-name aliases, mount aliases, and other
  // spellings rather than accepting a different resolved object silently.
  return CompareStringOrdinal(expected, -1, actual, -1, TRUE) == CSTR_EQUAL
      ? ERROR_SUCCESS : ERROR_BAD_PATHNAME;
}
inline DWORD hash_file(FileResource* resource, HANDLE handle, std::uint64_t expected_size,
    char* output, NTSTATUS* crypto_status) {
  unsigned char digest[32]{};
  ULONG object_length = 0, returned = 0;
  DWORD error = ERROR_SUCCESS;
  NTSTATUS status = BCryptOpenAlgorithmProvider(&resource->algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0);
  if (status >= 0) status = BCryptGetProperty(resource->algorithm, BCRYPT_OBJECT_LENGTH,
      reinterpret_cast<PUCHAR>(&object_length), sizeof(object_length), &returned, 0);
  if (status >= 0 && (returned != sizeof(object_length) || !object_length || object_length > 1024 * 1024))
    error = ERROR_INVALID_DATA;
  if (status >= 0 && !error) {
    resource->hash_object = static_cast<unsigned char*>(std::malloc(object_length));
    if (!resource->hash_object) error = ERROR_NOT_ENOUGH_MEMORY;
  }
  if (status >= 0 && !error)
    status = BCryptCreateHash(resource->algorithm, &resource->hash, resource->hash_object,
        object_length, nullptr, 0, 0);
  std::uint64_t total = 0;
  unsigned char buffer[64 * 1024];
  while (status >= 0 && !error && resource->hash) {
    DWORD bytes = 0;
    if (!ReadFile(handle, buffer, sizeof(buffer), &bytes, nullptr)) {
      error = GetLastError();
      break;
    }
    if (!bytes) break;
    total += bytes;
    if (total > max_file_bytes) { error = ERROR_FILE_TOO_LARGE; break; }
    status = BCryptHashData(resource->hash, buffer, bytes, 0);
  }
  if (status >= 0 && !error && total != expected_size) error = ERROR_FILE_INVALID;
  if (status >= 0 && !error)
    status = BCryptFinishHash(resource->hash, digest, sizeof(digest), 0);
  // All crypto resources are already attached to the file bundle. Retaining
  // them until close also retains ownership after acquisition/wrapping failure.
  *crypto_status = status;
  if (status < 0 && !error) error = ERROR_GEN_FAILURE;
  if (!error) hex_bytes(digest, sizeof(digest), output);
  return error;
}
inline DWORD open_file(const wchar_t* path, std::size_t length,
    codedb_observer::Resource* output, FileIdentity* identity, NTSTATUS* crypto_status) {
  *output = 0;
  *crypto_status = 0;
  if (!ordinary_path(path, length)) return ERROR_BAD_PATHNAME;
  wchar_t root[4] = {path[0], L':', L'\\', 0};
  if (GetDriveTypeW(root) != DRIVE_FIXED) return ERROR_BAD_PATHNAME;
  auto* resource = new (std::nothrow) FileResource();
  if (!resource) return ERROR_NOT_ENOUGH_MEMORY;
  *output = reinterpret_cast<codedb_observer::Resource>(resource);
  wchar_t prefix[max_path_units + 1]{};
  std::wmemcpy(prefix, path, length);
  for (std::size_t end = 3; end <= length; ++end) {
    if (end != 3 && end != length && path[end] != L'\\') continue;
    const bool directory = end != length;
    const wchar_t saved = prefix[end];
    prefix[end] = 0;
    wchar_t extended[max_path_units + 5] = L"\\\\?\\";
    std::wmemcpy(extended + 4, prefix, std::wcslen(prefix) + 1);
    const HANDLE handle = CreateFileW(extended, directory ? FILE_READ_ATTRIBUTES : GENERIC_READ,
        FILE_SHARE_READ,
        nullptr, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT |
        (directory ? FILE_FLAG_BACKUP_SEMANTICS : FILE_FLAG_SEQUENTIAL_SCAN), nullptr);
    if (handle == INVALID_HANDLE_VALUE) return GetLastError();
    resource->handles[resource->count++] = handle;
    const DWORD error = verify_entry(handle, prefix, directory);
    prefix[end] = saved;
    if (error) return error;
  }
  const HANDLE file = resource->handles[resource->count - 1];
  if (GetFileType(file) != FILE_TYPE_DISK) return ERROR_BAD_FILE_TYPE;
  LARGE_INTEGER size{};
  if (!GetFileSizeEx(file, &size)) return GetLastError();
  if (size.QuadPart < 0 || static_cast<std::uint64_t>(size.QuadPart) > max_file_bytes)
    return ERROR_FILE_TOO_LARGE;
  identity->size = static_cast<std::uint64_t>(size.QuadPart);
  FILE_ID_INFO info{};
  if (!GetFileInformationByHandleEx(file, FileIdInfo, &info, sizeof(info))) return GetLastError();
  unsigned char serial[8]{};
  for (std::size_t i = 0; i < 8; ++i)
    serial[i] = static_cast<unsigned char>(info.VolumeSerialNumber >> ((7 - i) * 8));
  hex_bytes(serial, 8, identity->volume);
  hex_bytes(info.FileId.Identifier, 16, identity->id);
  const DWORD path_error = actual_path(file, identity->path);
  if (path_error) return path_error;
  return hash_file(resource, file, identity->size, identity->sha256, crypto_status);
}
inline DWORD poll(ProcessResource* resource, ExitFact* fact) {
  const DWORD wait = WaitForSingleObject(resource->handle, 0);
  if (wait == WAIT_FAILED) return GetLastError();
  if (wait == WAIT_TIMEOUT) { fact->signaled = false; return ERROR_SUCCESS; }
  if (wait != WAIT_OBJECT_0) return ERROR_INVALID_DATA;
  fact->signaled = true;
  if (!GetExitCodeProcess(resource->handle, &fact->exit_code)) return GetLastError();
  return ERROR_SUCCESS;
}
inline DWORD inspect(ProcessResource* resource, ProcessIdentity* identity) {
  FILETIME creation{}, exit{}, kernel{}, user{};
  if (!GetProcessTimes(resource->handle, &creation, &exit, &kernel, &user)) return GetLastError();
  identity->pid = resource->pid;
  identity->creation = (static_cast<std::uint64_t>(creation.dwHighDateTime) << 32) |
      creation.dwLowDateTime;
  DWORD length = static_cast<DWORD>(max_path_units + 1);
  if (!QueryFullProcessImageNameW(resource->handle, 0, identity->image_path, &length))
    return GetLastError();
  if (!length || length > max_path_units) return ERROR_BAD_PATHNAME;
  identity->image_path[length] = 0;
  ExitFact fact;
  const DWORD error = poll(resource, &fact);
  if (error) return error;
  identity->signaled = fact.signaled;
  return ERROR_SUCCESS;
}
inline DWORD open_process(DWORD pid, codedb_observer::Resource* output, ProcessIdentity* identity) {
  *output = 0;
  auto* resource = new (std::nothrow) ProcessResource();
  if (!resource) return ERROR_NOT_ENOUGH_MEMORY;
  resource->pid = pid;
  resource->handle = OpenProcess(process_rights, FALSE, pid);
  if (!resource->handle) {
    const DWORD error = GetLastError();
    delete resource;
    return error;
  }
  *output = reinterpret_cast<codedb_observer::Resource>(resource);
  return inspect(resource, identity);
}
}  // namespace codedb_observer_win32
#endif
