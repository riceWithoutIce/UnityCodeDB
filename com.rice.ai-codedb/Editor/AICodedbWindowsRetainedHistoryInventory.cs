using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;

namespace Rice.AI.Codedb.Editor
{
    // Read-only exact layout. No rename, deletion, process discovery or proof adoption.
    internal sealed class AICodedbWindowsRetainedHistoryInventory
    {
        static readonly string[] ArchiveOnly = { "authority-archive", "supervisor" };
        static readonly string[] WithContracts = { "authority-archive", "contracts", "supervisor" };
        readonly string control,project,schemas;readonly IAICodedbSupervisorArchiveSystem fs;readonly Func<long> now;
        readonly Func<byte[],Dictionary<string,object>> parsePublication;
        internal AICodedbWindowsRetainedHistoryInventory(string projectRoot,string projectIdentity,string schemaDirectory,
            IAICodedbSupervisorArchiveSystem filesystem=null,Func<long> clock=null,
            Func<byte[],Dictionary<string,object>> trustedPublicationParser=null)
        {control=Path.Combine(projectRoot,"AIWork",".runtime","codedb","control");project=projectIdentity;schemas=schemaDirectory;
            fs=filesystem??new AICodedbWindowsArchiveFileSystem();now=clock??Stopwatch.GetTimestamp;
            parsePublication=trustedPublicationParser??(bytes=>AICodedbSessionContract.ParseDocument(bytes,"publication-state",schemas));}
        static SessionContractException Error(){return new SessionContractException("BINDING_CONFLICT","Retained history layout is not admissible.");}
        void Live(long deadline){if(now()>=deadline)throw new SessionContractException("DEADLINE_EXCEEDED","Original history cutoff expired.");}
        AICodedbArchiveEntry Inspect(string path,long deadline)
        {Live(deadline);var e=fs.Inspect(path);Live(deadline);if(e!=null&&(e.Reparse||!e.Directory&&(e.Links!=1||e.Bytes==null||e.Bytes.Length>4194304)))throw Error();return e;}
        static string U(ulong n){return n.ToString(CultureInfo.InvariantCulture);}
        static Dictionary<string,object> Id(AICodedbArchiveEntry e){return new Dictionary<string,object>{{"dev",U(e.Device)},{"ino",U(e.Inode)}};}
        string[] Names(string dir,long deadline)
        {
            Live(deadline);var names=new List<string>();var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach(var name in fs.Enumerate(dir)){Live(deadline);if(names.Count>=512||String.IsNullOrEmpty(name)||name=="."||name==".."
                ||name.IndexOfAny(new[]{'\\','/',':','\0'})>=0||name.EndsWith(".",StringComparison.Ordinal)||name.EndsWith(" ",StringComparison.Ordinal)||!seen.Add(name))throw Error();names.Add(name);}
            return names.OrderBy(n=>n,StringComparer.Ordinal).ToArray();
        }
        void Ancestry(long deadline)
        {for(var p=control;!String.IsNullOrEmpty(p);p=Path.GetDirectoryName(p)){var e=Inspect(p,deadline);if(e==null||!e.Directory)throw Error();}}

        void CollectArchivedCoordinator(Dictionary<string,object> state, Dictionary<string,object> binding,
            Dictionary<string,byte[]> records, Dictionary<string,HashSet<string>> directories)
        {
            var admissions = ((List<object>)state["admissions"]).Cast<Dictionary<string,object>>()
                .Where(item => Equals(item["source_kind"], "coordinator")).ToArray();
            if (admissions.Length == 0) return;
            var backend = AICodedbOwnerControlCodec.Map(AICodedbOwnerControlCodec.Map(state["internal_facts"])["backend"]);
            var admission = admissions[0];
            var reference = AICodedbOwnerControlCodec.Map(admission["execution_ref"]);
            var version = ((long)binding["control_contract_version"]).ToString(CultureInfo.InvariantCulture);
            var parts = new[] { "contracts", (string)binding["control_contract_id"], "v" + version,
                "background-sources", (string)binding["owner_epoch"], "coordinator.json" };
            var relative = String.Join("/", parts);
            if (admissions.Length != 1 || !Equals(backend["state"], "Stopped") || !Equals(backend["reason_code"], "AUTHORITY_STOPPED")
                || (!Equals(admission["state"], "Consumed") && !Equals(admission["state"], "Retired"))
                || admission["expected_producer_epoch"] != null || !Equals(reference["relative_path"], relative)
                || !Equals(reference["revision"], 1L)) throw Error();

            var bytes = AICodedbOwnerControlCodec.Bytes(new Dictionary<string,object> {
                { "schema_version", 1L }, { "kind", "codedb_background_source_execution" },
                { "project_identity", project }, { "binding", binding }, { "admission_id", admission["admission_id"] },
                { "source_kind", "coordinator" }, { "operation_id", null }, { "expected_producer_epoch", null }, { "state", "Admitted" }
            });
            if (!Equals(reference["sha256"], AICodedbSessionContract.HashBytes(bytes))) throw Error();
            records.Add(relative, bytes);
            for (var i = 1; i < parts.Length; i++)
            {
                var directory = String.Join("/", parts, 0, i);
                if (!directories.TryGetValue(directory, out var children))
                    directories.Add(directory, children = new HashSet<string>(StringComparer.Ordinal));
                children.Add(parts[i]);
            }
        }

        internal Dictionary<string,object> CaptureIfRetained(string release,string profile,Dictionary<string,object> binding,long deadline)
        {
            Live(deadline);var root=Inspect(control,deadline);if(root==null)return null;if(!root.Directory)throw Error();Ancestry(deadline);
            var top=Names(control,deadline);if(!top.Contains("authority-archive",StringComparer.Ordinal))return null;
            if(!top.SequenceEqual(ArchiveOnly,StringComparer.Ordinal)&&!top.SequenceEqual(WithContracts,StringComparer.Ordinal))throw Error();
            var entries=new List<object>();var historicalBindings=new List<object>();long total=0;
            var originals=new Dictionary<string,AICodedbArchiveEntry>(StringComparer.Ordinal);
            var listings=new Dictionary<string,string[]>(StringComparer.Ordinal){{control,top}};
            var sourceRecords = new Dictionary<string,byte[]>(StringComparer.Ordinal);
            var sourceDirectories = new Dictionary<string,HashSet<string>>(StringComparer.Ordinal);
            Func<string,string,AICodedbArchiveEntry> add=(relative,kind)=>{
                if(entries.Count>=512)throw Error();var full=Path.Combine(control,relative.Replace('/',Path.DirectorySeparatorChar));var e=Inspect(full,deadline);
                if(e==null||e.Directory!=(kind=="directory"))throw Error();originals.Add(full,e);
                var item=new Dictionary<string,object>{{"relative_path",relative},{"kind",kind},{"dev",U(e.Device)},{"ino",U(e.Inode)}};
                if(!e.Directory){total+=e.Bytes.LongLength;if(total>33L*1024*1024||e.Bytes.Length==0)throw Error();item.Add("byte_length",e.Bytes.LongLength);item.Add("sha256",AICodedbSessionContract.HashBytes(e.Bytes));item.Add("nlink",U(e.Links));}
                entries.Add(item);return e;
            };
            Action<string> empty=relative=>{var full=Path.Combine(control,relative.Replace('/',Path.DirectorySeparatorChar));var names=Names(full,deadline);if(names.Length!=0)throw Error();listings[full]=names;};
            add("supervisor","directory");empty("supervisor");add("authority-archive","directory");
            var archiveRoot=Path.Combine(control,"authority-archive");var epochs=Names(archiveRoot,deadline);listings[archiveRoot]=epochs;
            foreach(var epoch in epochs)
            {
                if(!Regex.IsMatch(epoch,@"\A[0-9a-f]{32}\z")||Equals(binding["owner_epoch"],epoch))throw Error();
                var rel="authority-archive/"+epoch;add(rel,"directory");var full=Path.Combine(archiveRoot,epoch);var names=Names(full,deadline);
                if(!names.SequenceEqual(new[]{"owner-record.json","publication-staging","publication-state.json","supervisor.lock"},StringComparer.Ordinal))throw Error();listings[full]=names;
                var owner=add(rel+"/owner-record.json","file");add(rel+"/publication-staging","directory");empty(rel+"/publication-staging");
                var publication=add(rel+"/publication-state.json","file");var oldLock=add(rel+"/supervisor.lock","file");
                if(!owner.Bytes.SequenceEqual(oldLock.Bytes))throw Error();var record=AICodedbSessionContract.ParseBytes(owner.Bytes,4194304);
                var keys=new[]{"schema_version","kind","project_identity","binding","lock_nonce"};
                if(record.Count!=keys.Length||keys.Any(k=>!record.ContainsKey(k))||!Equals(record["schema_version"],1L)
                    ||!Equals(record["kind"],"codedb_owner_record")||!Equals(record["project_identity"],project)
                    ||!(record["lock_nonce"] is string)||!Regex.IsMatch((string)record["lock_nonce"],@"\A[0-9a-f]{32}\z"))throw Error();
                var old=AICodedbOwnerControlCodec.Map(record["binding"]);AICodedbParentTransitionHolder.ValidateBinding(old);
                if(!Equals(old["owner_epoch"],epoch)||!Equals(old["control_contract_id"],"codedb-product-entry")||!Equals(old["lifecycle_id"],"codedb-product-entry"))throw Error();
                // Old releases remain inert inventory. They never become the current
                // Entry binding or an original-exit/restart credential.
                if(!Equals(old["control_contract_sha256"],release)||!Equals(old["runtime_contract_sha256"],profile))
                    historicalBindings.Add(new Dictionary<string,object>{{"owner_epoch",epoch},{"control_contract_sha256",old["control_contract_sha256"]},{"runtime_contract_sha256",old["runtime_contract_sha256"]}});
                var state=parsePublication(publication.Bytes);Live(deadline);
                if(!state.ContainsKey("kind")||!Equals(state["kind"],"codedb_publication_state")||!state.ContainsKey("project_identity")||!state.ContainsKey("binding"))throw Error();
                if(!Equals(state["project_identity"],project)||AICodedbSessionClient.Canonical(state["binding"])!=AICodedbSessionClient.Canonical(old))throw Error();
                CollectArchivedCoordinator(state, old, sourceRecords, sourceDirectories);
            }
            if (!top.SequenceEqual(sourceRecords.Count == 0 ? ArchiveOnly : WithContracts, StringComparer.Ordinal)) throw Error();
            foreach (var pair in sourceDirectories.OrderBy(pair => pair.Key, StringComparer.Ordinal))
            {
                add(pair.Key, "directory");
                var full = Path.Combine(control, pair.Key.Replace('/', Path.DirectorySeparatorChar));
                var children = Names(full, deadline);
                if (!pair.Value.SetEquals(children)) throw Error();
                listings.Add(full, children);
            }
            foreach (var pair in sourceRecords)
                if (!add(pair.Key, "file").Bytes.SequenceEqual(pair.Value)) throw Error();
            foreach(var pair in originals){var e=Inspect(pair.Key,deadline);if(e==null||AICodedbSessionClient.Canonical(Id(e))!=AICodedbSessionClient.Canonical(Id(pair.Value))
                ||e.Directory!=pair.Value.Directory||e.Links!=pair.Value.Links||!e.Directory&&!e.Bytes.SequenceEqual(pair.Value.Bytes))throw Error();}
            foreach(var pair in listings)if(!Names(pair.Key,deadline).SequenceEqual(pair.Value,StringComparer.Ordinal))throw Error();
            var last=Inspect(control,deadline);if(last==null||AICodedbSessionClient.Canonical(Id(last))!=AICodedbSessionClient.Canonical(Id(root)))throw Error();
            Live(deadline);return new Dictionary<string,object>{{"project_identity",project},{"control_identity",Id(root)},
                {"entries",entries.OrderBy(e=>(string)((Dictionary<string,object>)e)["relative_path"],StringComparer.Ordinal).ToList()},{"byte_length",total},
                {"historical_bindings",historicalBindings.OrderBy(e=>(string)((Dictionary<string,object>)e)["owner_epoch"],StringComparer.Ordinal).ToList()}};
        }
    }
}
