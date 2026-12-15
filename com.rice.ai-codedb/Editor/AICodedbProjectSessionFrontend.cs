using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // These ports are supplied by the existing authenticated owner/connection.
    // No process creation, capability issuance, business queue or retirement
    // authority is introduced by this frontend adapter.
    // Immutable correlation metadata, not an authentication proof. Only the
    // existing authenticated port may supply it after checking its full existing
    // binding and endpoint_epoch; this adapter grants no role or wire identity.
    public sealed class AICodedbFrontendIdentity : IEquatable<AICodedbFrontendIdentity>
    {
        public string ProjectIdentity { get; private set; }
        public string BackendIdentity { get; private set; }
        public string GenerationId { get; private set; }
        public AICodedbFrontendIdentity(string projectIdentity, string backendIdentity, string generationId)
        {
            if (String.IsNullOrEmpty(projectIdentity) || String.IsNullOrEmpty(backendIdentity) || String.IsNullOrEmpty(generationId)
                || projectIdentity.Length > 128 || backendIdentity.Length > 128 || generationId.Length > 128)
                throw new ArgumentException("Bound current identity required.");
            ProjectIdentity = projectIdentity; BackendIdentity = backendIdentity; GenerationId = generationId;
        }
        public bool Equals(AICodedbFrontendIdentity other)
        { return other != null && ProjectIdentity == other.ProjectIdentity && BackendIdentity == other.BackendIdentity && GenerationId == other.GenerationId; }
        public override bool Equals(object value) { return Equals(value as AICodedbFrontendIdentity); }
        public override int GetHashCode() { return ProjectIdentity.GetHashCode() ^ BackendIdentity.GetHashCode() ^ GenerationId.GetHashCode(); }
    }

    public interface IAICodedbExistingFrontendLease
    {
        AICodedbFrontendIdentity Identity { get; }
        string Role { get; }
        // Completes only when this original frontend connection has settled.
        Task DetachAsync();
    }
    public interface IAICodedbExistingProjectSessionPort
    {
        AICodedbFrontendIdentity Identity { get; }
        Task<IAICodedbExistingFrontendLease> AttachAsync(string role, CancellationToken cancellation);
        Task OnEditorUpdateAsync(IAICodedbExistingFrontendLease editor, CancellationToken cancellation);
        Task OnPlayModeChangedAsync(IAICodedbExistingFrontendLease editor, string phase, CancellationToken cancellation);
    }

    public sealed class AICodedbFrontendHandle
    {
        internal readonly CancellationTokenSource Cancellation = new CancellationTokenSource();
        internal IAICodedbExistingFrontendLease Lease;
        internal Task Closing;
        internal Task OriginalCleanup;
        internal readonly object Registry;
        internal AICodedbFrontendHandle(object registry, long id, string role, AICodedbFrontendIdentity identity)
        { Registry = registry; Id = id; Role = role; Identity = identity; ObservationState = "Attaching"; }
        public long Id { get; private set; }
        public string Role { get; private set; }
        public AICodedbFrontendIdentity Identity { get; private set; }
        public string ObservationState { get; internal set; }
        // Cancels only local observation/waiters, never WorkAdmission occupancy.
        public CancellationToken ObservationCancellation { get { return Cancellation.Token; } }
    }

    // Trusted composition shares one instance and the same existing owner port
    // for this project. This is a local handle bound, not global arbitration or
    // the server's membership/WorkAdmission limit.
    public sealed class AICodedbProjectSessionFrontend
    {
        readonly object gate = new object();
        readonly IAICodedbExistingProjectSessionPort port;
        readonly AICodedbFrontendIdentity identity;
        readonly Dictionary<long, AICodedbFrontendHandle> handles = new Dictionary<long, AICodedbFrontendHandle>();
        readonly int maximumHandles;
        long nextId;
        public AICodedbProjectSessionFrontend(IAICodedbExistingProjectSessionPort existingPort, int maxFrontendHandles)
        {
            if (existingPort == null || existingPort.Identity == null) throw new ArgumentNullException(nameof(existingPort));
            if (maxFrontendHandles < 1 || maxFrontendHandles > 64) throw new ArgumentOutOfRangeException(nameof(maxFrontendHandles));
            port = existingPort; identity = existingPort.Identity; maximumHandles = maxFrontendHandles;
        }
        public AICodedbFrontendIdentity Identity { get { return identity; } }
        public int HandleCount { get { lock (gate) return handles.Count; } }
        static SessionContractException Error(string code) { return new SessionContractException(code, "Frontend session gate: " + code); }
        void RequireIdentity() { if (!identity.Equals(port.Identity)) throw Error("BINDING_CONFLICT"); }
        AICodedbFrontendHandle Require(AICodedbFrontendHandle handle)
        {
            AICodedbFrontendHandle current;
            if (handle == null || handle.Registry != this || !handles.TryGetValue(handle.Id, out current) || current != handle)
                throw Error("MEMBERSHIP_UNKNOWN");
            return current;
        }
        public async Task<AICodedbFrontendHandle> AttachAsync(string role, CancellationToken cancellation = default(CancellationToken))
        {
            if (role != "Editor" && role != "Viewer" && role != "MCP") throw Error("ROLE_FORBIDDEN");
            cancellation.ThrowIfCancellationRequested();
            AICodedbFrontendHandle handle;
            lock (gate)
            {
                RequireIdentity();
                if (handles.Count >= maximumHandles) throw Error("BUSY");
                foreach (var held in handles.Values) if (role == "Editor" && held.Role == "Editor") throw Error("BUSY");
                handle = new AICodedbFrontendHandle(this, ++nextId, role, identity);
                // Reserve before awaiting original attach, including late work.
                handles.Add(handle.Id, handle);
            }
            try
            {
                var lease = await port.AttachAsync(role, cancellation).ConfigureAwait(false);
                handle.Lease = lease;
                if (lease == null || lease.Role != role || !identity.Equals(lease.Identity)) throw Error("BINDING_CONFLICT");
                lock (gate) { RequireIdentity(); cancellation.ThrowIfCancellationRequested(); handle.ObservationState = "Attached"; }
                return handle;
            }
            catch
            {
                // A returned original lease remains retained until its actual
                // detach settles; failures never free a slot optimistically.
                handle.ObservationState = "Unconfirmed";
                if (handle.Lease != null)
                {
                    try { await handle.Lease.DetachAsync().ConfigureAwait(false); }
                    catch { throw; }
                }
                // With no returned lease, no independent cleanup proof exists
                // at this seam. Keep the reservation Unconfirmed; the original
                // owner remains responsible for any late connection resources.
                if (handle.Lease != null) lock (gate) handles.Remove(handle.Id);
                throw;
            }
        }
        public Task DetachAsync(AICodedbFrontendHandle handle)
        {
            lock (gate)
            {
                if (handle != null && handle.Registry == this && handle.Closing != null) return handle.Closing;
                Require(handle);
                if (handle.Closing != null) return handle.Closing;
                var completion = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                handle.Closing = completion.Task;
                handle.ObservationState = "Closing";
                try { handle.Cancellation.Cancel(); } catch (AggregateException) { /* Local observers cannot skip original detach. */ }
                handle.OriginalCleanup = DetachOriginalAsync(handle, completion);
                return handle.Closing;
            }
        }
        async Task DetachOriginalAsync(AICodedbFrontendHandle handle, TaskCompletionSource<bool> completion)
        {
            try
            {
                await handle.Lease.DetachAsync().ConfigureAwait(false);
                lock (gate) { handle.ObservationState = "Closed"; handles.Remove(handle.Id); }
                completion.TrySetResult(true);
            }
            catch (Exception error) { lock (gate) handle.ObservationState = "Unconfirmed"; completion.TrySetException(error); }
        }
        internal IAICodedbExistingFrontendLease EditorLease(AICodedbFrontendHandle handle)
        {
            lock (gate)
            {
                Require(handle); RequireIdentity();
                if (handle.Role != "Editor") throw Error("ROLE_FORBIDDEN");
                if (handle.Closing != null || handle.ObservationState != "Attached") throw Error("EDITOR_OFFLINE");
                return handle.Lease;
            }
        }
        internal async Task UpdateAsync(AICodedbFrontendHandle handle, CancellationToken cancellation)
        {
            Task original;
            lock (gate) original = port.OnEditorUpdateAsync(EditorLease(handle), cancellation);
            await original.ConfigureAwait(false);
            lock (gate) { EditorLease(handle); cancellation.ThrowIfCancellationRequested(); }
        }
        internal async Task PlayAsync(AICodedbFrontendHandle handle, string phase, CancellationToken cancellation)
        {
            Task original;
            lock (gate) original = port.OnPlayModeChangedAsync(EditorLease(handle), phase, cancellation);
            await original.ConfigureAwait(false);
            lock (gate) { EditorLease(handle); cancellation.ThrowIfCancellationRequested(); }
        }
    }

    // Manager is always a Viewer. Closing it cannot end the Editor lifetime or
    // invoke runtime retire; the original port only detaches its own connection.
    public sealed class AICodedbManagerSessionSeam
    {
        readonly object gate = new object();
        readonly AICodedbProjectSessionFrontend frontend;
        Task<AICodedbFrontendHandle> opening;
        Task<AICodedbFrontendHandle> originalOpening;
        Task closing;
        long openingEpoch, closedEpoch;
        public AICodedbManagerSessionSeam(AICodedbProjectSessionFrontend value)
        { frontend = value ?? throw new ArgumentNullException(nameof(value)); }
        public Task<AICodedbFrontendHandle> OpenAsync()
        {
            lock (gate)
            {
                if (closing != null) throw new SessionContractException("BUSY", "Original Manager close is pending.");
                if (opening == null) { originalOpening = frontend.AttachAsync("Viewer"); opening = DeliverOriginalAsync(originalOpening, ++openingEpoch); }
                return opening;
            }
        }
        public Task CloseAsync()
        {
            lock (gate)
            {
                if (closing != null) return closing;
                if (originalOpening == null) return Task.CompletedTask;
                closedEpoch = openingEpoch;
                return closing = CloseOriginalAsync(originalOpening);
            }
        }
        async Task<AICodedbFrontendHandle> DeliverOriginalAsync(Task<AICodedbFrontendHandle> original, long epoch)
        {
            var handle = await original.ConfigureAwait(false);
            lock (gate)
            {
                if (closedEpoch >= epoch) throw new SessionContractException("CLOSED", "Manager closed before original attach completed.");
                return handle;
            }
        }
        async Task CloseOriginalAsync(Task<AICodedbFrontendHandle> original)
        {
            // Yield before mutating fields so a synchronously completing fake
            // cannot reset `closing` before the caller stores the original task.
            await Task.Yield();
            var handle = await original.ConfigureAwait(false);
            await frontend.DetachAsync(handle).ConfigureAwait(false);
            lock (gate) { opening = null; originalOpening = null; closing = null; }
        }
    }

    // A Unity-specific registration adapter may call these methods. This seam
    // does not register global Unity events or claim cross-domain survival.
    public sealed class AICodedbEditorLifecycleSeam
    {
        readonly AICodedbProjectSessionFrontend frontend;
        readonly AICodedbFrontendHandle editor;
        public AICodedbEditorLifecycleSeam(AICodedbProjectSessionFrontend value, AICodedbFrontendHandle editorHandle)
        {
            frontend = value ?? throw new ArgumentNullException(nameof(value));
            frontend.EditorLease(editorHandle); editor = editorHandle;
        }
        public Task UpdateAsync(CancellationToken cancellation = default(CancellationToken)) { return frontend.UpdateAsync(editor, cancellation); }
        public Task PlayModeChangedAsync(string phase, CancellationToken cancellation = default(CancellationToken))
        {
            if (phase != "ExitingEditMode" && phase != "EnteredPlayMode" && phase != "ExitingPlayMode" && phase != "EnteredEditMode")
                throw new SessionContractException("HOST_SCHEMA_INVALID", "Unknown Unity PlayMode phase.");
            return frontend.PlayAsync(editor, phase, cancellation);
        }
        // Terminally revoke this domain's original handle and return the actual
        // original cleanup task. A new domain needs a new trusted attach;
        // the old handle can never be confirmed back into Attached.
        public Task BeforeDomainReload() { return frontend.DetachAsync(editor); }
        public Task EndEditorLifetimeAsync() { return frontend.DetachAsync(editor); }
    }
}
