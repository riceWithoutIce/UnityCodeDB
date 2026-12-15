using System;
using System.Diagnostics;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Threading;

namespace Rice.AI.Codedb.Editor
{
    internal interface IAICodedbOwnerPipeConnection
    {
        Task AcceptAsync();
        Task<int> ReadAsync(byte[] bytes, int offset, int count);
        Task WriteAsync(byte[] bytes, int offset, int count);
        Task FlushAsync();
        int ClientProcessId();
        void Close();
    }
    internal interface IAICodedbOwnerPipeCloseCompletion
    {
        Task Closed { get; }
    }
    internal interface IAICodedbOwnerPipeSystem
    {
        long Now { get; }
        long Frequency { get; }
        IAICodedbOwnerPipeConnection CreateCurrentUserServer(string fixedName);
        Task Delay(int milliseconds);
    }

    // Single original byte pipe. Public timeouts close admission but retain the
    // actual accept/read/write tasks until they have really ended.
    internal sealed class AICodedbWindowsOwnerControlServer : IAICodedbParentControlServer, IAICodedbParentControlLifecycle
    {
        internal static Action<string> NativePipeTestHook { get; set; }
        const int MaxFrame = 8192, MaxBody = 8188;
        readonly object gate = new object();
        readonly IAICodedbOwnerPipeSystem system;
        readonly IAICodedbOwnerPipeConnection pipe;
        readonly long startupDeadline;
        readonly int frameMs, sendMs;
        readonly TaskCompletionSource<bool> bound = Completion();
        readonly TaskCompletionSource<bool> settled = Completion();
        Task pipeClosed = Task.CompletedTask;
        TaskCompletionSource<bool> phaseChanged = Completion();
        readonly Task originalAccept;
        Task originalRead, originalWrite;
        Task<int> childExit;
        int childPid;
        bool idle, releaseBegan, closed, closeFinished;
        long releaseDeadline;
        Exception closeFailure;
        Exception firstFailure;
        int pendingIo;
        static TaskCompletionSource<bool> Completion() { return new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously); }
        static SessionContractException Error(string code) { return new SessionContractException(code, "Original owner pipe: " + code); }

        internal AICodedbWindowsOwnerControlServer(string channelId, long originalStartupDeadline, int receiveFrameMs, int originalSendMs,
            IAICodedbOwnerPipeSystem trustedSystem = null)
        {
            if (channelId == null || channelId.Length != 32) throw Error("HOST_SCHEMA_INVALID");
            foreach (var c in channelId) if (!(c >= '0' && c <= '9' || c >= 'a' && c <= 'f')) throw Error("HOST_SCHEMA_INVALID");
            system = trustedSystem ?? new WindowsPipeSystem();
            if (system.Frequency < 1 || originalStartupDeadline <= system.Now || receiveFrameMs < 1 || originalSendMs < 1
                || receiveFrameMs > 300000 || originalSendMs > 300000) throw Error("DEADLINE_EXCEEDED");
            startupDeadline = originalStartupDeadline; frameMs = receiveFrameMs; sendMs = originalSendMs;
            pipe = system.CreateCurrentUserServer("codedb-owner-" + channelId) ?? throw Error("CAPABILITY_UNAVAILABLE");
            var closeCompletion = pipe as IAICodedbOwnerPipeCloseCompletion;
            pipeClosed = closeCompletion == null ? Task.CompletedTask : closeCompletion.Closed;
            pipeClosed.ContinueWith(t => { lock (gate) { if (t.IsFaulted) closeFailure = t.Exception.GetBaseException(); FinishSettlement(); } }, TaskScheduler.Default);
            originalAccept = Task.Run((Func<Task>)AcceptOriginalAsync);
            Observe(originalAccept);
            Within(originalAccept, PhaseCutoff).ContinueWith(t => { var ignored = t.Exception; }, TaskContinuationOptions.OnlyOnFaulted);
        }
        long After(int milliseconds) { return checked(system.Now + (long)Math.Ceiling(milliseconds * (double)system.Frequency / 1000)); }
        long PhaseCutoff()
        {
            lock (gate) { if (closed) throw firstFailure ?? Error("CLOSED"); return releaseBegan ? releaseDeadline : idle ? long.MaxValue : startupDeadline; }
        }
        void Live(long cutoff) { lock (gate) { if (closed) throw firstFailure ?? Error("CLOSED"); if(system.Now >= cutoff)throw Error("DEADLINE_EXCEEDED"); } }
        void Fail(Exception error) { lock(gate){if(firstFailure==null)firstFailure=error;}CloseOriginal(); }
        async Task AcceptOriginalAsync()
        {
            Live(startupDeadline); await Track(pipe.AcceptAsync()).ConfigureAwait(false); Live(startupDeadline);
            await bound.Task.ConfigureAwait(false); Live(startupDeadline);
            if (childExit.IsCompleted || pipe.ClientProcessId() != childPid) throw Error("AUTHENTICATION_FAILED");
        }
        void Observe(Task task)
        {
            task.ContinueWith(t => {
                if (t.IsFaulted || t.IsCanceled) Fail(t.Exception==null?Error("CLOSED"):t.Exception.GetBaseException());
                lock (gate) FinishSettlement();
            }, TaskScheduler.Default);
        }
        void FinishSettlement()
        {
            if (!closed || !closeFinished || originalAccept != null && !originalAccept.IsCompleted
                || originalRead != null && !originalRead.IsCompleted || originalWrite != null && !originalWrite.IsCompleted || pendingIo != 0 || !pipeClosed.IsCompleted) return;
            if (pipeClosed.IsFaulted) { settled.TrySetException(pipeClosed.Exception.GetBaseException()); return; }
            if (closeFailure == null) settled.TrySetResult(true); else settled.TrySetException(closeFailure);
        }
        async Task<T> Within<T>(Task<T> original, Func<long> cutoff)
        {
            for (;;) {
                // Subscribe before reading the phase cutoff, so a concurrent
                // Stop cannot land between the cutoff read and notification.
                Task changed; lock (gate) changed = phaseChanged.Task;
                long limit;
                try { limit = cutoff(); Live(limit); }
                catch (Exception error) { Fail(error); throw; }
                if (original.IsCompleted) return await Deliver(original,cutoff).ConfigureAwait(false);
                var remaining = limit == long.MaxValue ? 1000 : Math.Max(1, (int)Math.Min(1000, Math.Ceiling((limit - system.Now) * 1000.0 / system.Frequency)));
                var delay = system.Delay(remaining);
                var winner = await Task.WhenAny(original, delay, changed).ConfigureAwait(false);
                if (winner == original) {
                    return await Deliver(original,cutoff).ConfigureAwait(false);
                }
                if (winner == delay) await delay.ConfigureAwait(false);
            }
        }
        async Task<T> Deliver<T>(Task<T> original,Func<long> cutoff)
        {try{var value=await original.ConfigureAwait(false);Live(cutoff());return value;}catch(Exception error){Fail(error);throw;}}
        async Task Within(Task original, Func<long> cutoff)
        { await Within(Complete(original), cutoff).ConfigureAwait(false); }
        static async Task<bool> Complete(Task original) { await original.ConfigureAwait(false); return true; }
        Task Track(Task original)
        {
            if (original == null) throw Error("BACKEND_UNAVAILABLE");
            lock (gate) pendingIo++;
            original.ContinueWith(t => { var ignored=t.Exception; lock(gate){ pendingIo--; FinishSettlement(); } }, TaskScheduler.Default);
            return original;
        }
        Task<int> Track(Task<int> original) { Track((Task)original); return original; }
        void Changed() { var previous=phaseChanged;phaseChanged=Completion();previous.TrySetResult(true); }

        public void BindOriginalChild(int originalPid, Task<int> originalExit)
        {
            lock (gate) {
                if (closed || childExit != null || originalPid < 1 || originalExit == null || originalExit.IsCompleted) throw Error("BINDING_CONFLICT");
                childPid = originalPid; childExit = originalExit; bound.TrySetResult(true);
                // Actual original process exit revokes this pipe; it is not a
                // normal release receipt and never frees the project claim.
                originalExit.ContinueWith(t => { var ignored=t.Exception;Fail(Error("OWNER_CONTROL_CLOSED")); }, TaskScheduler.Default);
            }
        }
        public void BeginServiceIdle()
        { lock (gate) { if (closed || idle || !originalAccept.IsCompleted || originalAccept.IsFaulted || originalAccept.IsCanceled || system.Now >= startupDeadline) throw Error("BINDING_CONFLICT"); idle = true; Changed(); } }
        public void BeginReleaseObservation(long originalCutoff)
        { lock (gate) { if (closed || releaseBegan || originalCutoff <= system.Now) throw Error("BINDING_CONFLICT");
            // Stop may race original authentication. It must not renew that
            // unfinished startup, nor may its later idle transition widen Stop.
            releaseDeadline = idle ? originalCutoff : Math.Min(startupDeadline, originalCutoff); releaseBegan = true; Changed(); } }

        public Task<byte[]> ReadFrameAsync()
        {
            lock (gate) {
                if (closed) throw firstFailure ?? Error("CLOSED"); if (originalRead != null && !originalRead.IsCompleted) throw Error("BUSY");
                if(originalRead!=null&&(originalRead.IsFaulted||originalRead.IsCanceled)){Fail(originalRead.Exception==null?Error("CLOSED"):originalRead.Exception.GetBaseException());throw firstFailure;}
                var task = Task.Run((Func<Task<byte[]>>)ReadOriginalAsync); originalRead = task; Observe(task);
                return Within(task, PhaseCutoff);
            }
        }
        async Task<byte[]> ReadOriginalAsync()
        {
            await originalAccept.ConfigureAwait(false); Live(PhaseCutoff());
            var prefix = new byte[4];
            // Idle may wait indefinitely for its FIRST byte; only then starts
            // the original non-renewable frame assembly cutoff.
            if (await Track(pipe.ReadAsync(prefix, 0, 1)).ConfigureAwait(false) != 1) throw Error("OWNER_CONTROL_CLOSED");
            var frameCutoff = Math.Min(PhaseCutoff(), After(frameMs)); Live(frameCutoff);
            await ReadRemaining(prefix, 1, 3, frameCutoff).ConfigureAwait(false);
            var size = (uint)prefix[0] << 24 | (uint)prefix[1] << 16 | (uint)prefix[2] << 8 | prefix[3];
            if (size < 1 || size > MaxBody) throw Error("HOST_SCHEMA_INVALID");
            var frame = new byte[(int)size + 4]; Buffer.BlockCopy(prefix, 0, frame, 0, 4);
            await ReadRemaining(frame, 4, (int)size, frameCutoff).ConfigureAwait(false); return frame;
        }
        async Task ReadRemaining(byte[] bytes, int offset, int count, long frameCutoff)
        {
            while (count > 0) {
                var cutoff = Math.Min(frameCutoff, PhaseCutoff()); Live(cutoff);
                var n = await Within(Track(pipe.ReadAsync(bytes, offset, count)), () => Math.Min(frameCutoff, PhaseCutoff())).ConfigureAwait(false);
                Live(Math.Min(frameCutoff, PhaseCutoff()));
                if (n < 1 || n > count) throw Error("OWNER_CONTROL_CLOSED"); offset += n; count -= n;
            }
        }
        public Task WriteFrameAsync(byte[] frame)
        {
            if (frame == null || frame.Length < 5 || frame.Length > MaxFrame) throw Error("HOST_SCHEMA_INVALID");
            var size = (uint)frame[0] << 24 | (uint)frame[1] << 16 | (uint)frame[2] << 8 | frame[3];
            if (size < 1 || size > MaxBody || frame.Length != size + 4) throw Error("HOST_SCHEMA_INVALID");
            lock (gate) {
                if (closed) throw firstFailure ?? Error("CLOSED"); if (originalWrite != null && !originalWrite.IsCompleted) throw Error("BUSY");
                if(originalWrite!=null&&(originalWrite.IsFaulted||originalWrite.IsCanceled)){Fail(originalWrite.Exception==null?Error("CLOSED"):originalWrite.Exception.GetBaseException());throw firstFailure;}
                var bytes = (byte[])frame.Clone(); var cutoff = Math.Min(PhaseCutoff(), After(sendMs)); Live(cutoff);
                originalWrite = Task.Run(async () => {
                    await originalAccept.ConfigureAwait(false); Live(cutoff);
                    await Track(pipe.WriteAsync(bytes, 0, bytes.Length)).ConfigureAwait(false); Live(cutoff);
                    await Track(pipe.FlushAsync()).ConfigureAwait(false); Live(cutoff);
                });
                Observe(originalWrite); return Within(originalWrite, () => Math.Min(cutoff, PhaseCutoff()));
            }
        }
        public Task CloseOriginal()
        {
            lock (gate) {
                if (closed) return settled.Task; closed = true;
                Changed();
                bound.TrySetException(Error("CLOSED"));
            }
            Task.Run(() => {
                try { pipe.Close(); } catch (Exception error) { lock (gate) closeFailure = error; }
                lock (gate) { closeFinished = true; FinishSettlement(); }
            });
            return settled.Task;
        }
        public Task Settlement { get { return settled.Task; } }

        sealed class WindowsPipeSystem : IAICodedbOwnerPipeSystem
        {
            public long Now { get { return Stopwatch.GetTimestamp(); } }
            public long Frequency { get { return Stopwatch.Frequency; } }
            public Task Delay(int milliseconds) { return Task.Delay(milliseconds); }
            public IAICodedbOwnerPipeConnection CreateCurrentUserServer(string fixedName)
            {
                if (Environment.OSVersion.Platform != PlatformID.Win32NT) throw Error("CAPABILITY_UNAVAILABLE");
                // Unity's Mono implementation of PipeOptions.CurrentUserOnly calls
                // WindowsIdentity.Owner, which is a NotImplementedException in the
                // shipped System.Core. Build the equivalent explicit current-user
                // ACL natively, then use Mono's supported SafePipeHandle path.
                return new NativeWindowsPipe(NativeCurrentUserPipe.Create(fixedName, MaxFrame));
            }
        }

        internal static NativeWindowsPipe CreateMcpDeliveryPipe(string fixedName, int maxFrame)
        {
            if (Environment.OSVersion.Platform != PlatformID.Win32NT) throw Error("CAPABILITY_UNAVAILABLE");
            return new NativeWindowsPipe(NativeCurrentUserPipe.Create(fixedName, maxFrame, localFirstInstance: true), reusable: true);
        }

        static class NativeCurrentUserPipe
        {
            const uint TokenQuery = 0x0008, TokenUser = 1, ErrorInsufficientBuffer = 122;
            const uint PipeAccessDuplex = 0x00000003, FileFlagFirstPipeInstance = 0x00080000;
            const uint PipeRejectRemoteClients = 0x00000008;
            const uint PipeTypeByte = 0, PipeReadModeByte = 0, PipeWait = 0;
            static readonly IntPtr InvalidHandleValue = new IntPtr(-1);

            [StructLayout(LayoutKind.Sequential)] struct SecurityAttributes { public int Length; public IntPtr Descriptor; public int Inherit; }
            [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr GetCurrentProcess();
            [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
            [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, uint kind, IntPtr data, int length, out int returned);
            [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertSidToStringSidW(IntPtr sid, out IntPtr stringSid);
            [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string sddl, uint revision, out IntPtr descriptor, out int length);
            [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateNamedPipeW(string name, uint openMode, uint pipeMode, uint maxInstances, uint outBuffer, uint inBuffer, uint timeout, ref SecurityAttributes attributes);
            [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr LocalFree(IntPtr memory);
            [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr handle);

            internal static IntPtr Create(string fixedName, int maxFrame, bool localFirstInstance = false)
            {
                IntPtr token = IntPtr.Zero, sidBuffer = IntPtr.Zero, descriptor = IntPtr.Zero, sidText = IntPtr.Zero, handle = InvalidHandleValue;
                try {
                    if (!OpenProcessToken(GetCurrentProcess(), TokenQuery, out token)) throw Error("CAPABILITY_UNAVAILABLE");
                    int required;
                    GetTokenInformation(token, TokenUser, IntPtr.Zero, 0, out required);
                    if (required < 1) throw Error("CAPABILITY_UNAVAILABLE");
                    sidBuffer = Marshal.AllocHGlobal(required);
                    if (!GetTokenInformation(token, TokenUser, sidBuffer, required, out required)) throw Error("CAPABILITY_UNAVAILABLE");
                    var sid = Marshal.ReadIntPtr(sidBuffer);
                    if (!ConvertSidToStringSidW(sid, out sidText)) throw Error("CAPABILITY_UNAVAILABLE");
                    var sidString = Marshal.PtrToStringUni(sidText);
                    var sddl = "O:" + sidString + "D:P(A;;GA;;;" + sidString + ")";
                    int descriptorLength;
                    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out descriptor, out descriptorLength)) throw Error("CAPABILITY_UNAVAILABLE");
                    var attributes = new SecurityAttributes { Length = Marshal.SizeOf(typeof(SecurityAttributes)), Descriptor = descriptor, Inherit = 0 };
                    var openMode = PipeAccessDuplex | (localFirstInstance ? FileFlagFirstPipeInstance : 0);
                    var pipeMode = PipeTypeByte | PipeReadModeByte | PipeWait | (localFirstInstance ? PipeRejectRemoteClients : 0);
                    handle = CreateNamedPipeW("\\\\.\\pipe\\" + fixedName, openMode,
                        pipeMode, 1, (uint)maxFrame, (uint)maxFrame, 0, ref attributes);
                    if (handle == InvalidHandleValue) throw Error("CAPABILITY_UNAVAILABLE");
                    var owned = handle; handle = IntPtr.Zero;
                    return owned;
                } finally {
                    if (sidText != IntPtr.Zero) LocalFree(sidText);
                    if (descriptor != IntPtr.Zero) LocalFree(descriptor);
                    if (sidBuffer != IntPtr.Zero) Marshal.FreeHGlobal(sidBuffer);
                    if (token != IntPtr.Zero) CloseHandle(token);
                    if (handle != IntPtr.Zero && handle != InvalidHandleValue) CloseHandle(handle);
                }
            }
        }
        internal sealed class NativeWindowsPipe : IAICodedbOwnerPipeConnection, IAICodedbOwnerPipeCloseCompletion
        {
            sealed class Operation
            {
                internal IntPtr Thread;
                internal bool Submitted;
                internal readonly TaskCompletionSource<bool> Done = Completion();
            }
            readonly IntPtr handle;
            readonly bool reusable;
            readonly object ioGate = new object();
            readonly List<Operation> operations = new List<Operation>();
            readonly TaskCompletionSource<bool> closedCompletion = Completion();
            bool closed, handleClosed;
            internal NativeWindowsPipe(IntPtr pipeHandle, bool reusable = false)
            {
                handle = pipeHandle;
                this.reusable = reusable;
            }
            public Task Closed { get { return closedCompletion.Task; } }

            Operation Register()
            {
                lock (ioGate) {
                    if (closed) throw Error("CLOSED");
                    var operation = new Operation { Thread = OpenThread(ThreadTerminate, false, GetCurrentThreadId()) };
                    if (operation.Thread == IntPtr.Zero) throw Error("CAPABILITY_UNAVAILABLE");
                    operations.Add(operation); return operation;
                }
            }
            void Submit(Operation operation)
            {
                lock (ioGate) { if (closed) throw Error("CLOSED"); operation.Submitted = true; }
            }
            void Finish(Operation operation)
            {
                lock (ioGate) {
                    if (!operations.Remove(operation)) return;
                    CloseHandle(operation.Thread);
                    operation.Done.TrySetResult(true);
                }
            }
            Exception PeerIoError(int code)
            {
                if (reusable && (code == 109 || code == 232 || code == 233 || code == 995))
                    return new IOException("MCP delivery peer disconnected.");
                return Error("BACKEND_UNAVAILABLE");
            }
            public Task AcceptAsync()
            {
                return Task.Run(() =>
                {
                    var operation = Register();
                    try
                    {
                        NativePipeTestHook?.Invoke("registered");
                        Submit(operation);
                        if (!ConnectNamedPipe(handle, IntPtr.Zero))
                        {
                            var error = Marshal.GetLastWin32Error();
                            if (error != 535 && (reusable || error != 995)) throw PeerIoError(error);
                        }
                    }
                    finally { Finish(operation); }
                });
            }
            public Task<int> ReadAsync(byte[] bytes, int offset, int count) { return Task.Run(() => { var op = Register(); NativePipeTestHook?.Invoke("registered"); var pin = GCHandle.Alloc(bytes, GCHandleType.Pinned); try { Submit(op); int read; if (!ReadFile(handle, IntPtr.Add(pin.AddrOfPinnedObject(), offset), count, out read, IntPtr.Zero)) throw Error("BACKEND_UNAVAILABLE"); return read; } finally { pin.Free(); Finish(op); } }); }
            public Task WriteAsync(byte[] bytes, int offset, int count)
            {
                return Task.Run(() =>
                {
                    var operation = Register();
                    var pinned = default(GCHandle);
                    try
                    {
                        NativePipeTestHook?.Invoke("registered");
                        pinned = GCHandle.Alloc(bytes, GCHandleType.Pinned);
                        Submit(operation);
                        int written;
                        if (!WriteFile(handle, IntPtr.Add(pinned.AddrOfPinnedObject(), offset), count, out written, IntPtr.Zero))
                            throw PeerIoError(Marshal.GetLastWin32Error());
                        if (written != count) throw Error("BACKEND_UNAVAILABLE");
                    }
                    finally
                    {
                        if (pinned.IsAllocated) pinned.Free();
                        Finish(operation);
                    }
                });
            }
            public Task FlushAsync()
            {
                return Task.Run(() =>
                {
                    var operation = Register();
                    try
                    {
                        NativePipeTestHook?.Invoke("registered");
                        Submit(operation);
                        if (!FlushFileBuffers(handle)) throw PeerIoError(Marshal.GetLastWin32Error());
                    }
                    finally { Finish(operation); }
                });
            }
            internal void CancelPeerIo()
            {
                lock (ioGate)
                {
                    foreach (var operation in operations)
                    {
                        if (!operation.Submitted) continue;
                        if (!CancelSynchronousIo(operation.Thread) && Marshal.GetLastWin32Error() != 1168)
                            throw Error("BACKEND_UNAVAILABLE");
                    }
                }
            }
            internal void DisconnectPeer()
            {
                lock (ioGate)
                {
                    if (closed) return;
                    if (!DisconnectNamedPipe(handle))
                    {
                        var error = Marshal.GetLastWin32Error();
                        if (error != 233) throw Error("BACKEND_UNAVAILABLE");
                    }
                }
            }
            public int ClientProcessId()
            {
                lock (ioGate) {
                    if (closed) throw Error("CLOSED");
                    uint pid; if (!GetNamedPipeClientProcessId(handle, out pid) || pid > int.MaxValue) throw Error("AUTHENTICATION_FAILED");
                    return (int)pid;
                }
            }
            public void Close()
            {
                lock (ioGate) { if (closed) return; closed = true; }
                Task.Run(CancelUntilSettled);
            }
            async Task CancelUntilSettled()
            {
                for (;;) {
                    Operation[] current;
                    lock (ioGate) {
                        current = operations.ToArray();
                        if (current.Length == 0) {
                            if (!handleClosed) {
                                NativePipeTestHook?.Invoke("before-final-close");
                                if (!DisconnectNamedPipe(handle)) { var error = Marshal.GetLastWin32Error(); if (error != 233 && error != 6) closeFailure = Error("BACKEND_UNAVAILABLE"); }
                                if (!CloseHandle(handle)) closeFailure = Error("BACKEND_UNAVAILABLE");
                                handleClosed = true;
                                if (closeFailure == null) closedCompletion.TrySetResult(true); else closedCompletion.TrySetException(closeFailure);
                            }
                            return;
                        }
                    }
                    foreach (var operation in current) {
                        lock (ioGate) {
                            if (!operations.Contains(operation) || operation.Done.Task.IsCompleted || !operation.Submitted) continue;
                            if (!CancelSynchronousIo(operation.Thread)) { var error = Marshal.GetLastWin32Error(); if (error != 1168) closeFailure = Error("BACKEND_UNAVAILABLE"); }
                            if (!CancelIoEx(handle, IntPtr.Zero)) { var error = Marshal.GetLastWin32Error(); if (error != 1168) closeFailure = Error("BACKEND_UNAVAILABLE"); }
                        }
                    }
                    lock (ioGate) {
                        if (operations.Count != 0 && !DisconnectNamedPipe(handle)) { var error = Marshal.GetLastWin32Error(); if (error != 233 && error != 6) closeFailure = Error("BACKEND_UNAVAILABLE"); }
                    }
                    await Task.Delay(1).ConfigureAwait(false);
                }
            }
            Exception closeFailure;
            const uint ThreadTerminate = 0x0001;
            [DllImport("kernel32.dll", SetLastError = true)] static extern uint GetCurrentThreadId();
            [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenThread(uint access, bool inherit, uint threadId);
            [DllImport("kernel32.dll", SetLastError = true)] static extern bool CancelSynchronousIo(IntPtr thread);
            [DllImport("kernel32.dll", SetLastError = true)] static extern bool CancelIoEx(IntPtr pipe, IntPtr overlapped);
            [DllImport("kernel32.dll", SetLastError = true)] static extern bool DisconnectNamedPipe(IntPtr pipe);
            [DllImport("kernel32.dll", SetLastError = true)] static extern bool ConnectNamedPipe(IntPtr pipe, IntPtr overlapped);
            [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadFile(IntPtr pipe, IntPtr bytes, int count, out int read, IntPtr overlapped);
            [DllImport("kernel32.dll", SetLastError = true)] static extern bool WriteFile(IntPtr pipe, IntPtr bytes, int count, out int written, IntPtr overlapped);
            [DllImport("kernel32.dll", SetLastError = true)] static extern bool FlushFileBuffers(IntPtr pipe);
            [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetNamedPipeClientProcessId(IntPtr pipe, out uint pid);
            [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr pipe);
        }
    }
}
