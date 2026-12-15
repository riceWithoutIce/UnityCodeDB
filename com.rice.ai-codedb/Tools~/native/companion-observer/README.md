# Companion observation port — offline source

This separate Node-API 6 module is an observation port for the fixed Windows x64
qualification profile. It is not wired into the Package/runtime. No compilation,
addon loading, C++ fake execution, actual file/process observation, signature
qualification, or fixture run is part of this source delivery. Native build and
runtime qualification remain unproved. Keep the existing QPC module unchanged.

## API

The addon exports `createObserver()` with no arguments. Each call returns an
independent session with the following synchronous methods. Methods capture their
session; retaining a detached method or token retains its native state even after
dropping the session object or deleting `require.cache`. Tokens cannot be
serialized, transferred between environments, or used with another session.

| Method | Result |
| --- | --- |
| `openFileIdentity(path)` | `{token, identity:{path, volumeId, fileId, size, sha256}}` |
| `openProcess(pid)` | `{token, identity:{pid, creation, imagePath, signaled}}` |
| `inspectProcess(token)` | `{pid, creation, imagePath, signaled}` |
| `pollExit(token)` | `{signaled, exitCode}`; exitCode is null while pending |
| `closeFile(token)` / `closeProcess(token)` | `{closed, error}`; error is null on success |
| `dispose()` | `{closed, errors:[{kind,index,error}]}`; repeat calls retain the same close outcome |

`pid` is an exact nonzero uint32 Number. `creation` is unsigned BigInt containing
the native FILETIME integer in 100ns units. `size` is unsigned BigInt. `volumeId`
is 16 lowercase hexadecimal digits of the 64-bit volume serial, most significant
byte first; `fileId` is 32 lowercase hexadecimal digits of Windows' 16 file-ID
bytes in native array order; `sha256` is 64 lowercase hexadecimal digits. Paths
are UTF-16 strings, bounded to 4096 code units. Process image paths preserve the
native QueryFullProcessImageNameW result; normalization and profile comparison
belong to the JS owner. File paths remove the `\\?\` prefix from the actual
GetFinalPathNameByHandleW result and retain actual casing; chain comparisons use
Windows ordinal case-insensitive comparison.

Tokens are Node-API externals whose addresses are checked against the session's
three internal token locations before anything is dereferenced. They never expose
raw HANDLEs. Foreign tokens, wrong-kind tokens, closed tokens, close-failed tokens,
and disposed sessions reject use. The module does not trust object-shaped tokens.
Incorrect argument types/counts reject without acquiring resources. A correctly
typed open consumes one lifetime acquisition slot before OS validation: at most
one file attempt and two process attempts. Failure or close never restores a slot;
calling dispose never enables another attempt. The trusted JS owner, not this
module, ensures one session per authority; creating a new session is not a
permitted way to replace a failed qualification candidate.

## File and process facts

Files accept ordinary absolute paths on a fixed local drive. Relative, UNC,
extended/device paths, NUL, alternate streams, separators/aliases, reserved DOS
components, trailing dot/space, and reparse entries are rejected. Each ancestor
from the drive root through the final file is opened with OPEN_REPARSE_POINT,
checked for non-reparse/directory type and actual normalized path, and retained
while the file token lives. No write or delete sharing is granted on any retained
entry. Acquisition fails if existing handles conflict with this restriction. A
different resolved path (including a short-name or substituted-drive alias)
rejects the acquisition. Ancestors plus file are limited to 128 handles. These
retained handles prevent normal path replacement/reparse/write changes while
held; this is a trusted-user observation boundary, not a kernel adversary defense.

The final disk file is opened GENERIC_READ, hashed with Windows BCrypt SHA-256
using 64KiB reads, and limited to 256MiB. There is no signature or certificate
lookup. Its file identity/hash describes the held file, not a cryptographic
measurement of bytes already mapped into a running process. Qualification/profile
issuance is a separate trusted-owner operation. Hashing/Win32 identity calls are
synchronous; byte/path bounds do not promise a strict wall-clock I/O deadline.
The JS owner checks the original deadline before and after a call and must retain
and dispose a returned token even if the result arrived late.

Processes are opened exactly once using
`PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE`, non-inheritable. No later
operation reopens a PID. Creation time, image path and exit state always use that
retained handle. `pollExit` uses only `WaitForSingleObject(handle, 0)` and reads
GetExitCodeProcess only after WAIT_OBJECT_0. A signaled process may legitimately
return exit code 259 (STILL_ACTIVE); that code does not determine liveness. Errors
throw and never turn into signaled or pending success. Initial inspect failures
keep partial handles owned for cleanup. `inspectProcess` also performs a zero-time
poll; its signaled flag does not independently prove timely exit or role/profile
membership. File identity and process identity do not grant companion authority.

## Cleanup and error ownership

OS acquisition/read/poll errors throw `ERR_CODEDB_OBSERVER_OS` with unsigned
`win32Code`. A BCrypt failure additionally carries the original unsigned
`ntStatus`; its Win32 code is ERROR_GEN_FAILURE unless an earlier file error took
precedence. Close receipts expose the original CloseHandle error or unsigned
BCrypt cleanup NTSTATUS as a Number (a CNG failure has its NTSTATUS high bit set).
Argument/token/capacity errors have separate `ERR_CODEDB_OBSERVER_*` codes.
Original pending JS exceptions are preserved.

Partial acquisitions are attached to the resource core before token/result
wrapping. A wrapper allocation failure explicitly closes the acquired resource;
failed cleanup remains owned and appears in dispose errors. An acquisition error
throws its first cause; cleanup errors remain separately available from dispose.
The bounded hash/provider/object storage stays attached to the file bundle until
close. If destroying a hash fails, its backing buffer and provider remain owned
instead of being freed under a live hash; other file/process handles still close.
All retained ancestor handles are independently attempted even after one failure,
and disposing a session attempts every remaining live file/process resource.

An explicit failed close is sticky: further polling/closing rejects that token;
dispose records the failure without retrying it, closes other resources once,
and never claims successful settlement. Repeated dispose creates only a receipt,
never another native resource. When the last JS owner/method/token is collected,
the resource core makes at most one final local release attempt for each remaining
resource. This fallback cannot amend explicit evidence and may still fail; no
timer, infinite retry, or successful process/service settlement is inferred.

## Source-only validation and later build boundary

`observer-core.h` is platform-neutral resource ownership with an injected close
callback. The adjacent C++ test source uses fake callback/resource IDs only and
covers lifetime limits, acquisition/close failure, kind/slot rejection, partial
and wrapping cleanup ownership, independent disposal, idempotence, and finalizer
fallback. It does not execute or qualify Node-API token/environment behavior,
Windows path semantics, actual access rights, CNG, or OS handles. The Windows thin
shell and those properties require later explicit compilation/loading/runtime
evidence. Do not describe written fake tests as passing native tests.

Later builds need the already selected Windows x64 MSVC/SDK and fixed Node headers
and node.lib, NAPI_VERSION=6, plus system bcrypt.lib. There is no node-gyp/npm/FFI,
new dependency acquisition, or tool installation here. Do not put build outputs in
this directory; use a fresh approved persistent build-root run. No build command
or binary is supplied by this offline slice.

The module contains no spawn, process termination, Job, thread, timer, networking,
signature validation, or business dispatch. Original ChildProcess termination,
discovery/topology, original deadlines, sticky profile decisions and evidence
publication remain the parent owners' responsibilities. Closing a local handle
does not imply process exit, transport close, or service quiescence.
