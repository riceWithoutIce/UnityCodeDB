import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

export const GENERATION_LEASE_VERSION = 2;

const generationRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const generationManifestPath = path.join(generationRoot, "generation-manifest.json");
const generationManifestBytes = fs.readFileSync(generationManifestPath);
if (generationManifestBytes.length === 0 || generationManifestBytes.length > 128 * 1024) {
  throw new Error("CodeDB generation contract size is outside the accepted range.");
}
if (generationManifestBytes.length >= 3
    && generationManifestBytes[0] === 0xef
    && generationManifestBytes[1] === 0xbb
    && generationManifestBytes[2] === 0xbf) {
  throw new Error("CodeDB generation contract must be UTF-8 without a byte-order mark.");
}
let generationManifest;
try {
  generationManifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(generationManifestBytes));
} catch (error) {
  throw new Error(`CodeDB generation contract is invalid: ${error.message}`);
}
const generationId = path.basename(generationRoot);
if (generationManifest?.schema_version !== 1
    || generationManifest?.managed_by !== "com.rice.ai-codedb"
    || !/^0\.[0-9]+\.[0-9]+-preview\.[0-9]+$/.test(generationManifest?.package_version ?? "")
    || !/^poc\.[0-9]+$/.test(generationManifest?.payload_version ?? "")
    || !Number.isInteger(generationManifest?.payload_sequence)
    || generationManifest.payload_sequence <= 0
    || generationManifest?.generation_id !== generationId
    || generationManifest?.payload_version !== generationId
    || generationManifest?.bootstrap_protocol !== 1) {
  throw new Error("CodeDB generation contract identity is invalid.");
}
export const GENERATION_CONTRACT = Object.freeze({
  packageVersion: generationManifest.package_version,
  payloadVersion: generationManifest.payload_version,
  payloadSequence: generationManifest.payload_sequence,
  generationId: generationManifest.generation_id,
  bootstrapProtocol: generationManifest.bootstrap_protocol
});
export const GENERATION_ID = GENERATION_CONTRACT.generationId;

export function codedbHostMonotonicNanoseconds() { return process.hrtime.bigint().toString(); }

export function readCodedbUninstallRequest(unityRoot) {
  try {
    const normalized = path.resolve(unityRoot).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const projectKey = crypto.createHash("sha256").update(normalized, "utf8").digest("hex");
    if (!process.env.LOCALAPPDATA) throw new Error("Manager receipt environment is unavailable.");
    const directory = path.join(process.env.LOCALAPPDATA, "Rice", "CodeDB", "manager-actions", projectKey.slice(0, 24));
    if (!fs.existsSync(directory)) return null;
    if (fs.lstatSync(directory).isSymbolicLink()) throw new Error("Manager index is a reparse point.");
    const names = fs.readdirSync(directory);
    if (names.length > 4098) throw new Error("Manager index exceeds its bound.");
    const requests = new Map();
    const rank = { REQUESTED: 1, EXECUTING: 2, UNKNOWN: 3, TERMINAL: 4, SUPERSEDED: 5 };
    for (const name of names) {
      if (name === "index.lock" || /^resolved-action-[0-9a-f]{32}\.pending\.json$/.test(name)) continue;
      if (!/^(current|resolved)-action-[0-9a-f]{32}\.json$/.test(name)) throw new Error("Unexpected Manager index entry.");
      const file = path.join(directory, name);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > 16384) throw new Error("Unbounded Manager index.");
      const record = JSON.parse(fs.readFileSync(file, "utf8"));
      const request = record.uninstall_request;
      if (request === undefined) continue;
      if (record.cooperative_protocol !== 1 || !request || Object.keys(request).length !== 19
          || request.schema_version !== 1 || request.protocol !== 1 || request.project_key !== projectKey
          || path.resolve(request.project_root).replace(/\\/g, "/").toLowerCase() !== normalized
          || request.clock_kind !== "WINDOWS_QPC_NS" || request.request_kind !== "PROJECT_UNINSTALL"
          || request.deadline_policy !== "NO_EXPIRY_RELEASE" || !Object.hasOwn(rank, request.phase)
          || ![request.request_action_id, request.confirmation_id, request.owner_action_id, request.owner_epoch].every((id) => /^[0-9a-f]{32}$/.test(id))
          || !Number.isInteger(request.owner_pid) || request.owner_pid <= 0
          || !/^[0-9]+$/.test(request.owner_start_utc_ticks)
          || !/^[0-9]+$/.test(request.accepted_monotonic_ns) || !/^[0-9]+$/.test(request.deadline_monotonic_ns)
          || BigInt(request.deadline_monotonic_ns) < BigInt(request.accepted_monotonic_ns)
          || typeof request.request_package_root !== "string"
          || (request.outcome !== null && typeof request.outcome !== "string")
          || (request.reason !== null && typeof request.reason !== "string")) throw new Error("Invalid uninstall request binding.");
      const previous = requests.get(request.request_action_id);
      if (previous && ["confirmation_id","request_package_root","owner_action_id","accepted_monotonic_ns","deadline_monotonic_ns","owner_pid","owner_start_utc_ticks","owner_epoch"].some((field)=>previous[field]!==request[field]))
        throw new Error("The original Uninstall request identity conflicts across records.");
      if (!previous || rank[request.phase] > rank[previous.phase]) requests.set(request.request_action_id, request);
    }
    const active = [...requests.values()].filter((request) => request.phase !== "SUPERSEDED");
    if (active.length > 1) throw new Error("Conflicting uninstall requests.");
    return active[0] ?? null;
  } catch (error) { return { phase: "UNKNOWN", unknown: true, reason: error.message }; }
}

export function isCodedbUninstallFenced(unityRoot) { return readCodedbUninstallRequest(unityRoot) !== null; }

export function captureCodedbExecution(root, generationId, instanceId, ownerEpoch, pid, executable, argv) {
  const base = { schema_version: 1, classification: "UNKNOWN", pid: pid ?? null,
    process_start_identity: null, executable_path: null, normalized_argv: null,
    argv_sha256: null, command_line_sha256: null,
    project_identity: `sha256:${crypto.createHash("sha256").update(path.resolve(root).replace(/\\/g,"/").toLowerCase()).digest("hex")}`,
    project_root: root, instance_id: instanceId, generation_id: generationId, owner_epoch: ownerEpoch };
  if (!Number.isSafeInteger(pid) || pid <= 0 || process.platform !== "win32") return base;
  try {
    const query = `$p=Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}' -ErrorAction Stop; if($null -eq $p){exit 3}; $t=([DateTime]$p.CreationDate).ToUniversalTime().Ticks; [ordered]@{start=($t-($t%10)).ToString();exe=[string]$p.ExecutablePath;line=[string]$p.CommandLine}|ConvertTo-Json -Compress`;
    const value = JSON.parse(execFileSync("powershell.exe", ["-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(query,"utf16le").toString("base64")],
      {encoding:"utf8",timeout:5000,windowsHide:true,stdio:["ignore","pipe","pipe"]}));
    const normalized = argv.map(normalizeExecutionArgument);
    const observed = parseExecutionCommandLine(value.line);
    // Spawn uses the reviewed Windows PowerShell command name in the adapter
    // path. Resolve that one fixed executable rather than accepting an arbitrary
    // PATH basename as executable ownership.
    const expectedExecutable = executable.toLowerCase() === "powershell.exe"
      ? path.join(process.env.SystemRoot ?? process.env.WINDIR ?? path.join(path.parse(process.execPath).root,"Windows"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
      : executable;
    if (normalizeExecutionArgument(value.exe) !== normalizeExecutionArgument(expectedExecutable)
        || JSON.stringify(observed.slice(1).map(normalizeExecutionArgument)) !== JSON.stringify(normalized)
        || !/^[0-9]+$/.test(value.start)) return base;
    return { ...base, classification: "OWNED", process_start_identity:value.start,
      executable_path:path.resolve(value.exe), normalized_argv:normalized,
      argv_sha256:crypto.createHash("sha256").update(JSON.stringify(normalized)).digest("hex"),
      command_line_sha256:crypto.createHash("sha256").update(value.line.normalize("NFC").replace(/\r\n?/g,"\n").trim()).digest("hex") };
  } catch { return base; }
}

function normalizeExecutionArgument(argument) {
  let value=String(argument).normalize("NFC");
  if (/^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value)) value=path.win32.normalize(value).replace(/\\/g,"/").toLowerCase();
  return value;
}

function parseExecutionCommandLine(line) {
  const result=[]; let i=0;
  while(i<line.length) {
    while(i<line.length && /\s/.test(line[i])) i++;
    if(i===line.length) break;
    let value="", quoted=false;
    while(i<line.length) {
      let slashes=0;
      while(line[i]==="\\") {slashes++;i++;}
      if(line[i]==='"') {
        value+="\\".repeat(Math.floor(slashes/2));
        if(slashes%2===0) {if(quoted && line[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
        else value+='"';
        i++;continue;
      }
      value+="\\".repeat(slashes);
      if(i>=line.length || (!quoted && /\s/.test(line[i]))) break;
      value+=line[i++];
    }
    result.push(value);
  }
  return result;
}

const MATERIALIZER_RUNTIME = path.join("AIWork", ".runtime", "codedb", "payload-materializer");
const HOST_RUNTIME = path.join("AIWork", ".runtime", "codedb", "host");
const ACTIVE_MARKER = "materialize-active.json";
const LEASE_OWNERS = new Set(["mcp", "watcher"]);
const UNITY_PROJECT_MARKERS = ["Assets", "Packages", "ProjectSettings"];
const HEARTBEAT_INTERVAL_MS = 5000;

export function assertCodedbUnityProjectRoot(unityRoot) {
  const candidate = String(unityRoot ?? "").trim();
  if (!candidate) {
    throw new Error("CodeDB requires a Unity project root.");
  }

  const resolvedRoot = path.resolve(candidate);
  let root;
  try {
    root = fs.realpathSync(resolvedRoot);
  } catch (error) {
    throw new Error(`Invalid Unity project root ${resolvedRoot}: ${error.message}`);
  }

  if (!fs.statSync(root).isDirectory()) {
    throw new Error(`Invalid Unity project root ${root}: expected a directory.`);
  }

  for (const marker of UNITY_PROJECT_MARKERS) {
    const markerPath = path.join(root, marker);
    if (!fs.existsSync(markerPath) || !fs.statSync(markerPath).isDirectory()) {
      throw new Error(`Invalid Unity project root ${root}: missing ${marker} directory.`);
    }
  }

  return root;
}

export function acquireCodedbHostUseLease(unityRoot, owner, generationId = GENERATION_ID) {
  const normalizedOwner = String(owner ?? "").trim().toLowerCase();
  if (!LEASE_OWNERS.has(normalizedOwner)) {
    throw new Error(`Unsupported CodeDB generation lease owner: ${owner}`);
  }
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(generationId)) {
    throw new Error(`Invalid CodeDB generation id: ${generationId}`);
  }

  const root = assertCodedbUnityProjectRoot(unityRoot);
  if (isCodedbUninstallFenced(root)) throw new Error("An accepted project uninstall fences new runtime use.");
  const materializerRoot = path.join(root, MATERIALIZER_RUNTIME);
  const activeMarkerPath = path.join(materializerRoot, ACTIVE_MARKER);
  const hostRoot = path.join(root, HOST_RUNTIME);
  const leasesRoot = path.join(hostRoot, "leases");
  const leaseRoot = path.join(leasesRoot, generationId);
  assertPathInside(leaseRoot, root, "CodeDB generation lease runtime");

  assertDestructiveMaterializerInactive(activeMarkerPath);
  fs.mkdirSync(leaseRoot, { recursive: true });

  const leaseId = `${normalizedOwner}-${process.pid}-${crypto.randomUUID().replace(/-/g, "")}`;
  const leasePath = path.join(leaseRoot, `${leaseId}.json`);
  const createdAt = new Date().toISOString();
  const lease = {
    schema_version: 2,
    generation_lease_version: GENERATION_LEASE_VERSION,
    managed_by: "com.rice.ai-codedb",
    generation_id: generationId,
    lease_id: leaseId,
    owner: normalizedOwner,
    pid: process.pid,
    process_start_identity: String(Math.max(0, Math.round(Date.now() - process.uptime() * 1000))),
    project_root: root,
    created_at_utc: createdAt,
    heartbeat_at_utc: createdAt
  };

  publishLease(leasePath, lease, true);
  try {
    assertDestructiveMaterializerInactive(activeMarkerPath);
  } catch (error) {
    fs.rmSync(leasePath, { force: true });
    removeEmptyDirectory(leaseRoot);
    removeEmptyDirectory(leasesRoot);
    throw error;
  }

  let released = false;
  const heartbeat = setInterval(() => {
    if (released) {
      return;
    }
    lease.heartbeat_at_utc = new Date().toISOString();
    try {
      publishLease(leasePath, lease, false);
    } catch {
      // A strict host mutation treats an unreadable lease as a blocker.
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();

  return {
    path: leasePath,
    generationId,
    release() {
      if (released) {
        return;
      }
      released = true;
      clearInterval(heartbeat);
      fs.rmSync(leasePath, { force: true });
      removeEmptyDirectory(leaseRoot);
      removeEmptyDirectory(leasesRoot);
    }
  };
}

function publishLease(leasePath, lease, createNew) {
  const temporaryPath = path.join(
    path.dirname(leasePath),
    `.${path.basename(leasePath)}.${process.pid}.${crypto.randomUUID()}.tmp`
  );
  let fd;
  try {
    if (createNew && fs.existsSync(leasePath)) {
      throw new Error(`CodeDB generation lease already exists: ${leasePath}`);
    }
    fd = fs.openSync(temporaryPath, "wx");
    fs.writeFileSync(fd, `${JSON.stringify(lease, null, 2)}\n`, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temporaryPath, leasePath);
  } catch (error) {
    throw new Error(`Could not publish CodeDB ${lease.owner} generation lease: ${error.message}`);
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
    fs.rmSync(temporaryPath, { force: true });
  }
}

function assertDestructiveMaterializerInactive(activeMarkerPath) {
  if (!fs.existsSync(activeMarkerPath)) {
    return;
  }
  try {
    const marker = JSON.parse(fs.readFileSync(activeMarkerPath, "utf8"));
    if (marker?.managed_by === "com.rice.ai-codedb" && marker?.action === "upgrade") {
      return;
    }
  } catch {
    // An invalid active marker remains a fail-closed blocker.
  }
  throw new Error(`CodeDB host payload materialization is active: ${activeMarkerPath}`);
}

function assertPathInside(targetPath, rootPath, label) {
  const target = path.resolve(targetPath);
  const root = path.resolve(rootPath);
  const relative = path.relative(root, target);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`${label} escapes the Unity project root: ${target}`);
  }
}

function removeEmptyDirectory(directoryPath) {
  try {
    fs.rmdirSync(directoryPath);
  } catch {
    // Another lease still owns the generation directory.
  }
}
