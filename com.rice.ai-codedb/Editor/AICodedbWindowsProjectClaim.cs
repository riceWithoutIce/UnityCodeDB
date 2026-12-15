using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    internal enum AICodedbMutexWait { TimedOut, Acquired, Abandoned }
    // Trusted local primitive injection only; neither this interface nor SID
    // values are accepted from launch/session JSON or ambient configuration.
    internal interface IAICodedbWindowsClaimMutex : IDisposable
    {
        AICodedbMutexWait Wait(int milliseconds);
        void Release();
    }
    internal interface IAICodedbWindowsClaimSystem
    {
        long Now { get; }
        long Frequency { get; }
        string CurrentUserSid();
        IAICodedbWindowsClaimMutex CreateMutex(string name);
    }

    // A Windows Mutex is thread-affine. One dedicated original background
    // thread creates, waits, holds, releases and closes its native handle.
    // In particular no continuation after await calls ReleaseMutex.
    internal sealed class AICodedbWindowsProjectClaim : IAICodedbParentUnspawnedClaim
    {
        internal const string OriginalClaimKey = "CodeDB.OriginalWindowsProjectClaim";
        readonly object gate = new object();
        readonly string project;
        readonly long deadline;
        readonly IAICodedbWindowsClaimSystem system;
        readonly AutoResetEvent releaseSignal = new AutoResetEvent(false);
        readonly TaskCompletionSource<AICodedbWindowsProjectClaim> acquired = Completion<AICodedbWindowsProjectClaim>();
        readonly TaskCompletionSource<bool> settlement = Completion<bool>();
        bool nativeHeld, releaseRequested, abandoned;
        string state = "Waiting", failure;
        string mutexName;
        int ownerThread;

        static TaskCompletionSource<T> Completion<T>()
        { return new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously); }
        static SessionContractException Error(string code)
        { return new SessionContractException(code, "Original Windows project claim: " + code); }
        AICodedbWindowsProjectClaim(string identity, long originalDeadline, IAICodedbWindowsClaimSystem originalSystem)
        { project = identity; deadline = originalDeadline; system = originalSystem; }

        internal static Task<AICodedbWindowsProjectClaim> AcquireAsync(string projectIdentity, long originalDeadline,
            IAICodedbWindowsClaimSystem originalSystem = null)
        {
            if (projectIdentity == null || !Regex.IsMatch(projectIdentity, @"\Asha256:[0-9a-f]{64}\z"))
                throw Error("BINDING_CONFLICT");
            var primitives = originalSystem ?? new NativeSystem();
            if (primitives.Frequency <= 0 || primitives.Now >= originalDeadline) throw Error("DEADLINE_EXCEEDED");
            var claim = new AICodedbWindowsProjectClaim(projectIdentity, originalDeadline, primitives);
            var thread = new Thread(claim.RunOriginal) { IsBackground = true, Name = "CodeDB project claim" };
            try { thread.Start(); }
            catch (Exception e) { claim.releaseSignal.Dispose(); claim.acquired.TrySetException(e); claim.settlement.TrySetException(e); }
            return claim.acquired.Task;
        }
        // Exceptions retain the exact original responsibility after a late
        // acquire. No PID, serialized state or second mutex can reconstruct it.
        internal static AICodedbWindowsProjectClaim RetainedFrom(Exception error)
        { return error == null ? null : error.Data[OriginalClaimKey] as AICodedbWindowsProjectClaim; }
        Exception Retain(Exception error)
        { error.Data[OriginalClaimKey] = this; return error; }
        bool Expired { get { return system.Now >= deadline; } }
        int WaitMilliseconds()
        {
            var remaining = deadline - system.Now;
            if (remaining <= 0) throw Error("DEADLINE_EXCEEDED");
            return (int)Math.Max(1, Math.Min(50, Math.Ceiling(remaining * 1000.0 / system.Frequency)));
        }
        void RunOriginal()
        {
            IAICodedbWindowsClaimMutex original = null;
            Exception first = null;
            try
            {
                ownerThread = Thread.CurrentThread.ManagedThreadId;
                if (Expired) throw Error("DEADLINE_EXCEEDED");
                var sid = system.CurrentUserSid();
                if (Expired) throw Error("DEADLINE_EXCEEDED");
                // SID comes from the original process token; validate its exact
                // bounded numeric shape before using it in a kernel object name.
                if (sid == null || sid.Length > 184 || !Regex.IsMatch(sid, @"\AS-1-(?:[0-9]{1,15})(?:-[0-9]{1,10}){1,15}\z"))
                    throw Error("CAPABILITY_UNAVAILABLE");
                using (var sha = SHA256.Create())
                    mutexName = @"Global\CodeDB.Supervisor." + Hex(sha.ComputeHash(Encoding.UTF8.GetBytes(sid + "\0" + project)));
                original = system.CreateMutex(mutexName);
                if (original == null) throw Error("CAPABILITY_UNAVAILABLE");
                while (true)
                {
                    var wait = original.Wait(WaitMilliseconds());
                    if (wait == AICodedbMutexWait.TimedOut) continue;
                    if (wait != AICodedbMutexWait.Acquired && wait != AICodedbMutexWait.Abandoned) throw Error("CAPABILITY_UNAVAILABLE");
                    lock (gate) { nativeHeld = true; abandoned = wait == AICodedbMutexWait.Abandoned; state = "Held"; }
                    break;
                }
                if (Expired)
                {
                    first = Retain(Error("DEADLINE_EXCEEDED"));
                    lock (gate) { state = "HeldAfterDeadline"; failure = "DEADLINE_EXCEEDED"; }
                    acquired.TrySetException(first);
                }
                else acquired.TrySetResult(this);
                // An expired public acquire never releases a lock that was
                // actually acquired. The trusted owner still holds this claim
                // via the retained exception until its explicit release call.
                releaseSignal.WaitOne();
                original.Release();
                lock (gate) { nativeHeld = false; state = "Released"; }
            }
            catch (Exception e)
            {
                first = first ?? Retain(e);
                lock (gate) { state = "Failed"; failure = (e as SessionContractException)?.Code ?? "BACKEND_UNAVAILABLE"; }
                acquired.TrySetException(first);
            }
            finally
            {
                try { if (original != null) original.Dispose(); }
                catch (Exception e) { first = first ?? Retain(e); lock (gate) { state = "Failed"; failure = "BACKEND_UNAVAILABLE"; } }
                releaseSignal.Dispose();
                if (first == null) settlement.TrySetResult(true); else settlement.TrySetException(first);
            }
        }
        public Task ReleaseAfterOriginalAttachmentAsync()
        { return ReleaseOriginal(false); }
        public Task ReleaseWithoutChildAsync()
        { return ReleaseOriginal(true); }
        Task ReleaseOriginal(bool unspawned)
        {
            lock (gate)
            {
                if (releaseRequested) return settlement.Task;
                if (!nativeHeld || state == "Failed") {
                    // A failed acquire can retain this exact object before its
                    // finally has disposed the handle. Observe that same task;
                    // never release a mutex this thread did not acquire.
                    if(unspawned)return settlement.Task;
                    throw Error("BINDING_CONFLICT");
                }
                releaseRequested = true; state = "Releasing"; releaseSignal.Set(); return settlement.Task;
            }
        }
        public Task Settlement { get { return settlement.Task; } }
        internal bool IsHeldFor(string projectIdentity)
        { lock (gate) return projectIdentity == project && nativeHeld && !releaseRequested && state == "Held"; }
        internal bool AbandonedObserved { get { lock (gate) return abandoned; } }
        internal string State { get { lock (gate) return state; } }
        internal string FailureCode { get { lock (gate) return failure; } }
        internal int OriginalThreadId { get { return ownerThread; } }
        internal string MutexName { get { return mutexName; } }
        static string Hex(byte[] bytes)
        { var text = new StringBuilder(bytes.Length * 2); foreach (var b in bytes) text.Append(b.ToString("x2")); return text.ToString(); }

        sealed class NativeSystem : IAICodedbWindowsClaimSystem
        {
            public long Now { get { return Stopwatch.GetTimestamp(); } }
            public long Frequency { get { return Stopwatch.Frequency; } }
            public string CurrentUserSid() { return ReadCurrentUserSid(); }
            public IAICodedbWindowsClaimMutex CreateMutex(string name) { return new NativeMutex(name); }
        }
        sealed class NativeMutex : IAICodedbWindowsClaimMutex
        {
            readonly Mutex mutex;
            internal NativeMutex(string name)
            {
                if (Environment.OSVersion.Platform != PlatformID.Win32NT) throw Error("CAPABILITY_UNAVAILABLE");
                mutex = new Mutex(false, name);
            }
            public AICodedbMutexWait Wait(int milliseconds)
            { try { return mutex.WaitOne(milliseconds) ? AICodedbMutexWait.Acquired : AICodedbMutexWait.TimedOut; }
              catch (AbandonedMutexException) { return AICodedbMutexWait.Abandoned; } }
            public void Release() { mutex.ReleaseMutex(); }
            public void Dispose() { mutex.Dispose(); }
        }
        // No WindowsIdentity/NuGet dependency or user-provided SID fallback.
        // Token and conversion buffers are always released by this exact call.
        internal static string ReadCurrentUserSid()
        {
            if (Environment.OSVersion.Platform != PlatformID.Win32NT) throw Error("CAPABILITY_UNAVAILABLE");
            IntPtr token = IntPtr.Zero, buffer = IntPtr.Zero, text = IntPtr.Zero;
            try
            {
                if (!OpenProcessToken(GetCurrentProcess(), 0x0008, out token)) throw Error("CAPABILITY_UNAVAILABLE");
                int size;
                GetTokenInformation(token, 1, IntPtr.Zero, 0, out size);
                if (size < IntPtr.Size || size > 65536 || Marshal.GetLastWin32Error() != 122) throw Error("CAPABILITY_UNAVAILABLE");
                buffer = Marshal.AllocHGlobal(size);
                if (!GetTokenInformation(token, 1, buffer, size, out size)
                    || !ConvertSidToStringSid(Marshal.ReadIntPtr(buffer), out text)) throw Error("CAPABILITY_UNAVAILABLE");
                return Marshal.PtrToStringUni(text);
            }
            finally { if (text != IntPtr.Zero) LocalFree(text); if (buffer != IntPtr.Zero) Marshal.FreeHGlobal(buffer); if (token != IntPtr.Zero) CloseHandle(token); }
        }
        [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
        [DllImport("advapi32.dll", SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)]
        static extern bool OpenProcessToken(IntPtr process, uint desiredAccess, out IntPtr token);
        [DllImport("advapi32.dll", SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)]
        static extern bool GetTokenInformation(IntPtr token, int informationClass, IntPtr information, int length, out int returnedLength);
        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)]
        static extern bool ConvertSidToStringSid(IntPtr sid, out IntPtr stringSid);
        [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
        [DllImport("kernel32.dll")] [return:MarshalAs(UnmanagedType.Bool)] static extern bool CloseHandle(IntPtr handle);
    }
}
