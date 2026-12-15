// Build-time source generation only. The trusted assembler supplies a pinned
// manifest and installation root. Import/generation performs no filesystem IO.
import path from 'node:path';
import { selectBackendRelease } from './codedb-session-backend-release.mjs';

const literal = value => '@"' + value.replaceAll('"', '""') + '"';

export function generateInstalledBackendSelection(pinnedRelease) {
  const selected = selectBackendRelease(pinnedRelease);
  const entry = selected.sources.find(r => r.path === 'Tools~/codedb-session-editor-main.mjs');
  const profile = selected.sources.find(r => r.path === 'Tools~/codedb-session-runtime-profile.json');
  const manifest = { absolute: path.win32.join(selected.root, 'backend-release.json'),
    bytes: pinnedRelease.manifestBytes.length, sha256: selected.manifestSha256 };
  const rows = { Node: selected.artifacts.node, Entry: entry, Manifest: manifest, Profile: profile };
  const fields = Object.entries(rows).map(([name, row]) =>
    `        internal const string ${name}Path = ${literal(row.absolute)};\n`
    + `        internal const long ${name}Bytes = ${row.bytes}L;\n`
    + `        internal const string ${name}Sha256 = ${literal(row.sha256)};`).join('\n');
  const source = `// Generated from a pinned release during assembly; never regenerated at startup.
using System.Collections.Generic;
namespace Rice.AI.Codedb.Editor
{
    internal static class AICodedbInstalledBackendSelection
    {
        internal const string Root = ${literal(selected.root)};
        internal const string SchemaDirectory = ${literal(path.win32.join(selected.root, 'Tools~/session-contracts'))};
${fields}
        internal static AICodedbBackendInstallation Create(IDictionary<string,string> fixedEnvironment)
        {
            return new AICodedbBackendInstallation(Root, SchemaDirectory,
                new AICodedbEditorBackendLauncher.SelectedFile(NodePath, NodeBytes, NodeSha256),
                new AICodedbEditorBackendLauncher.SelectedFile(EntryPath, EntryBytes, EntrySha256),
                new AICodedbEditorBackendLauncher.SelectedFile(ManifestPath, ManifestBytes, ManifestSha256),
                new AICodedbEditorBackendLauncher.SelectedFile(ProfilePath, ProfileBytes, ProfileSha256),
                fixedEnvironment);
        }
    }
}
`;
  return Object.freeze({ source, root: selected.root, manifestSha256: selected.manifestSha256,
    files: Object.freeze(Object.fromEntries(Object.entries(rows).map(([name, row]) =>
      [name, Object.freeze({ path: row.absolute, bytes: row.bytes, sha256: row.sha256 })]))) });
}

// Emit the product caller separately so selection-only consumers keep their
// original source/dependency closure. Both files must come from the same pin.
// Registration captures an installation; it never starts the backend.
export function generateInstalledBackendEntry(pinnedRelease) {
  const selection = generateInstalledBackendSelection(pinnedRelease);
  const source = `// Generated with the pinned selection during assembly; no automatic startup.
using System.Collections.Generic;
namespace Rice.AI.Codedb.Editor
{
    internal static class AICodedbInstalledBackendEntry
    {
        internal static AICodedbProjectBackendEntry InstallOnEditorThread(
            Dictionary<string,object> binding, string expectedProjectIdentity,
            int originalTimeoutMs, IDictionary<string,string> fixedEnvironment)
        {
            var selectedManifest = AICodedbInstalledBackendSelection.ManifestSha256;
            var selectedRoot = AICodedbInstalledBackendSelection.Root;
            if (selectedManifest != ${literal(selection.manifestSha256)}
                || !System.String.Equals(selectedRoot, ${literal(selection.root)}, System.StringComparison.OrdinalIgnoreCase))
                throw new SessionContractException("RELEASE_FILE_MISMATCH", "Installed entry and selection must share the original release pin.");
            return AICodedbProjectBackendEntry.InstallOnEditorThread(
                AICodedbInstalledBackendSelection.Create(fixedEnvironment), binding,
                expectedProjectIdentity, originalTimeoutMs);
        }
    }
}
`;
  return Object.freeze({ source, selectionSource: selection.source, root: selection.root,
    manifestSha256: selection.manifestSha256, files: selection.files });
}
