using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace Rice.AI.Codedb.Editor
{
    // Trusted local filesystem facts. A wire object cannot construct an OS
    // capability; caller must still hold the original project arbitration.
    internal sealed class AICodedbArchiveEntry
    {
        internal readonly bool Directory, Reparse;
        internal readonly ulong Device, Inode, Links;
        internal readonly byte[] Bytes;
        internal AICodedbArchiveEntry(bool directory, bool reparse, ulong device, ulong inode, byte[] bytes, ulong links=1)
        { Directory=directory;Reparse=reparse;Device=device;Inode=inode;Links=links;Bytes=bytes==null?null:(byte[])bytes.Clone(); }
    }
    internal interface IAICodedbSupervisorArchiveSystem
    {
        AICodedbArchiveEntry Inspect(string path);
        IEnumerable<string> Enumerate(string directory);
        void MoveDirectoryExact(string source,string destination);
        void CreateDirectoryFresh(string path);
    }

    // All effects are fixed below the trusted project control directory. No
    // delete, overwrite, rollback, process lookup or fallback archive exists.
    internal sealed class AICodedbWindowsSupervisorArchive
    {
        const long MaxBytes=33L*1024*1024;
        const int MaxEntries=512,MaxFileBytes=4*1024*1024;
        static readonly string[] Members={"supervisor.lock","owner-record.json","publication-state.json","publication-staging"};
        readonly string project,root,control;readonly IAICodedbSupervisorArchiveSystem system;readonly Func<long> clock;
        internal AICodedbWindowsSupervisorArchive(string projectRoot,string projectIdentity,
            IAICodedbSupervisorArchiveSystem filesystem=null,Func<long> now=null)
        {
            if(string.IsNullOrEmpty(projectRoot)||!Path.IsPathRooted(projectRoot)||projectRoot.Length>4096
                ||projectIdentity==null||!projectIdentity.StartsWith("sha256:",StringComparison.Ordinal)||projectIdentity.Length!=71
                ||!projectIdentity.Skip(7).All(c=>c>='0'&&c<='9'||c>='a'&&c<='f'))
                throw Error("BINDING_CONFLICT");
            root=Path.GetFullPath(projectRoot).TrimEnd(Path.DirectorySeparatorChar,Path.AltDirectorySeparatorChar);
            if(root.Length<Path.GetPathRoot(projectRoot).Length)root=Path.GetPathRoot(projectRoot);
            project=projectIdentity;control=Path.Combine(root,"AIWork",".runtime","codedb","control");
            system=filesystem??new AICodedbWindowsArchiveFileSystem();clock=now??Stopwatch.GetTimestamp;
        }
        static SessionContractException Error(string code){return new SessionContractException(code,"Original supervisor archive: "+code);}
        void Live(long cutoff){if(clock()>=cutoff)throw Error("DEADLINE_EXCEEDED");}
        static Dictionary<string,object> Map(object v){var d=v as Dictionary<string,object>;if(d==null)throw Error("HOST_SCHEMA_INVALID");return d;}
        static bool Same(object a,object b){return AICodedbSessionClient.Canonical(a)==AICodedbSessionClient.Canonical(b);}
        static string Hash(byte[] bytes){return AICodedbSessionContract.HashBytes(bytes);}
        static Dictionary<string,object> Identity(AICodedbArchiveEntry e){return new Dictionary<string,object>{{"dev",e.Device.ToString(CultureInfo.InvariantCulture)},{"ino",e.Inode.ToString(CultureInfo.InvariantCulture)}};}
        string Child(string parent,string name)
        {
            if(string.IsNullOrEmpty(name)||name=="."||name==".."||name.IndexOfAny(new[]{'\\','/',':','\0'})>=0
                ||name.EndsWith(".",StringComparison.Ordinal)||name.EndsWith(" ",StringComparison.Ordinal))throw Error("BINDING_CONFLICT");
            var result=Path.GetFullPath(Path.Combine(parent,name));if(result.Length>4096)throw Error("BINDING_CONFLICT");return result;
        }
        AICodedbArchiveEntry Inspect(string path,long cutoff)
        {
            Live(cutoff);var found=system.Inspect(path);Live(cutoff);
            if(found!=null&&(found.Reparse||(!found.Directory&&(found.Links!=1||found.Bytes==null||found.Bytes.Length>MaxFileBytes))))throw Error("BINDING_CONFLICT");return found;
        }
        void Ancestry(string path,long cutoff)
        {
            var list=new List<string>();for(var p=path;!string.IsNullOrEmpty(p);p=Path.GetDirectoryName(p)){list.Add(p);if(list.Count>512)throw Error("BINDING_CONFLICT");}
            foreach(var p in list.AsEnumerable().Reverse()){var e=Inspect(p,cutoff);if(e==null||!e.Directory)throw Error("BINDING_CONFLICT");}
        }
        List<string> Names(string directory,long cutoff,int maximum)
        {
            var found=new List<string>();Live(cutoff);
            foreach(var name in system.Enumerate(directory)){Live(cutoff);Child(directory,name);if(found.Count>=maximum||found.Contains(name,StringComparer.OrdinalIgnoreCase))throw Error("BINDING_CONFLICT");found.Add(name);}
            Live(cutoff);found.Sort(StringComparer.Ordinal);return found;
        }
        Dictionary<string,object> Snapshot(string directory,long cutoff,Dictionary<string,object> previous)
        {
            Ancestry(directory,cutoff);var original=Inspect(directory,cutoff);
            if(original==null||!original.Directory||!Names(directory,cutoff,4).SequenceEqual(Members.OrderBy(n=>n,StringComparer.Ordinal)))throw Error("BINDING_CONFLICT");
            var members=new List<object>();byte[] owner=null,ownerLock=null;
            foreach(var name in Members)
            {
                var full=Child(directory,name);var e=Inspect(full,cutoff);if(e==null)throw Error("BINDING_CONFLICT");
                var staging=name=="publication-staging";
                if(staging?(!e.Directory||Names(full,cutoff,0).Count!=0):(e.Directory||e.Bytes.Length==0))throw Error("BINDING_CONFLICT");
                if(name=="owner-record.json")owner=e.Bytes;if(name=="supervisor.lock")ownerLock=e.Bytes;
                members.Add(new Dictionary<string,object>{{"relative_path",name},{"kind",staging?"directory":"file"},{"identity",Identity(e)},
                    {"byte_length",staging?0L:(long)e.Bytes.Length},{"sha256",staging?null:Hash(e.Bytes)}});
                if(!SameEntry(e,Inspect(full,cutoff)))throw Error("BINDING_CONFLICT");
            }
            if(!owner.SequenceEqual(ownerLock))throw Error("BINDING_CONFLICT");
            var record=AICodedbSessionContract.ParseBytes(owner,MaxFileBytes);
            if(!Equals(record.ContainsKey("kind")?record["kind"]:null,"codedb_owner_record")||!Equals(record.ContainsKey("project_identity")?record["project_identity"]:null,project)
                ||!record.ContainsKey("binding")||!Same(record["binding"],previous))throw Error("BINDING_CONFLICT");
            if(!SameEntry(original,Inspect(directory,cutoff))||!Names(directory,cutoff,4).SequenceEqual(Members.OrderBy(n=>n,StringComparer.Ordinal)))throw Error("BINDING_CONFLICT");
            // Re-read every previous member after the final member. An earlier
            // file cannot change unnoticed while a later one is inspected.
            foreach(Dictionary<string,object> member in members)
            {
                var e=Inspect(Child(directory,(string)member["relative_path"]),cutoff);
                if(e==null||!Same(Identity(e),member["identity"])||e.Directory!=(Equals(member["kind"],"directory"))
                    ||!e.Directory&&(e.Bytes.LongLength!=(long)member["byte_length"]||Hash(e.Bytes)!=(string)member["sha256"]))throw Error("BINDING_CONFLICT");
                if(e.Directory&&Names(Child(directory,(string)member["relative_path"]),cutoff,0).Count!=0)throw Error("BINDING_CONFLICT");
            }
            return new Dictionary<string,object>{{"root_identity",Identity(original)},{"members",members}};
        }
        static bool SameEntry(AICodedbArchiveEntry a,AICodedbArchiveEntry b)
        {return a!=null&&b!=null&&a.Directory==b.Directory&&a.Reparse==b.Reparse&&a.Device==b.Device&&a.Inode==b.Inode
            &&a.Links==b.Links&&(a.Directory||(a.Bytes!=null&&b.Bytes!=null&&a.Bytes.SequenceEqual(b.Bytes)));}
        void Inventory(long cutoff,bool archivePresent)
        {
            var pending=new Stack<Tuple<string,int>>();pending.Push(Tuple.Create(control,0));int count=0;long bytes=0;
            while(pending.Count!=0)
            {
                Live(cutoff);var next=pending.Pop();var names=Names(next.Item1,cutoff,MaxEntries);
                foreach(var name in names)
                {
                    if(++count>MaxEntries)throw Error("BINDING_CONFLICT");
                    var path=Child(next.Item1,name);var e=Inspect(path,cutoff);if(e==null)throw Error("BINDING_CONFLICT");
                    if(next.Item2==0&&(!e.Directory||!new[]{"supervisor","contracts","authority-archive"}.Contains(name,StringComparer.Ordinal)))throw Error("BINDING_CONFLICT");
                    if(e.Directory){if(next.Item2>=MaxEntries)throw Error("BINDING_CONFLICT");pending.Push(Tuple.Create(path,next.Item2+1));}
                    else {bytes+=e.Bytes.Length;if(bytes>MaxBytes)throw Error("BINDING_CONFLICT");}
                }
            }
            // Renaming retains all old entries. New active supervisor and a
            // missing archive parent add one/two entries, never subtract old.
            if(count+1+(archivePresent?0:1)>MaxEntries)throw Error("BINDING_CONFLICT");Live(cutoff);
        }
        internal Dictionary<string,object> Archive(Dictionary<string,object> expectedManifest,Dictionary<string,object> previousBinding,long originalDeadline)
        {
            Live(originalDeadline);AICodedbParentTransitionHolder.ValidateBinding(previousBinding);AICodedbParentTransitionHolder.ValidateManifest(expectedManifest);
            var expected=AICodedbSessionContract.ParseBytes(Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(expectedManifest)),65536);
            Ancestry(control,originalDeadline);var source=Child(control,"supervisor");var parent=Child(control,"authority-archive");var destination=Child(parent,(string)previousBinding["owner_epoch"]);
            var before=Snapshot(source,originalDeadline,previousBinding);if(!Same(before,expected))throw Error("BINDING_CONFLICT");
            var parentEntry=Inspect(parent,originalDeadline);if(parentEntry!=null&&!parentEntry.Directory)throw Error("BINDING_CONFLICT");
            if(Inspect(destination,originalDeadline)!=null)throw Error("BINDING_CONFLICT");
            var baseEntry=parentEntry??Inspect(control,originalDeadline);
            if(!Equals(Map(before["root_identity"])["dev"],baseEntry.Device.ToString(CultureInfo.InvariantCulture)))throw Error("BINDING_CONFLICT");
            Inventory(originalDeadline,parentEntry!=null);
            if(parentEntry==null){Live(originalDeadline);system.CreateDirectoryFresh(parent);Live(originalDeadline);parentEntry=Inspect(parent,originalDeadline);}
            if(parentEntry==null||!parentEntry.Directory||!Equals(Map(before["root_identity"])["dev"],parentEntry.Device.ToString(CultureInfo.InvariantCulture)))throw Error("BINDING_CONFLICT");
            Ancestry(parent,originalDeadline);
            if(Inspect(destination,originalDeadline)!=null||!Same(Snapshot(source,originalDeadline,previousBinding),expected))throw Error("BINDING_CONFLICT");
            Live(originalDeadline);system.MoveDirectoryExact(source,destination);Live(originalDeadline);
            if(Inspect(source,originalDeadline)!=null)throw Error("BINDING_CONFLICT");
            var after=Snapshot(destination,originalDeadline,previousBinding);if(!Same(after,expected))throw Error("BINDING_CONFLICT");
            Live(originalDeadline);system.CreateDirectoryFresh(source);Live(originalDeadline);
            var active=Inspect(source,originalDeadline);if(active==null||!active.Directory||Names(source,originalDeadline,0).Count!=0)throw Error("BINDING_CONFLICT");
            var hash=Hash(Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(expected)));
            return new Dictionary<string,object>{{"archive_relative_path","authority-archive/"+previousBinding["owner_epoch"]},{"source_manifest_sha256",hash},
                {"destination_manifest_sha256",hash},{"source_absent",true},{"completed",true}};
        }
    }

    // Actual Windows implementation is source-only in the offline package.
    // Node24 libuv fs__stat_handle/fs__stat_assign_statbuf uses volume serial
    // LowPart + 64-bit file InternalInformation.IndexNumber (not FILE_ID_128).
    internal sealed class AICodedbWindowsArchiveFileSystem:IAICodedbSupervisorArchiveSystem
    {
        const uint DirectoryFlag=0x10,ReparseFlag=0x400,OpenReparse=0x00200000,Backup=0x02000000;
        [StructLayout(LayoutKind.Sequential)]struct FileTime{internal uint Low,High;}
        [StructLayout(LayoutKind.Sequential)]struct Info
        {internal uint Attributes;internal FileTime Creation,Access,Write;internal uint Volume,SizeHigh,SizeLow,Links,IndexHigh,IndexLow;}
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern SafeFileHandle CreateFileW(string name,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
        [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetFileInformationByHandle(SafeFileHandle handle,out Info value);
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool MoveFileExW(string source,string destination,uint flags);
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool CreateDirectoryW(string name,IntPtr security);
        static void Windows(){if(Environment.OSVersion.Platform!=PlatformID.Win32NT)throw new PlatformNotSupportedException("Windows archive filesystem required.");}
        static Info ReadInfo(SafeFileHandle handle){Info info;if(!GetFileInformationByHandle(handle,out info))throw new Win32Exception(Marshal.GetLastWin32Error());return info;}
        static bool Stable(Info a,Info b){return a.Attributes==b.Attributes&&a.Volume==b.Volume&&a.IndexHigh==b.IndexHigh&&a.IndexLow==b.IndexLow
            &&a.Links==b.Links&&a.SizeHigh==b.SizeHigh&&a.SizeLow==b.SizeLow&&a.Write.High==b.Write.High&&a.Write.Low==b.Write.Low;}
        public AICodedbArchiveEntry Inspect(string path)
        {
            Windows();
            using(var handle=CreateFileW(path,0x80000000|0x80,1|2|4,IntPtr.Zero,3,OpenReparse|Backup,IntPtr.Zero))
            {
                if(handle.IsInvalid){var error=Marshal.GetLastWin32Error();if(error==2||error==3)return null;throw new Win32Exception(error);}
                var before=ReadInfo(handle);var directory=(before.Attributes&DirectoryFlag)!=0;var reparse=(before.Attributes&ReparseFlag)!=0;byte[] bytes=null;
                if(!directory&&!reparse)
                {
                    var size=((ulong)before.SizeHigh<<32)|before.SizeLow;if(size>4194304)throw new IOException("Archive file size exceeds fixed limit.");
                    using(var stream=new FileStream(handle,FileAccess.Read,65536,false))
                    {bytes=new byte[(int)size];var offset=0;while(offset<bytes.Length){var n=stream.Read(bytes,offset,bytes.Length-offset);if(n==0)throw new EndOfStreamException();offset+=n;}
                        if(stream.ReadByte()!=-1||!Stable(before,ReadInfo(handle)))throw new IOException("Original archive file changed during read.");}
                }
                else if(!Stable(before,ReadInfo(handle)))throw new IOException("Original archive entry changed during read.");
                return new AICodedbArchiveEntry(directory,reparse,before.Volume,((ulong)before.IndexHigh<<32)|before.IndexLow,bytes,before.Links);
            }
        }
        public IEnumerable<string> Enumerate(string directory)
        {Windows();foreach(var full in System.IO.Directory.EnumerateFileSystemEntries(directory))yield return Path.GetFileName(full);}
        public void MoveDirectoryExact(string source,string destination)
        {Windows();if(!MoveFileExW(source,destination,0))throw new Win32Exception(Marshal.GetLastWin32Error());}
        public void CreateDirectoryFresh(string path)
        {Windows();if(!CreateDirectoryW(path,IntPtr.Zero))throw new Win32Exception(Marshal.GetLastWin32Error());}
    }
}
