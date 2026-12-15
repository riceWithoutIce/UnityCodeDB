// Offline product-entry assembly. It binds one separately reviewed release pin
// to a generic Unity installer; it never discovers, copies or starts a backend.
import { generateInstalledBackendEntry } from './codedb-generate-installed-selection.mjs';

const literal = value => '@"' + value.replaceAll('"', '""') + '"';

export function generateProductEntryAssembly(pinnedRelease, options = {}) {
  const selected = generateInstalledBackendEntry(pinnedRelease);
  const generation = options.generationId ?? 'poc.100';
  if (!/^poc\.[1-9][0-9]{0,63}$/.test(generation)) throw Object.assign(new TypeError('GENERATION_INVALID'), { code: 'GENERATION_INVALID' });
  const timeoutMs = options.timeoutMs ?? 30000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000)
    throw Object.assign(new TypeError('TIMEOUT_INVALID'), { code: 'TIMEOUT_INVALID' });
  const file = name => {
    const row = selected.files[name];
    const relative = row.path.substring(selected.root.length + 1).replaceAll('\\', '/');
    return { relative, bytes: row.bytes, sha256: row.sha256 };
  };
  const node = file('Node'), entry = file('Entry'), manifest = file('Manifest'), profile = file('Profile');
  const selectedFile = row => `new AICodedbEditorBackendLauncher.SelectedFile(Path.Combine(root, ${literal(row.relative)}), ${row.bytes}L, ${literal(row.sha256)})`;
  const source = `// Generated from a separately reviewed release pin; configuration is explicit and zero-start.
using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using UnityEditor;
using UnityEngine;
namespace Rice.AI.Codedb.Editor
{
    [InitializeOnLoad]
    internal static class AICodedbProductBackendRelease
    {
        static AICodedbProductBackendRelease()
        { AICodedbProductBackendAccess.RegisterTrustedInstaller(Install); }

        static AICodedbProjectBackendEntry Install()
        {
            var assets = Application.dataPath;
            if (String.IsNullOrEmpty(assets) || !Path.IsPathRooted(assets)
                || !String.Equals(Path.GetFileName(assets), "Assets", StringComparison.Ordinal))
                throw new SessionContractException("EDITOR_OFFLINE", "A Unity project is required before configuration.");
            var location = AICodedbSessionContract.LocateProject(Path.GetDirectoryName(assets));
            var project = location["project_identity"];
            var package = UnityEditor.PackageManager.PackageInfo.FindForAssembly(typeof(AICodedbProductBackendRelease).Assembly);
            if (package == null || package.name != "com.rice.ai-codedb" || String.IsNullOrEmpty(package.resolvedPath)
                || !Path.IsPathRooted(package.resolvedPath))
                throw new SessionContractException("RELEASE_FILE_MISMATCH", "Unity Package Manager did not resolve the CodeDB package.");
            var root = Path.GetFullPath(package.resolvedPath);
            var release = ${literal(manifest.sha256)};
            var profile = ${literal(profile.sha256)};
            var binding = new Dictionary<string, object> {
                { "control_contract_id", "codedb-product-entry" }, { "control_contract_version", 1L },
                { "control_contract_sha256", release }, { "runtime_contract_sha256", profile },
                { "instance_id", Short(release + project, 0) },
                { "activation_epoch", Short(release + project, 1) },
                { "owner_epoch", NewOwnerEpoch() },
                { "generation_id", ${literal(generation)} },
                { "lifecycle_id", "codedb-product-entry" }
            };
            var installation = new AICodedbBackendInstallation(root, Path.Combine(root, "Tools~/session-contracts"),
                ${selectedFile(node)}, ${selectedFile(entry)}, ${selectedFile(manifest)}, ${selectedFile(profile)},
                new Dictionary<string, string> {
                    { "SystemRoot", @"C:\\Windows" }, { "WINDIR", @"C:\\Windows" },
                    { "TEMP", location["project_root"] }, { "TMP", location["project_root"] }
                });
            return AICodedbProjectBackendEntry.InstallOnEditorThread(installation, binding, project, ${timeoutMs});
        }

        static string Short(string value, int salt)
        { return AICodedbSessionContract.HashBytes(Encoding.UTF8.GetBytes(value + ":" + salt)).Substring(0, 32); }
        static string NewOwnerEpoch()
        { var bytes = new byte[16]; using (var generator = RandomNumberGenerator.Create()) generator.GetBytes(bytes);
          return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant(); }
    }
}
`;
  const meta = 'fileFormatVersion: 2\nguid: 9ce1b1e05e2d4a6ab7a7e22c5c8c6431\nMonoImporter:\n  serializedVersion: 2\n  defaultReferences: []\n  executionOrder: {}\n  icon: {instanceID: 0}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n';
  return Object.freeze({ source, meta, selectionSource: null, entrySource: null,
    root: selected.root, manifestSha256: selected.manifestSha256, files: selected.files,
    generationId: generation, timeoutMs });
}

if (process.argv[1] && process.argv[1].endsWith('codedb-generate-product-entry.mjs'))
  throw Object.assign(new Error('NO_RUNTIME_ARGUMENTS'), { code: 'NO_RUNTIME_ARGUMENTS' });
