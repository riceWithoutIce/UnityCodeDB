#ifndef CODEDB_COMPANION_SPAWN_SEAM_WIN32_H
#define CODEDB_COMPANION_SPAWN_SEAM_WIN32_H
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0602
#endif
#include <windows.h>
#include "spawn-seam-core.h"

namespace codedb_spawn_seam_win32 {
namespace core = codedb_spawn_seam;
// Injectable Win32 calls for C++ fake tests. No OS calls at initialization.
struct Api {
  decltype(&::CloseHandle) close = ::CloseHandle;
  decltype(&::CreateFileW) file = ::CreateFileW;
  decltype(&::CreatePipe) pipe = ::CreatePipe;
  decltype(&::SetHandleInformation) inherit = ::SetHandleInformation;
  decltype(&::InitializeProcThreadAttributeList) init = ::InitializeProcThreadAttributeList;
  decltype(&::UpdateProcThreadAttribute) update = ::UpdateProcThreadAttribute;
  decltype(&::DeleteProcThreadAttributeList) destroy = ::DeleteProcThreadAttributeList;
  decltype(&::CreateProcessW) create = ::CreateProcessW;
  decltype(&::GetProcessTimes) times = ::GetProcessTimes;
  decltype(&::QueryFullProcessImageNameW) image = ::QueryFullProcessImageNameW;
  decltype(&::WaitForSingleObject) wait = ::WaitForSingleObject;
  decltype(&::GetExitCodeProcess) exit = ::GetExitCodeProcess;
  decltype(&::PeekNamedPipe) peek = ::PeekNamedPipe;
  decltype(&::ReadFile) read = ::ReadFile;
  decltype(&::TerminateProcess) terminate = ::TerminateProcess;
};
struct Identity { DWORD pid = 0; std::uint64_t creation = 0; wchar_t image_path[core::max_path_units + 1]{}; };
struct PollResult { bool signaled = false; DWORD exit_code = 0; };
struct ReadResult { bool eof = false; DWORD bytes = 0; };
std::uint32_t release(void* api, core::Resource);
core::Error create(const core::Request&, const Api&, core::Session&, Identity&);
core::Error poll(const Api&, const core::Session&, PollResult&);
core::Error read_pipe(const Api&, core::Session&, core::Kind, void*, std::size_t, ReadResult&);
core::Error terminate_once(const Api&, core::Session&);
// Signal + two broken-pipe EOFs, not Node close or service quiescence.
// dispose/close receipts are separate evidence and require explicit owner work.
core::Error streams_and_exit(const Api&, const core::Session&, bool&);
}
#endif
