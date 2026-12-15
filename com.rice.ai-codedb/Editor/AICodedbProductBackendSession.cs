using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;

namespace Rice.AI.Codedb.Editor
{
    // Explicit installation-owned composition. Manager attach/detach, read-only
    // status and extra MCP sessions never construct or invoke this start port.
    internal sealed class AICodedbProductBackendSession
    {
        readonly object gate=new object();readonly int mainThread;
        readonly AICodedbBackendInstallation installation;readonly Dictionary<string,object> binding;
        readonly string projectIdentity;readonly int timeoutMs;
        readonly AICodedbParentLaunchAttempt attempt;
        readonly IAICodedbParentStopArchivePort stopArchive;
        AICodedbEditorBackendOwner owner;bool startAttempted;Task stop;
        internal Task Preparation {get{return attempt.Preparation;}}
        internal Task ClaimSettlement {get{return attempt.ClaimSettlement;}}
        internal Task ControlSettlement {get{return attempt.ControlSettlement;}}
        internal Task AttachmentSettlement {get{return attempt.AttachmentSettlement;}}
        internal Task AbortSettlement {get{return attempt.AbortSettlement;}}
        internal bool AbortRequested {get{return attempt.AbortRequested;}}
        internal long? OriginalStopCutoff { get { var value=Owner;return value==null?null:value.OriginalStopCutoff; } }
        internal Dictionary<string,object> CopyCompilationEvidence()
        {
            var value=Owner;var windows=stopArchive as AICodedbWindowsParentLaunchPorts;
            return new Dictionary<string,object> {
                {"owner_exists",value!=null}, {"abort_requested",attempt.AbortRequested},
                {"abort_settlement",Status(attempt.AbortSettlement)},
                {"claim_state",(windows?.OriginalClaim as AICodedbWindowsProjectClaim)?.State},
                {"stop_archive_claim_state",windows?.StopArchiveClaimState},
                {"stop_archive_task",Status(windows?.StopArchiveTask)},
                {"stop_archive_claim_settlement",Status(windows?.StopArchiveClaimSettlement)},
                {"stop_archive_failure",windows?.StopArchiveFailureCode},
                {"release",value?.ParentTransition?.CopyCompilationEvidence()}
            };
        }
        static string Status(Task task){return task==null?null:task.Status.ToString();}
        internal Dictionary<string,object> StartupDiagnostic
        {
            get
            {
                var value=attempt.CopyStartupDiagnostic();var current=Owner;
                if(current!=null)
                {
                    value["owner_startup_stage"]=current.StartupStage;
                    value["connection_stage"]=current.ConnectionStage;
                    value["attachment_stage"]=current.AttachmentStage;
                    value["cleanup_stage"]=current.CleanupStage;
                    value["editor_diagnostic"]=current.EditorStartupDiagnostics;
                    value["node_diagnostic"]=current.NodeStartupDiagnostics;
                    value["editor_session_diagnostic"]=current.CopySessionDiagnostic();
                }
                return value;
            }
        }
        internal AICodedbEditorBackendOwner Owner {get{lock(gate)return owner;}}
        // Explicit product start factory, called by the trusted installation
        // owner on the Editor thread. It never reads an old installation
        // pointer or derives trusted digests from whatever is on disk.
        internal static AICodedbProductBackendSession CreateWindowsOnEditorThread(
            AICodedbBackendInstallation selectedInstallation,Dictionary<string,object> targetBinding,
            string expectedProjectIdentity,int originalTimeoutMs,AICodedbParentTransitionHolder previous=null)
        {
            var assets=Application.dataPath;
            if(string.IsNullOrEmpty(assets)||!Path.IsPathRooted(assets)
                ||!String.Equals(Path.GetFileName(assets),"Assets",StringComparison.Ordinal))throw Error("EDITOR_OFFLINE");
            var projectRoot=Path.GetDirectoryName(assets);
            var location=AICodedbSessionContract.LocateProject(projectRoot);
            if(!String.Equals(location["project_identity"],expectedProjectIdentity,StringComparison.Ordinal))throw Error("BINDING_CONFLICT");
            return new AICodedbProductBackendSession(selectedInstallation,targetBinding,expectedProjectIdentity,originalTimeoutMs,
                new AICodedbWindowsParentLaunchPorts(projectRoot,expectedProjectIdentity,schemaDirectory:selectedInstallation.SchemaDirectory),previous);
        }
        internal AICodedbProductBackendSession(AICodedbBackendInstallation selectedInstallation,
            Dictionary<string,object> targetBinding,string expectedProjectIdentity,int originalTimeoutMs,
            IAICodedbParentLaunchPorts originalPorts,AICodedbParentTransitionHolder previous=null)
        {
            installation=selectedInstallation??throw new ArgumentNullException(nameof(selectedInstallation));
            mainThread=Thread.CurrentThread.ManagedThreadId;binding=AICodedbOwnerControlCodec.Clone(targetBinding);
            projectIdentity=expectedProjectIdentity;timeoutMs=originalTimeoutMs;
            stopArchive=originalPorts as IAICodedbParentStopArchivePort;
            attempt=new AICodedbParentLaunchAttempt(projectIdentity,binding,installation.Manifest.Sha256,installation.Profile.Sha256,
                previous,timeoutMs,originalPorts??throw new ArgumentNullException(nameof(originalPorts)));
        }
        // Called once on the original Editor thread after Preparation. The
        // trusted caller supplies the actual original child/connector only in
        // offline tests; public configuration has no injection entry.
        internal AICodedbEditorBackendOwner StartOnEditorThread(
            Func<ProcessStartInfo,AICodedbEditorBackendLauncher.Child> originalStart=null,
            AICodedbSessionConnection.Connector originalConnect=null)
        {
            if(Thread.CurrentThread.ManagedThreadId!=mainThread)throw Error("EDITOR_OFFLINE");
            lock(gate){if(startAttempted)throw Error("BUSY");if(!Preparation.IsCompleted)throw Error("BUSY");
                Preparation.GetAwaiter().GetResult();startAttempted=true;}
            return attempt.Spawn((launch,control)=>{
                // Owner verifies current Unity root and exact selected bytes;
                // claim release waits this same owner's actual attachment.
                var created=new AICodedbEditorBackendOwner(installation.Node.Path,installation.Entry.Path,projectIdentity,binding,
                    installation.SchemaDirectory,installation.Environment,timeoutMs,installation.Node,installation.Entry,
                    installation.Manifest,installation.Profile,originalStart,originalConnect,originalAttempt:launch,
                    openMcpDelivery: (project, packet) => {
                        var server = AICodedbWindowsMcpDelivery.Start(project, packet);
                        return Tuple.Create<IDisposable, Task>(server, server.Settlement);
                    });
                attempt.RegisterSpawnedOwnerSettlement(created.TenureSettlement);
                lock(gate)owner=created;return created;
            },created=>created.Attachment);
        }
        internal Task StopAsync(long? originalCutoff=null)
        {
            lock(gate)
            {
                if(owner==null)return attempt.AbortOriginalAsync();
                if(stop!=null)return stop;
                if(stopArchive!=null)owner.ConfigureParentStopArchive(stopArchive);
                return stop=StopOriginalAsync(owner,originalCutoff);
            }
        }
        static async Task StopOriginalAsync(AICodedbEditorBackendOwner original,long? originalCutoff)
        {
            await original.CloseAsync(originalCutoff).ConfigureAwait(false);
            var holder=original.ParentTransition;
            if(holder==null)throw Error("STOP_UNCONFIRMED");
            await holder.ProofSettlement.ConfigureAwait(false);
            await holder.Availability.ConfigureAwait(false);
        }
        // Narrow trusted product handoff only. The original Owner retains the
        // Editor connection, business admission gate and all query settlement.
        internal Task<Dictionary<string,object>> FindAsync(string operationKey,string query,int limit,int requestMs,CancellationToken cancellation)
        {
            if(Thread.CurrentThread.ManagedThreadId!=mainThread)throw Error("EDITOR_OFFLINE");
            lock(gate){if(owner==null)throw Error("EDITOR_OFFLINE");return owner.FindAsync(operationKey,query,limit,requestMs,cancellation);}
        }
        internal Task<Dictionary<string,object>> ReadFileAsync(string operationKey,string path,int startLine,int endLine,int requestMs,CancellationToken cancellation)
        {
            if(Thread.CurrentThread.ManagedThreadId!=mainThread)throw Error("EDITOR_OFFLINE");
            lock(gate){if(owner==null)throw Error("EDITOR_OFFLINE");return owner.ReadFileAsync(operationKey,path,startLine,endLine,requestMs,cancellation);}
        }
        internal Task<Dictionary<string,object>> TextSearchAsync(string operationKey,string query,int limit,int requestMs,CancellationToken cancellation)
        {
            if(Thread.CurrentThread.ManagedThreadId!=mainThread)throw Error("EDITOR_OFFLINE");
            lock(gate){if(owner==null)throw Error("EDITOR_OFFLINE");return owner.TextSearchAsync(operationKey,query,limit,requestMs,cancellation);}
        }
        internal Task AbortOriginalAsync(){return attempt.AbortOriginalAsync();}
        internal AICodedbParentTransitionHolder PreviousForNormalRestart
        {get{lock(gate){if(owner==null||owner.ParentTransition==null)throw Error("STOP_UNCONFIRMED");return owner.ParentTransition;}}}
        static SessionContractException Error(string code){return new SessionContractException(code,"Original product backend session: "+code);}
    }
}
