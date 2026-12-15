using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // Trusted in-process composition only. No wire field selects this port.
    internal interface IAICodedbProjectBackendSessionPort
    {
        Task Preparation { get; }
        Task Attachment { get; }
        Task TenureSettlement { get; }
        Task ClaimSettlement { get; }
        Task ControlSettlement { get; }
        Task AttachmentSettlement { get; }
        Task<int> NodeExit { get; }
        Task OwnershipSettlement { get; }
        Task BusinessTenureSettlement { get; }
        AICodedbParentTransitionHolder ReleaseHolder { get; }
        bool IsRevoked { get; }
        string FailureCode { get; }
        void StartOnEditorThread();
        Task StopAsync(long? originalCutoff);
        Task AbortOriginalAsync();
        Task<Dictionary<string, object>> FindAsync(string operationKey, string query, int limit, int requestMs, CancellationToken cancellation);
        Task<Dictionary<string, object>> ReadFileAsync(string operationKey, string path, int startLine, int endLine, int requestMs, CancellationToken cancellation);
        Task<Dictionary<string, object>> TextSearchAsync(string operationKey, string query, int limit, int requestMs, CancellationToken cancellation);
        AICodedbParentTransitionHolder PreviousForNormalRestart { get; }
    }
    internal interface IAICodedbStartupDiagnosticPort
    { Dictionary<string,object> StartupDiagnostic { get; } }
    internal interface IAICodedbCompilationSessionDiagnostic
    {
        long? OriginalStopCutoff { get; }
        Dictionary<string, object> CopyCompilationEvidence();
    }

    // An installation owner explicitly holds and ticks one controller. This
    // class never registers Editor lifecycle callbacks, discovers a process,
    // opens a Viewer, reconnects, or falls back to the legacy launcher.
    internal sealed class AICodedbProjectBackendController
    {
        internal delegate IAICodedbProjectBackendSessionPort SessionFactory(
            AICodedbBackendInstallation installation, Dictionary<string, object> binding,
            string projectIdentity, int timeoutMs, AICodedbParentTransitionHolder previous);

        readonly int mainThread;
        readonly AICodedbBackendInstallation installation;
        readonly string projectIdentity;
        readonly int timeoutMs;
        readonly SessionFactory factory;
        Dictionary<string, object> binding;
        IAICodedbProjectBackendSessionPort session;
        AICodedbParentTransitionHolder transition;
        TaskCompletionSource<bool> startup;
        Task stop;
        bool attempted, spawnEntered, stopRequested;
        long? requestedCutoff;

        internal string State { get; private set; } = "Idle";
        internal string FailureCode { get; private set; }
        internal string CleanupFailureCode { get; private set; }
        internal Dictionary<string,object> FailureStartupDiagnostic { get; private set; }
        // The startup promise is an observation. It is not an original IO or
        // service-settlement promise and may fail before original cleanup ends.
        internal Task StartupObservation { get { return startup == null ? null : startup.Task; } }
        internal Task OriginalStop { get { return stop; } }
        internal Task OriginalPreparation { get { return session == null ? null : session.Preparation; } }
        internal Task OriginalAttachment { get { return session == null ? null : session.Attachment; } }
        internal Task OriginalTenureSettlement { get { return session == null ? null : session.TenureSettlement; } }
        internal Task OriginalClaimSettlement { get { return session == null ? null : session.ClaimSettlement; } }
        internal Task OriginalControlSettlement { get { return session == null ? null : session.ControlSettlement; } }
        internal Task OriginalAttachmentSettlement { get { return session == null ? null : session.AttachmentSettlement; } }
        // Read-only original observations. Missing ownership remains null; these
        // getters neither create a task/proof nor initiate or retry cleanup.
        internal Task<int> OriginalNodeExit { get { return session == null ? null : session.NodeExit; } }
        internal Task OriginalOwnershipSettlement { get { return session == null ? null : session.OwnershipSettlement; } }
        internal Task OriginalBusinessTenureSettlement { get { return session == null ? null : session.BusinessTenureSettlement; } }
        internal AICodedbParentTransitionHolder OriginalReleaseHolder { get { return session == null ? null : session.ReleaseHolder; } }
        internal bool HasCompilationResponsibility
        {
            get { return attempted && !ObserveCompilationStop().Settled; }
        }
        // Observation only: does not tick, Stop, acquire a claim or create IO.
        internal AICodedbCompilationStopObservation ObserveCompilationStop()
        {
            CheckThread();
            var diagnostic = session as IAICodedbCompilationSessionDiagnostic;
            var evidence = new Dictionary<string, object> {
                { "controller_state", State }, { "spawn_entered", spawnEntered },
                { "binding", AICodedbOwnerControlCodec.Clone(binding) },
                { "original_stop", Status(stop) }, { "preparation", Status(OriginalPreparation) },
                { "attachment", Status(OriginalAttachment) }, { "claim_settlement", Status(OriginalClaimSettlement) },
                { "control_settlement", Status(OriginalControlSettlement) }, { "tenure_settlement", Status(OriginalTenureSettlement) },
                { "attachment_settlement", Status(OriginalAttachmentSettlement) }, { "node_exit", Status(OriginalNodeExit) },
                { "ownership_settlement", Status(OriginalOwnershipSettlement) }, { "business_tenure_settlement", Status(OriginalBusinessTenureSettlement) },
                { "session", diagnostic?.CopyCompilationEvidence() }
            };
            if (Success(OriginalNodeExit)) evidence["node_exit_code"] = OriginalNodeExit.GetAwaiter().GetResult();
            var noChild = attempted && !spawnEntered && Success(stop) && session != null
                && session.Preparation.IsCompleted && OptionalSuccess(session.ClaimSettlement) && OptionalSuccess(session.ControlSettlement);
            evidence["no_child_aborted"] = noChild;
            var settled = !attempted || noChild || CanRestart;
            return new AICodedbCompilationStopObservation {
                Settled = settled, OriginalCutoff = diagnostic?.OriginalStopCutoff,
                FailureCode = !settled && stop != null && (stop.IsFaulted || stop.IsCanceled) ? CleanupFailureCode ?? "STOP_UNCONFIRMED" : null,
                Evidence = evidence
            };
        }
        static string Status(Task task) { return task == null ? null : task.Status.ToString(); }
        static bool OptionalSuccess(Task task) { return task == null || Success(task); }

        // The installer passes its generated fixed selection here. Creating the
        // controller does not create a session, process, claim or Unity work.
        internal static AICodedbProjectBackendController CreateWindowsOnEditorThread(
            AICodedbBackendInstallation selectedInstallation, Dictionary<string, object> firstBinding,
            string expectedProjectIdentity, int originalTimeoutMs)
        {
            return new AICodedbProjectBackendController(selectedInstallation, firstBinding,
                expectedProjectIdentity, originalTimeoutMs);
        }

        internal AICodedbProjectBackendController(AICodedbBackendInstallation selectedInstallation,
            Dictionary<string, object> firstBinding, string expectedProjectIdentity, int originalTimeoutMs,
            SessionFactory originalFactory = null)
        {
            installation = selectedInstallation ?? throw new ArgumentNullException(nameof(selectedInstallation));
            binding = AICodedbOwnerControlCodec.Clone(firstBinding);
            AICodedbParentTransitionHolder.ValidateBinding(binding);
            if (expectedProjectIdentity == null || expectedProjectIdentity.Length != 71
                || !expectedProjectIdentity.StartsWith("sha256:", StringComparison.Ordinal)
                || !Hex(expectedProjectIdentity.Substring(7), 64)
                || originalTimeoutMs < 1 || originalTimeoutMs > 30000) throw Error("BINDING_CONFLICT");
            projectIdentity = expectedProjectIdentity;
            timeoutMs = originalTimeoutMs;
            factory = originalFactory ?? CreateOriginal;
            mainThread = Thread.CurrentThread.ManagedThreadId;
        }

        internal Task StartOnEditorThread()
        {
            CheckThread();
            AICodedbCompilationLifecycle.RequireAdmission();
            if (attempted) throw Error("BUSY");
            return Begin(binding, null);
        }

        internal Task RestartOnEditorThread(Dictionary<string, object> nextBinding)
        {
            CheckThread();
            AICodedbCompilationLifecycle.RequireAdmission();
            if (!CanRestart) throw Error("STOP_UNCONFIRMED");
            var target = AICodedbOwnerControlCodec.Clone(nextBinding);
            AICodedbParentTransitionHolder.ValidateBinding(target);
            var onlyEpoch = AICodedbOwnerControlCodec.Clone(binding);
            onlyEpoch["owner_epoch"] = target["owner_epoch"];
            if (Equals(binding["owner_epoch"], target["owner_epoch"])
                || AICodedbSessionClient.Canonical(onlyEpoch) != AICodedbSessionClient.Canonical(target))
                throw Error("BINDING_CONFLICT");
            return Begin(target, transition);
        }

        Task Begin(Dictionary<string, object> target, AICodedbParentTransitionHolder previous)
        {
            attempted = true;
            binding = AICodedbOwnerControlCodec.Clone(target);
            startup = Completion();
            stop = null; transition = null;
            spawnEntered = false; stopRequested = false; requestedCutoff = null;
            FailureCode = null; CleanupFailureCode = null;
            State = "Preparing";
            session = null;
            try
            {
                session = factory(installation, AICodedbOwnerControlCodec.Clone(binding),
                    projectIdentity, timeoutMs, previous);
                if (session == null || session.Preparation == null) throw Error("BACKEND_UNAVAILABLE");
            }
            catch (Exception error) { Fail(error, true); }
            return startup.Task;
        }

        internal Task StopOnEditorThread(long? originalCutoff = null)
        {
            CheckThread();
            if (!attempted || session == null) throw Error("EDITOR_OFFLINE");
            if (stopRequested)
            {
                if (requestedCutoff != originalCutoff) throw Error("OPERATION_CONFLICT");
                return stop;
            }
            stopRequested = true;
            requestedCutoff = originalCutoff;
            startup.TrySetException(Error("CLOSED"));
            State = "Stopping";
            try { stop = session.StopAsync(originalCutoff) ?? Fault(Error("BACKEND_UNAVAILABLE")); }
            catch (Exception error) { stop = Fault(error); }
            return stop;
        }

        // Only the trusted installation composition invokes this narrow port.
        // It never exposes a capability, raw client or arbitrary route. The
        // original Owner checks the same Stop gate at every wire admission.
        internal Task<Dictionary<string, object>> FindOnEditorThreadAsync(string operationKey,
            string query, int limit, int requestMs, CancellationToken cancellation)
        {
            CheckThread();
            if (stopRequested || FailureCode != null) throw Error("CLOSED");
            if (session == null || State != "Attached") throw Error("EDITOR_OFFLINE");
            if (session.IsRevoked) throw Error("CLOSED");
            cancellation.ThrowIfCancellationRequested();
            return session.FindAsync(operationKey, query, limit, requestMs, cancellation);
        }

        internal Task<Dictionary<string, object>> ReadFileOnEditorThreadAsync(string operationKey,
            string path, int startLine, int endLine, int requestMs, CancellationToken cancellation)
        {
            CheckThread();
            if (stopRequested || FailureCode != null) throw Error("CLOSED");
            if (session == null || State != "Attached") throw Error("EDITOR_OFFLINE");
            if (session.IsRevoked) throw Error("CLOSED");
            cancellation.ThrowIfCancellationRequested();
            return session.ReadFileAsync(operationKey, path, startLine, endLine, requestMs, cancellation);
        }

        internal Task<Dictionary<string, object>> TextSearchOnEditorThreadAsync(string operationKey,
            string query, int limit, int requestMs, CancellationToken cancellation)
        {
            CheckThread();
            if (stopRequested || FailureCode != null) throw Error("CLOSED");
            if (session == null || State != "Attached") throw Error("EDITOR_OFFLINE");
            if (session.IsRevoked) throw Error("CLOSED");
            cancellation.ThrowIfCancellationRequested();
            return session.TextSearchAsync(operationKey, query, limit, requestMs, cancellation);
        }

        // The owning Editor composition calls this from its existing main-thread
        // scheduling. Only already-completed tasks are observed synchronously.
        internal bool TickOnEditorThread()
        {
            CheckThread();
            var before = State;
            if (session == null) return false;
            if (!stopRequested && FailureCode == null && !spawnEntered && session.Preparation.IsCompleted)
            {
                try
                {
                    session.Preparation.GetAwaiter().GetResult();
                    // Set before entering the trusted start call. A thrown call
                    // must never be interpreted as evidence of no child.
                    spawnEntered = true;
                    State = "Starting";
                    session.StartOnEditorThread();
                }
                catch (Exception error) { Fail(error, true); }
            }
            if (!stopRequested && FailureCode == null && spawnEntered)
            {
                // Lease loss/reload is owned by the original Owner. Observing
                // that revocation must not turn detach into a retire command.
                if (session.IsRevoked)
                {
                    FailureCode = session.FailureCode ?? "EDITOR_OFFLINE";
                    FailureStartupDiagnostic = (session as IAICodedbStartupDiagnosticPort)?.StartupDiagnostic;
                    State = "Unavailable";
                    startup.TrySetException(Error(FailureCode));
                }
                else
                {
                    var attached = session.Attachment;
                    if (attached == null) Fail(Error("BACKEND_UNAVAILABLE"), true);
                    else if (attached.IsCompleted)
                    {
                        try { attached.GetAwaiter().GetResult(); State = "Attached"; startup.TrySetResult(true); }
                        catch (Exception error) { Fail(error, true); }
                    }
                }
            }
            if (stopRequested || FailureCode != null) ObserveStop();
            return State != before;
        }

        void Fail(Exception error, bool cleanup)
        {
            if (FailureCode == null) FailureCode = Code(error);
            if (FailureStartupDiagnostic == null) FailureStartupDiagnostic = (session as IAICodedbStartupDiagnosticPort)?.StartupDiagnostic;
            State = "Unconfirmed";
            startup.TrySetException(error);
            if (!cleanup || session == null || stop != null) return;
            stopRequested = true;
            requestedCutoff = null;
            try
            {
                stop = spawnEntered ? session.StopAsync(null) : session.AbortOriginalAsync();
                if (stop == null) stop = Fault(Error("BACKEND_UNAVAILABLE"));
            }
            catch (Exception failure) { stop = Fault(failure); }
        }

        void ObserveStop()
        {
            if (stop == null || !stop.IsCompleted) return;
            if (stop.IsFaulted || stop.IsCanceled)
            {
                try { stop.GetAwaiter().GetResult(); }
                catch (Exception error) { if (CleanupFailureCode == null) CleanupFailureCode = Code(error); }
                State = "Unconfirmed";
                return;
            }
            // Abort succeeded through the original no-child path. This is not a
            // service release and can never authorize normal Restart.
            if (!spawnEntered)
            {
                State = FailureCode == null ? "Aborted" : "Unavailable";
                return;
            }
            try { transition = session.PreviousForNormalRestart; }
            catch (Exception error)
            {
                if (CleanupFailureCode == null) CleanupFailureCode = Code(error);
                State = "Unconfirmed";
                return;
            }
            if (OriginalRestartSettled()) State = "StoppedAvailable";
            else if (transition == null || transition.State == "Unconfirmed") State = "Unconfirmed";
        }

        internal bool CanRestart
        {
            get { return State == "StoppedAvailable" && OriginalRestartSettled(); }
        }

        bool OriginalRestartSettled()
        {
            return session != null && transition != null && transition.State == "Available"
                && Success(stop) && Success(transition.Availability) && Success(transition.ProofSettlement)
                && Success(session.TenureSettlement) && Success(session.ClaimSettlement)
                && Success(session.ControlSettlement) && Success(session.AttachmentSettlement);
        }

        static bool Success(Task task) { return task != null && task.IsCompleted && !task.IsFaulted && !task.IsCanceled; }
        static TaskCompletionSource<bool> Completion()
        { return new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously); }
        static Task Fault(Exception error) { var t = Completion(); t.SetException(error); return t.Task; }
        static string Code(Exception error) { return (error as SessionContractException)?.Code ?? "BACKEND_UNAVAILABLE"; }
        static bool Hex(string value, int size)
        { return value != null && value.Length == size && System.Linq.Enumerable.All(value, c => c >= '0' && c <= '9' || c >= 'a' && c <= 'f'); }
        static SessionContractException Error(string code)
        { return new SessionContractException(code, "Original project backend controller: " + code); }
        void CheckThread()
        { if (Thread.CurrentThread.ManagedThreadId != mainThread) throw Error("EDITOR_OFFLINE"); }

        static IAICodedbProjectBackendSessionPort CreateOriginal(AICodedbBackendInstallation selectedInstallation,
            Dictionary<string, object> targetBinding, string projectIdentity, int timeoutMs,
            AICodedbParentTransitionHolder previous)
        {
            return new OriginalSession(AICodedbProductBackendSession.CreateWindowsOnEditorThread(
                selectedInstallation, targetBinding, projectIdentity, timeoutMs, previous));
        }

        sealed class OriginalSession : IAICodedbProjectBackendSessionPort, IAICodedbStartupDiagnosticPort, IAICodedbCompilationSessionDiagnostic
        {
            readonly AICodedbProductBackendSession original;
            internal OriginalSession(AICodedbProductBackendSession value) { original = value; }
            public Task Preparation { get { return original.Preparation; } }
            public Task Attachment { get { return original.Owner == null ? null : original.Owner.Attachment; } }
            public Task TenureSettlement { get { return original.Owner == null ? null : original.Owner.TenureSettlement; } }
            public Task ClaimSettlement { get { return original.ClaimSettlement; } }
            public Task ControlSettlement { get { return original.ControlSettlement; } }
            public Task AttachmentSettlement { get { return original.AttachmentSettlement; } }
            public Task<int> NodeExit { get { return original.Owner?.ProcessExit; } }
            public Task OwnershipSettlement { get { return original.Owner?.OwnershipSettlement; } }
            public Task BusinessTenureSettlement { get { return original.Owner?.BusinessTenureSettlement; } }
            public AICodedbParentTransitionHolder ReleaseHolder { get { return original.Owner?.ParentTransition; } }
            public bool IsRevoked { get { return original.Owner != null && original.Owner.IsRevoked; } }
            public string FailureCode { get { return original.Owner == null ? null : original.Owner.FailureCode; } }
            public Dictionary<string,object> StartupDiagnostic { get { return original.StartupDiagnostic; } }
            public long? OriginalStopCutoff { get { return original.OriginalStopCutoff; } }
            public Dictionary<string, object> CopyCompilationEvidence() { return original.CopyCompilationEvidence(); }
            public void StartOnEditorThread() { original.StartOnEditorThread(); }
            public Task StopAsync(long? originalCutoff) { return original.StopAsync(originalCutoff); }
            public Task AbortOriginalAsync() { return original.AbortOriginalAsync(); }
            public Task<Dictionary<string, object>> FindAsync(string operationKey, string query, int limit, int requestMs, CancellationToken cancellation)
            { return original.FindAsync(operationKey, query, limit, requestMs, cancellation); }
            public Task<Dictionary<string, object>> ReadFileAsync(string operationKey, string path, int startLine, int endLine, int requestMs, CancellationToken cancellation)
            { return original.ReadFileAsync(operationKey, path, startLine, endLine, requestMs, cancellation); }
            public Task<Dictionary<string, object>> TextSearchAsync(string operationKey, string query, int limit, int requestMs, CancellationToken cancellation)
            { return original.TextSearchAsync(operationKey, query, limit, requestMs, cancellation); }
            public AICodedbParentTransitionHolder PreviousForNormalRestart { get { return original.PreviousForNormalRestart; } }
        }
    }
}
