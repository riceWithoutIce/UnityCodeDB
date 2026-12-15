using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;

namespace Rice.AI.Codedb.Editor
{
    // Trusted installation handoff only. No pointer discovery, old receipt,
    // runtime digest adoption, downloads or Manager configuration enters here.
    internal sealed class AICodedbBackendInstallation
    {
        internal readonly string Root, SchemaDirectory;
        internal readonly AICodedbEditorBackendLauncher.SelectedFile Node, Entry, Manifest, Profile;
        readonly Dictionary<string,string> environment;
        internal IDictionary<string,string> Environment {get{return new Dictionary<string,string>(environment,StringComparer.OrdinalIgnoreCase);}}
        internal AICodedbBackendInstallation(string installedRoot,string schemaDirectory,
            AICodedbEditorBackendLauncher.SelectedFile node,AICodedbEditorBackendLauncher.SelectedFile entry,
            AICodedbEditorBackendLauncher.SelectedFile manifest,AICodedbEditorBackendLauncher.SelectedFile profile,
            IDictionary<string,string> fixedEnvironment)
        {
            Root=Absolute(installedRoot);SchemaDirectory=Absolute(schemaDirectory);
            var rootPrefix=Root.EndsWith(Path.DirectorySeparatorChar.ToString(),StringComparison.Ordinal)?Root:Root+Path.DirectorySeparatorChar;
            if(!SchemaDirectory.StartsWith(rootPrefix,StringComparison.OrdinalIgnoreCase))throw Error();
            Node=Selected(node,"node/node.exe",256L*1024*1024);Entry=Selected(entry,"Tools~/codedb-session-editor-main.mjs",4L*1024*1024);
            Manifest=Selected(manifest,"backend-release.json",262144);Profile=Selected(profile,"Tools~/codedb-session-runtime-profile.json",4L*1024*1024);
            if(fixedEnvironment==null)throw Error();
            environment=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
            foreach(var pair in fixedEnvironment)
            {
                if(string.IsNullOrEmpty(pair.Key)||pair.Value==null||pair.Key.IndexOfAny(new[]{'\0','='})>=0||pair.Value.IndexOf('\0')>=0
                    ||pair.Key.Equals("NODE_OPTIONS",StringComparison.OrdinalIgnoreCase)||pair.Key.Equals("NODE_PATH",StringComparison.OrdinalIgnoreCase))throw Error();
                environment.Add(pair.Key,pair.Value);
            }
        }
        AICodedbEditorBackendLauncher.SelectedFile Selected(AICodedbEditorBackendLauncher.SelectedFile selected,string relative,long maximum)
        {
            var expected=Path.GetFullPath(Path.Combine(Root,relative.Replace('/',Path.DirectorySeparatorChar)));
            if(selected==null||!String.Equals(expected,Absolute(selected.Path),StringComparison.OrdinalIgnoreCase)
                ||selected.Bytes<1||selected.Bytes>maximum||selected.Sha256==null||!Regex.IsMatch(selected.Sha256,@"\A[0-9a-f]{64}\z"))throw Error();
            return new AICodedbEditorBackendLauncher.SelectedFile(expected,selected.Bytes,selected.Sha256);
        }
        static string Absolute(string value)
        {
            if(string.IsNullOrEmpty(value)||value.Length>4096||!Regex.IsMatch(value.Replace('\\','/'),@"\A[A-Za-z]:/"))throw Error();
            if(value.Replace('\\','/').Split('/').Any(p=>p=="."||p==".."||p.EndsWith(".",StringComparison.Ordinal)||p.EndsWith(" ",StringComparison.Ordinal)))throw Error();
            var full=Path.GetFullPath(value);var volume=Path.GetPathRoot(full);
            return full.Length==volume.Length?volume:full.TrimEnd(Path.DirectorySeparatorChar,Path.AltDirectorySeparatorChar);
        }
        static SessionContractException Error(){return new SessionContractException("RELEASE_FILE_MISMATCH","Exact trusted installed selection required.");}
    }
}
