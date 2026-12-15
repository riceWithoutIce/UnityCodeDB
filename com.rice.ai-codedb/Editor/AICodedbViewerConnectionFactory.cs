using System;
using System.Collections.Generic;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // A trusted owner supplies one current Viewer delivery. The existing
    // frontend registry bounds callers; this factory does not issue roles,
    // discover files, start a process, retry or own Editor/backend lifetime.
    public sealed class AICodedbViewerConnectionFactory : IDisposable
    {
        readonly object gate = new object();
        readonly AICodedbFrontendIdentity identity;
        readonly string projectRoot, schemaDirectory;
        readonly Dictionary<string, object> endpoint, capability, binding;
        readonly AICodedbSessionClient.Policy policy;
        readonly int connectMs, requestMs;
        readonly CancellationToken ownerLifetime;
        readonly AICodedbSessionConnection.Connector connector;
        readonly HashSet<Opening> originals = new HashSet<Opening>();
        readonly TaskCompletionSource<bool> settled = Completion();
        readonly CancellationTokenRegistration revocation;
        bool closed;
        Exception settlementFailure;

        static TaskCompletionSource<bool> Completion()
        { return new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously); }
        static Dictionary<string, object> Copy(Dictionary<string, object> value)
        {
            if (value == null) throw new ArgumentNullException(nameof(value));
            return AICodedbSessionContract.ParseBytes(Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(value)), 524284);
        }
        static SessionContractException Closed()
        { return new SessionContractException("CLOSED", "Original Viewer delivery owner revoked."); }

        public AICodedbViewerConnectionFactory(AICodedbFrontendIdentity currentIdentity, string currentProjectRoot,
            Dictionary<string, object> currentEndpoint, Dictionary<string, object> viewerCapability,
            Dictionary<string, object> expectedBinding, AICodedbSessionClient.Policy finitePolicy,
            string currentSchemaDirectory, int connectionTimeoutMs, int observationTimeoutMs,
            CancellationToken originalOwnerLifetime, AICodedbSessionConnection.Connector connect = null)
        {
            if (currentIdentity == null || currentProjectRoot == null || currentSchemaDirectory == null || finitePolicy == null)
                throw new ArgumentNullException("Current trusted Viewer delivery and finite policy required.");
            if (connectionTimeoutMs <= 0 || observationTimeoutMs <= 0) throw new ArgumentOutOfRangeException("Finite Viewer timeouts required.");
            identity = currentIdentity; projectRoot = currentProjectRoot; schemaDirectory = currentSchemaDirectory;
            endpoint = Copy(currentEndpoint); capability = Copy(viewerCapability); binding = Copy(expectedBinding);
            policy = finitePolicy.Copy(); connectMs = connectionTimeoutMs; requestMs = observationTimeoutMs;
            ownerLifetime = originalOwnerLifetime; connector = connect;
            AICodedbSessionConnection.ValidateDelivery(projectRoot, endpoint, capability, binding, "Viewer", policy, schemaDirectory);
            if (!Equals(endpoint["project_identity"], identity.ProjectIdentity)
                || !Equals(binding["instance_id"], identity.BackendIdentity) || !Equals(binding["generation_id"], identity.GenerationId))
                throw new SessionContractException("BINDING_CONFLICT", "Viewer correlation identity differs from its current full delivery.");
            revocation = ownerLifetime.Register(Dispose);
        }

        public Task Settlement { get { return settled.Task; } }
        public Task<AICodedbViewerConnectionLease> CreateAsync(CancellationToken cancellation = default(CancellationToken))
        {
            cancellation.ThrowIfCancellationRequested();
            Opening original;
            lock (gate)
            {
                if (closed || ownerLifetime.IsCancellationRequested) throw Closed();
                original = new Opening(cancellation); originals.Add(original);
            }
            original.Settlement = SettleOriginalAsync(original);
            ObserveFailure(original.Settlement);
            // Some Mono stream primitives can block before returning a Task.
            // Actual connection/cleanup remains off the Unity update thread.
            return Task.Run(() => OpenOriginalAsync(original));
        }
        static async void ObserveFailure(Task task)
        { try { await task.ConfigureAwait(false); } catch { /* Aggregate Settlement retains the actual failure. */ } }
        async Task<AICodedbViewerConnectionLease> OpenOriginalAsync(Opening original)
        {
            AICodedbSessionConnection connection = null;
            try
            {
                original.Cancellation.Token.ThrowIfCancellationRequested();
                lock (gate) { if (closed || ownerLifetime.IsCancellationRequested) throw Closed(); }
                connection = await AICodedbSessionConnection.OpenAsync(projectRoot, endpoint, capability, binding,
                    "Viewer", policy, schemaDirectory, connectMs, original.Cancellation.Token, connector, original.Retain).ConfigureAwait(false);
                var lease = new AICodedbViewerConnectionLease(identity, connection, requestMs, original.Settlement);
                lock (gate)
                {
                    original.Lease = lease;
                    if (closed || ownerLifetime.IsCancellationRequested) throw Closed();
                    original.Cancellation.Token.ThrowIfCancellationRequested();
                    return lease;
                }
            }
            catch
            {
                connection?.Dispose();
                throw;
            }
            finally { original.Opened.TrySetResult(true); }
        }
        async Task SettleOriginalAsync(Opening original)
        {
            Exception failure = null;
            try
            {
                await original.Opened.Task.ConfigureAwait(false);
                // OpenAsync has now registered every original connector,
                // authentication, late stream and connected IO responsibility.
                await Task.WhenAll(original.Originals.ToArray()).ConfigureAwait(false);
            }
            catch (Exception error) { failure = error; throw; }
            finally
            {
                original.Cancellation.Dispose();
                lock (gate)
                {
                    if (failure != null && settlementFailure == null) settlementFailure = failure;
                    originals.Remove(original); CompleteSettlement();
                }
            }
        }
        void CompleteSettlement()
        {
            if (!closed || originals.Count != 0) return;
            if (settlementFailure == null) settled.TrySetResult(true); else settled.TrySetException(settlementFailure);
        }
        public void Dispose()
        {
            Opening[] pending;
            lock (gate)
            {
                if (closed) return; closed = true;
                pending = new Opening[originals.Count]; originals.CopyTo(pending); CompleteSettlement();
            }
            // Admission is revoked synchronously. Original cancellation and
            // stream Dispose may block, so their completion stays on workers.
            Task.Run(() =>
            {
                revocation.Dispose();
                foreach (var original in pending)
                {
                    Task.Run(() =>
                    {
                        try { original.Cancellation.Cancel(); } catch (ObjectDisposedException) { }
                        catch (AggregateException) { /* Continue closing this original Viewer. */ }
                        AICodedbViewerConnectionLease lease;
                        lock (gate) lease = original.Lease;
                        try { lease?.Revoke(); } catch { /* Original IO settlement retains cleanup failure. */ }
                    });
                }
            });
        }
        sealed class Opening
        {
            internal readonly CancellationTokenSource Cancellation;
            internal readonly TaskCompletionSource<bool> Opened = Completion();
            internal readonly List<Task> Originals = new List<Task>();
            internal AICodedbViewerConnectionLease Lease;
            internal Task Settlement;
            internal Opening(CancellationToken cancellation) { Cancellation = CancellationTokenSource.CreateLinkedTokenSource(cancellation); }
            internal void Retain(Task original) { Originals.Add(original); }
        }
    }

    // The returned handle owns this Viewer only. Local IO settlement is separate
    // from peer EOF, service quiescence, native ownership and process exit.
    public sealed class AICodedbViewerConnectionLease : IAICodedbExistingFrontendLease
    {
        readonly object gate = new object();
        readonly AICodedbSessionConnection connection;
        readonly Task originalSettlement;
        Task closing;
        public AICodedbFrontendIdentity Identity { get; private set; }
        public string Role { get { return "Viewer"; } }
        public AICodedbViewerSessionAdapter Viewer { get; private set; }
        public Task Settlement { get { return originalSettlement; } }
        internal AICodedbViewerConnectionLease(AICodedbFrontendIdentity identity, AICodedbSessionConnection original,
            int requestMs, Task settlement)
        { Identity = identity; connection = original; Viewer = new AICodedbViewerSessionAdapter(original, requestMs); originalSettlement = settlement; }
        public Task DetachAsync()
        {
            lock (gate)
            {
                if (closing == null) closing = Task.Run(async () =>
                {
                    try { await connection.Client.DetachAsync().ConfigureAwait(false); }
                    catch (SessionContractException) { /* Original local closure still determines settlement. */ }
                    finally { Viewer.Dispose(); }
                    await originalSettlement.ConfigureAwait(false);
                });
                return closing;
            }
        }
        internal void Revoke() { Viewer.Dispose(); }
    }
}
