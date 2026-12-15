using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using UnityEditor;
using UnityEditor.Compilation;
using UnityEngine;

namespace Rice.AI.Codedb.Editor
{
    // Narrow trusted local seams. These cannot be selected by wire/config input.
    internal interface IAICodedbCompilationHost
    {
        long Now { get; }
        long Frequency { get; }
        bool CompilerBusy { get; }
        string ReadFence();
        void WriteFence(string value);
        void LockReload();
        void UnlockReload();
    }
    internal interface IAICodedbCompilationParticipant
    {
        bool HasResponsibility { get; }
        Task StopOrReuse();
        AICodedbCompilationStopObservation ObserveStop();
    }
    internal sealed class AICodedbCompilationStopObservation
    {
        internal bool Settled;
        internal string FailureCode;
        internal long? OriginalCutoff;
        internal Dictionary<string, object> Evidence;
    }

    // Finite observer; never blocks the editor, manufactures a receipt or starts
    // another owner. StopPending and CompileBusy deliberately have separate lifetimes.
    internal sealed class AICodedbCompilationCoordinator
    {
        readonly IAICodedbCompilationHost host;
        readonly Action<Dictionary<string, object>> publish;
        readonly string domainNonce = Guid.NewGuid().ToString("N");
        string transitionNonce;
        string compilationNonce;
        long began;
        long? settledAt, unlockRequestedAt;
        int compileErrorCount;
        string blockedFailure;
        IAICodedbCompilationParticipant participant;
        object context;
        string ownedFence;
        bool ownsLock, stopped, compileFailed, blocked, finishedReported;
        long cutoff;
        Task originalStop;
        internal bool CompileBusy { get; private set; }
        internal bool StopPending { get; private set; }
        internal long Version { get; private set; }
        internal string FailureCode { get { return blockedFailure ?? (compileFailed ? "COMPILATION_FAILED" : null); } }
        internal Dictionary<string, object> LastStopEvidence { get; private set; }
        internal Dictionary<string, object> LastDiagnostic { get; private set; }
        internal string DomainNonce { get { return domainNonce; } }
        internal string State
        {
            get { RefreshFence(); return blocked ? "Blocked" : StopPending ? "Stopping" :
                CompileBusy ? "Compiling" : compileFailed ? "CompileFailed" : stopped ? "Stopped" : null; }
        }
        internal bool IsBlocked
        { get { RefreshFence(); return blocked || StopPending || CompileBusy || compileFailed; } }
        internal AICodedbCompilationCoordinator(IAICodedbCompilationHost originalHost,
            Action<Dictionary<string, object>> publishDiagnostic = null)
        {
            host = originalHost ?? throw new ArgumentNullException(nameof(originalHost));
            publish = publishDiagnostic;
            if (host.Frequency <= 0) throw new ArgumentOutOfRangeException(nameof(originalHost));
            RefreshFence();
        }
        void RefreshFence()
        {
            if (blocked) return;
            try
            {
                var value = host.ReadFence();
                // Any unknown/nonempty record is negative, never a positive
                // startup credential. Only this generation can clear its own pending.
                if (!String.IsNullOrEmpty(value) && value != ownedFence)
                    Fail("STOP_UNCONFIRMED");
                else if (ownedFence != null && value != ownedFence)
                    Fail("STOP_UNCONFIRMED");
            }
            catch { Fail("STOP_UNCONFIRMED"); }
        }
        internal void RequireAdmission()
        {
            if (IsBlocked)
                throw new SessionContractException(FailureCode ?? "COMPILATION_IN_PROGRESS",
                    "Compilation boundary does not admit backend work.");
        }
        internal void Register(IAICodedbCompilationParticipant value)
        {
            RequireAdmission();
            if (value == null || participant != null) throw new SessionContractException("BUSY", "Compilation owner already registered.");
            participant = value;
        }
        internal void Started(object compilationContext)
        {
            // A repeated start while the same compile is busy must not reset
            // error flags, original Stop, its deadline or our lock count.
            if (CompileBusy) return;
            CompileBusy = true; finishedReported = false; context = compilationContext; compileFailed = false; compileErrorCount = 0; Version++;
            compilationNonce = Guid.NewGuid().ToString("N");
            RefreshFence();
            if (blocked) return;
            if (StopPending) return; // next compile may overlap the same original Stop
            try
            {
                transitionNonce = Guid.NewGuid().ToString("N"); began = host.Now;
                cutoff = 0; settledAt = null; unlockRequestedAt = null;
                originalStop = null; LastStopEvidence = null;
                if (participant == null || !participant.HasResponsibility) { stopped = true; Record("NoActiveResponsibility"); return; }
                ownedFence = "v1|Pending|" + Guid.NewGuid().ToString("N");
                host.WriteFence(ownedFence); // negative barrier precedes lock/Stop
                if (host.ReadFence() != ownedFence) { Fail("STOP_UNCONFIRMED"); return; }
                host.LockReload(); ownsLock = true;
                StopPending = true; stopped = false;
                cutoff = host.Now + Math.Max(1L, host.Frequency * 30L);
                originalStop = participant.StopOrReuse();
                if (originalStop == null) { Fail("STOP_UNCONFIRMED"); return; }
                var observation = participant.ObserveStop();
                if (observation != null && observation.OriginalCutoff.HasValue)
                    cutoff = Math.Min(cutoff, observation.OriginalCutoff.Value);
                Record("StopRequested");
                Tick();
            }
            catch (Exception error) { Fail(Code(error)); }
        }
        internal void AssemblyFinished(CompilerMessage[] messages)
        {
            if (!CompileBusy || blocked || messages == null) return;
            foreach (var message in messages)
                if (message.type == CompilerMessageType.Error) { compileFailed = true; compileErrorCount++; Version++; }
        }
        internal void Finished(object compilationContext)
        {
            if (!CompileBusy) return;
            // Unity supplies the matching context. Mismatch cannot clear a
            // live compilation admission gate or permit a new owner.
            if (!ReferenceEquals(context, compilationContext)) { Fail("STOP_UNCONFIRMED"); return; }
            finishedReported = true;
            if (!host.CompilerBusy) { CompileBusy = false; Version++; }
            Tick();
            if (!blocked) try { Record(compileFailed ? "CompileFailed" : "CompileFinished"); } catch (Exception error) { Fail(Code(error)); }
        }
        internal void Tick()
        {
            RefreshFence();
            if (!blocked && CompileBusy && finishedReported && !host.CompilerBusy) { CompileBusy = false; Version++; }
            if (blocked || !StopPending) return;
            try
            {
                var observation = participant.ObserveStop();
                if (observation != null)
                {
                    LastStopEvidence = observation.Evidence;
                    if (observation.OriginalCutoff.HasValue)
                        cutoff = Math.Min(cutoff, observation.OriginalCutoff.Value);
                }
                // Never renew the original Stop cutoff, even when Editor has
                // not scheduled this observer during a long compiler callback.
                if (host.Now >= cutoff) { Fail("DEADLINE_EXCEEDED"); return; }
                if (originalStop.IsFaulted || originalStop.IsCanceled ||
                    observation != null && observation.FailureCode != null)
                {
                    Fail(observation == null ? "STOP_UNCONFIRMED" : observation.FailureCode ?? "STOP_UNCONFIRMED");
                    return;
                }
                if (originalStop.Status != TaskStatus.RanToCompletion || observation == null || !observation.Settled) return;
                settledAt = host.Now;
                Record("OriginalStopSettledBeforeUnlock");
                // Only clear exactly the record this generation wrote, after
                // observing all original responsibility. Absence never grants Start.
                if (host.ReadFence() != ownedFence) { Fail("STOP_UNCONFIRMED"); return; }
                host.WriteFence(null);
                if (!String.IsNullOrEmpty(host.ReadFence())) { Fail("STOP_UNCONFIRMED"); return; }
                ownedFence = null; StopPending = false; stopped = true; Version++;
                ReleaseLock();
            }
            catch (Exception error) { Fail(Code(error)); }
        }
        internal void BeforeReload()
        {
            // Too late for asynchronous normal Stop. Retain a negative boundary
            // and let the original Entry/Owner perform their existing revocation.
            try
            {
                if (StopPending || participant != null && participant.HasResponsibility)
                    Fail("STOP_UNCONFIRMED");
            }
            catch { Fail("STOP_UNCONFIRMED"); }
        }
        void Fail(string code)
        {
            if (!blocked) { blocked = true; blockedFailure = code ?? "STOP_UNCONFIRMED"; Version++; }
            try
            {
                var existing = host.ReadFence();
                // Preserve foreign/malformed negative state; never turn it into success.
                if (String.IsNullOrEmpty(existing) || existing == ownedFence)
                {
                    ownedFence = "v1|Blocked|" + Guid.NewGuid().ToString("N");
                    host.WriteFence(ownedFence);
                }
            }
            catch { /* still blocked in this domain; original disk admission remains authoritative */ }
            finally
            {
                try { Record("BlockedBeforeUnlock"); } catch { /* diagnostic failure cannot suppress unlock */ }
                StopPending = false; ReleaseLock();
            }
        }
        void Record(string phase)
        {
            LastDiagnostic = new Dictionary<string, object> {
                { "schema", "codedb-compilation-diagnostic/v1" }, { "phase", phase },
                { "domain_nonce", domainNonce }, { "transition_nonce", transitionNonce },
                { "compilation_nonce", compilationNonce },
                { "context_identity", context == null ? 0 : System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(context) },
                { "began_ticks", began }, { "sample_ticks", host.Now }, { "deadline_ticks", cutoff },
                { "clock_frequency", host.Frequency },
                { "settled_ticks", settledAt }, { "unlock_requested_ticks", unlockRequestedAt },
                { "stop_pending", StopPending }, { "compile_busy", CompileBusy },
                { "owns_reload_lock", ownsLock }, { "compile_error_count", compileErrorCount },
                { "failure_code", FailureCode }, { "lifecycle_version", Version },
                { "original_stop", originalStop == null ? null : originalStop.Status.ToString() },
                { "stop_evidence", LastStopEvidence }
            };
            publish?.Invoke(LastDiagnostic);
        }
        void ReleaseLock()
        {
            if (!ownsLock) return;
            // One attempted unlock only. If Unity throws after an unknown effect,
            // retrying could release somebody else's lock.
            ownsLock = false;
            unlockRequestedAt = host.Now;
            try { Record("UnlockRequested"); }
            catch { Fail("DIAGNOSTIC_UNCONFIRMED"); }
            try { host.UnlockReload(); }
            catch { Fail("RELOAD_UNLOCK_FAILED"); }
        }
        static string Code(Exception error)
        { return (error as SessionContractException)?.Code ?? "STOP_UNCONFIRMED"; }
    }

    [InitializeOnLoad]
    internal static class AICodedbCompilationLifecycle
    {
        static readonly AICodedbCompilationCoordinator coordinator;
        static AICodedbCompilationLifecycle()
        {
            var host = new UnityHost();
            coordinator = new AICodedbCompilationCoordinator(host, host.PublishDiagnostic);
            CompilationPipeline.compilationStarted += coordinator.Started;
            CompilationPipeline.compilationFinished += coordinator.Finished;
            CompilationPipeline.assemblyCompilationFinished += AssemblyFinished;
            EditorApplication.update += coordinator.Tick;
            AssemblyReloadEvents.beforeAssemblyReload += coordinator.BeforeReload;
        }
        static void AssemblyFinished(string ignoredPath, CompilerMessage[] messages) { coordinator.AssemblyFinished(messages); }
        internal static string State { get { return coordinator.State; } }
        internal static string FailureCode { get { return coordinator.FailureCode; } }
        internal static long Version { get { return coordinator.Version; } }
        internal static string DomainNonce { get { return coordinator.DomainNonce; } }
        internal static bool IsBlocked { get { return coordinator.IsBlocked; } }
        internal static Dictionary<string, object> LastStopEvidence { get { return coordinator.LastStopEvidence; } }
        internal static Dictionary<string, object> CaptureDiagnostic()
        {
            var value = coordinator.LastDiagnostic;
            return value == null ? null : AICodedbSessionContract.ParseBytes(
                System.Text.Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(value)), 32768);
        }
        internal static Dictionary<string, object> ReadPersistedDiagnostic()
        { return new UnityHost().ReadDiagnostic(); }
        internal static void RequireAdmission() { coordinator.RequireAdmission(); }
        internal static void Register(AICodedbProjectBackendEntry entry) { coordinator.Register(new EntryParticipant(entry)); }

        sealed class EntryParticipant : IAICodedbCompilationParticipant
        {
            readonly AICodedbProjectBackendEntry entry;
            internal EntryParticipant(AICodedbProjectBackendEntry value) { entry = value; }
            public bool HasResponsibility { get { return entry.OriginalController.HasCompilationResponsibility; } }
            public Task StopOrReuse() { return entry.StopForCompilation(); }
            public AICodedbCompilationStopObservation ObserveStop()
            { return entry.OriginalController.ObserveCompilationStop(); }
        }
        sealed class UnityHost : IAICodedbCompilationHost
        {
            // SessionState survives only this Editor session and is solely a
            // negative gate. No endpoint, secret, PID adoption or successful proof.
            readonly string key = "CodeDB.Product.CompilationFence." +
                AICodedbSessionContract.HashBytes(System.Text.Encoding.UTF8.GetBytes(
                    Path.GetFullPath(Path.GetDirectoryName(Application.dataPath)).ToUpperInvariant()));
            public long Now { get { return Stopwatch.GetTimestamp(); } }
            public long Frequency { get { return Stopwatch.Frequency; } }
            public bool CompilerBusy { get { return EditorApplication.isCompiling; } }
            public string ReadFence() { return SessionState.GetString(key, ""); }
            public void WriteFence(string value)
            { if (value == null) SessionState.EraseString(key); else SessionState.SetString(key, value); }
            public void LockReload() { EditorApplication.LockReloadAssemblies(); }
            public void UnlockReload() { EditorApplication.UnlockReloadAssemblies(); }
            internal void PublishDiagnostic(Dictionary<string, object> value)
            {
                var text = AICodedbSessionClient.Canonical(value);
                if (System.Text.Encoding.UTF8.GetByteCount(text) > 32768)
                    throw new SessionContractException("RESPONSE_TOO_LARGE", "Compilation diagnostics exceeded their bound.");
                // Independent diagnostic slot: never read by RequireAdmission.
                SessionState.SetString(key + ".Diagnostic", text);
            }
            internal Dictionary<string, object> ReadDiagnostic()
            {
                var text = SessionState.GetString(key + ".Diagnostic", "");
                return String.IsNullOrEmpty(text) ? null : AICodedbSessionContract.ParseBytes(
                    System.Text.Encoding.UTF8.GetBytes(text), 32768);
            }
        }
    }
}
