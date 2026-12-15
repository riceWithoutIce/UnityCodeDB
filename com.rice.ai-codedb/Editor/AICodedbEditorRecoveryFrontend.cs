using System;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // The existing authenticated owner alone validates full binding/endpoint
    // epoch, current drain, its original cutoff and Coordinator fact. A local
    // receipt is correlation and opaque evidence, never an authentication proof.
    public interface IAICodedbExistingEditorRecoveryOwner
    {
        AICodedbFrontendIdentity Identity { get; }
        Task<IAICodedbExistingFrontendLease> RedeemAsync(AICodedbEditorRecoveryReceipt receipt, CancellationToken cancellation);
    }

    public sealed class AICodedbEditorRecoveryReceipt
    {
        internal readonly IAICodedbExistingEditorRecoveryOwner Owner;
        int used;
        public AICodedbFrontendIdentity Identity { get; private set; }
        public object OwnerEvidence { get; private set; }
        public AICodedbEditorRecoveryReceipt(IAICodedbExistingEditorRecoveryOwner originalOwner, object ownerEvidence)
        {
            if (originalOwner == null || originalOwner.Identity == null || ownerEvidence == null)
                throw new ArgumentNullException("Original recovery owner and its opaque evidence required.");
            Owner = originalOwner; Identity = originalOwner.Identity; OwnerEvidence = ownerEvidence;
        }
        internal bool TryUse() { return Interlocked.CompareExchange(ref used, 1, 0) == 0; }
        internal bool Used { get { return Volatile.Read(ref used) != 0; } }
    }

    // One new-domain composition, one shared existing frontend registry. This
    // never starts a backend or turns failed recovery into a fresh generation.
    public sealed class AICodedbEditorRecoveryFrontend
    {
        readonly AICodedbEditorRecoveryReceipt receipt;
        public AICodedbProjectSessionFrontend Frontend { get; private set; }
        public AICodedbEditorRecoveryFrontend(IAICodedbExistingProjectSessionPort originalPort,
            IAICodedbExistingEditorRecoveryOwner originalRecoveryOwner, AICodedbEditorRecoveryReceipt originalReceipt,
            int maxFrontendHandles)
        {
            if (originalPort == null || originalRecoveryOwner == null || originalReceipt == null)
                throw new ArgumentNullException("Original session/recovery owner and receipt required.");
            if (originalPort.Identity == null || !originalPort.Identity.Equals(originalRecoveryOwner.Identity)
                || !originalPort.Identity.Equals(originalReceipt.Identity) || !ReferenceEquals(originalReceipt.Owner, originalRecoveryOwner))
                throw Error("BINDING_CONFLICT");
            receipt = originalReceipt;
            Frontend = new AICodedbProjectSessionFrontend(new RecoveryPort(originalPort, originalRecoveryOwner, receipt), maxFrontendHandles);
        }
        static SessionContractException Error(string code) { return new SessionContractException(code, "Editor recovery gate: " + code); }
        public Task<AICodedbFrontendHandle> RecoverEditorAsync(CancellationToken cancellation = default(CancellationToken))
        {
            cancellation.ThrowIfCancellationRequested();
            if (receipt.Used) throw Error("STALE_OPERATION");
            return Frontend.AttachAsync("Editor", cancellation);
        }

        sealed class RecoveryPort : IAICodedbExistingProjectSessionPort
        {
            readonly IAICodedbExistingProjectSessionPort original;
            readonly IAICodedbExistingEditorRecoveryOwner owner;
            readonly AICodedbEditorRecoveryReceipt receipt;
            readonly AICodedbFrontendIdentity identity;
            public RecoveryPort(IAICodedbExistingProjectSessionPort port, IAICodedbExistingEditorRecoveryOwner recoveryOwner,
                AICodedbEditorRecoveryReceipt recoveryReceipt)
            { original = port; owner = recoveryOwner; receipt = recoveryReceipt; identity = port.Identity; }
            public AICodedbFrontendIdentity Identity
            {
                get { var current = owner.Identity; return identity.Equals(current) ? original.Identity : current; }
            }
            public Task<IAICodedbExistingFrontendLease> AttachAsync(string role, CancellationToken cancellation)
            {
                cancellation.ThrowIfCancellationRequested();
                if (!identity.Equals(original.Identity) || !identity.Equals(owner.Identity) || !identity.Equals(receipt.Identity)) throw Error("BINDING_CONFLICT");
                if (role != "Editor") return original.AttachAsync(role, cancellation);
                // Claim before entering owner code, including synchronous
                // reentry. The actual owner must also reject cloned/replayed
                // evidence across domains, objects, registries and processes.
                if (!receipt.TryUse()) throw Error("STALE_OPERATION");
                return owner.RedeemAsync(receipt, cancellation);
            }
            public Task OnEditorUpdateAsync(IAICodedbExistingFrontendLease editor, CancellationToken cancellation)
            {
                RequireCurrent(); return original.OnEditorUpdateAsync(editor, cancellation);
            }
            public Task OnPlayModeChangedAsync(IAICodedbExistingFrontendLease editor, string phase, CancellationToken cancellation)
            {
                RequireCurrent(); return original.OnPlayModeChangedAsync(editor, phase, cancellation);
            }
            void RequireCurrent()
            { if (!identity.Equals(original.Identity) || !identity.Equals(owner.Identity)) throw Error("BINDING_CONFLICT"); }
        }
    }
}
