using System;
using System.Collections.Generic;
using System.Text;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // One window observes one original owner. Unity calls Tick/Refresh/Close;
    // workers perform connection/read/close work without invoking Unity APIs.
    // No retry, discovery, startup, Editor qualification or backend stop lives here.
    internal sealed class AICodedbManagerObservation
    {
        readonly object gate = new object();
        readonly AICodedbEditorBackendOwner owner;
        AICodedbManagerSessionSeam manager;
        AICodedbViewerConnectionLease lease;
        Task<AICodedbViewerConnectionLease> opening;
        Task<Dictionary<string, object>> reading;
        Task closing;
        bool closeRequested;
        string state, failureCode, finalState;
        Dictionary<string, object> snapshot;

        internal AICodedbManagerObservation(AICodedbEditorBackendOwner existingOwner)
        { owner = existingOwner; state = owner == null ? "NotConnected" : "WaitingForEditor"; }
        internal string State { get { lock (gate) return state; } }
        internal string FailureCode { get { lock (gate) return failureCode; } }
        internal Dictionary<string, object> Snapshot
        {
            get
            {
                lock (gate) return snapshot == null || (owner != null && owner.IsRevoked) ? null : AICodedbSessionContract.ParseBytes(
                    Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(snapshot)), 65536);
            }
        }
        internal bool CanRefresh { get { lock (gate) return !closeRequested && lease != null && reading == null && !owner.IsRevoked; } }
        static string Code(Exception error)
        { return (error as SessionContractException)?.Code ?? "BACKEND_UNAVAILABLE"; }
        static SessionContractException Closed()
        { return new SessionContractException("CLOSED", "This original Manager observation has closed."); }

        // Polling completed Tasks is local UI work. A Unity repaint never blocks
        // waiting for a connector, read, detach or original settlement.
        internal bool Tick()
        {
            lock (gate)
            {
                var before = state;
                if (!closeRequested && owner != null && owner.IsRevoked)
                {
                    snapshot = null; failureCode = owner.FailureCode ?? "CLOSED";
                    BeginClose("Unavailable");
                }
                if (closeRequested)
                {
                    if (closing.IsCompleted)
                    {
                        try { closing.GetAwaiter().GetResult(); state = finalState; }
                        catch (Exception error) { state = "Unconfirmed"; if (failureCode == null) failureCode = Code(error); }
                    }
                    return before != state;
                }
                if (owner == null) return false;
                if (opening == null)
                {
                    if (!owner.Attachment.IsCompleted) return false;
                    try { owner.Attachment.GetAwaiter().GetResult(); }
                    catch (Exception error)
                    { failureCode = Code(error); BeginClose("Unavailable"); return true; }
                    state = "Connecting";
                    opening = Task.Run((Func<Task<AICodedbViewerConnectionLease>>)OpenOriginalAsync);
                }
                if (lease == null && opening.IsCompleted)
                {
                    try { lease = opening.GetAwaiter().GetResult(); StartRead(); }
                    catch (Exception error)
                    { failureCode = Code(error); BeginClose("Unavailable"); return true; }
                }
                if (reading != null && reading.IsCompleted)
                {
                    var original = reading; reading = null;
                    try { snapshot = original.GetAwaiter().GetResult(); state = "Available"; failureCode = null; }
                    catch (Exception error) { state = "Unavailable"; failureCode = Code(error); }
                    return true;
                }
                return before != state;
            }
        }
        async Task<AICodedbViewerConnectionLease> OpenOriginalAsync()
        {
            lock (gate) { if (closeRequested) throw Closed(); }
            // The owner's constructor/validation can read bounded local contract
            // material, so even creating this Viewer seam stays off Unity's thread.
            var original = owner.CreateManagerSession(1);
            Task<AICodedbFrontendHandle> admitted;
            lock (gate)
            {
                manager = original;
                if (closeRequested) throw Closed();
                // The original owner port only schedules its connection worker.
                // Hold this local gate through admission so Close cannot miss it.
                admitted = original.OpenAsync();
            }
            var handle = await admitted.ConfigureAwait(false);
            var viewer = handle.Lease as AICodedbViewerConnectionLease;
            if (viewer == null) throw new SessionContractException("ROLE_FORBIDDEN", "Original Viewer lease required.");
            return viewer;
        }
        void StartRead()
        {
            state = "Reading";
            var original = lease;
            // This request is already locally admitted. Its original task stays
            // owned through Close even when it starts or settles late.
            reading = Task.Run(async () =>
            {
                lock (gate) { if (closeRequested) throw Closed(); }
                return await original.Viewer.ReadAsync().ConfigureAwait(false);
            });
        }
        internal void Refresh()
        {
            lock (gate)
            {
                if (!closeRequested && owner != null && owner.IsRevoked)
                { failureCode = owner.FailureCode ?? "CLOSED"; BeginClose("Unavailable"); }
                else if (!closeRequested && lease != null && reading == null) StartRead();
            }
        }
        internal Task Close()
        { lock (gate) { return BeginClose("Closed"); } }
        Task BeginClose(string destination)
        {
            if (closing != null) return closing;
            closeRequested = true; snapshot = null; finalState = destination;
            state = destination == "Closed" ? "Closing" : destination;
            var originalOpening = opening;
            var originalRead = reading;
            var originalManager = manager;
            closing = Task.Run(() => CloseOriginalAsync(originalManager, originalOpening, originalRead));
            return closing;
        }
        static async Task ObserveOriginal(Task original)
        { if (original != null) try { await original.ConfigureAwait(false); } catch { /* Original operation failed; it still settled. */ } }
        async Task CloseOriginalAsync(AICodedbManagerSessionSeam current,
            Task<AICodedbViewerConnectionLease> originalOpening, Task originalRead)
        {
            // Begin known detach immediately; a stuck read must not prevent it.
            var firstClose = current == null ? Task.CompletedTask : current.CloseAsync();
            await ObserveOriginal(originalOpening).ConfigureAwait(false);
            AICodedbManagerSessionSeam late;
            lock (gate) late = manager;
            // If creation was still pending, close the resulting original seam.
            // Manager CloseAsync is idempotent and preserves its original task.
            var finalClose = late == null || late == current ? firstClose : late.CloseAsync();
            await Task.WhenAll(firstClose, finalClose, ObserveOriginal(originalRead)).ConfigureAwait(false);
        }
    }
}
