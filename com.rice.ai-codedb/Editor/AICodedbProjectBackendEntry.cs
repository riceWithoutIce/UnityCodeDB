using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;

namespace Rice.AI.Codedb.Editor
{
    // One installation-owned caller for the original controller. This registry
    // holds in-process references only; it never discovers or adopts a backend.
    internal sealed class AICodedbProjectBackendEntry
    {
        static readonly object registryGate = new object();
        static readonly Dictionary<string, AICodedbProjectBackendEntry> entries =
            new Dictionary<string, AICodedbProjectBackendEntry>(StringComparer.OrdinalIgnoreCase);
        static int registryThread;
        static bool domainRevoked;

        readonly int mainThread;
        readonly AICodedbProjectBackendController controller;
        Dictionary<string, object> binding;
        bool started, scheduled, revoked;
        string updateFailure;

        internal AICodedbProjectBackendController OriginalController { get { return controller; } }
        internal string State { get { return controller.State; } }
        internal string FailureCode { get { return updateFailure ?? controller.FailureCode; } }
        internal string CleanupFailureCode { get { return controller.CleanupFailureCode; } }
        internal bool IsRevoked { get { return domainRevoked || revoked; } }
        internal bool CanStart { get { return !IsRevoked && !started && updateFailure == null; } }
        internal bool CanStop
        { get { return !IsRevoked && started && controller.OriginalPreparation != null && controller.OriginalStop == null; } }
        internal bool CanRestart { get { return !IsRevoked && updateFailure == null && controller.CanRestart; } }
        internal bool CanFind
        { get { return !IsRevoked && updateFailure == null && controller.State == "Attached"; } }
        internal bool CanRead { get { return CanFind; } }
        internal bool CanTextSearch { get { return CanFind; } }

        AICodedbProjectBackendEntry(AICodedbProjectBackendController originalController,
            Dictionary<string, object> firstBinding)
        {
            controller = originalController ?? throw new ArgumentNullException(nameof(originalController));
            binding = AICodedbOwnerControlCodec.Clone(firstBinding);
            AICodedbParentTransitionHolder.ValidateBinding(binding);
            mainThread = Thread.CurrentThread.ManagedThreadId;
            AssemblyReloadEvents.beforeAssemblyReload += RevokeOnEditorThread;
            EditorApplication.quitting += RevokeOnEditorThread;
        }

        // Called explicitly by the assembler-generated fixed installation
        // selection. Construction and physical identity checks do not Start.
        internal static AICodedbProjectBackendEntry InstallOnEditorThread(
            AICodedbBackendInstallation selectedInstallation, Dictionary<string, object> firstBinding,
            string expectedProjectIdentity, int originalTimeoutMs)
        {
            CheckRegistryThread();
            AICodedbCompilationLifecycle.RequireAdmission();
            RequireDomainActive();
            var original = AICodedbProjectBackendController.CreateWindowsOnEditorThread(
                selectedInstallation, firstBinding, expectedProjectIdentity, originalTimeoutMs);
            var assets = Application.dataPath;
            if (String.IsNullOrEmpty(assets) || !Path.IsPathRooted(assets)
                || !String.Equals(Path.GetFileName(assets), "Assets", StringComparison.Ordinal))
                throw Error("EDITOR_OFFLINE");
            var location = AICodedbSessionContract.LocateProject(Path.GetDirectoryName(assets));
            if (!String.Equals(location["project_identity"], expectedProjectIdentity, StringComparison.Ordinal))
                throw Error("BINDING_CONFLICT");
            return RegisterRetainedOnEditorThread(location["project_root"], original, firstBinding);
        }

        // Trusted in-process composition seam, also used with an original
        // controller plus memory session ports in offline tests. No wire or UI
        // can select this port. The original controller validates the binding.
        internal static AICodedbProjectBackendEntry RegisterRetainedOnEditorThread(string projectRoot,
            AICodedbProjectBackendController originalController, Dictionary<string, object> firstBinding)
        {
            var root = NormalizeRoot(projectRoot);
            lock (registryGate)
            {
                CheckRegistryThread();
                AICodedbCompilationLifecycle.RequireAdmission();
                RequireDomainActive();
                // Even a stopped or revoked caller keeps its original objects.
                // Replacing it is not a substitute for normal Restart/recovery.
                if (entries.ContainsKey(root)) throw Error("BUSY");
                var entry = new AICodedbProjectBackendEntry(originalController, firstBinding);
                AICodedbCompilationLifecycle.Register(entry);
                entries.Add(root, entry);
                if (registryThread == 0) registryThread = Thread.CurrentThread.ManagedThreadId;
                return entry;
            }
        }

        internal static AICodedbProjectBackendEntry FindOnEditorThread(string projectRoot)
        {
            var root = NormalizeRoot(projectRoot);
            lock (registryGate)
            {
                CheckRegistryThread();
                AICodedbProjectBackendEntry entry;
                return entries.TryGetValue(root, out entry) ? entry : null;
            }
        }

        internal Task StartOnEditorThread()
        {
            CheckThread();
            AICodedbCompilationLifecycle.RequireAdmission();
            RequireActive();
            if (started) throw Error("BUSY");
            started = true;
            Schedule();
            var original = controller.StartOnEditorThread();
            ObserveFailure(original);
            return original;
        }

        internal Task StopOnEditorThread(long? originalCutoff = null)
        {
            CheckThread();
            if (IsRevoked) throw Error("EDITOR_OFFLINE");
            // Duplicate calls retain the original controller's cutoff and task
            // contract. They cannot create another stop or renew its budget.
            var original = controller.StopOnEditorThread(originalCutoff);
            ObserveFailure(original);
            Schedule();
            return original;
        }

        internal Task RestartOnEditorThread()
        {
            CheckThread();
            AICodedbCompilationLifecycle.RequireAdmission();
            RequireActive();
            if (!controller.CanRestart) throw Error("STOP_UNCONFIRMED");
            var next = AICodedbOwnerControlCodec.Clone(binding);
            var random = new byte[16];
            using (var generator = RandomNumberGenerator.Create()) generator.GetBytes(random);
            var epoch = BitConverter.ToString(random).Replace("-", "").ToLowerInvariant();
            if (Equals(epoch, binding["owner_epoch"])) throw Error("BINDING_CONFLICT");
            next["owner_epoch"] = epoch;
            var original = controller.RestartOnEditorThread(next);
            binding = next;
            ObserveFailure(original);
            Schedule();
            return original;
        }

        internal Task<Dictionary<string, object>> FindOnEditorThreadAsync(string operationKey,
            string query, int limit, int requestMs, CancellationToken cancellation)
        {
            CheckThread();
            AICodedbCompilationLifecycle.RequireAdmission();
            RequireActive();
            return controller.FindOnEditorThreadAsync(operationKey, query, limit, requestMs, cancellation);
        }

        internal Task<Dictionary<string, object>> ReadFileOnEditorThreadAsync(string operationKey,
            string path, int startLine, int endLine, int requestMs, CancellationToken cancellation)
        {
            CheckThread();
            AICodedbCompilationLifecycle.RequireAdmission();
            RequireActive();
            return controller.ReadFileOnEditorThreadAsync(operationKey, path, startLine, endLine, requestMs, cancellation);
        }

        internal Task<Dictionary<string, object>> TextSearchOnEditorThreadAsync(string operationKey,
            string query, int limit, int requestMs, CancellationToken cancellation)
        {
            CheckThread(); AICodedbCompilationLifecycle.RequireAdmission(); RequireActive();
            return controller.TextSearchOnEditorThreadAsync(operationKey, query, limit, requestMs, cancellation);
        }

        // Lifecycle coordination reuses a user's original Stop/task/cutoff.
        // It does not revoke the Entry, remove its pump, or renew its budget.
        internal Task StopForCompilation()
        {
            CheckThread();
            if (controller.OriginalStop != null) return controller.OriginalStop;
            return StopOnEditorThread();
        }

        void Schedule()
        {
            if (scheduled || IsRevoked) return;
            scheduled = true;
            EditorApplication.update += OnEditorUpdate;
        }
        void OnEditorUpdate()
        {
            CheckThread();
            if (IsRevoked) return;
            try
            {
                controller.TickOnEditorThread();
                // CanRestart includes the original holder and actual local
                // settlement. A completed Stop alone never removes this pump.
                if (controller.CanRestart) Unschedule();
            }
            catch (Exception error)
            {
                // Retain the same objects and future settlement observations.
                // Do not log arbitrary exception text or synthesize cleanup.
                if (updateFailure == null)
                    updateFailure = (error as SessionContractException)?.Code ?? "BACKEND_UNAVAILABLE";
            }
        }
        void Unschedule()
        {
            if (!scheduled) return;
            EditorApplication.update -= OnEditorUpdate;
            scheduled = false;
        }
        void RevokeOnEditorThread()
        {
            CheckThread();
            domainRevoked = true;
            revoked = true;
            Unschedule();
            AssemblyReloadEvents.beforeAssemblyReload -= RevokeOnEditorThread;
            EditorApplication.quitting -= RevokeOnEditorThread;
            // The original Owner handles Editor lease loss. No retire, restart,
            // receipt manufacture, registry replacement or PID adoption here.
        }
        void RequireActive()
        {
            if (IsRevoked) throw Error("EDITOR_OFFLINE");
            if (updateFailure != null) throw Error(updateFailure);
        }
        static void ObserveFailure(Task original)
        {
            if (original == null) return;
            original.ContinueWith(task => { _ = task.Exception; },
                CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously,
                TaskScheduler.Default);
        }
        static string NormalizeRoot(string projectRoot)
        {
            if (String.IsNullOrEmpty(projectRoot) || !Path.IsPathRooted(projectRoot)) throw Error("EDITOR_OFFLINE");
            var full = Path.GetFullPath(projectRoot);
            var volume = Path.GetPathRoot(full);
            return full.Length == volume.Length ? full : full.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        }
        static void CheckRegistryThread()
        {
            if (registryThread != 0 && Thread.CurrentThread.ManagedThreadId != registryThread) throw Error("EDITOR_OFFLINE");
        }
        static void RequireDomainActive()
        { if (domainRevoked) throw Error("EDITOR_OFFLINE"); }
        void CheckThread()
        { if (Thread.CurrentThread.ManagedThreadId != mainThread) throw Error("EDITOR_OFFLINE"); }
        static SessionContractException Error(string code)
        { return new SessionContractException(code, "Original installed project entry: " + code); }
    }
}
