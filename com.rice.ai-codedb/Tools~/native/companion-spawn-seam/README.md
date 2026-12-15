# Native spawn seam — offline source

This isolated C++ seam is for the fixed Windows x64 qualification experiment.
It has no product imports or consumer registration. There is no Node addon
wrapper, launcher executable, new background owner, or authority here. The
trusted future experiment owner must pin the executable, cwd, fixture bytes,
and environment before calling it. Syntax checks do not prove file identity,
non-reparse paths, signature qualification, or executable authenticity.

## Inputs and ownership

`Request` contains executable/cwd strings, up to 16 argv strings, an explicit
environment (up to 16 sorted uppercase ASCII NAME=value entries), and the
three fixed option values: shell=false, detached=false, windows_hide=true.
No parent environment is inherited. Strings are UTF-16 without embedded NULs;
paths are ordinary local absolute paths, at most 4096 code units. Device, UNC,
dot/empty/reserved components, alternate streams and trailing dot/space reject.
The quoted CRT command is at most 32766 code units excluding its terminator;
the environment is at most 32767 including its double NUL. Both are prepared
before acquiring handles. The C++ API consumes owning strings/vectors, never
an unchecked pointer/length pair or an externally supplied raw command line.

The native `Session` is a noncopyable C++ owner, not a JS token. Each instance
permits one lifetime create attempt; local acquisition failure does not restore
that slot. A later adapter must not turn new sessions into retries. The trusted
internal acquisition path attaches handles immediately to seven fixed slots:
NUL stdin, stdout/stderr parent write copies, stdout/stderr read ends, original
thread and original process. No fallible slot transfer follows creation.

`CreateProcessW` uses STARTUPINFOEXW, STARTF_USESTDHANDLES and the exact flags
EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT.
Only NUL stdin and the two write ends cross the HANDLE_LIST inheritance boundary;
parent read ends have HANDLE_FLAG_INHERIT removed. This preserves the existing
ignore/pipe/pipe endpoint roles; it does not substitute Node streams/events.

After creation, the process/thread enter ownership before parent write copies
close or identity queries occur. All three child-end copies get a close attempt
even if one fails. A post-create error retains the original process and read
ends for the caller's containment work. Pre-create failure independently attempts
all acquired local closes and destroys an initialized attribute list. Each close
failure is sticky and appears in repeated dispose receipts, with no retry in a
destructor. Dispose releases local handles; it never proves or causes child exit.

## Observation and containment

`poll` uses the held process handle with WaitForSingleObject(handle,0), then
GetExitCodeProcess only after signal. Code 259 may be a real exit code.
`read_pipe` has one internal reader, peeks availability, and reads at most 64KiB
per call. Each stream is capped at 4MiB over its lifetime. An empty pipe is pending;
only ERROR_BROKEN_PIPE records EOF. Other errors stay errors. The caller alternates
both streams and preserves returned raw bytes, original deadline and all faults.

`terminate_once` makes at most one request on the held original process handle,
with exit code 193. It never discovers or reopens a PID, kills a process tree,
or targets a companion/VCTIP. Success is only request acceptance: the owner
must separately poll original signal and retain stream/cleanup evidence.

`streams_and_exit` is true only after process signal and both pipe EOFs. The
explicit dispose receipt is separate. These three facts are native observations,
not Node ChildProcess exit/close events, service quiescence, or descendant proof.
There is no clock/timer/automatic termination. OS calls have bounded inputs but
no promised hard I/O deadline; the future parent must enforce its original budget.

## Evidence and validation

The JS offline harness executes request preparation, an independent CRT parser
round-trip oracle, and boundary/rejection tests. It never calls C++ or imports
child_process/FFI/addons. Its PASS applies only to those JS preparation tests.
The C++ fake source calls the real C++ seam with injected Win32 callbacks, covering
acquisition failures, sticky close errors, creation flags/handle inheritance,
single creation/termination, original-handle signal and pipe EOF/capacity.
C++ tests are written but NOT compiled or executed in this slice.

There is no demonstrated advantage over Node's existing CREATE_NO_WINDOW mapping.
Actual pipes, Win32 flags, process exit and absence of conhost remain UNPROVEN.
A later fresh POC requires its own exact command/input/deadline/cleanup card and
authorization. Provider, Unity/MCP, signature qualification and consumers remain
outside this source delivery.
