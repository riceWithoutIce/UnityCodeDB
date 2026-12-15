#!/usr/bin/env node

// Project-local v0.3 Supervisor.  The immutable Host generation remains the
// coordinator/Provider implementation; this process owns admission, command
// serialization, cached status, and the Bridge-facing IPC boundary.
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const PROTOCOL_VERSION = 1;
const LEGACY_SUPERVISOR_PROTOCOL_VERSION = 1;
const PREVIOUS_SUPERVISOR_PROTOCOL_VERSION = 2;
const SUPERVISOR_PROTOCOL_VERSION = 3;
const STATE_SCHEMA_VERSION = 3;
const EVIDENCE_SCHEMA_VERSION = 1;
const OWNER_IDENTITY_VERSION = 2;
const OPERATIONAL_READINESS_SCHEMA_VERSION = 1;
const OPERATIONAL_READINESS_MAX_AGE_MS = 30000;
const OPERATIONAL_READINESS_ENV = "RICE_CODEDB_SUPERVISOR_OPERATIONAL_READINESS";
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_RUNTIME_CONTRACT_BYTES = 4 * 1024 * 1024;
const MAX_INSTANCE_SELECTION_BYTES = 64 * 1024;
const MAX_INSTANCE_MANIFEST_BYTES = 128 * 1024;
const MAX_GENERATION_MANIFEST_BYTES = 1024 * 1024;
const MAX_INSTANCE_WORKER_BYTES = 4 * 1024 * 1024;
const MAX_GENERATION_FILE_BYTES = 16 * 1024 * 1024;
const MAX_GENERATION_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_STATE_BYTES = 256 * 1024;
const IPC_TIMEOUT_MS = 1500;
const START_TIMEOUT_MS = 30000;
const POLL_INTERVAL_MS = 1000;
const COORDINATOR_OFFLINE_RETIRE_MS = 5000;
const HANDOFF_OBSERVATION_GRACE_MS = 1000;
const OPERATION_RETENTION_LIMIT = 16;
const MAX_PENDING_MAINTENANCE_REQUESTS = 1;
const MAX_PENDING_QUERY_REQUESTS = 16;
const LOCK_NAME = "supervisor.lock";
const STATE_NAME = "supervisor-state.json";
const OPERATION_NAME = "operation.json";
const OPERATION_HISTORY_NAME = "operation-history";
const ACTION_OPERATION_NAME = "manager-actions";
const TAKEOVER_CLAIM_NAME = "supervisor-takeover.claim";
const EVENT_NAME = "supervisor-events.jsonl";
const ERROR_NAME = "supervisor-error.json";
const OWNER_STARTUP_GRACE_MS = 5000;
const PROCESS_QUERY_TIMEOUT_MS = 5000;
const CHILD_EVIDENCE_CAPTURE_DELAY_MS = 50;
const MAX_START_CLAIM_RETRIES = 16;
const ATOMIC_RENAME_RETRY_DELAYS_MS = [10, 25, 50, 100, 250, 500];
const ATOMIC_RENAME_RETRYABLE_CODES = new Set(["EACCES", "EBUSY", "EPERM", "EEXIST"]);
const STABLE_WRAPPER_RELATIVE_PATH = "AIWork/codedb/wrapper/codedb-project-wrapper.mjs";
const COORDINATOR_FAILURE_CATEGORIES = new Set([
  "NOT_EVALUATED",
  "NONE",
  "LAUNCH_FAILED",
  "NONZERO_EXIT",
  "STARTUP_TIMEOUT",
  "STATUS_UNAVAILABLE",
  "UNKNOWN_FAILURE"
]);
const TERMINAL_COORDINATOR_STARTUP_FAILURE_CATEGORIES = new Set([
  "LAUNCH_FAILED",
  "NONZERO_EXIT",
  "STARTUP_TIMEOUT",
  "UNKNOWN_FAILURE"
]);
const PROJECT_MAINTENANCE_ACTIONS = new Map([
  ["RefreshIfStale", { script: "scripts/refresh-codedb-project-if-stale.ps1", args: [], timeoutMs: 600000 }],
  ["RefreshIndex", { script: "scripts/refresh-codedb-project.ps1", args: [], timeoutMs: 600000 }],
  ["BuildShaderAdapter", { script: "scripts/build-codedb-project-text-adapter.ps1", args: [], timeoutMs: 300000 }],
  ["CleanIndex", { script: "scripts/clear-codedb-project-index.ps1", args: [], timeoutMs: 120000 }],
  ["RebuildIndex", { script: "scripts/refresh-codedb-project.ps1", args: ["-CleanFirst"], timeoutMs: 600000 }]
]);
const OPERATIONAL_READINESS_FIELDS = new Set([
  "schema_version",
  "observation_id",
  "revision",
  "observed_at_utc",
  "state",
  "reason_code",
  "detail",
  "coordinator_failure_category",
  "project_root",
  "project_identity",
  "runtime",
  "selected_instance_id",
  "selected_generation_id",
  "target_generation_id",
  "runtime_contract_sha256",
  "generation_disposition",
  "owner_identity_version",
  "activation_epoch",
  "lifecycle_id",
  "supervisor_id",
  "owner_epoch",
  "supervisor_pid"
]);
const OPERATIONAL_READINESS_REASONS = new Map([
  ["core_ready", new Set(["COORDINATOR_OPERATIONAL"])],
  ["starting", new Set(["COORDINATOR_STARTING"])],
  ["degraded", new Set([
    "COORDINATOR_COMPONENT_FAILED",
    "COORDINATOR_START_FAILED",
    "COORDINATOR_STATUS_UNAVAILABLE",
    "SUPERVISOR_STATE_PUBLISH_FAILED"
  ])],
  ["stopping", new Set(["SUPERVISOR_STOPPING"])]
]);

const { command, options } = parseArgs(process.argv.slice(2));
let validatedDaemonContext = null;
let uninstallGate = null;

function readProjectUninstallRequest(context) {
  if (!uninstallGate) return { phase: "UNKNOWN", unknown: true, reason: "Uninstall decoder is not loaded." };
  return uninstallGate.readCodedbUninstallRequest(context.root);
}

function hostMonotonicNanoseconds() { return process.hrtime.bigint().toString(); }

async function main() {
  try {
    const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const contract = readPackageRuntimeContract(path.join(packageRoot, "Payload~"));
    uninstallGate = await import(pathToFileURL(path.join(packageRoot, "Payload~", "Generations", contract.generationId, "shared", "codedb-host-use-gate.mjs")));
    if (command === "uninstall-stop") {
      await runOwnedRuntimeStop(options);
      return;
    }
    if (command === "start") {
      await runStart(options);
      return;
    }
    if (command === "daemon") {
      await runDaemon(options);
      return;
    }
    if (command === "status") {
      await runStatus(options);
      return;
    }
    if (command === "stop") {
      await runStop(options);
      return;
    }
    throw new Error("Usage: codedb-project-supervisor.mjs <start|daemon|status|stop> --root <path> --runtime <path> ...");
  } catch (error) {
    if (command === "daemon" && validatedDaemonContext) {
      try {
        writeJson(validatedDaemonContext.errorPath, {
          schema_version: 1,
          created_at_utc: new Date().toISOString(),
          message: error instanceof Error ? error.message : String(error)
        });
      } catch {
        // Preserve the original process error on stderr.
      }
    }
    process.stderr.write(`[ERROR] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

function parseArgs(args) {
  const parsed = { command: args[0] ?? "", options: {} };
  for (let index = 1; index < args.length; index += 1) {
    const argument = args[index];
    if (!argument.startsWith("--")) {
      throw new Error(`Unexpected argument: ${argument}`);
    }
    const key = argument.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for ${argument}`);
    }
    parsed.options[key] = value;
    index += 1;
  }
  return parsed;
}

function getSupervisorRuntimePath(projectRoot, controlContract) {
  if (!controlContract
      || !/^[A-Za-z0-9._-]{1,64}$/.test(controlContract.id)
      || !Number.isSafeInteger(controlContract.version)
      || controlContract.version <= 0) {
    throw new Error("Package control contract identity is invalid.");
  }
  return path.join(
    projectRoot,
    "AIWork",
    ".runtime",
    "codedb",
    "control",
    "contracts",
    controlContract.id,
    `v${controlContract.version}`,
    "supervisor");
}

function readControlContract(manifest, label) {
  const controlContract = manifest.control_contract;
  requireObject(controlContract, `${label}.control_contract`);
  const id = requiredString(controlContract, "id", "Package control contract");
  const version = requiredInteger(controlContract, "version", "Package control contract");
  const schemaVersion = requiredInteger(
    controlContract,
    "schema_version",
    "Package control contract");
  const sha256 = requiredHash(controlContract, "sha256", "Package control contract");
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(id)
      || version <= 0
      || schemaVersion !== 1) {
    throw new Error("Package control contract identity is invalid.");
  }
  const canonicalIdentity = [
    "com.rice.ai-codedb",
    "control-contract",
    id,
    String(version),
    String(schemaVersion)
  ].join("\n");
  if (hashBytes(Buffer.from(canonicalIdentity, "utf8")) !== sha256)
    throw new Error("Package control contract identity hash is invalid.");
  return { id, version, schemaVersion, sha256 };
}

function buildContext(raw) {
  for (const key of ["root", "runtime", "packageRoot"]) {
    if (!raw[key]) {
      throw new Error(`--${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)} is required.`);
    }
  }
  const root = realDirectory(raw.root, "project root");
  const runtime = path.resolve(raw.runtime);
  const packageRoot = realDirectory(raw.packageRoot, "Package root");
  const payloadRoot = path.join(packageRoot, "Payload~");
  assertReviewedPath(packageRoot, payloadRoot, "Package payload root", "directory");
  const runtimeContract = readPackageRuntimeContract(payloadRoot);
  const controlNamespace = getSupervisorRuntimePath(root, runtimeContract.controlContract);
  if (!pathsEqual(runtime, controlNamespace))
    throw new Error("Supervisor runtime does not match the Package-derived control namespace.");
  assertNoRedirectedAncestors(root, runtime, "Supervisor runtime");
  const materializerScript = path.join(packageRoot, "Tools~", "materialize-codedb-host-payload.ps1");
  assertReviewedPath(packageRoot, materializerScript, "Package materializer script", "file");
  const provider = raw.provider ? path.resolve(raw.provider) : "";
  if (provider && !isFile(provider)) throw new Error("Provider executable was not found.");
  const identity = createProjectIdentity(root);
  const selectedInstance = readSelectedInstance(root, runtimeContract);
  const coordinatorScript = path.join(selectedInstance.generationRoot, "coordinator", "codedb-watch-coordinator.mjs");
  const watchManager = path.join(selectedInstance.generationRoot, "scripts", "manage-codedb-project-watch.ps1");
  const coordinatorRuntime = path.join(selectedInstance.instanceRoot, "watch", "coordinator");
  const providerConfig = path.join(selectedInstance.instanceRoot, "config", "codedb-mcp.toml");
  assertReviewedPath(selectedInstance.generationRoot, coordinatorScript, "selected coordinator script", "file");
  assertReviewedPath(selectedInstance.generationRoot, watchManager, "selected watch manager", "file");
  assertNoRedirectedAncestors(selectedInstance.instanceRoot, coordinatorRuntime, "selected coordinator runtime");
  assertReviewedPath(selectedInstance.instanceRoot, providerConfig, "selected Provider config", "file");

  const optionalPathAssertions = {
    coordinatorScript,
    coordinatorRuntime,
    materializerScript,
    payloadRoot,
    watchManager,
    providerConfig
  };
  for (const [name, expected] of Object.entries(optionalPathAssertions)) {
    if (raw[name] && !pathsEqual(path.resolve(raw[name]), expected))
      throw new Error(`--${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)} does not match the Package-derived runtime path.`);
  }
  // CLI diagnostics may omit an explicit identity. Derive a stable project
  // default so status/stop can reconnect to the same owner; Bridge callers
  // still pass their reviewed unity-bridge identity explicitly.
  const supervisorId = validId(raw.supervisorId) || `supervisor-${hash(identity).slice(0, 24)}`;
  const ownerEpoch = validId(raw.ownerEpoch) || crypto.randomUUID().replaceAll("-", "");
  const pipeIdentity = `${canonicalPipeIdentityPath(root)}\n${canonicalPipeIdentityPath(runtime)}`;
  const pipeName = raw.pipeName || `\\\\.\\pipe\\codedb-supervisor-${hash(pipeIdentity).slice(0, 20)}`;
  if (!/^\\\\\.\\pipe\\[^\\/]+$/.test(pipeName)) throw new Error("Supervisor pipe identity is invalid.");
  return {
    root,
    runtime,
    statePath: path.join(runtime, STATE_NAME),
    lockPath: path.join(runtime, LOCK_NAME),
    operationPath: path.join(runtime, OPERATION_NAME),
    operationHistoryPath: path.join(runtime, OPERATION_HISTORY_NAME),
    actionOperationPath: path.join(runtime, ACTION_OPERATION_NAME),
    takeoverClaimPath: path.join(runtime, TAKEOVER_CLAIM_NAME),
    eventPath: path.join(runtime, EVENT_NAME),
    errorPath: path.join(runtime, ERROR_NAME),
    packageRoot,
    controlContract: runtimeContract.controlContract,
    controlNamespace,
    coordinatorScript,
    coordinatorRuntime,
    materializerScript,
    payloadRoot,
    watchManager,
    provider,
    providerConfig,
    projectIdentity: identity,
    runtimeContract,
    selectedInstance,
    supervisorId,
    ownerEpoch,
    pipeName,
    generationId: selectedInstance.generationId,
    targetGenerationId: runtimeContract.generationId,
    selectedGenerationId: selectedInstance.generationId,
    runtimeContractSha256: runtimeContract.sha256,
    generationDisposition: selectedInstance.disposition,
    ownerIdentityVersion: runtimeContract.ownerIdentityVersion,
    activationEpoch: selectedInstance.activationEpoch,
    lifecycleId: validId(raw.lifecycleId) || supervisorId,
    startupTimeoutMs: positiveInt(raw.startupTimeoutMs, START_TIMEOUT_MS)
  };
}

function buildDaemonArguments(context, ownerEpoch = context.ownerEpoch) {
  const args = [
    fileURLToPath(import.meta.url),
    "daemon",
    "--root", context.root,
    "--runtime", context.runtime,
    "--package-root", context.packageRoot,
    "--lifecycle-id", context.lifecycleId,
    "--supervisor-id", context.supervisorId,
    "--owner-epoch", ownerEpoch,
    "--startup-timeout-ms", String(context.startupTimeoutMs)
  ];
  if (context.provider) args.push("--provider", context.provider);
  if (context.providerConfig) args.push("--provider-config", context.providerConfig);
  return args;
}

async function prepareSupervisorStart(context) {
  const deadline = Date.now() + context.startupTimeoutMs;
  let takeoverObserved = false;
  while (Date.now() < deadline) {
    const inspection = await inspectExistingSupervisor(context);
    if (inspection.classification === "MISSING") {
      const claim = await acquireStartClaim(context);
      if (claim) return { classification: "MISSING", claim };
      await delay(50);
      continue;
    }
    if (inspection.classification === "INVALID_OR_AMBIGUOUS") {
      throw new Error(`Existing project Supervisor evidence is ${inspection.classification}: ${inspection.reason}`);
    }
    if (inspection.classification === "STALE_PROVED") {
      if (takeoverObserved) {
        await delay(50);
        continue;
      }
      takeoverObserved = true;
      const claimed = await takeoverStaleOwner(context, inspection);
      if (!claimed) {
        takeoverObserved = false;
        await delay(50);
        continue;
      }
      const claim = await acquireStartClaim(context);
      if (claim) return { classification: "MISSING", claim };
      await delay(50);
      continue;
    }

    if ((inspection.classification === "LIVE_AUTHENTICATED"
        || inspection.classification === "TRANSITIONAL_AUTHENTICATED")
        && inspection.response?.ok
        && authenticatedStatusMatches(inspection.state, inspection.response.status)) {
      return inspection;
    }
    // A state file can be durable before the named pipe is listening. Keep
    // classifying the same owner during the bounded startup window; never
    // launch a second daemon merely because transport is temporarily absent.
    await delay(100);
  }
  throw new Error("An authenticated project Supervisor owner is present but did not become reachable within the bounded startup window.");
}

async function acquireStartClaim(context, retryCount = 0) {
  if (retryCount >= MAX_START_CLAIM_RETRIES) return null;
  const claimant = getCurrentProcessEvidence(context, "start");
  const claimId = crypto.randomUUID().replaceAll("-", "");
  const claim = {
    schema_version: EVIDENCE_SCHEMA_VERSION,
    managed_by: "com.rice.ai-codedb",
    purpose: "supervisor-start",
    claim_id: claimId,
    project_identity: context.projectIdentity,
    root: context.root,
    runtime: context.runtime,
    claimant_pid: claimant.pid,
    claimant_evidence: publicProcessEvidence(claimant),
    claimed_at_utc: new Date().toISOString()
  };
  let claimFd;
  let created = false;
  try {
    claimFd = fs.openSync(context.takeoverClaimPath, "wx");
    created = true;
    writeFdJson(claimFd, claim);
    fs.closeSync(claimFd);
    claimFd = undefined;
    return { claimId, claimant };
  } catch (error) {
    if (claimFd !== undefined) {
      try { fs.closeSync(claimFd); } catch { /* best effort */ }
    }
    if (created) {
      // A partially written claim is not safe to reinterpret as missing. If
      // it is readable and still carries our id, remove only that claim;
      // otherwise leave the evidence for fail-closed classification.
      try {
        const current = readStartClaim(context);
        if (current?.purpose === claim.purpose && current.claim_id === claim.claim_id)
          fs.rmSync(context.takeoverClaimPath, { force: true });
      } catch { /* preserve malformed evidence for the next classifier */ }
      throw error;
    }
    if (error?.code !== "EEXIST") throw error;
    const claim = readStartClaim(context);
    if (!claim) return null;
    const expected = claim.purpose === "supervisor-start"
      ? validateStartClaim(context, claim)
      : validateTakeoverClaim(context, claim);
    const actual = getProcessEvidenceSync(expected.pid);
    if (!actual.available) throw new Error(actual.error || "Supervisor start claimant identity is unavailable.");
    if (actual.exists && processEvidenceMatches(expected, actual)) return null;
    if (actual.exists) throw new Error("Supervisor start claim is live but its process identity does not match.");
    const owner = await inspectExistingSupervisor(context);
    if (owner.classification !== "MISSING") return null;
    if (!removeClaimIfMatches(context, claim)) return null;
    return acquireStartClaim(context, retryCount + 1);
  }
}

function removeClaimIfMatches(context, expected) {
  try {
    const current = readStartClaim(context);
    if (!current
        || current.purpose !== expected.purpose
        || current.claim_id !== expected.claim_id
        || current.claimant_pid !== expected.claimant_pid
        || (Object.hasOwn(expected, "target_owner_epoch")
            && current.target_owner_epoch !== expected.target_owner_epoch))
      return false;
    fs.rmSync(context.takeoverClaimPath, { force: true });
    return !fs.existsSync(context.takeoverClaimPath);
  } catch {
    return false;
  }
}

function readStartClaim(context) {
  if (!fs.existsSync(context.takeoverClaimPath)) return null;
  try {
    assertReviewedPath(context.runtime, context.takeoverClaimPath, "Supervisor start claim", "file");
    return readRequiredJson(context.takeoverClaimPath, MAX_STATE_BYTES, "Supervisor start claim").value;
  } catch (error) {
    throw new Error(`Supervisor start claim is invalid: ${error.message}`);
  }
}

function validateStartClaim(context, claim) {
  requireObject(claim, "Supervisor start claim");
  if (claim.schema_version !== EVIDENCE_SCHEMA_VERSION
      || claim.managed_by !== "com.rice.ai-codedb"
      || claim.purpose !== "supervisor-start"
      || !validId(claim.claim_id)
      || claim.project_identity !== context.projectIdentity
      || !pathsEqual(claim.root, context.root)
      || !pathsEqual(claim.runtime, context.runtime))
    throw new Error("Supervisor start claim identity does not match the reviewed project runtime.");
  const evidence = validateProcessEvidenceShape(claim.claimant_evidence, "Supervisor start claimant evidence");
  if (evidence.pid !== claim.claimant_pid) throw new Error("Supervisor start claimant PID does not match its evidence.");
  return evidence;
}

function releaseStartClaim(context, claim) {
  if (!claim || !fs.existsSync(context.takeoverClaimPath)) return;
  removeClaimIfMatches(context, {
    purpose: "supervisor-start",
    claim_id: claim.claimId,
    claimant_pid: claim.claimant.pid
  });
}

async function inspectExistingSupervisor(context) {
  const stateExists = fs.existsSync(context.statePath);
  const lockExists = fs.existsSync(context.lockPath);
  if (!stateExists && !lockExists) return { classification: "MISSING", state: null, response: null };

  let state = null;
  let stateError = null;
  if (stateExists) {
    try {
      assertReviewedPath(context.runtime, context.statePath, "Supervisor state", "file");
      state = readRequiredJson(context.statePath, MAX_STATE_BYTES, "Supervisor state").value;
      validateSupervisorState(context, state);
    } catch (error) {
      stateError = error instanceof Error ? error.message : String(error);
    }
  }

  let lock = null;
  let lockError = null;
  if (lockExists) {
    try {
      assertReviewedPath(context.runtime, context.lockPath, "Supervisor lock", "file");
      lock = readRequiredJson(context.lockPath, MAX_STATE_BYTES, "Supervisor lock").value;
      validateSupervisorOwnerRecord(context, lock, "Supervisor lock");
    } catch (error) {
      lockError = error instanceof Error ? error.message : String(error);
    }
  }

  if (stateError || lockError) {
    return {
      classification: "INVALID_OR_AMBIGUOUS",
      state,
      lock,
      response: null,
      reason: stateError || lockError
    };
  }
  const evidenceState = state || lock;
  if (!evidenceState) {
    return {
      classification: "INVALID_OR_AMBIGUOUS",
      state,
      lock,
      response: null,
      reason: lockError || "Supervisor owner evidence is missing."
    };
  }

  let expectedEvidence;
  try {
    expectedEvidence = validateSupervisorOwnerRecord(context, evidenceState, "Supervisor owner evidence");
    if (state && lock && ownerRecordFingerprint(state) !== ownerRecordFingerprint(lock))
      throw new Error("Supervisor state and lock identify different owners.");
  } catch (error) {
    return {
      classification: "INVALID_OR_AMBIGUOUS",
      state,
      lock,
      response: null,
      reason: error instanceof Error ? error.message : String(error)
    };
  }

  const actualEvidence = getProcessEvidenceSync(expectedEvidence.pid);
  if (!actualEvidence.available) {
    return {
      classification: "INVALID_OR_AMBIGUOUS",
      state,
      lock,
      response: null,
      reason: actualEvidence.error || "Supervisor process identity is unavailable."
    };
  }
  if (!actualEvidence.exists) {
    return { classification: "STALE_PROVED", state, lock, response: null, reason: "Recorded Supervisor process is no longer present." };
  }
  if (!processEvidenceMatches(expectedEvidence, actualEvidence)) {
    return {
      classification: "INVALID_OR_AMBIGUOUS",
      state,
      lock,
      response: null,
      reason: "Recorded Supervisor PID is live but its start identity, executable, or argv does not match."
    };
  }
  try {
    if (!pathsEqual(actualEvidence.executablePath, process.execPath))
      throw new Error("Supervisor owner executable is not the reviewed Node runtime.");
    validateSupervisorInvocation(
      context,
      actualEvidence.normalizedArgv,
      "daemon",
      evidenceState.owner_epoch,
      evidenceState.supervisor_protocol_version === LEGACY_SUPERVISOR_PROTOCOL_VERSION);
  } catch (error) {
    return {
      classification: "INVALID_OR_AMBIGUOUS",
      state,
      lock,
      response: null,
      reason: error instanceof Error ? error.message : String(error)
    };
  }

  const response = state?.pipe_name
    ? await requestPipe(state, { command: "status" }, IPC_TIMEOUT_MS)
    : null;
  if (response?.ok && !authenticatedStatusMatches(state, response.status)) {
    return {
      classification: "INVALID_OR_AMBIGUOUS",
      state,
      lock,
      response,
      reason: "Supervisor pipe responded with a different owner identity."
    };
  }
  const publicationAge = Date.now() - parseTimestamp(evidenceState.owner_started_at_utc || evidenceState.updated_at_utc);
  const starting = !response?.ok
    && ["starting", "state_published"].includes(evidenceState.publication_phase)
    && publicationAge >= 0
    && publicationAge <= OWNER_STARTUP_GRACE_MS;
  if (!response?.ok && !starting) {
    return {
      classification: "INVALID_OR_AMBIGUOUS",
      state,
      lock,
      response,
      reason: "Authenticated Supervisor process is live but its published pipe is unavailable outside the startup window."
    };
  }
  const coreReady = response?.ok
    && response.status?.operational_readiness?.state === "core_ready";
  return {
    classification: starting
      ? "STARTING_OWNED"
      : coreReady
        ? "LIVE_AUTHENTICATED"
        : "TRANSITIONAL_AUTHENTICATED",
    state,
    lock,
    response,
    reason: response?.ok ? "Authenticated Supervisor pipe is reachable." : "Authenticated Supervisor process is live; pipe is not yet reachable."
  };
}

function ownerRecordFingerprint(value) {
  return hash(JSON.stringify([
    value.owner_epoch,
    value.supervisor_pid,
    value.owner_evidence?.process_start_identity,
    String(value.owner_evidence?.executable_path || "").toLowerCase(),
    value.owner_evidence?.argv_sha256,
    value.owner_evidence?.command_line_sha256,
    value.pipe_name,
    value.control_contract_id,
    value.control_contract_version,
    value.control_contract_schema_version,
    value.control_contract_sha256,
    value.control_namespace,
    value.owner_identity_version,
    value.activation_epoch,
    value.selected_instance_id,
    value.selected_generation_id,
    value.runtime_contract_sha256
  ]));
}


async function takeoverStaleOwner(context, observed) {
  let claimFd;
  let ownsClaim = false;
  const claimId = crypto.randomUUID().replaceAll("-", "");
  const claimantCommand = process.argv.includes("daemon") ? "daemon" : "start";
  const claimant = getCurrentProcessEvidence(context, claimantCommand);
  try {
    try {
      claimFd = fs.openSync(context.takeoverClaimPath, "wx");
      ownsClaim = true;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const existingClaim = readStartClaim(context);
      const existingEvidence = validateTakeoverClaim(context, existingClaim);
      const actual = getProcessEvidenceSync(existingEvidence.pid);
      if (!actual.available)
        throw new Error(actual.error || "Supervisor takeover claimant identity is unavailable.");
      if (actual.exists && processEvidenceMatches(existingEvidence, actual)) return false;
      if (actual.exists)
        throw new Error("Supervisor takeover claim is live but its process identity does not match.");
      // The previous claimant is proven dead. Leave the owner evidence in
      // place for the caller to reclassify; only remove this stale claim.
      try { fs.rmSync(context.takeoverClaimPath, { force: true }); } catch { /* retry on the next bounded pass */ }
      return false;
    }
    const claim = {
      schema_version: EVIDENCE_SCHEMA_VERSION,
      managed_by: "com.rice.ai-codedb",
      purpose: "supervisor-takeover",
      claim_id: claimId,
      project_identity: context.projectIdentity,
      root: context.root,
      runtime: context.runtime,
      claimant_pid: claimant.pid,
      claimant_evidence: publicProcessEvidence(claimant),
      target_owner_epoch: observed.state?.owner_epoch || observed.lock?.owner_epoch || null,
      claimed_at_utc: new Date().toISOString()
    };
    writeFdJson(claimFd, claim);
    fs.closeSync(claimFd);
    claimFd = undefined;

    const recheck = await inspectExistingSupervisor(context);
    if (recheck.classification !== "STALE_PROVED") return false;
    // Re-read the claim immediately before quarantining owner evidence. A
    // well-behaved concurrent starter must never have its newer claim removed
    // by a stale-takeover race.
    if (!claimStillOwned(context, claimId, claimant.pid, claim.target_owner_epoch)) return false;
    const suffix = `.stale.${Date.now()}.${crypto.randomUUID().replaceAll("-", "")}`;
    // operation.json is deliberately retained across a stale Supervisor
    // takeover. A new owner must be able to reattach an exactly authenticated
    // child instead of silently discarding an admitted mutation.
    for (const target of [context.statePath, context.lockPath]) {
      if (!claimStillOwned(context, claimId, claimant.pid, claim.target_owner_epoch)) return false;
      if (!fs.existsSync(target)) continue;
      const quarantined = `${target}${suffix}`;
      renameWithRetry(target, quarantined);
    }
    return true;
  } finally {
    if (claimFd !== undefined) {
      try { fs.closeSync(claimFd); } catch { /* best effort */ }
    }
    if (ownsClaim) {
      removeClaimIfMatches(context, {
        purpose: "supervisor-takeover",
        claim_id: claimId,
        claimant_pid: claimant.pid,
        target_owner_epoch: observed.state?.owner_epoch || observed.lock?.owner_epoch || null
      });
    }
  }
}

function claimStillOwned(context, claimId, claimantPid, targetOwnerEpoch) {
  try {
    const current = readStartClaim(context);
    return current?.purpose === "supervisor-takeover"
      && current.claim_id === claimId
      && current.claimant_pid === claimantPid
      && current.target_owner_epoch === targetOwnerEpoch;
  } catch {
    return false;
  }
}

function validateTakeoverClaim(context, claim) {
  requireObject(claim, "Supervisor takeover claim");
  if (claim.schema_version !== EVIDENCE_SCHEMA_VERSION
      || claim.managed_by !== "com.rice.ai-codedb"
      || claim.purpose !== "supervisor-takeover"
      || !validId(claim.claim_id)
      || !validId(claim.target_owner_epoch)
      || claim.project_identity !== context.projectIdentity
      || !pathsEqual(claim.root, context.root)
      || !pathsEqual(claim.runtime, context.runtime))
    throw new Error("Supervisor takeover claim identity does not match the reviewed runtime.");
  const evidence = validateProcessEvidenceShape(claim.claimant_evidence, "Supervisor takeover claimant evidence");
  if (evidence.pid !== claim.claimant_pid)
    throw new Error("Supervisor takeover claimant PID does not match its evidence.");
  return evidence;
}

async function acquireSupervisorLock(context, ownerEvidence) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let lockFd;
    try {
      lockFd = fs.openSync(context.lockPath, "wx");
      writeFdJson(lockFd, createOwnerLockRecord(context, ownerEvidence));
      fs.closeSync(lockFd);
      lockFd = undefined;
      return { acquired: true };
    } catch (error) {
      if (lockFd !== undefined) {
        try { fs.closeSync(lockFd); } catch { /* best effort */ }
      }
      if (error?.code !== "EEXIST") throw error;
      const inspection = await inspectExistingSupervisor(context);
      if (inspection.classification === "MISSING") continue;
      if (inspection.classification === "STALE_PROVED") {
        if (await takeoverStaleOwner(context, inspection)) continue;
      }
      return { acquired: false, fd: undefined };
    }
  }
  return { acquired: false, fd: undefined };
}

function createOwnerLockRecord(context, evidence) {
  return {
    schema_version: STATE_SCHEMA_VERSION,
    evidence_schema_version: EVIDENCE_SCHEMA_VERSION,
    managed_by: "com.rice.ai-codedb",
    role: "project-local-supervisor",
    root: context.root,
    project_identity: context.projectIdentity,
    runtime: context.runtime,
    control_contract_id: context.controlContract.id,
    control_contract_version: context.controlContract.version,
    control_contract_schema_version: context.controlContract.schemaVersion,
    control_contract_sha256: context.controlContract.sha256,
    control_namespace: context.controlNamespace,
    owner_identity_version: context.ownerIdentityVersion,
    activation_epoch: context.activationEpoch,
    pipe_name: context.pipeName,
    generation_id: context.selectedGenerationId,
    target_generation_id: context.targetGenerationId,
    selected_generation_id: context.selectedGenerationId,
    selected_instance_id: context.selectedInstance.instanceId,
    runtime_contract_sha256: context.runtimeContractSha256,
    supervisor_protocol_version: SUPERVISOR_PROTOCOL_VERSION,
    generation_disposition: context.generationDisposition,
    lifecycle_id: context.lifecycleId,
    supervisor_id: context.supervisorId,
    owner_epoch: context.ownerEpoch,
    owner_evidence: publicProcessEvidence(evidence),
    supervisor_pid: evidence.pid,
    publication_phase: "state_published",
    owner_started_at_utc: new Date().toISOString()
  };
}

function validateSupervisorOwnerRecord(context, value, label) {
  requireObject(value, label);
  if (value.schema_version !== STATE_SCHEMA_VERSION
      || value.evidence_schema_version !== EVIDENCE_SCHEMA_VERSION
      || value.managed_by !== "com.rice.ai-codedb"
      || value.role !== "project-local-supervisor"
      || !pathsEqual(value.root, context.root)
      || value.project_identity !== context.projectIdentity
      || !pathsEqual(value.runtime, context.runtime)
      || value.control_contract_id !== context.controlContract.id
      || value.control_contract_version !== context.controlContract.version
      || value.control_contract_schema_version !== context.controlContract.schemaVersion
      || value.control_contract_sha256 !== context.controlContract.sha256
      || !pathsEqual(value.control_namespace, context.controlNamespace)
      || value.owner_identity_version !== context.ownerIdentityVersion
      || value.activation_epoch !== context.activationEpoch
      || value.pipe_name !== context.pipeName
      || value.generation_id !== context.selectedGenerationId
      || value.target_generation_id !== context.targetGenerationId
      || value.selected_generation_id !== context.selectedGenerationId
      || value.selected_instance_id !== context.selectedInstance.instanceId
      || value.runtime_contract_sha256 !== context.runtimeContractSha256
      || value.supervisor_protocol_version !== SUPERVISOR_PROTOCOL_VERSION
      || value.generation_disposition !== context.generationDisposition
      || value.lifecycle_id !== context.lifecycleId
      || value.supervisor_id !== context.supervisorId)
    throw new Error(`${label} identity does not match the reviewed project runtime.`);
  if (!/^[0-9a-f]{32}$/.test(value.activation_epoch)
      || !validId(value.owner_epoch)) throw new Error(`${label} owner epoch is invalid.`);
  if (!Number.isSafeInteger(value.supervisor_pid) || value.supervisor_pid <= 0)
    throw new Error(`${label} Supervisor PID is invalid.`);
  const evidence = value.owner_evidence;
  const parsed = validateProcessEvidenceShape(evidence, `${label} process evidence`);
  if (parsed.pid !== value.supervisor_pid)
    throw new Error(`${label} process evidence PID does not match the owner PID.`);
  if (!/^\\\\\.\\pipe\\[^\\/]+$/.test(String(value.pipe_name || "")))
    throw new Error(`${label} pipe identity is invalid.`);
  return parsed;
}

function parseTimestamp(value) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function writeFdJson(fd, value) {
  const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.writeSync(fd, bytes, 0, bytes.length, 0);
  fs.fsyncSync(fd);
}

function renameWithRetry(source, target) {
  let lastError;
  for (let attempt = 0; attempt <= ATOMIC_RENAME_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      fs.renameSync(source, target);
      return;
    } catch (error) {
      lastError = error;
      if (!ATOMIC_RENAME_RETRYABLE_CODES.has(error?.code) || attempt === ATOMIC_RENAME_RETRY_DELAYS_MS.length)
        throw error;
      sleepSync(ATOMIC_RENAME_RETRY_DELAYS_MS[attempt]);
    }
  }
  throw lastError;
}

function sleepSync(milliseconds) {
  const wait = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(wait, 0, 0, milliseconds);
}

function removeOwnedRuntimeEvidence(context, target, ownerEpoch) {
  if (!fs.existsSync(target)) return;
  try {
    assertReviewedPath(context.runtime, target, "Supervisor runtime evidence", "file");
    const value = readRequiredJson(target, MAX_STATE_BYTES, "Supervisor runtime evidence").value;
    if (value.owner_epoch !== ownerEpoch) return;
    fs.rmSync(target, { force: true });
  } catch {
    // Never remove malformed or redirected evidence during shutdown. Leaving
    // it allows the next start to classify it and fail closed.
  }
}

async function runStart(raw) {
  const context = buildContext(raw);
  if (readProjectUninstallRequest(context)) throw new Error("An accepted project uninstall fences Supervisor startup.");
  fs.mkdirSync(context.runtime, { recursive: true });
  const preparation = await prepareSupervisorStart(context);
  const startClaim = preparation?.claim;
  if (preparation?.classification === "LIVE_AUTHENTICATED"
      || preparation?.classification === "TRANSITIONAL_AUTHENTICATED") {
    print("ATTACHED", { action: "attached", status: preparation.response.status });
    return;
  }

  fs.mkdirSync(context.runtime, { recursive: true });
  const args = buildDaemonArguments(context);
  const daemon = spawn(process.execPath, args, {
    cwd: context.root,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, RICE_CODEDB_UNITY_ROOT: context.root }
  });
  daemon.unref();
  const started = Date.now();
  try {
    while (Date.now() - started < context.startupTimeoutMs) {
      const state = readOptionalJson(context.statePath, MAX_STATE_BYTES, "Supervisor state");
      if (state?.pipe_name && state.auth_token) {
        validateSupervisorState(context, state);
        const response = await requestPipe(state, { command: "status" }, IPC_TIMEOUT_MS);
        if (response?.ok && authenticatedStatusMatches(state, response.status)) {
          print("STARTED", { action: "started", status: response.status });
          return;
        }
      }
      const error = readOptionalJson(context.errorPath, MAX_STATE_BYTES, "Supervisor error state");
      if (error?.message) throw new Error(`Supervisor daemon failed: ${error.message}`);
      await delay(100);
    }
    throw new Error(`Timed out after ${context.startupTimeoutMs} ms waiting for the project Supervisor.`);
  } finally {
    releaseStartClaim(context, startClaim);
  }
}

async function runStatus(raw) {
  const context = buildContext(raw);
  const inspection = await inspectExistingSupervisor(context);
  if (inspection.classification === "LIVE_AUTHENTICATED" && inspection.response?.ok) {
    print("OK", { action: "running", owner_classification: inspection.classification, ...inspection.response.status });
    return;
  }
  if (inspection.classification === "STARTING_OWNED"
      || inspection.classification === "TRANSITIONAL_AUTHENTICATED") {
    print("STARTING", {
      action: "starting",
      owner_classification: inspection.classification,
      reason_code: "SUPERVISOR_STARTING",
      status: inspection.state ? publicStatus(inspection.state, null) : null
    });
    return;
  }
  if (inspection.classification === "INVALID_OR_AMBIGUOUS")
    throw new Error(`Supervisor owner evidence is invalid or ambiguous: ${inspection.reason}`);
  print("STOPPED", {
    action: inspection.classification === "STALE_PROVED" ? "stale" : "stopped",
    owner_classification: inspection.classification,
    schema_version: STATE_SCHEMA_VERSION,
    protocol_version: PROTOCOL_VERSION,
    root: context.root,
    project_identity: context.projectIdentity,
    runtime: context.runtime,
    control_contract_id: context.controlContract.id,
    control_contract_version: context.controlContract.version,
    control_contract_schema_version: context.controlContract.schemaVersion,
    control_contract_sha256: context.controlContract.sha256,
    control_namespace: context.controlNamespace,
    owner_identity_version: context.ownerIdentityVersion,
    activation_epoch: context.activationEpoch,
    target_generation_id: context.targetGenerationId,
    selected_generation_id: context.selectedGenerationId,
    runtime_contract_sha256: context.runtimeContractSha256,
    supervisor_protocol_version: SUPERVISOR_PROTOCOL_VERSION,
    generation_disposition: context.generationDisposition,
    reason_code: inspection.classification === "STALE_PROVED" ? "SUPERVISOR_STALE_PROVED" : "SUPERVISOR_NOT_STARTED"
  });
}

async function runStop(raw) {
  const context = buildContext(raw);
  const state = readOptionalJson(context.statePath, MAX_STATE_BYTES, "Supervisor state");
  if (!state?.pipe_name) {
    print("STOPPED", { action: "already_stopped", runtime: context.runtime });
    return;
  }
  const inspection = await inspectExistingSupervisor(context);
  if ((inspection.classification !== "LIVE_AUTHENTICATED"
      && inspection.classification !== "TRANSITIONAL_AUTHENTICATED")
      || !inspection.response?.ok) {
    throw new Error(`Supervisor shutdown requires a live authenticated owner; observed ${inspection.classification}.`);
  }
  const response = await requestPipe(inspection.state, { command: "shutdown" }, IPC_TIMEOUT_MS);
  if (response && !response.ok) throw new Error(response.error || "Supervisor refused shutdown.");
  print("STOPPED", {
    action: "stopped",
    runtime: context.runtime,
    control_contract_id: context.controlContract.id,
    control_contract_version: context.controlContract.version,
    control_contract_schema_version: context.controlContract.schemaVersion,
    control_contract_sha256: context.controlContract.sha256,
    control_namespace: context.controlNamespace
  });
}

function remainingPhaseMilliseconds(deadline) {
  const remaining = deadline - process.hrtime.bigint();
  return remaining <= 0n ? 0 : Math.max(1, Number(remaining / 1000000n));
}

function validateOwnedExecution(context, state, role, record) {
  if (!record || record.schema_version !== 1 || !["NOT_STARTED","STARTING","OWNED","EXITED","UNKNOWN"].includes(record.classification))
    throw new Error(`The ${role} execution classification is missing.`);
  if (record.owner_epoch !== state.owner_epoch || record.project_identity !== context.projectIdentity
      || !pathsEqual(record.project_root, context.root) || record.instance_id !== context.selectedInstance.instanceId
      || record.generation_id !== context.selectedGenerationId)
    throw new Error(`The ${role} execution context conflicts with its original owner.`);
  if (record.classification === "NOT_STARTED") {
    if ([record.pid,record.process_start_identity,record.executable_path,record.normalized_argv,record.argv_sha256,record.command_line_sha256].some((value) => value !== null))
      throw new Error(`The ${role} absence evidence conflicts with an execution.`);
    return null;
  }
  if (!["OWNED","EXITED"].includes(record.classification)) throw new Error(`The ${role} original execution is Unknown.`);
  const evidence = validateProcessEvidenceShape(record, `${role} execution`);
  const pidField={coordinator:"coordinator_pid",provider:"provider_pid",adapter_worker:"adapter_worker_pid",adapter_builder:"adapter_build_pid"}[role];
  if(record.classification==="OWNED" && state[pidField]!==null && state[pidField]!==evidence.pid)
    throw new Error(`The ${role} execution differs from the published role PID.`);
  if (record.owner_epoch !== state.owner_epoch || record.project_identity !== context.projectIdentity
      || !pathsEqual(record.project_root, context.root) || record.instance_id !== context.selectedInstance.instanceId
      || record.generation_id !== context.selectedGenerationId || !Array.isArray(record.normalized_argv)
      || hashArgv(record.normalized_argv) !== evidence.argvSha256)
    throw new Error(`The ${role} execution is not bound to the admitted project owner.`);
  const args = record.normalized_argv;
  const expected = (value) => normalizeProcessArgv([value])[0];
  if (role === "coordinator" && (args[0] !== expected(context.coordinatorScript) || args[1] !== "daemon"
      || !args.includes(expected(context.root)) || !args.includes(expected(context.coordinatorRuntime))))
    throw new Error("Coordinator invocation does not match its selected execution closure.");
  if (role === "provider" && (!pathsEqual(evidence.executablePath, state.provider_executable)
      || JSON.stringify(args) !== JSON.stringify(normalizeProcessArgv(["--config",state.provider_config,"mcp",context.root]))))
    throw new Error("Provider invocation does not match its original coordinator launch.");
  if (role.startsWith("adapter_") && !args.some((value) => value === expected(path.join(context.selectedInstance.generationRoot,"scripts", "run-codedb-project-text-adapter-worker.ps1"))
      || value === expected(path.join(context.selectedInstance.generationRoot,"scripts","build-codedb-project-text-adapter.ps1"))))
    throw new Error("Adapter invocation does not match the selected generation.");
  return { role, ...evidence };
}

function originalExecutionExited(expected, deadline) {
  const remaining=remainingPhaseMilliseconds(deadline);
  if (!remaining) return false;
  const actual=getProcessEvidenceSync(expected.pid,Math.min(PROCESS_QUERY_TIMEOUT_MS,remaining));
  if (!actual.available) throw new Error(`Execution identity for ${expected.role} is unavailable.`);
  if (!actual.exists) return true;
  // Replacement proves the original OS execution has exited; the replacement
  // is never a stop target and is left untouched.
  if (actual.processStartIdentity !== expected.startIdentity) return true;
  if (!processEvidenceMatches(expected,actual)) throw new Error(`The ${expected.role} execution identity changed.`);
  return false;
}

function forceOriginalExecution(expected, deadline) {
  const remaining=remainingPhaseMilliseconds(deadline);
  if (!remaining) throw new Error("The shared forced-exit deadline elapsed.");
  if (process.platform !== "win32") throw new Error("Handle-bound forced exit is unavailable on this host.");
  const value=Buffer.from(JSON.stringify(expected),"utf8").toString("base64");
  const script=[
    `$e=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${value}'))|ConvertFrom-Json`,
    "$p=[Diagnostics.Process]::GetProcessById([int]$e.pid); $heldHandle=$p.Handle",
    "$p.Refresh(); $t=$p.StartTime.ToUniversalTime().Ticks; if(($t-($t%10)).ToString() -cne $e.startIdentity){throw 'Process start changed.'}",
    "$c=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$e.pid) -ErrorAction Stop; if($null -eq $c){exit 0}",
    "$ct=([DateTime]$c.CreationDate).ToUniversalTime().Ticks; if(($ct-($ct%10)).ToString() -cne $e.startIdentity){throw 'OS identity changed.'}",
    "$x=[IO.Path]::GetFullPath([string]$c.ExecutablePath).Replace('\\','/').ToLowerInvariant(); if($x -cne ([IO.Path]::GetFullPath([string]$e.executablePath).Replace('\\','/').ToLowerInvariant())){throw 'Executable changed.'}",
    "$sha=[Security.Cryptography.SHA256]::Create();try{$h=([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(([string]$c.CommandLine).Normalize([Text.NormalizationForm]::FormC).Replace(\"`r`n\",\"`n\").Trim())))).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}",
    "if($h -cne $e.commandLineSha256){throw 'Command line changed.'}",
    "$p.Kill(); $p.Dispose()"
  ].join("\r\n");
  execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(script,"utf16le").toString("base64")],
    {timeout:Math.min(PROCESS_QUERY_TIMEOUT_MS,remaining),windowsHide:true,stdio:["ignore","pipe","pipe"]});
}

async function runOwnedRuntimeStop(raw) {
  const context=buildContext(raw);
  const request=readProjectUninstallRequest(context);
  if (!request || request.unknown || request.phase !== "EXECUTING" || request.request_action_id !== raw.requestActionId)
    throw new Error("Owned-runtime stop has no matching accepted Uninstall request.");
  if (process.hrtime.bigint() < BigInt(request.accepted_monotonic_ns)) throw new Error("The original request host clock is incompatible.");
  const writerDeadline=process.hrtime.bigint()+30000000000n;
  const requestOwner=getProcessEvidenceSync(request.owner_pid,Math.min(PROCESS_QUERY_TIMEOUT_MS,remainingPhaseMilliseconds(writerDeadline)));
  if(!requestOwner.available || !requestOwner.exists
      || requestOwner.processStartIdentity!==(BigInt(request.owner_start_utc_ticks)/10n*10n).toString())
    throw new Error("The accepted request original owner identity is Unknown.");
  const assertRequest = (deadline = null) => {
    const current = readProjectUninstallRequest(context);
    if (!current || current.unknown || current.phase !== "EXECUTING" || current.request_action_id !== request.request_action_id
        || current.owner_epoch !== request.owner_epoch || current.accepted_monotonic_ns !== request.accepted_monotonic_ns)
      throw new Error("The accepted Uninstall request changed; no new stop authority is inferred.");
    if(deadline!==null){
      const remaining=remainingPhaseMilliseconds(deadline);
      if(!remaining)throw new Error("The shared stop deadline elapsed.");
      const owner=getProcessEvidenceSync(request.owner_pid,Math.min(PROCESS_QUERY_TIMEOUT_MS,remaining));
      if(!owner.available||!owner.exists||owner.processStartIdentity!==requestOwner.processStartIdentity)
        throw new Error("The accepted request original owner changed before stop effects.");
    }
  };
  let supervisor=readOptionalJson(context.statePath,MAX_STATE_BYTES,"Supervisor state");
  if (supervisor) {
    // Use only the captured owner's locator, then authenticate its entire OS
    // invocation and Package/control closure below.
    context.lifecycleId = validId(supervisor.lifecycle_id);
    context.supervisorId = validId(supervisor.supervisor_id);
  }
  if(supervisor) validateSupervisorOwnerRecord(context,supervisor,"Uninstall Supervisor owner");
  while(supervisor?.operation && ["queued","running"].includes(supervisor.operation.state)) {
    if(!remainingPhaseMilliseconds(writerDeadline)) throw new Error("Original writer did not settle within the shared safe-completion bound.");
    await delay(Math.min(100,remainingPhaseMilliseconds(writerDeadline)));
    const next=readRequiredJson(context.statePath,MAX_STATE_BYTES,"Original Supervisor writer").value;
    if(next.owner_epoch!==supervisor.owner_epoch) throw new Error("Supervisor owner changed while observing its original writer.");
    validateSupervisorOwnerRecord(context,next,"Original Supervisor writer"); supervisor=next;
  }
  const gracefulDeadline=process.hrtime.bigint()+120000000000n;
  const roster=[];
  if(supervisor){
    const owner=validateSupervisorOwnerRecord(context,supervisor,"Uninstall Supervisor owner");
    const actual=getProcessEvidenceSync(owner.pid,Math.min(PROCESS_QUERY_TIMEOUT_MS,remainingPhaseMilliseconds(gracefulDeadline)));
    if(!actual.available) throw new Error("Supervisor OS execution is Unknown.");
    if(actual.exists){
      if(!processEvidenceMatches(owner,actual)) throw new Error("Supervisor OS execution conflicts with its captured owner.");
      validateSupervisorInvocation(context,actual.normalizedArgv,"daemon",supervisor.owner_epoch);
      roster.push({role:"supervisor",...owner});
    }
  }
  const coordinatorPath=path.join(context.coordinatorRuntime,"coordinator-state.json");
  const coordinator=readOptionalJson(coordinatorPath,MAX_STATE_BYTES,"Uninstall coordinator state");
  let forceAllowed=true;
  if(coordinator){
    if(!pathsEqual(coordinator.root,context.root)||!pathsEqual(coordinator.runtime,context.coordinatorRuntime)
        ||coordinator.generation_id!==context.selectedGenerationId) throw new Error("Coordinator context conflicts with selected authority.");
    if(coordinator.schema_version===3 && coordinator.uninstall_protocol===1 && /^[0-9a-f]{32}$/.test(coordinator.owner_epoch)){
      for(const role of ["coordinator","provider","adapter_worker","adapter_builder"]){
        const target=validateOwnedExecution(context,coordinator,role,coordinator.execution_evidence?.[role]);
        if(target) roster.push(target);
      }
    }else if(coordinator.schema_version===2){
      forceAllowed=false;
      // Old status can support authenticated graceful drain only. Capture each
      // advertised original execution for exit observation, never force authority.
      for(const [role,pid] of [["coordinator",coordinator.coordinator_pid],["provider",coordinator.provider_pid],
        ["adapter_worker",coordinator.adapter_worker_pid],["adapter_builder",coordinator.adapter_build_pid]]){
        if(pid===null || pid===undefined) continue;
        const actual=getProcessEvidenceSync(pid,Math.min(PROCESS_QUERY_TIMEOUT_MS,remainingPhaseMilliseconds(gracefulDeadline)));
        if(!actual.available) throw new Error("Legacy execution closure is Unknown.");
        if(!actual.exists) continue;
        if(role==="coordinator" && (actual.normalizedArgv[0]!==normalizeProcessArgv([context.coordinatorScript])[0]
          ||!actual.normalizedArgv.includes(normalizeProcessArgv([context.root])[0]))) throw new Error("Legacy coordinator invocation is not authenticated.");
        roster.push({role,pid,startIdentity:actual.processStartIdentity,executablePath:actual.executablePath,
          argvSha256:actual.argvSha256,commandLineSha256:actual.commandLineSha256});
      }
      const observed=await requestPipe(coordinator,{command:"status"},Math.min(IPC_TIMEOUT_MS,remainingPhaseMilliseconds(gracefulDeadline)));
      if(!observed?.ok || observed.status?.coordinator_pid!==coordinator.coordinator_pid
        || observed.status?.lifecycle_id!==coordinator.lifecycle_id || observed.status?.schema_version!==2
        || observed.status?.generation_id!==context.selectedGenerationId || !pathsEqual(observed.status?.root,context.root)
        || !pathsEqual(observed.status?.runtime,context.coordinatorRuntime)) throw new Error("Legacy coordinator graceful ownership could not be authenticated.");
    }else throw new Error("Coordinator uninstall protocol is unsupported.");
  }else if(fs.existsSync(path.join(context.coordinatorRuntime,"coordinator.lock")) || supervisor?.coordinator_status)
    throw new Error("Coordinator original execution roster is missing.");
  const unique=[...new Map(roster.map((entry)=>[`${entry.pid}:${entry.startIdentity}`,entry])).values()];
  assertRequest();
  if(coordinator) {
    try { await requestPipe(coordinator,{command:"stop",expected_lifecycle_id:coordinator.lifecycle_id},Math.min(IPC_TIMEOUT_MS,remainingPhaseMilliseconds(gracefulDeadline))); }
    catch (error) { if (!forceAllowed) throw error; }
  }
  const parent=unique.find((entry)=>entry.role==="supervisor");
  let pending=unique.filter((entry)=>entry.role!=="supervisor");
  while(pending.length && remainingPhaseMilliseconds(gracefulDeadline)){
    pending=pending.filter((entry)=>!originalExecutionExited(entry,gracefulDeadline));
    if(pending.length) await delay(Math.min(100,remainingPhaseMilliseconds(gracefulDeadline)));
  }
  if (!pending.length && parent) {
    try { await requestPipe(supervisor,{command:"shutdown",expected_lifecycle_id:supervisor.lifecycle_id},Math.min(IPC_TIMEOUT_MS,remainingPhaseMilliseconds(gracefulDeadline))); }
    catch (error) { if (!forceAllowed) throw error; }
    pending=[parent];
    while(pending.length && remainingPhaseMilliseconds(gracefulDeadline)) {
      pending=pending.filter((entry)=>!originalExecutionExited(entry,gracefulDeadline));
      if(pending.length) await delay(Math.min(100,remainingPhaseMilliseconds(gracefulDeadline)));
    }
  } else if (parent) pending.push(parent);
  if(pending.length){
    if(!forceAllowed) throw new Error("Legacy runtime did not exit gracefully; force ownership remains Unknown.");
    const forceDeadline=process.hrtime.bigint()+10000000000n;
    pending.sort((a,b)=>(a.role==="supervisor"?2:a.role==="coordinator"?1:0)-(b.role==="supervisor"?2:b.role==="coordinator"?1:0));
    for(const entry of pending){
      assertRequest(forceDeadline);
      if (entry.role === "coordinator" || entry.role === "supervisor") {
        const children=pending.filter((child)=>child!==entry && (entry.role==="supervisor" || child.role!=="supervisor") && child.role!=="coordinator");
        if(children.some((child)=>!originalExecutionExited(child,forceDeadline))) throw new Error("Child exit must be proved before stopping its parent.");
      }
      if(!originalExecutionExited(entry,forceDeadline)) forceOriginalExecution(entry,forceDeadline);
      while(!originalExecutionExited(entry,forceDeadline)) {
        if(!remainingPhaseMilliseconds(forceDeadline)) throw new Error("Original execution exit exceeded the shared forced-exit deadline.");
        await delay(Math.min(50,remainingPhaseMilliseconds(forceDeadline)));
      }
    }
    while(pending.length && remainingPhaseMilliseconds(forceDeadline)){
      pending=pending.filter((entry)=>!originalExecutionExited(entry,forceDeadline));
      if(pending.length) await delay(Math.min(50,remainingPhaseMilliseconds(forceDeadline)));
    }
    if(pending.length) throw new Error("Original owned executions did not exit within the shared force deadline.");
  }
  assertRequest();
  print("OWNED_RUNTIME_EXITED",{request_action_id:request.request_action_id,original_executions:unique.length});
}

async function runDaemon(raw) {
  const context = buildContext(raw);
  if (readProjectUninstallRequest(context)) throw new Error("An accepted project uninstall fences Supervisor launch.");
  validatedDaemonContext = context;
  fs.mkdirSync(context.runtime, { recursive: true });
  const ownerEvidence = getCurrentProcessEvidence(context, "daemon");
  const lock = await acquireSupervisorLock(context, ownerEvidence);
  if (!lock.acquired) return;

  const state = createInitialState(context, ownerEvidence);
  let server;
  let shuttingDown = false;
  let coordinatorStatus = null;
  let coordinatorObserved = false;
  let coordinatorUnavailableSince = 0;
  let pollTimer = null;
  let requestQueueScheduled = false;
  let queryRunning = false;
  const pendingQueries = [];
  const pendingMaintenance = [];
  const queuedQueriesByKey = new Map();
  const queuedMaintenanceByKey = new Map();
  let activeOperation = null;
  const operations = new Map();
  const operationReadiness = new WeakMap();
  let latestOperation = readPersistedOperation(context);
  const startupOperationToRecover = latestOperation?.state === "running"
    ? latestOperation
    : null;
  if (latestOperation) {
    operations.set(latestOperation.operation_id, latestOperation);
    if (latestOperation.state === "running") activeOperation = latestOperation;
  }
  let retirementReason = "";
  let handoffTimer = null;
  let eventSequence = 0;
  let statePublicationError = "";

  const persist = () => {
    state.operation = publicOperation(latestOperation);
    state.coordinator_failure_category = sanitizeCoordinatorFailureCategory(
      state.coordinator_failure_category);
    return writeJson(context.statePath, {
    ...state,
    event_sequence: eventSequence,
    coordinator_status: coordinatorStatus ? sanitizeCoordinatorStatus(coordinatorStatus) : null,
    updated_at_utc: new Date().toISOString()
    });
  };
  const emit = (event, detail = "") => {
    eventSequence += 1;
    state.last_event = event;
    state.last_event_detail = String(detail || "");
    appendLine(context.eventPath, JSON.stringify({
      schema_version: 1,
      sequence: eventSequence,
      at_utc: new Date().toISOString(),
      event,
      detail: state.last_event_detail
    }));
    persist();
  };
  const emitSafely = (event, detail = "") => {
    if (statePublicationError) return false;
    try {
      emit(event, detail);
      return true;
    } catch (error) {
      statePublicationError = error instanceof Error ? error.message : String(error);
      state.readiness_state = "degraded";
      state.reason_code = "SUPERVISOR_STATE_PUBLISH_FAILED";
      state.detail = "The project Supervisor could not durably publish its state; maintenance is blocked.";
      publishOperationalReadiness(state, null, {
        state: "degraded",
        reasonCode: "SUPERVISOR_STATE_PUBLISH_FAILED",
        detail: "The project Supervisor could not durably publish its operational state."
      });
      // Do not call emit or persist again here. The original publication
      // failure is terminal for this owner epoch; report it without creating
      // an unhandled rejection from a timer or operation callback.
      try {
        process.stderr.write(`[ERROR] Supervisor state publication failed: ${statePublicationError}\n`);
      } catch { /* stderr may already be closed during process shutdown */ }
      return false;
    }
  };
  const failQueuedMaintenance = (value, errorCode, detail) => {
    value.completed_at_utc = new Date().toISOString();
    value.result = {
      exit_code: 4,
      stdout: "",
      stderr: detail,
      timed_out: false
    };
    value.state = "failed";
    value.phase = "invalidated";
    value.error_code = errorCode;
    value.error = detail;
    operations.set(value.operation_id, value);
    persistOperation(context, value);
  };
  const invalidatePendingRequests = (errorCode, detail) => {
    while (pendingQueries.length > 0) {
      const entry = pendingQueries.shift();
      if (entry.key) queuedQueriesByKey.delete(entry.key);
      const error = new Error(detail);
      error.code = errorCode;
      entry.reject(error);
    }
    while (pendingMaintenance.length > 0) {
      const entry = pendingMaintenance.shift();
      queuedMaintenanceByKey.delete(entry.value.key);
      failQueuedMaintenance(entry.value, errorCode, detail);
    }
  };
  const scheduleRequestQueue = () => {
    if (requestQueueScheduled || shuttingDown) return;
    requestQueueScheduled = true;
    setImmediate(() => {
      requestQueueScheduled = false;
      drainRequestQueue();
    });
  };
  const queueQuery = (fn, key = "") => {
    if (typeof fn !== "function")
      return Promise.reject(new TypeError("A Supervisor query callback is required."));
    if (shuttingDown)
      return Promise.reject(Object.assign(
        new Error("The project Supervisor is retiring and cannot serve another query."),
        { code: "SUPERVISOR_STOPPING" }));
    if (key && queuedQueriesByKey.has(key))
      return queuedQueriesByKey.get(key).promise;
    if (pendingQueries.length >= MAX_PENDING_QUERY_REQUESTS)
      return Promise.reject(Object.assign(
        new Error("The bounded Supervisor query queue is full."),
        { code: "SUPERVISOR_QUERY_QUEUE_FULL" }));

    let entry;
    const promise = new Promise((resolve, reject) => {
      entry = {
        key,
        ownerEpoch: context.ownerEpoch,
        run: fn,
        resolve,
        reject,
        promise: null
      };
    });
    entry.promise = promise;
    pendingQueries.push(entry);
    if (key) queuedQueriesByKey.set(key, entry);
    scheduleRequestQueue();
    return promise;
  };
  const drainRequestQueue = () => {
    if (shuttingDown) {
      invalidatePendingRequests(
        "SUPERVISOR_STOPPING",
        "The project Supervisor retired before the queued request was admitted.");
      return;
    }
    if (queryRunning) return;
    if (pendingQueries.length > 0) {
      const entry = pendingQueries.shift();
      queryRunning = true;
      Promise.resolve()
        .then(() => {
          if (entry.ownerEpoch !== context.ownerEpoch) {
            const error = new Error("The queued query belongs to an obsolete Supervisor owner epoch.");
            error.code = "SUPERVISOR_EPOCH_INVALIDATED";
            throw error;
          }
          return entry.run();
        })
        .then((result) => {
          if (shuttingDown || entry.ownerEpoch !== context.ownerEpoch) {
            const error = new Error("The Supervisor owner epoch ended before the queued query completed.");
            error.code = "SUPERVISOR_EPOCH_INVALIDATED";
            throw error;
          }
          return result;
        })
        .then(entry.resolve, entry.reject)
        .finally(() => {
          if (entry.key && queuedQueriesByKey.get(entry.key) === entry)
            queuedQueriesByKey.delete(entry.key);
          queryRunning = false;
          scheduleRequestQueue();
        });
      return;
    }
    if (activeOperation || pendingMaintenance.length === 0) return;

    const entry = pendingMaintenance.shift();
    queuedMaintenanceByKey.delete(entry.value.key);
    if (entry.ownerEpoch !== context.ownerEpoch) {
      failQueuedMaintenance(
        entry.value,
        "SUPERVISOR_EPOCH_INVALIDATED",
        "The queued maintenance request belongs to an obsolete Supervisor owner epoch.");
      scheduleRequestQueue();
      return;
    }
    startMaintenance(entry);
  };
  const ensureCoordinatorWithAttribution = async (operation = null) => {
    try {
      const result = await ensureCoordinator(context, operation);
      state.coordinator_failure_category = "NONE";
      return result;
    } catch (error) {
      state.coordinator_failure_category = coordinatorFailureCategory(error);
      publishOperationalReadiness(state, null);
      throw error;
    }
  };
  const beginRetirement = (reason) => {
    if (shuttingDown) return;
    shuttingDown = true;
    invalidatePendingRequests(
      "SUPERVISOR_EPOCH_INVALIDATED",
      "The Supervisor owner epoch ended before the queued maintenance request was admitted.");
    if (handoffTimer) {
      clearTimeout(handoffTimer);
      handoffTimer = null;
    }
    state.readiness_state = "stopping";
    state.reason_code = "SUPERVISOR_STOPPING";
    state.detail = "The project Supervisor is retiring its authenticated runtime.";
    publishOperationalReadiness(state, coordinatorStatus, {
      state: "stopping",
      reasonCode: "SUPERVISOR_STOPPING",
      detail: "The project Supervisor is retiring its authenticated runtime."
    });
    emitSafely("supervisor_retiring", reason);
    setTimeout(() => void shutdown(), 10);
  };
  const queueRetirement = (reason) => {
    if (shuttingDown) return;
    if (activeOperation?.state === "running") {
      if (!retirementReason) {
        retirementReason = reason;
        emitSafely("supervisor_retirement_deferred", reason);
      }
      return;
    }
    beginRetirement(reason);
  };
  const refresh = async () => {
    if (statePublicationError) return publicStatus(state, coordinatorStatus);
    const rawStatus = await requestCoordinatorStatus(context);
    if (rawStatus) {
      coordinatorStatus = rawStatus;
      coordinatorObserved = true;
      coordinatorUnavailableSince = 0;
      state.editor_demand = rawStatus.editor_demand ?? state.editor_demand;
      if (rawStatus.provider_state === "ready")
        state.coordinator_failure_category = "NONE";
    } else {
      coordinatorStatus = null;
      if (state.coordinator_failure_category === "NONE")
        state.coordinator_failure_category = "STATUS_UNAVAILABLE";
      if (coordinatorObserved && coordinatorUnavailableSince === 0)
        coordinatorUnavailableSince = Date.now();
    }
    updateReadiness(state, coordinatorStatus, activeOperation);
    persist();
    if (coordinatorObserved
        && coordinatorUnavailableSince > 0
        && Date.now() - coordinatorUnavailableSince >= COORDINATOR_OFFLINE_RETIRE_MS
        && !activeOperation) {
      queueRetirement("coordinator_offline");
    }
    return publicStatus(state, coordinatorStatus);
  };
  const rememberOperation = (value) => {
    operations.set(value.operation_id, value);
    latestOperation = value;
    persistOperation(context, value);
    while (operations.size > OPERATION_RETENTION_LIMIT) {
      const removable = [...operations.keys()].find((operationId) =>
        operationId !== activeOperation?.operation_id
        && !pendingMaintenance.some((entry) => entry.value.operation_id === operationId));
      if (!removable) break;
      operations.delete(removable);
    }
  };
  const operationResponse = (value, reused = false) => {
    const pending = value.state === "queued" || value.state === "running";
    const exitCode = pending ? 0 : commandExitCode(value.result);
    const succeeded = pending || (value.state === "completed" && exitCode === 0);
    return {
      ok: succeeded,
      accepted: true,
      reused,
      pending,
      operation_id: value.operation_id,
      error_code: succeeded ? null : (value.error_code || "SUPERVISOR_COMMAND_FAILED"),
      error: succeeded ? null : (value.error || value.result?.stderr || value.result?.stdout || "Supervisor command failed."),
      result: pending ? null : value.result,
      operation: publicOperation(value),
      status: publicStatus(
        state,
        coordinatorStatus,
        operationReadiness.get(value) ?? state.operational_readiness),
      handoff_queued: value.handoff_queued === true,
      handoff_reason: value.handoff_reason ?? null
    };
  };
  const finishOperation = async (value, result, error = null) => {
    if(result?.executionUnknown === true || error?.code === "DURABLE_OUTCOME_UNKNOWN"
        || (error && value.name.startsWith("materialize:"))){
      value.state="running";value.phase="outcome_unknown";value.result=null;value.completed_at_utc=null;
      value.error=String(error?.message || result?.stderr || "Original durable writer outcome is Unknown.");
      rememberOperation(value);emitSafely("operation_outcome_unknown",value.name);
      return;
    }
    value.completed_at_utc = new Date().toISOString();
    value.result = error
      ? { exit_code: 1, stdout: "", stderr: String(error.message || error), timed_out: false }
      : compactResult(result);
    const exitCode = commandExitCode(value.result);
    value.state = !error && exitCode === 0 ? "completed" : "failed";
    value.phase = value.state === "completed" ? "completed" : "failed";
    if (error) value.error = String(error.message || error);
    else if (exitCode !== 0) value.error = value.result?.stderr || value.result?.stdout || "Supervisor command failed.";
    if (value.name.startsWith("materialize:")
        && value.state === "completed"
        && selectedInstanceChanged(context)) {
      value.handoff_queued = true;
      value.handoff_reason = "selected_instance_changed";
    }
    rememberOperation(value);
    updateReadiness(state, coordinatorStatus, null);
    emitSafely(value.state === "completed" ? "operation_completed" : "operation_failed", value.name);
    try { await queueQuery(refresh, "internal:status-refresh"); } catch (refreshError) { emitSafely("status_error", refreshError.message); }
    if (activeOperation?.operation_id === value.operation_id)
      activeOperation = null;
    if (retirementReason) {
      const reason = retirementReason;
      retirementReason = "";
      beginRetirement(reason);
      return;
    }
    if (value.handoff_queued === true && !shuttingDown) {
      invalidatePendingRequests(
        "SUPERVISOR_EPOCH_INVALIDATED",
        "The selected instance changed before the queued maintenance request was admitted.");
      handoffTimer = setTimeout(
        () => queueRetirement("selected_instance_changed_unobserved"),
        HANDOFF_OBSERVATION_GRACE_MS);
      return;
    }
    scheduleRequestQueue();
  };
  const startMaintenance = (entry) => {
    const value = entry.value;
    value.state = "running";
    value.phase = "admitted";
    value.started_at_utc = new Date().toISOString();
    activeOperation = value;
    try {
      rememberOperation(value);
    } catch (error) {
      activeOperation = null;
      failQueuedMaintenance(
        value,
        "SUPERVISOR_STATE_PUBLISH_FAILED",
        error instanceof Error ? error.message : String(error));
      scheduleRequestQueue();
      return;
    }
    updateReadiness(state, coordinatorStatus, activeOperation);
    if (!emitSafely("operation_started", value.name)) {
      activeOperation = null;
      failQueuedMaintenance(
        value,
        "SUPERVISOR_STATE_PUBLISH_FAILED",
        state.detail);
      scheduleRequestQueue();
      return;
    }
    Promise.resolve()
      .then(() => entry.run(value))
      .then(
        (result) => void finishOperation(value, result)
          .catch((error) => emitSafely("operation_state_error", error.message)),
        (error) => void finishOperation(value, null, error)
          .catch((stateError) => emitSafely("operation_state_error", stateError.message)));
  };
  const admitMaintenance = (name, request, fn) => {
    if (statePublicationError) {
      return {
        ok: false,
        error_code: "SUPERVISOR_STATE_PUBLISH_FAILED",
        error: state.detail,
        status: publicStatus(state, coordinatorStatus)
      };
    }
    if (shuttingDown || retirementReason || readProjectUninstallRequest(context)) {
      return {
        ok: false,
        error_code: "SUPERVISOR_STOPPING",
        error: "The project Supervisor is retiring and cannot admit another maintenance operation.",
        status: publicStatus(state, coordinatorStatus)
      };
    }
    const requestedManagerActionId = request.manager_action_id === undefined
      || request.manager_action_id === null
      || request.manager_action_id === ""
      ? ""
      : validId(request.manager_action_id);
    if (requestedManagerActionId === null) {
      return {
        ok: false,
        error_code: "INVALID_MANAGER_ACTION_ID",
        error: "The Manager action correlation id is invalid.",
        status: publicStatus(state, coordinatorStatus)
      };
    }
    const key = maintenanceOperationKey(name, request);
    if (activeOperation?.state === "running" && activeOperation.key === key) {
      if (requestedManagerActionId
          && activeOperation.manager_action_id !== requestedManagerActionId) {
        return {
          ok: false,
          accepted: false,
          error_code: "OPERATION_OWNED_BY_ANOTHER_ACTION",
          error: "An equivalent operation is already owned by another Manager action.",
          pending: true,
          operation_id: activeOperation.operation_id,
          status: publicStatus(state, coordinatorStatus)
        };
      }
      return operationResponse(activeOperation, true);
    }
    const queued = queuedMaintenanceByKey.get(key);
    if (queued) {
      if (requestedManagerActionId
          && queued.value.manager_action_id !== requestedManagerActionId) {
        return {
          ok: false,
          accepted: false,
          error_code: "OPERATION_OWNED_BY_ANOTHER_ACTION",
          error: "An equivalent queued operation is already owned by another Manager action.",
          pending: true,
          operation_id: queued.value.operation_id,
          status: publicStatus(state, coordinatorStatus)
        };
      }
      return operationResponse(queued.value, true);
    }
    if (pendingMaintenance.length >= MAX_PENDING_MAINTENANCE_REQUESTS) {
      const blockingOperation = activeOperation?.state === "running"
        ? activeOperation
        : pendingMaintenance[0].value;
      return {
        ok: false,
        accepted: false,
        error_code: "SUPERVISOR_QUEUE_FULL",
        error: "The bounded Supervisor maintenance queue already contains a different request.",
        pending: true,
        operation_id: blockingOperation.operation_id,
        operation: publicOperation(blockingOperation),
        status: publicStatus(state, coordinatorStatus)
      };
    }

    const value = {
      schema_version: EVIDENCE_SCHEMA_VERSION,
      managed_by: "com.rice.ai-codedb",
      operation_id: crypto.randomUUID().replaceAll("-", ""),
      key,
      request_id: typeof request.request_id === "string" ? request.request_id : "",
      manager_action_id: requestedManagerActionId,
      name,
      lane: "maintenance",
      state: "queued",
      phase: "queued",
      owner_epoch: context.ownerEpoch,
      project_identity: context.projectIdentity,
      root: context.root,
      runtime: context.runtime,
      selected_instance_id: context.selectedInstance.instanceId,
      selected_generation_id: context.selectedGenerationId,
      runtime_contract_sha256: context.runtimeContractSha256,
      child: null,
      started_at_utc: null
    };
    const entry = {
      ownerEpoch: context.ownerEpoch,
      value,
      run: fn
    };
    pendingMaintenance.push(entry);
    queuedMaintenanceByKey.set(key, entry);
    try {
      rememberOperation(value);
    } catch (error) {
      pendingMaintenance.pop();
      queuedMaintenanceByKey.delete(key);
      return {
        ok: false,
        accepted: false,
        error_code: "SUPERVISOR_STATE_PUBLISH_FAILED",
        error: error instanceof Error ? error.message : String(error),
        status: publicStatus(state, coordinatorStatus)
      };
    }
    scheduleRequestQueue();
    return operationResponse(value);
  };


  const dispatch = async (request) => {
    const name = String(request.command || "");
    if (name === "status") {
      return queueQuery(() => {
        const response = { ok: true, status: publicStatus(state, coordinatorStatus) };
        void queueQuery(refresh, "internal:status-refresh")
          .catch((error) => emitSafely("status_error", error.message));
        return response;
      }, queryRequestKey(name, request));
    }
    if (name === "operation") {
      return queueQuery(() => {
        const operationId = String(request.operation_id || "");
        const selected = operations.get(operationId)
          || readPersistedOperationById(context, operationId);
        if (!selected) {
          return {
            ok: false,
            error_code: "OPERATION_NOT_FOUND",
            error: "The requested Supervisor operation is unavailable.",
            pending: false,
            operation_id: operationId,
            status: publicStatus(state, coordinatorStatus)
          };
        }
        const response = operationResponse(selected);
        if (!response.pending && response.handoff_queued && !shuttingDown)
          queueRetirement("selected_instance_changed_observed");
        return response;
      }, queryRequestKey(name, request));
    }
    if (name === "manager_action_operation") {
      return queueQuery(() => {
        const actionId = String(request.action || "");
        const selected = readPersistedManagerActionOperation(context, actionId);
        if (!selected) {
          return {
            ok: false,
            error_code: "ACTION_OPERATION_NOT_FOUND",
            error: "No durable Supervisor operation is bound to the requested Manager action.",
            pending: false,
            operation_id: "",
            status: publicStatus(state, coordinatorStatus)
          };
        }
        const response = operationResponse(selected, true);
        if (!response.pending && response.handoff_queued && !shuttingDown)
          queueRetirement("selected_instance_changed_observed");
        return response;
      }, queryRequestKey(name, request));
    }
    if (name === "query") {
      return queueQuery(
        () => requestCoordinator(context, "query", IPC_TIMEOUT_MS, request),
        queryRequestKey(name, request));
    }
    if (name === "reconcile" || name === "ensure") {
      return admitMaintenance(name, request, (value) => ensureCoordinatorWithAttribution(value));
    }
    if (name === "watcher") {
      const action = String(request.action || "");
      if (!["Ensure", "Enable", "Disable", "Start", "Status", "Pause", "Stop", "Restart"].includes(action)) {
        return { ok: false, error_code: "INVALID_ARGUMENT", error: "Unsupported watcher action." };
      }
      if (action === "Status") {
        return resultResponse(await queueQuery(
          () => requestCoordinator(context, "status", IPC_TIMEOUT_MS),
          queryRequestKey(name, request)));
      }
      return admitMaintenance(
        `watcher:${action}`,
        request,
        (value) => runWatchManager(context, action, request, value));
    }
    if (name === "maintenance") {
      const action = String(request.action || "");
      if (!PROJECT_MAINTENANCE_ACTIONS.has(action)) {
        return { ok: false, error_code: "INVALID_ARGUMENT", error: "Unsupported project maintenance action." };
      }
      return admitMaintenance(
        `maintenance:${action}`,
        request,
        (value) => runProjectMaintenance(context, action, value));
    }
    if (name === "materialize") {
      const action = String(request.action || "");
      if (action === "Uninstall") return { ok:false,error_code:"DIRECT_UNINSTALL_REQUIRED",error:"Uninstall requires the direct durable materializer route." };
      if (!["DryRun", "Probe", "Verify", "Upgrade", "Redeploy", "Sync", "Remove", "Repair", "Reinstall", "Uninstall", "Install"].includes(action)) {
        return { ok: false, error_code: "INVALID_ARGUMENT", error: "Unsupported materializer action." };
      }
      const runAdmittedMaterializer = async (value) => {
        if (action === "Probe" || action === "Upgrade") {
          await ensureCoordinatorWithAttribution(value);
          await queueQuery(refresh, "internal:status-refresh");
        }
        const observation = state.operational_readiness;
        operationReadiness.set(value, observation);
        return runMaterializer(context, action, request, value, observation);
      };
      return admitMaintenance(
        `materialize:${action}`,
        request,
        runAdmittedMaterializer);
    }
    if (name === "shutdown") {
      if (shuttingDown) return { ok: true, status: publicStatus(state, coordinatorStatus) };
      if (request.expected_lifecycle_id
          && String(request.expected_lifecycle_id) !== state.lifecycle_id) {
        return {
          ok: false,
          error_code: "LIFECYCLE_MISMATCH",
          error: "Supervisor lifecycle identity does not match the shutdown request."
        };
      }
      queueRetirement("authenticated_shutdown");
      return { ok: true, status: publicStatus(state, coordinatorStatus), result: { exit_code: 0, action: "shutdown_queued" } };
    }
    return { ok: false, error_code: "UNSUPPORTED_COMMAND", error: `Unsupported Supervisor command: ${name}` };
  };

  const shutdown = async () => {
    if (pollTimer) clearInterval(pollTimer);
    if (handoffTimer) clearTimeout(handoffTimer);
    try {
      if (server) await new Promise((resolve) => server.close(resolve));
    } catch { /* best effort */ }
    try {
      await requestCoordinator(context, "stop", IPC_TIMEOUT_MS, { expected_lifecycle_id: context.lifecycleId });
    } catch { /* never terminate an unverified process */ }
    removeOwnedRuntimeEvidence(context, context.statePath, context.ownerEpoch);
    removeOwnedRuntimeEvidence(context, context.lockPath, context.ownerEpoch);
    process.exit(0);
  };

  try {
    if (latestOperation?.state === "queued") {
      latestOperation.completed_at_utc = new Date().toISOString();
      latestOperation.result = {
        exit_code: 4,
        stdout: "",
        stderr: "The Supervisor restarted before the queued operation was admitted; no effect was replayed.",
        timed_out: false
      };
      latestOperation.state = "failed";
      latestOperation.phase = "interrupted_before_admission";
      latestOperation.error_code = "OPERATION_NOT_ADMITTED";
      latestOperation.error = latestOperation.result.stderr;
      rememberOperation(latestOperation);
    }
    state.auth_token = crypto.randomBytes(32).toString("hex");
    writeJson(context.statePath, state);
    server = net.createServer((socket) => handleClient(socket, state.auth_token, dispatch));
    const listenDelayMs = positiveInt(process.env.RICE_CODEDB_SUPERVISOR_LISTEN_DELAY_MS, 0);
    if (listenDelayMs > 0) await delay(Math.min(listenDelayMs, OWNER_STARTUP_GRACE_MS));
    await listen(server, context.pipeName);
    state.publication_phase = "listening";
    state.started_at_utc = new Date().toISOString();
    emit("supervisor_started", context.root);
    pollTimer = setInterval(() => {
      void queueQuery(refresh, "internal:status-refresh")
        .catch((error) => emitSafely("status_error", error.message));
    }, POLL_INTERVAL_MS);
    await refresh();
    await ensureCoordinatorWithAttribution()
      .catch(() => emitSafely("coordinator_start_failed", state.coordinator_failure_category));
    await refresh();
    if (startupOperationToRecover) {
      const recoveredOperationReadiness = state.operational_readiness;
      if (recoveredOperationReadiness) {
        operationReadiness.set(startupOperationToRecover, recoveredOperationReadiness);
      }
      void recoverPersistedOperation(
        startupOperationToRecover,
        context,
        finishOperation,
        recoveredOperationReadiness)
        .catch((error) => emitSafely("operation_recovery_error", error.message));
    }
    await new Promise((resolve) => server.once("close", resolve));
  } finally {
    if (!shuttingDown) {
      removeOwnedRuntimeEvidence(context, context.statePath, context.ownerEpoch);
      removeOwnedRuntimeEvidence(context, context.lockPath, context.ownerEpoch);
    }
  }
}

function createInitialState(context, ownerEvidence) {
  const state = {
    schema_version: STATE_SCHEMA_VERSION,
    evidence_schema_version: EVIDENCE_SCHEMA_VERSION,
    protocol_version: PROTOCOL_VERSION,
    role: "project-local-supervisor",
    managed_by: "com.rice.ai-codedb",
    root: context.root,
    project_identity: context.projectIdentity,
    runtime: context.runtime,
    control_contract_id: context.controlContract.id,
    control_contract_version: context.controlContract.version,
    control_contract_schema_version: context.controlContract.schemaVersion,
    control_contract_sha256: context.controlContract.sha256,
    control_namespace: context.controlNamespace,
    owner_identity_version: context.ownerIdentityVersion,
    activation_epoch: context.activationEpoch,
    pipe_name: context.pipeName,
    generation_id: context.selectedGenerationId,
    target_generation_id: context.targetGenerationId,
    selected_generation_id: context.selectedGenerationId,
    selected_instance_id: context.selectedInstance.instanceId,
    runtime_contract_sha256: context.runtimeContractSha256,
    supervisor_protocol_version: SUPERVISOR_PROTOCOL_VERSION,
    generation_disposition: context.generationDisposition,
    lifecycle_id: context.lifecycleId,
    supervisor_id: context.supervisorId,
    owner_epoch: context.ownerEpoch,
    owner_evidence: publicProcessEvidence(ownerEvidence),
    supervisor_pid: ownerEvidence.pid,
    publication_phase: "state_published",
    owner_started_at_utc: new Date().toISOString(),
    desired_state: "enabled",
    editor_demand: "online",
    readiness_state: "starting",
    reason_code: "SUPERVISOR_STARTING",
    detail: "The project Supervisor is starting.",
    coordinator_failure_category: "NOT_EVALUATED",
    last_event: "",
    last_event_detail: ""
  };
  publishOperationalReadiness(state, null);
  return state;
}

function publicStatus(
  state,
  coordinatorStatus,
  operationalReadiness = state.operational_readiness) {
  return {
    // Keep the Bridge-facing status shape compatible with the reviewed
    // coordinator status contract while the durable Supervisor state has its
    // own schema and lives under the Package-derived control namespace.
    schema_version: 2,
    supervisor_schema_version: STATE_SCHEMA_VERSION,
    protocol_version: PROTOCOL_VERSION,
    role: state.role,
    root: state.root,
    project_identity: state.project_identity,
    runtime: state.runtime,
    control_contract_id: state.control_contract_id,
    control_contract_version: state.control_contract_version,
    control_contract_schema_version: state.control_contract_schema_version,
    control_contract_sha256: state.control_contract_sha256,
    control_namespace: state.control_namespace,
    owner_identity_version: state.owner_identity_version,
    activation_epoch: state.activation_epoch,
    pipe_name: state.pipe_name,
    generation_id: state.generation_id,
    target_generation_id: state.target_generation_id,
    selected_generation_id: state.selected_generation_id,
    selected_instance_id: state.selected_instance_id,
    runtime_contract_sha256: state.runtime_contract_sha256,
    supervisor_protocol_version: state.supervisor_protocol_version,
    generation_disposition: state.generation_disposition,
    supervisor_pid: state.supervisor_pid,
    supervisor_id: state.supervisor_id,
    owner_epoch: state.owner_epoch,
    publication_phase: state.publication_phase,
    process_start_identity: state.owner_evidence?.process_start_identity ?? null,
    executable_path: state.owner_evidence?.executable_path ?? null,
    argv_sha256: state.owner_evidence?.argv_sha256 ?? null,
    command_line_sha256: state.owner_evidence?.command_line_sha256 ?? null,
    lifecycle_id: state.lifecycle_id,
    desired_state: state.desired_state,
    editor_demand: state.editor_demand,
    readiness_state: state.readiness_state,
    reason_code: state.reason_code,
    detail: state.detail,
    coordinator_failure_category: sanitizeCoordinatorFailureCategory(
      operationalReadiness?.coordinator_failure_category
        ?? state.coordinator_failure_category),
    operational_readiness: operationalReadiness ?? null,
    provider_state: coordinatorStatus?.provider_state ?? "starting",
    provider_start_phase: coordinatorStatus?.provider_start_phase ?? null,
    provider_ready_at_utc: coordinatorStatus?.provider_ready_at_utc ?? null,
    adapter_enabled: coordinatorStatus?.adapter_enabled === true,
    adapter_state: coordinatorStatus?.adapter_state ?? "disabled",
    adapter_worker_state: coordinatorStatus?.adapter_worker_state ?? "disabled",
    adapter_worker: coordinatorStatus?.adapter_worker ?? null,
    coordinator_pid: coordinatorStatus?.coordinator_pid ?? null,
    coordinator_schema_version: coordinatorStatus?.schema_version ?? 2,
    coordinator_runtime: coordinatorStatus?.runtime ?? null,
    operation: state.operation ?? null,
    event_sequence: state.event_sequence ?? 0,
    last_event: state.last_event,
    last_event_detail: state.last_event_detail,
    updated_at_utc: state.updated_at_utc
  };
}

function updateReadiness(state, coordinatorStatus, operation) {
  const operational = publishOperationalReadiness(state, coordinatorStatus);
  if (operation?.state === "running") {
    state.readiness_state = "maintenance";
    state.reason_code = "SUPERVISOR_MAINTENANCE";
    state.detail = `Supervisor operation ${operation.name} is running.`;
    return;
  }
  state.readiness_state = operational.state;
  state.reason_code = operational.reason_code;
  state.detail = operational.detail;
}

function publishOperationalReadiness(state, coordinatorStatus, override = null) {
  const decision = override ?? resolveOperationalReadiness(
    coordinatorStatus,
    sanitizeCoordinatorFailureCategory(state.coordinator_failure_category));
  const previousRevision = Number.isSafeInteger(state.operational_readiness?.revision)
    ? state.operational_readiness.revision
    : 0;
  const observation = {
    schema_version: OPERATIONAL_READINESS_SCHEMA_VERSION,
    observation_id: crypto.randomUUID().replaceAll("-", ""),
    revision: previousRevision + 1,
    observed_at_utc: new Date().toISOString(),
    state: decision.state,
    reason_code: decision.reasonCode,
    detail: decision.detail,
    coordinator_failure_category: sanitizeCoordinatorFailureCategory(
      state.coordinator_failure_category),
    project_root: state.root,
    project_identity: state.project_identity,
    runtime: state.runtime,
    selected_instance_id: state.selected_instance_id,
    selected_generation_id: state.selected_generation_id,
    target_generation_id: state.target_generation_id,
    runtime_contract_sha256: state.runtime_contract_sha256,
    generation_disposition: state.generation_disposition,
    owner_identity_version: state.owner_identity_version,
    activation_epoch: state.activation_epoch,
    lifecycle_id: state.lifecycle_id,
    supervisor_id: state.supervisor_id,
    owner_epoch: state.owner_epoch,
    supervisor_pid: state.supervisor_pid
  };
  state.operational_readiness = observation;
  return observation;
}

function resolveOperationalReadiness(coordinatorStatus, failureCategory) {
  if (!coordinatorStatus) {
    if (!["NOT_EVALUATED", "NONE"].includes(failureCategory)) {
      return {
        state: "degraded",
        reasonCode: failureCategory === "STATUS_UNAVAILABLE"
          ? "COORDINATOR_STATUS_UNAVAILABLE"
          : "COORDINATOR_START_FAILED",
        detail: failureCategory === "STATUS_UNAVAILABLE"
          ? "The selected instance Coordinator status is unavailable."
          : "The selected instance Coordinator did not start successfully."
      };
    }
    return {
      state: "starting",
      reasonCode: "COORDINATOR_STARTING",
      detail: "The selected instance Coordinator is starting."
    };
  }

  if (TERMINAL_COORDINATOR_STARTUP_FAILURE_CATEGORIES.has(failureCategory)) {
    return {
      state: "degraded",
      reasonCode: "COORDINATOR_START_FAILED",
      detail: "The selected instance Coordinator did not start successfully."
    };
  }

  const provider = coordinatorStatus.provider_state;
  const adapter = coordinatorStatus.adapter_state;
  const worker = coordinatorStatus.adapter_worker_state;
  if (["failed", "exited"].includes(provider)
      || adapter === "failed"
      || worker === "failed") {
    return {
      state: "degraded",
      reasonCode: "COORDINATOR_COMPONENT_FAILED",
      detail: "The selected instance Coordinator reported a failed owned component."
    };
  }
  if (provider !== "ready"
      || ["starting", "pending", "building", "restarting"].includes(adapter)
      || ["starting", "restarting"].includes(worker)) {
    return {
      state: "starting",
      reasonCode: "COORDINATOR_STARTING",
      detail: "The selected instance Coordinator is starting its owned components."
    };
  }
  return {
    state: "core_ready",
    reasonCode: "COORDINATOR_OPERATIONAL",
    detail: "The selected instance Coordinator is operational."
  };
}

async function ensureCoordinator(context, operation = null) {
  if(readProjectUninstallRequest(context)) throw new Error("An accepted uninstall fences coordinator reconnection.");
  const existing = await requestCoordinatorStatus(context);
  if (existing?.provider_state === "ready") return { exit_code: 0, action: "attached", status: existing };
  const args = [
    context.coordinatorScript,
    "start",
    "--generation-id", context.generationId,
    "--root", context.root,
    "--provider", context.provider,
    "--config", context.providerConfig,
    "--runtime", context.coordinatorRuntime,
    "--lifecycle-id", context.lifecycleId,
    "--exclusive-lifecycle", "false",
    "--startup-timeout-ms", String(context.startupTimeoutMs)
  ];
  prepareOperationChildEvidence(context, operation, "coordinator_start_admitted");
  const result = await runChild(
    process.execPath,
    args,
    context.root,
    context.startupTimeoutMs + 5000,
    (child) => queueChildEvidenceCapture(context, operation, process.execPath, args, child));
  if (result.code !== 0) {
    const category = result.timedOut
      ? "STARTUP_TIMEOUT"
      : result.launchFailed
        ? "LAUNCH_FAILED"
        : result.evidenceFailed
          ? "UNKNOWN_FAILURE"
          : coordinatorReadinessTimeout(result)
            ? "STARTUP_TIMEOUT"
            : "NONZERO_EXIT";
    throw createCoordinatorFailure(
      result.stderr || result.stdout || `Coordinator start failed with exit code ${result.code}.`,
      category);
  }
  return { exit_code: 0, action: "started", output: result.stdout };
}

function coordinatorReadinessTimeout(result) {
  const output = `${result?.stdout ?? ""}\n${result?.stderr ?? ""}`;
  return /Timed out after \d+ ms waiting for coordinator readiness\./i.test(output);
}

function createCoordinatorFailure(message, category) {
  const error = new Error(message);
  error.coordinatorFailureCategory = sanitizeCoordinatorFailureCategory(category);
  return error;
}

function coordinatorFailureCategory(error) {
  return sanitizeCoordinatorFailureCategory(error?.coordinatorFailureCategory);
}

function sanitizeCoordinatorFailureCategory(value) {
  const normalized = String(value ?? "");
  return COORDINATOR_FAILURE_CATEGORIES.has(normalized)
    ? normalized
    : "UNKNOWN_FAILURE";
}

async function runWatchManager(context, action, request, operation = null) {
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", context.watchManager, "-Action", action];
  if (["Ensure", "Enable", "Start", "Restart"].includes(action)) {
    args.push("-LifecycleId", context.lifecycleId);
  }
  if (request.expected_lifecycle_id) args.push("-ExpectedLifecycleId", String(request.expected_lifecycle_id));
  if (request.require_new_owner === true) args.push("-RequireNewOwner");
  if (request.exclusive_owner === true) args.push("-ExclusiveOwner");
  const command = process.platform === "win32" ? "powershell.exe" : "pwsh";
  return runChild(
    command,
    args,
    context.root,
    120000,
    (child) => queueChildEvidenceCapture(context, operation, command, args, child));
}

async function runProjectMaintenance(context, action, operation = null) {
  const specification = PROJECT_MAINTENANCE_ACTIONS.get(action);
  if (!specification) throw new Error("Unsupported project maintenance action.");
  const script = path.resolve(
    context.selectedInstance.generationRoot,
    specification.script.replace(/\//g, path.sep));
  assertReviewedPath(
    context.selectedInstance.generationRoot,
    script,
    `selected project maintenance script ${action}`,
    "file");
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    script,
    ...specification.args
  ];
  const command = process.platform === "win32" ? "powershell.exe" : "pwsh";
  prepareOperationChildEvidence(context, operation, "project_maintenance_admitted");
  return runChild(
    command,
    args,
    context.root,
    specification.timeoutMs,
    (child) => queueChildEvidenceCapture(context, operation, command, args, child));
}

async function runMaterializer(
  context,
  action,
  request,
  operation = null,
  operationalReadiness = null) {
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", context.materializerScript, "-Action", action, "-ProjectRoot", context.root, "-PayloadRoot", context.payloadRoot];
  if (operation) {
    args.push("-OriginatingOperationId", operation.operation_id);
    if (operation.manager_action_id) args.push("-OriginatingActionId", operation.manager_action_id);
  }
  if (request.confirmed_project_mutation === true) args.push("-ConfirmedProjectMutation");
  if (request.editor_session_id) args.push("-EditorSessionId", String(request.editor_session_id));
  if (Number.isInteger(request.editor_process_id) && request.editor_process_id > 0) args.push("-EditorProcessId", String(request.editor_process_id));
  if (request.editor_process_start_ticks) args.push("-EditorProcessStartTicks", String(request.editor_process_start_ticks));
  const command = process.platform === "win32" ? "powershell.exe" : "pwsh";
  prepareOperationChildEvidence(context, operation, "materializer_admitted");
  if(!["DryRun","Probe","Verify"].includes(action)) {
    if(!operation) throw new Error("A mutating materializer requires its original durable operation.");
    return runDurableMaterializer(context,args.slice(6),request,operation,operationalReadiness);
  }
  return runChild(
    command,
    args,
    context.root,
    15 * 60 * 1000,
    (child) => queueChildEvidenceCapture(context, operation, command, args, child),
    operationalReadiness
      ? { [OPERATIONAL_READINESS_ENV]: JSON.stringify(operationalReadiness) }
      : null);
}

function managerReceiptRoot() {
  if(!process.env.LOCALAPPDATA) throw new Error("Manager receipt environment is unavailable.");
  return path.join(process.env.LOCALAPPDATA,"Rice","CodeDB","manager-actions");
}

function writeNewEvidence(file,value) {
  const fd=fs.openSync(file,"wx");
  try{writeFdJson(fd,value);}finally{fs.closeSync(fd);}
}

async function runDurableMaterializer(context,scriptArguments,request,operation,operationalReadiness) {
  const actionId=operation.manager_action_id || operation.operation_id;
  if(!validId(actionId)) throw new Error("Durable materializer action identity is invalid.");
  const root=managerReceiptRoot(),actionRoot=path.join(root,actionId);
  const projectKey=hash(context.root.replace(/\\/g,"/").replace(/\/+$/,"").toLowerCase());
  const packageKey=hash(context.packageRoot.replace(/\\/g,"/").replace(/\/+$/,"").toLowerCase());
  fs.mkdirSync(root,{recursive:true});assertNoRedirectedAncestors(root,actionRoot,"Durable materializer action");
  if(!fs.existsSync(actionRoot)){
    if(operation.manager_action_id) throw new Error("The original Manager action manifest is missing.");
    fs.mkdirSync(actionRoot);
    writeNewEvidence(path.join(actionRoot,"action.json"),{schema_version:1,storage_layout:"compact-v1",managed_by:"com.rice.ai-codedb",
      action_id:actionId,project_key:projectKey,package_key:packageKey,project_root:context.root,package_root:context.packageRoot});
  }
  const manifest=readRequiredJson(path.join(actionRoot,"action.json"),16384,"Original durable action manifest").value;
  if(manifest.schema_version!==1 || manifest.action_id!==actionId || manifest.project_key!==projectKey || manifest.package_key!==packageKey
      ||!pathsEqual(manifest.project_root,context.root)||!pathsEqual(manifest.package_root,context.packageRoot)) throw new Error("Durable action manifest conflicts.");
  const writer=path.join(context.packageRoot,"Tools~","invoke-codedb-manager-action.ps1");
  assertReviewedPath(context.packageRoot,writer,"Durable materializer writer","file");
  const scriptHash=hash(fs.readFileSync(context.materializerScript)),argumentHash=hash(scriptArguments.join("\n")),timeoutMs=15*60*1000;
  const commandIdentity=hash(`${scriptHash}\n${argumentHash}\n${timeoutMs}`);
  const stageId=hash(`${actionId}\nsupervisor:${operation.operation_id}\n${commandIdentity}`);
  const admittedPath=path.join(actionRoot,`${stageId.slice(0,16)}.admitted.json`);
  const effect=request.confirmed_project_mutation===true?"ConfirmedProjectMutation":"LifecycleMutation";
  writeNewEvidence(admittedPath,{schema_version:1,cooperative_protocol:1,managed_by:"com.rice.ai-codedb",state:"admitted",storage_layout:"compact-v1",
    action_id:actionId,stage_id:stageId,terminal_for_action:true,project_key:projectKey,package_key:packageKey,
    project_identity:`sha256:${projectKey}`,package_identity:`sha256:${packageKey}`,effect_class:effect,
    authorization_source:request.confirmed_project_mutation===true?"UserConfirmationAndBackendAdmission":"ExistingSupervisorOperationAuthority",
    command_identity_sha256:commandIdentity,writer_sha256:hash(fs.readFileSync(writer)),project_root:context.root,package_root:context.packageRoot,
    command:{script_path:context.materializerScript,script_sha256:scriptHash,arguments_sha256:argumentHash,timeout_ms:timeoutMs,arguments:scriptArguments}});
  const args=["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File",writer,"-ReceiptPath",admittedPath];
  const result=await runChild(process.platform==="win32"?"powershell.exe":"pwsh",args,context.root,timeoutMs+35000,
    (child)=>queueChildEvidenceCapture(context,operation,"powershell.exe",args,child),
    operationalReadiness?{[OPERATIONAL_READINESS_ENV]:JSON.stringify(operationalReadiness)}:null,true);
  if(result.executionUnknown) return result;
  return readDurableMaterializerResult(context,operation);
}

function readDurableMaterializerResult(context,operation) {
  const unknown=(detail)=>({code:1,stdout:"",stderr:detail,timedOut:false,executionUnknown:true});
  try{
    const args=operation.child?.normalized_argv;
    const index=Array.isArray(args)?args.indexOf("-ReceiptPath"):-1;
    if(index<0 || !args[index+1]) return unknown("Original durable admission locator is missing; replay is blocked.");
    const admittedPath=path.resolve(args[index+1]);const root=managerReceiptRoot();
    assertInside(admittedPath,root,"Original durable admission");assertReviewedPath(root,admittedPath,"Original durable admission","file");
    const admitted=readRequiredJson(admittedPath,262144,"Original durable admission").value;
    const actionId=operation.manager_action_id||operation.operation_id;
    if(admitted.action_id!==actionId || admitted.cooperative_protocol!==1 || !pathsEqual(admitted.project_root,context.root)
      ||!pathsEqual(admitted.package_root,context.packageRoot)||admitted.stage_id?.slice(0,16)!==path.basename(admittedPath).slice(0,16))return unknown("Durable admission identity conflicts.");
    const command=admitted.command;
    const writer=path.join(context.packageRoot,"Tools~","invoke-codedb-manager-action.ps1");
    assertReviewedPath(context.packageRoot,writer,"Original durable writer","file");
    if(admitted.schema_version!==1||admitted.managed_by!=="com.rice.ai-codedb"||admitted.state!=="admitted"
      ||!command||!Array.isArray(command.arguments)||command.arguments.some((arg)=>typeof arg!=="string")
      ||!Number.isInteger(command.timeout_ms)||command.timeout_ms<1||command.timeout_ms>1800000
      ||!pathsEqual(command.script_path,context.materializerScript)||command.script_sha256!==hash(fs.readFileSync(context.materializerScript))
      ||command.arguments_sha256!==hash(command.arguments.join("\n"))
      ||admitted.writer_sha256!==hash(fs.readFileSync(writer))
      ||admitted.project_key!==hash(context.root.replace(/\\/g,"/").replace(/\/+$/,"").toLowerCase())
      ||admitted.package_key!==hash(context.packageRoot.replace(/\\/g,"/").replace(/\/+$/,"").toLowerCase())
      ||admitted.command_identity_sha256!==hash(`${command.script_sha256}\n${command.arguments_sha256}\n${command.timeout_ms}`))return unknown("Original durable execution closure conflicts.");
    const prefix=admittedPath.slice(0,-"admitted.json".length);
    const claim=readRequiredJson(prefix+"claim.json",262144,"Original durable claim").value;
    const terminal=readRequiredJson(prefix+"terminal.json",262144,"Original durable terminal").value;
    const checkpoint=readRequiredJson(prefix+"checkpoint.json",16384,"Original producer checkpoint").value;
    for(const record of [claim,terminal,checkpoint]){
      if(record.schema_version!==1 || record.action_id!==actionId || record.stage_id!==admitted.stage_id
        ||record.project_key!==admitted.project_key||record.package_key!==admitted.package_key) return unknown("Durable result command identity conflicts.");
    }
    if(claim.managed_by!=="com.rice.ai-codedb"||claim.state!=="claimed"||claim.cooperative_protocol!==1
      ||terminal.managed_by!=="com.rice.ai-codedb"||terminal.state!=="terminal"||terminal.terminal_for_action!==admitted.terminal_for_action
      ||!Number.isInteger(terminal.exit_code)||!Number.isInteger(terminal.elapsed_milliseconds)||terminal.elapsed_milliseconds<0
      ||typeof terminal.stdout!=="string"||typeof terminal.stderr!=="string"
      ||[terminal.timed_out,terminal.output_overflow,terminal.output_drain_incomplete].some((flag)=>typeof flag!=="boolean")
      ||checkpoint.cooperative_protocol!==1||checkpoint.clock_kind!=="WINDOWS_QPC_NS"
      ||![checkpoint.accepted_monotonic_ns,checkpoint.deadline_monotonic_ns,checkpoint.observed_monotonic_ns].every((value)=>typeof value==="string"&&/^[0-9]+$/.test(value))
      ||BigInt(checkpoint.deadline_monotonic_ns)-BigInt(checkpoint.accepted_monotonic_ns)!==30000000000n
      ||BigInt(checkpoint.observed_monotonic_ns)<BigInt(checkpoint.accepted_monotonic_ns)
      ||process.hrtime.bigint()<BigInt(checkpoint.observed_monotonic_ns))return unknown("Original terminal or checkpoint envelope is invalid.");
    const normalizedTicks=(value)=>/^[0-9]+$/.test(String(value))?(BigInt(value)/10n*10n).toString():null;
    if(claim.writer_pid!==operation.child.pid || normalizedTicks(claim.writer_start_utc_ticks)!==operation.child.process_start_identity
      ||terminal.writer_pid!==claim.writer_pid||terminal.command_identity_sha256!==admitted.command_identity_sha256
      ||checkpoint.command_identity_sha256!==admitted.command_identity_sha256||checkpoint.writer_pid!==claim.writer_pid
      ||checkpoint.writer_start_utc_ticks!==claim.writer_start_utc_ticks||checkpoint.child_pid!==terminal.child_pid
      ||checkpoint.no_more_mutations!==true||!["SETTLED_COMMIT","SETTLED_ROLLBACK","CANCELLED_SAFE"].includes(checkpoint.phase)) return unknown("Original producer has not proved a safe terminal checkpoint.");
    const child=getProcessEvidenceSync(checkpoint.child_pid);
    if(!child.available || (child.exists && child.processStartIdentity===normalizedTicks(checkpoint.child_start_utc_ticks))) return unknown("Original producer exit is not proved.");
    return {code:terminal.exit_code,stdout:terminal.stdout,stderr:terminal.stderr,timedOut:terminal.timed_out===true,
      executionUnknown:terminal.output_overflow===true||terminal.output_drain_incomplete===true};
  }catch(error){return unknown(error.message);}
}

function resultResponse(result) {
  const exitCode = commandExitCode(result);
  return {
    ok: exitCode === 0,
    error_code: exitCode === 0 ? null : "SUPERVISOR_COMMAND_FAILED",
    error: exitCode === 0 ? null : (result?.stderr || result?.stdout || result?.error || "Supervisor command failed."),
    result: compactResult(result)
  };
}

function compactResult(result) {
  if (!result) return null;
  return {
    exit_code: commandExitCode(result),
    stdout: truncate(result.stdout),
    stderr: truncate(result.stderr),
    timed_out: result.timedOut === true
  };
}

function publicOperation(value) {
  if (!value) return null;
  const pending = value.state === "queued" || value.state === "running";
  return {
    schema_version: value.schema_version ?? EVIDENCE_SCHEMA_VERSION,
    operation_id: value.operation_id,
    request_id: value.request_id || null,
    manager_action_id: value.manager_action_id || null,
    name: value.name,
    lane: value.lane,
    state: value.state,
    phase: value.phase ?? null,
    owner_epoch: value.owner_epoch ?? null,
    child_pid: value.child?.pid ?? null,
    started_at_utc: value.started_at_utc,
    completed_at_utc: value.completed_at_utc ?? null,
    result: pending ? null : value.result ?? null,
    error: value.error ?? null,
    handoff_queued: value.handoff_queued === true,
    handoff_reason: value.handoff_reason ?? null
  };
}

function queryRequestKey(name, request) {
  const normalized = {};
  for (const key of Object.keys(request).sort()) {
    if (key === "auth_token" || key === "request_id") continue;
    normalized[key] = request[key];
  }
  return `query:${name}:${hash(JSON.stringify(normalized))}`;
}

function maintenanceOperationKey(name, request) {
  return JSON.stringify([
    name,
    String(request.action || ""),
    request.confirmed_project_mutation === true,
    String(request.expected_lifecycle_id || ""),
    request.require_new_owner === true,
    request.exclusive_owner === true,
    String(request.editor_session_id || ""),
    Number.isInteger(request.editor_process_id) ? request.editor_process_id : 0,
    String(request.editor_process_start_ticks || "")
  ]);
}

function commandExitCode(result) {
  if (Number.isInteger(result?.code)) return result.code;
  if (Number.isInteger(result?.exit_code)) return result.exit_code;
  return 1;
}

function readPersistedOperation(context) {
  if (!fs.existsSync(context.operationPath)) return null;
  assertReviewedPath(context.runtime, context.operationPath, "Supervisor operation", "file");
  const operation = readRequiredJson(
    context.operationPath,
    MAX_STATE_BYTES,
    "Supervisor operation").value;
  validatePersistedOperation(context, operation);
  return operation;
}

function persistOperation(context, operation) {
  writeJson(context.operationPath, operation);
  ensureOperationEvidenceDirectory(
    context,
    context.operationHistoryPath,
    "Supervisor operation history");
  writeJson(operationHistoryFile(context, operation.operation_id), operation);
  if (operation.manager_action_id)
    persistManagerActionOperation(context, operation);
}

function operationHistoryFile(context, operationId) {
  if (!validId(operationId)) throw new Error("Supervisor operation id is invalid.");
  return path.join(context.operationHistoryPath, `${operationId}.json`);
}

function managerActionOperationFile(context, actionId) {
  if (!validId(actionId)) throw new Error("Manager action id is invalid.");
  return path.join(context.actionOperationPath, `${actionId}.json`);
}

function ensureOperationEvidenceDirectory(context, directoryPath, label) {
  assertInside(directoryPath, context.runtime, label);
  assertNoRedirectedAncestors(context.runtime, directoryPath, label);
  fs.mkdirSync(directoryPath, { recursive: true });
  assertReviewedPath(context.runtime, directoryPath, label, "directory");
}

function readPersistedOperationById(context, operationId) {
  if (!validId(operationId)) return null;
  const operationPath = operationHistoryFile(context, operationId);
  if (!fs.existsSync(operationPath)) return null;
  assertReviewedPath(context.runtime, operationPath, "Supervisor operation history entry", "file");
  const operation = readRequiredJson(
    operationPath,
    MAX_STATE_BYTES,
    "Supervisor operation history entry").value;
  validatePersistedOperation(context, operation);
  if (operation.operation_id !== operationId)
    throw new Error("Supervisor operation history identity is invalid.");
  return operation;
}

function persistManagerActionOperation(context, operation) {
  const actionId = operation.manager_action_id;
  if (!validId(actionId))
    throw new Error("Supervisor operation Manager action identity is invalid.");
  ensureOperationEvidenceDirectory(
    context,
    context.actionOperationPath,
    "Supervisor Manager action evidence");
  const recordPath = managerActionOperationFile(context, actionId);
  let operationIds = [];
  if (fs.existsSync(recordPath)) {
    assertReviewedPath(context.runtime, recordPath, "Supervisor Manager action record", "file");
    const existing = readRequiredJson(
      recordPath,
      MAX_STATE_BYTES,
      "Supervisor Manager action record").value;
    validateManagerActionOperationRecord(context, existing, actionId);
    operationIds = [...existing.operation_ids];
  }
  if (!operationIds.includes(operation.operation_id))
    operationIds.push(operation.operation_id);
  if (operationIds.length > OPERATION_RETENTION_LIMIT)
    throw new Error("Supervisor Manager action operation history exceeded its bound.");
  writeJson(recordPath, {
    schema_version: EVIDENCE_SCHEMA_VERSION,
    managed_by: "com.rice.ai-codedb",
    manager_action_id: actionId,
    project_identity: context.projectIdentity,
    root: context.root,
    runtime: context.runtime,
    operation_ids: operationIds,
    latest_operation_id: operation.operation_id,
    updated_at_utc: new Date().toISOString()
  });
}

function validateManagerActionOperationRecord(context, record, expectedActionId) {
  requireObject(record, "Supervisor Manager action record");
  if (record.schema_version !== EVIDENCE_SCHEMA_VERSION
      || record.managed_by !== "com.rice.ai-codedb"
      || record.manager_action_id !== expectedActionId
      || record.project_identity !== context.projectIdentity
      || !pathsEqual(record.root, context.root)
      || !pathsEqual(record.runtime, context.runtime)
      || !Array.isArray(record.operation_ids)
      || record.operation_ids.length < 1
      || record.operation_ids.length > OPERATION_RETENTION_LIMIT
      || record.operation_ids.some((value) => !validId(value))
      || !validId(record.latest_operation_id)
      || record.operation_ids[record.operation_ids.length - 1] !== record.latest_operation_id) {
    throw new Error("Supervisor Manager action record is invalid.");
  }
}

function readPersistedManagerActionOperation(context, actionId) {
  if (!validId(actionId)) return null;
  const recordPath = managerActionOperationFile(context, actionId);
  if (!fs.existsSync(recordPath)) return null;
  assertReviewedPath(context.runtime, recordPath, "Supervisor Manager action record", "file");
  const record = readRequiredJson(
    recordPath,
    MAX_STATE_BYTES,
    "Supervisor Manager action record").value;
  validateManagerActionOperationRecord(context, record, actionId);
  const operation = readPersistedOperationById(context, record.latest_operation_id);
  if (!operation || operation.manager_action_id !== actionId)
    throw new Error("Supervisor Manager action operation binding is invalid.");
  return operation;
}

function validatePersistedOperation(context, operation) {
  requireObject(operation, "Supervisor operation");
  if (operation.schema_version !== EVIDENCE_SCHEMA_VERSION
      || operation.managed_by !== "com.rice.ai-codedb"
      || !validId(operation.operation_id)
      || !validId(operation.owner_epoch)
      || (operation.manager_action_id !== undefined
          && operation.manager_action_id !== ""
          && !validId(operation.manager_action_id))
      || operation.project_identity !== context.projectIdentity
      || !pathsEqual(operation.root, context.root)
      || !pathsEqual(operation.runtime, context.runtime)
      || !["queued", "running", "completed", "failed"].includes(operation.state)
      || typeof operation.name !== "string"
      || operation.name.length === 0
      || typeof operation.key !== "string") {
    throw new Error("Supervisor operation identity is invalid.");
  }
  if (operation.state === "running"
      && (operation.selected_instance_id !== context.selectedInstance.instanceId
          || operation.selected_generation_id !== context.selectedGenerationId
          || operation.runtime_contract_sha256 !== context.runtimeContractSha256))
    throw new Error("Running Supervisor operation targets a different selected instance.");
  if (operation.state === "running" && operation.child !== null && operation.child !== undefined)
    validatePersistedChild(operation.child);
}

function validatePersistedChild(child) {
  requireObject(child, "Supervisor operation child evidence");
  validateProcessEvidenceShape(child, "Supervisor operation child evidence");
  if (typeof child.command !== "string" || child.command.length === 0
      || !Array.isArray(child.normalized_argv)
      || child.normalized_argv.length === 0)
    throw new Error("Supervisor operation child command identity is invalid.");
}

async function recoverPersistedOperation(operation, context, finish, operationalReadiness) {
  if (!operation || operation.state !== "running") return;
  if (!operation.child) {
    await finish(operation, null, new Error("Supervisor operation was interrupted before its child identity was durably recorded."));
    return;
  }
  const expected = {
    pid: operation.child.pid,
    startIdentity: operation.child.process_start_identity,
    executablePath: operation.child.executable_path,
    argvSha256: operation.child.argv_sha256,
    commandLineSha256: operation.child.command_line_sha256
  };
  const initial = getProcessEvidenceSync(expected.pid);
  if (!initial.available) {
    await finish(operation, null, new Error("Supervisor operation child identity is unavailable; retry was blocked."));
    return;
  }
  if (!initial.exists) {
    await finishRecoveredOperationAfterChildExit(operation, context, finish, operationalReadiness);
    return;
  }
  if (!processEvidenceMatches(expected, initial)) {
    await finish(operation, null, new Error("Supervisor operation PID was reused by a different executable or argv; retry was blocked."));
    return;
  }
  const observationDeadline=process.hrtime.bigint()+30000000000n;
  operation.phase = "reattached";
  persistOperation(context, operation);
  while (true) {
    if (!remainingPhaseMilliseconds(observationDeadline)) {
      const error=new Error("The original writer did not exit within the bounded recovery observation.");error.code="DURABLE_OUTCOME_UNKNOWN";
      await finish(operation,null,error);return;
    }
    await delay(100);
    const current = getProcessEvidenceSync(expected.pid,Math.min(PROCESS_QUERY_TIMEOUT_MS,remainingPhaseMilliseconds(observationDeadline)));
    if (!current.available) {
      await finish(operation, null, new Error("Supervisor operation child identity became unavailable during recovery."));
      return;
    }
    if (!current.exists) {
      await finishRecoveredOperationAfterChildExit(operation, context, finish, operationalReadiness);
      return;
    }
    if (!processEvidenceMatches(expected, current)) {
      await finish(operation, null, new Error("Supervisor operation child identity changed during recovery."));
      return;
    }
  }
}

async function finishRecoveredOperationAfterChildExit(operation, context, finish, operationalReadiness) {
  if(operation.name.startsWith("materialize:")){
    await finish(operation,readDurableMaterializerResult(context,operation));
    return;
  }
  // Process disappearance is not success evidence. Recovery must obtain a
  // fresh authoritative postcondition before publishing a terminal result.
  const verification = await verifyRecoveredOperation(context, operation, operationalReadiness);
  if (!verification.ok) {
    await finish(operation, null, new Error(verification.error || "Recovered operation verification failed."));
    return;
  }
  await finish(operation, verification.result || { code: 0, stdout: "", stderr: "", timedOut: false });
}

async function verifyRecoveredOperation(context, operation, operationalReadiness) {
  if (operation.name.startsWith("materialize:")) {
    const action = operation.name.slice("materialize:".length);
    const result = await runChild(
      process.platform === "win32" ? "powershell.exe" : "pwsh",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", context.materializerScript,
        "-Action", "Verify", "-ProjectRoot", context.root, "-PayloadRoot", context.payloadRoot],
      context.root,
      120000,
      null,
      operationalReadiness
        ? { [OPERATIONAL_READINESS_ENV]: JSON.stringify(operationalReadiness) }
        : null);
    return {
      ok: result.code === 0,
      result,
      error: result.code === 0 ? "" : `Recovered ${action} operation could not be verified.`
    };
  }
  if (operation.name.startsWith("maintenance:")) {
    return {
      ok: false,
      error: "Recovered project maintenance completion cannot be inferred after its recorded child exited."
    };
  }
  const status = await requestCoordinatorStatus(context);
  return status
    ? { ok: true, result: { code: 0, stdout: "recovered coordinator state verified", stderr: "", timedOut: false } }
    : { ok: false, error: "Recovered operation coordinator state is unavailable." };
}

function recordChildEvidence(context, operation, commandName, args, child) {
  if (!operation) return;
  const actual = getProcessEvidenceSync(child.pid);
  if (!actual.available || !actual.exists)
    throw new Error(`The admitted child process identity could not be read: ${actual.error || `exists=${actual.exists}`}`);
  const expectedArgv = normalizeProcessArgv(args);
  const expectedHash = hashArgv(expectedArgv);
  const expectedExecutable = resolveCommandExecutable(commandName);
  if (actual.argvSha256 !== expectedHash
      || !expectedExecutable
      || !pathsEqual(actual.executablePath, expectedExecutable))
    throw new Error("The admitted child process executable or argv does not match the requested command.");
  operation.phase = "child_running";
  operation.child = {
    schema_version: EVIDENCE_SCHEMA_VERSION,
    pid: actual.pid,
    process_start_identity: actual.processStartIdentity,
    executable_path: actual.executablePath,
    argv_sha256: actual.argvSha256,
    command_line_sha256: actual.commandLineSha256,
    command: normalizeExecutable(expectedExecutable),
    normalized_argv: expectedArgv
  };
  persistOperation(context, operation);
}

function prepareOperationChildEvidence(context, operation, phase) {
  if (!operation) return;
  if (operation.state !== "running")
    throw new Error("Supervisor operation is not running and cannot admit another child.");
  operation.phase = phase;
  operation.child = null;
  persistOperation(context, operation);
}

function queueChildEvidenceCapture(context, operation, commandName, args, child) {
  if (!operation) return Promise.resolve();
  // Process inspection can invoke PowerShell on Windows. Defer it until after
  // the IPC admission response has been produced so a long-running child can
  // never turn an asynchronous command into a synchronous request.
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const capture = () => {
      if (operation.state !== "running" || operation.child) {
        resolve();
        return;
      }
      try {
        recordChildEvidence(context, operation, commandName, args, child);
        resolve();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        if ((child.exitCode !== null || child.signalCode !== null)
            && /exists=false/i.test(detail)) {
          // The owning Supervisor observed this exact ChildProcess exit. A
          // very short command can finish before Windows publishes queryable
          // process evidence; in that case the close handler remains the
          // authoritative result. A crash before terminal persistence still
          // leaves the operation without child evidence and therefore blocks
          // retry rather than guessing success.
          operation.phase = "child_exited_before_identity_capture";
          persistOperation(context, operation);
          resolve();
          return;
        }
        attempt += 1;
        if (attempt >= 4) {
          operation.phase = "child_identity_unavailable";
          operation.error = detail;
          persistOperation(context, operation);
          reject(error);
          return;
        }
        setTimeout(capture, CHILD_EVIDENCE_CAPTURE_DELAY_MS * attempt);
      }
    };
    setTimeout(capture, CHILD_EVIDENCE_CAPTURE_DELAY_MS);
  });
}

function normalizeExecutable(value) {
  const resolved = path.resolve(String(value));
  return process.platform === "win32" ? resolved.replace(/\\/g, "/").toLowerCase() : resolved;
}

function resolveCommandExecutable(commandName) {
  const value = String(commandName || "");
  if (path.isAbsolute(value)) return realFile(value, "child executable");
  if (process.platform === "win32" && value.toLowerCase() === "powershell.exe") {
    const systemRoot = process.env.SystemRoot
      || process.env.WINDIR
      || path.join(path.parse(process.execPath).root, "Windows");
    const candidate = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    if (isFile(candidate)) return realFile(candidate, "child executable");
  }
  try {
    const output = execFileSync(
      process.platform === "win32" ? "where.exe" : "which",
      [value],
      { encoding: "utf8", timeout: PROCESS_QUERY_TIMEOUT_MS, windowsHide: true });
    const first = String(output).split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    if (first && isFile(first)) return realFile(first, "child executable");
  } catch { /* unavailable executable identity is fail-closed */ }
  return null;
}

async function requestCoordinatorStatus(context) {
  const state = readOptionalJson(
    path.join(context.coordinatorRuntime, "coordinator-state.json"),
    MAX_STATE_BYTES,
    "coordinator state");
  if (!state?.pipe_name || !state.auth_token) return null;
  const response = await requestPipe(state, { command: "status" }, IPC_TIMEOUT_MS);
  return response?.ok ? response.status : null;
}

async function requestCoordinator(context, commandName, timeoutMs, request = {}) {
  const state = readOptionalJson(
    path.join(context.coordinatorRuntime, "coordinator-state.json"),
    MAX_STATE_BYTES,
    "coordinator state");
  if (!state?.pipe_name || !state.auth_token) return { ok: false, error_code: "COORDINATOR_UNAVAILABLE", error: "Coordinator is not running." };
  // The outer Supervisor auth token authenticates the Bridge request only. It
  // must never be forwarded to the coordinator, whose pipe has an independent
  // token and ownership boundary.
  const { auth_token: _ignoredAuthToken, ...forwarded } = request || {};
  return requestPipe(state, { ...forwarded, command: commandName }, timeoutMs);
}

function requestPipe(state, request, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.createConnection(state.pipe_name);
    let settled = false;
    let buffer = "";
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify({ auth_token: state.auth_token, ...request })}\n`));
    socket.on("data", (chunk) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer, "utf8") > MAX_MESSAGE_BYTES) return finish({ ok: false, error_code: "RESPONSE_TOO_LARGE", error: "IPC response exceeds 64 KiB." });
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      try { finish(JSON.parse(buffer.slice(0, newline))); } catch { finish(null); }
    });
    socket.on("end", () => { if (!settled && buffer.trim()) { try { finish(JSON.parse(buffer.trim())); } catch { finish(null); } } });
    socket.on("error", () => finish(null));
  });
}

function publicProcessEvidence(evidence, includeArgv = false) {
  const result = {
    schema_version: EVIDENCE_SCHEMA_VERSION,
    pid: evidence.pid,
    process_start_identity: evidence.processStartIdentity,
    executable_path: evidence.executablePath,
    argv_sha256: evidence.argvSha256,
    command_line_sha256: evidence.commandLineSha256
  };
  if (includeArgv) result.normalized_argv = evidence.normalizedArgv;
  return result;
}

function getCurrentProcessEvidence(context, commandName) {
  const evidence = getProcessEvidenceSync(process.pid);
  if (!evidence.available || !evidence.exists)
    throw new Error(`The ${commandName} process identity could not be read; ownership was not published.`);
  validateSupervisorInvocation(context, evidence.normalizedArgv, commandName, context.ownerEpoch);
  if (!pathsEqual(evidence.executablePath, process.execPath))
    throw new Error(`The ${commandName} executable identity does not match the reviewed Node runtime.`);
  return evidence;
}

function getProcessEvidenceSync(pid, timeoutMs = PROCESS_QUERY_TIMEOUT_MS) {
  if (!Number.isSafeInteger(pid) || pid <= 0)
    return { available: false, exists: null, error: "Process id is invalid." };
  if (process.platform === "win32") return getWindowsProcessEvidenceSync(pid, timeoutMs);
  return getProcProcessEvidenceSync(pid);
}

function getWindowsProcessEvidenceSync(pid, timeoutMs = PROCESS_QUERY_TIMEOUT_MS) {
  const script = [
    "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)",
    `$p = Get-CimInstance Win32_Process -Filter \"ProcessId = ${pid}\" -ErrorAction Stop`,
    "if ($null -eq $p) { [Console]::Write('{\"exists\":false}'); exit 0 }",
    "$ticks = ([DateTime]$p.CreationDate).ToUniversalTime().Ticks",
    "$ticks = ($ticks - ($ticks % 10)).ToString([Globalization.CultureInfo]::InvariantCulture)",
    "$result = [ordered]@{ exists = $true; process_start_identity = $ticks; executable_path = [string]$p.ExecutablePath; command_line = [string]$p.CommandLine }",
    "[Console]::Write(($result | ConvertTo-Json -Compress))"
  ].join("\r\n");
  try {
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const bytes = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { encoding: "buffer", timeout: timeoutMs, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const value = JSON.parse(text);
    if (value?.exists === false) return { available: true, exists: false, pid };
    if (value?.exists !== true
        || typeof value.process_start_identity !== "string"
        || !/^\d{1,32}$/.test(value.process_start_identity)
        || typeof value.executable_path !== "string"
        || value.executable_path.length === 0
        || typeof value.command_line !== "string"
        || value.command_line.length === 0) {
      return { available: false, exists: true, pid, error: "Windows returned incomplete process identity." };
    }
    const argv = parseWindowsCommandLine(value.command_line);
    if (argv.length < 2)
      return { available: false, exists: true, pid, error: "Windows returned an invalid process command line." };
    const normalizedArgv = normalizeProcessArgv(argv.slice(1));
    return {
      available: true,
      exists: true,
      pid,
      processStartIdentity: value.process_start_identity,
      executablePath: path.resolve(value.executable_path),
      normalizedArgv,
      argvSha256: hashArgv(normalizedArgv),
      commandLineSha256: hash(normalizeCommandLine(value.command_line))
    };
  } catch (error) {
    return { available: false, exists: null, pid, error: error instanceof Error ? error.message : String(error) };
  }
}

function getProcProcessEvidenceSync(pid) {
  const base = `/proc/${pid}`;
  if (!fs.existsSync(base)) return { available: true, exists: false, pid };
  try {
    const stat = fs.readFileSync(path.join(base, "stat"), "utf8");
    const closingName = stat.lastIndexOf(") ");
    if (closingName < 0) throw new Error("Process stat identity is invalid.");
    const fields = stat.slice(closingName + 2).trim().split(/\s+/);
    const startIdentity = fields[19];
    const executablePath = fs.realpathSync(path.join(base, "exe"));
    const commandLine = fs.readFileSync(path.join(base, "cmdline"));
    const argv = commandLine.toString("utf8").split("\0").filter((value) => value.length > 0);
    if (!/^\d+$/.test(startIdentity) || argv.length < 2)
      throw new Error("Process identity is incomplete.");
    const normalizedArgv = normalizeProcessArgv(argv.slice(1));
    return {
      available: true,
      exists: true,
      pid,
      processStartIdentity: startIdentity,
      executablePath,
      normalizedArgv,
      argvSha256: hashArgv(normalizedArgv),
      commandLineSha256: hashArgv(normalizeProcessArgv(argv))
    };
  } catch (error) {
    return { available: false, exists: true, pid, error: error instanceof Error ? error.message : String(error) };
  }
}

function parseWindowsCommandLine(commandLine) {
  const args = [];
  let index = 0;
  while (index < commandLine.length) {
    while (index < commandLine.length && /\s/.test(commandLine[index])) index += 1;
    if (index >= commandLine.length) break;
    let value = "";
    let quoted = false;
    while (index < commandLine.length) {
      let backslashes = 0;
      while (commandLine[index] === "\\") {
        backslashes += 1;
        index += 1;
      }
      if (commandLine[index] === '"') {
        value += "\\".repeat(Math.floor(backslashes / 2));
        if (backslashes % 2 === 0) {
          if (quoted && commandLine[index + 1] === '"') {
            value += '"';
            index += 1;
          } else {
            quoted = !quoted;
          }
        } else {
          value += '"';
        }
        index += 1;
        continue;
      }
      value += "\\".repeat(backslashes);
      if (index >= commandLine.length || (!quoted && /\s/.test(commandLine[index]))) break;
      value += commandLine[index++];
    }
    args.push(value);
    while (index < commandLine.length && /\s/.test(commandLine[index])) index += 1;
  }
  return args;
}

function normalizeProcessArgv(argv) {
  return argv.map((argument) => {
    let value = String(argument).normalize("NFC");
    if (process.platform === "win32" && (/^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value)))
      value = path.win32.normalize(value).replace(/\\/g, "/").toLowerCase();
    return value;
  });
}

function normalizeCommandLine(value) {
  return String(value).normalize("NFC").replace(/\r\n?/g, "\n").trim();
}

function hashArgv(argv) {
  return hash(JSON.stringify(argv));
}

function validateSupervisorInvocation(
  context,
  normalizedArgv,
  commandName,
  ownerEpoch = "",
  allowLegacyRouting = false) {
  if (!Array.isArray(normalizedArgv) || normalizedArgv.length < 2)
    throw new Error("Supervisor process argv evidence is incomplete.");
  const expectedScript = normalizeProcessArgv([fileURLToPath(import.meta.url)])[0];
  if (normalizedArgv[1] !== commandName)
    throw new Error("Supervisor process command identity is invalid.");
  const values = Object.create(null);
  for (let index = 2; index < normalizedArgv.length; index += 2) {
    const name = normalizedArgv[index];
    const value = normalizedArgv[index + 1];
    if (!/^--[a-z0-9-]+$/.test(name) || value === undefined || Object.hasOwn(values, name))
      throw new Error("Supervisor process argv contains an invalid or duplicate option.");
    values[name] = value;
  }
  let capturedPackageRoot=context.packageRoot;
  if(normalizedArgv[0]!==expectedScript){
    if(commandName!=="daemon" || !values["--package-root"] || !path.isAbsolute(values["--package-root"]))
      throw new Error("Prior Supervisor execution has no captured Package locator.");
    capturedPackageRoot=realDirectory(values["--package-root"],"captured Supervisor Package");
    const capturedScript=path.join(capturedPackageRoot,"Tools~","codedb-project-supervisor.mjs");
    assertReviewedPath(capturedPackageRoot,capturedScript,"captured Supervisor script","file");
    if(normalizeProcessArgv([capturedScript])[0]!==normalizedArgv[0]
        ||hash(fs.readFileSync(capturedScript))!==hash(fs.readFileSync(fileURLToPath(import.meta.url))))
      throw new Error("Prior Supervisor script bytes or captured locator differ.");
    const capturedContract=readPackageRuntimeContract(path.join(capturedPackageRoot,"Payload~"));
    if(capturedContract.sha256!==context.runtimeContract.sha256) throw new Error("Prior Supervisor runtime contract differs.");
    for(const relative of ["package.json","Tools~/materialize-codedb-host-payload.ps1","Tools~/codedb-instance-engine.ps1","Tools~/invoke-codedb-manager-action.ps1"]){
      const oldFile=path.join(capturedPackageRoot,relative), currentFile=path.join(context.packageRoot,relative);
      assertReviewedPath(capturedPackageRoot,oldFile,"captured Supervisor execution closure","file");
      if(hash(fs.readFileSync(oldFile))!==hash(fs.readFileSync(currentFile))) throw new Error("Captured Supervisor execution closure bytes differ.");
    }
  }
  const expectedPaths = {
    "--root": context.root,
    "--runtime": context.runtime
  };
  if (Object.hasOwn(values, "--package-root")) {
    expectedPaths["--package-root"] = capturedPackageRoot;
  } else if (!allowLegacyRouting
      || commandName !== "daemon"
      || !Object.hasOwn(values, "--payload-root")) {
    throw new Error("Supervisor process argv must declare --package-root or the legacy --payload-root identity.");
  }
  if (context.provider) expectedPaths["--provider"] = context.provider;
  for (const [name, expected] of Object.entries(expectedPaths)) {
    const normalizedExpected = normalizeProcessArgv([expected])[0];
    if (values[name] !== normalizedExpected)
      throw new Error(`Supervisor process argv ${name} does not match the reviewed runtime.`);
  }
  if (!expectedPaths["--provider"] && Object.hasOwn(values, "--provider")) {
    throw new Error("Supervisor process argv contains unexpected option --provider.");
  }
  const optionalDerivedPaths = {
    "--coordinator-script": context.coordinatorScript,
    "--coordinator-runtime": context.coordinatorRuntime,
    "--materializer-script": path.join(capturedPackageRoot,"Tools~","materialize-codedb-host-payload.ps1"),
    "--payload-root": path.join(capturedPackageRoot,"Payload~"),
    "--watch-manager": context.watchManager,
    "--provider-config": context.providerConfig
  };
  for (const [name, expected] of Object.entries(optionalDerivedPaths)) {
    if (!Object.hasOwn(values, name)) continue;
    const normalizedExpected = normalizeProcessArgv([expected])[0];
    if (values[name] !== normalizedExpected)
      throw new Error(`Supervisor process argv ${name} does not match the Package-derived runtime.`);
  }
  const lifecycleProvided = Object.hasOwn(values, "--lifecycle-id");
  const supervisorProvided = Object.hasOwn(values, "--supervisor-id");
  const usesDerivedStartIdentity = commandName === "start"
    && !lifecycleProvided
    && !supervisorProvided;
  if (!usesDerivedStartIdentity
      && (values["--lifecycle-id"] !== context.lifecycleId
          || values["--supervisor-id"] !== context.supervisorId))
    throw new Error("Supervisor process lifecycle identity is invalid.");
  if (commandName === "daemon" && values["--owner-epoch"] !== ownerEpoch)
    throw new Error("Supervisor process owner epoch is invalid.");
  if (commandName === "start" && Object.hasOwn(values, "--owner-epoch"))
    throw new Error("Supervisor start process unexpectedly declares an owner epoch.");
  const accepted = new Set([
    "--root", "--runtime", "--package-root", "--coordinator-script", "--coordinator-runtime",
    "--materializer-script", "--payload-root", "--watch-manager", "--lifecycle-id",
    "--supervisor-id", "--startup-timeout-ms", "--provider", "--provider-config"
  ]);
  if (commandName === "daemon") accepted.add("--owner-epoch");
  for (const name of Object.keys(values)) {
    if (!accepted.has(name)) throw new Error(`Supervisor process argv contains unsupported option ${name}.`);
  }
  if (Object.hasOwn(values, "--startup-timeout-ms")
      && positiveInt(values["--startup-timeout-ms"], -1) !== context.startupTimeoutMs)
    throw new Error("Supervisor process startup timeout identity is invalid.");
}

function validateProcessEvidenceShape(value, label) {
  requireObject(value, label);
  const pid = requiredInteger(value, "pid", label);
  const startIdentity = requiredString(value, "process_start_identity", label);
  const executablePath = requiredString(value, "executable_path", label);
  const argvSha256 = requiredHash(value, "argv_sha256", label);
  const commandLineSha256 = requiredHash(value, "command_line_sha256", label);
  if (requiredInteger(value, "schema_version", label) !== EVIDENCE_SCHEMA_VERSION
      || pid <= 0
      || !/^\d{1,32}$/.test(startIdentity)
      || !path.isAbsolute(executablePath)) {
    throw new Error(`${label} identity is invalid.`);
  }
  return { pid, startIdentity, executablePath, argvSha256, commandLineSha256 };
}

function processEvidenceMatches(expected, actual) {
  return actual?.available === true
    && actual.exists === true
    && expected.pid === actual.pid
    && expected.startIdentity === actual.processStartIdentity
    && pathsEqual(expected.executablePath, actual.executablePath)
    && expected.argvSha256 === actual.argvSha256
    && expected.commandLineSha256 === actual.commandLineSha256;
}

function stableSupervisorIdentityMatches(state, status) {
  return Boolean(state && status
    && status.owner_epoch === state.owner_epoch
    && status.supervisor_pid === state.supervisor_pid
    && status.project_identity === state.project_identity
    && status.runtime === state.runtime
    && status.control_contract_id === state.control_contract_id
    && status.control_contract_version === state.control_contract_version
    && status.control_contract_schema_version === state.control_contract_schema_version
    && status.control_contract_sha256 === state.control_contract_sha256
    && status.control_namespace === state.control_namespace
    && status.owner_identity_version === state.owner_identity_version
    && status.activation_epoch === state.activation_epoch
    && status.selected_instance_id === state.selected_instance_id
    && status.selected_generation_id === state.selected_generation_id
    && status.target_generation_id === state.target_generation_id
    && status.generation_id === state.generation_id
    && status.generation_disposition === state.generation_disposition
    && status.runtime_contract_sha256 === state.runtime_contract_sha256
    && status.supervisor_protocol_version === state.supervisor_protocol_version
    && status.supervisor_id === state.supervisor_id
    && status.lifecycle_id === state.lifecycle_id
    && status.pipe_name === state.pipe_name);
}

function authenticatedStatusMatches(state, status) {
  if (!stableSupervisorIdentityMatches(state, status)) return false;
  if (state.supervisor_protocol_version !== SUPERVISOR_PROTOCOL_VERSION)
    return true;
  try {
    validateOperationalReadinessObservation(
      state.operational_readiness,
      state,
      "Supervisor state operational readiness");
    validateOperationalReadinessObservation(
      status.operational_readiness,
      state,
      "Supervisor status operational readiness");
    const previous = state.operational_readiness;
    const current = status.operational_readiness;
    const previousAt = Date.parse(previous.observed_at_utc);
    const currentAt = Date.parse(current.observed_at_utc);
    const age = Date.now() - currentAt;
    if (age < 0 || age > OPERATIONAL_READINESS_MAX_AGE_MS
        || currentAt < previousAt || current.revision < previous.revision)
      return false;
    if (current.revision === previous.revision)
      return [...OPERATIONAL_READINESS_FIELDS].every((field) => current[field] === previous[field]);
    // Process inspection and IPC can span a normal refresh. Only the same
    // authenticated owner may advance its fully bound, time-ordered snapshot.
    return current.observation_id !== previous.observation_id;
  } catch {
    return false;
  }
}

function validateOperationalReadinessObservation(value, identity, label) {
  requireObject(value, label);
  const fields = Object.keys(value);
  if (fields.length !== OPERATIONAL_READINESS_FIELDS.size
      || fields.some((field) => !OPERATIONAL_READINESS_FIELDS.has(field)))
    throw new Error(`${label} field set is invalid.`);
  const reasons = OPERATIONAL_READINESS_REASONS.get(value.state);
  const observedAt = Date.parse(value.observed_at_utc);
  if (value.schema_version !== OPERATIONAL_READINESS_SCHEMA_VERSION
      || !validId(value.observation_id)
      || !Number.isSafeInteger(value.revision)
      || value.revision <= 0
      || !Number.isFinite(observedAt)
      || !reasons?.has(value.reason_code)
      || typeof value.detail !== "string"
      || value.detail.length === 0
      || value.detail.length > 256
      || /[\r\n]/.test(value.detail)
      || !COORDINATOR_FAILURE_CATEGORIES.has(value.coordinator_failure_category)
      || !pathsEqual(value.project_root, identity.root)
      || value.project_identity !== identity.project_identity
      || !pathsEqual(value.runtime, identity.runtime)
      || value.selected_instance_id !== identity.selected_instance_id
      || value.selected_generation_id !== identity.selected_generation_id
      || value.target_generation_id !== identity.target_generation_id
      || value.runtime_contract_sha256 !== identity.runtime_contract_sha256
      || value.generation_disposition !== identity.generation_disposition
      || value.owner_identity_version !== identity.owner_identity_version
      || value.activation_epoch !== identity.activation_epoch
      || value.lifecycle_id !== identity.lifecycle_id
      || value.supervisor_id !== identity.supervisor_id
      || value.owner_epoch !== identity.owner_epoch
      || value.supervisor_pid !== identity.supervisor_pid) {
    throw new Error(`${label} identity or values are invalid.`);
  }
  return value;
}

function validateSupervisorState(context, state) {
  if (!state || typeof state !== "object")
    throw new Error("Supervisor state is missing or invalid.");
  if (state.schema_version !== STATE_SCHEMA_VERSION
      || state.evidence_schema_version !== EVIDENCE_SCHEMA_VERSION
      || state.protocol_version !== PROTOCOL_VERSION
      || state.managed_by !== "com.rice.ai-codedb"
      || state.role !== "project-local-supervisor"
      || !pathsEqual(state.root, context.root)
      || state.project_identity !== context.projectIdentity
      || !pathsEqual(state.runtime, context.runtime)
      || state.control_contract_id !== context.controlContract.id
      || state.control_contract_version !== context.controlContract.version
      || state.control_contract_schema_version !== context.controlContract.schemaVersion
      || state.control_contract_sha256 !== context.controlContract.sha256
      || !pathsEqual(state.control_namespace, context.controlNamespace)
      || state.owner_identity_version !== context.ownerIdentityVersion
      || state.activation_epoch !== context.activationEpoch
      || state.generation_id !== context.selectedGenerationId
      || state.target_generation_id !== context.targetGenerationId
      || state.selected_generation_id !== context.selectedGenerationId
      || state.selected_instance_id !== context.selectedInstance.instanceId
      || state.runtime_contract_sha256 !== context.runtimeContractSha256
      || state.supervisor_protocol_version !== SUPERVISOR_PROTOCOL_VERSION
      || state.generation_disposition !== context.generationDisposition
      || state.lifecycle_id !== context.lifecycleId
      || state.pipe_name !== context.pipeName
      || typeof state.auth_token !== "string"
      || state.auth_token.length === 0) {
    throw new Error("Supervisor state identity does not match the selected project runtime.");
  }
  if (!validId(state.owner_epoch)
      || !validId(state.supervisor_id)
      || !["state_published", "listening", "retiring"].includes(state.publication_phase)
      || !Number.isSafeInteger(state.supervisor_pid)
      || state.supervisor_pid <= 0) {
    throw new Error("Supervisor state owner evidence is invalid.");
  }
  const ownerEvidence = validateSupervisorOwnerRecord(context, state, "Supervisor state");
  if (ownerEvidence.pid !== state.supervisor_pid)
    throw new Error("Supervisor state process evidence PID does not match the Supervisor PID.");
  if (state.supervisor_protocol_version === SUPERVISOR_PROTOCOL_VERSION)
    validateOperationalReadinessObservation(
      state.operational_readiness,
      state,
      "Supervisor state operational readiness");
}

function pathsEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const normalizedLeft = path.resolve(left);
  const normalizedRight = path.resolve(right);
  return process.platform === "win32"
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

function canonicalPipeIdentityPath(value) {
  return path.resolve(value).replace(/\\/g, "/").toLowerCase();
}

function selectedInstanceChanged(context) {
  const selectionPath = path.join(
    context.root,
    "AIWork",
    ".runtime",
    "codedb",
    "control",
    "current-instance.json");
  if (!isFile(selectionPath)) return true;
  const selected = readSelectedInstance(context.root, context.runtimeContract);
  return selected.instanceId !== context.selectedInstance.instanceId
    || selected.generationId !== context.selectedInstance.generationId
    || selected.activationEpoch !== context.selectedInstance.activationEpoch;
}

function handleClient(socket, authToken, dispatch) {
  socket.setEncoding("utf8");
  socket.setTimeout(IPC_TIMEOUT_MS, () => socket.destroy());
  let buffer = "";
  let handled = false;
  socket.on("data", (chunk) => {
    if (handled) return;
    buffer += chunk;
    if (Buffer.byteLength(buffer, "utf8") > MAX_MESSAGE_BYTES) {
      handled = true;
      socket.end(`${JSON.stringify({ ok: false, error_code: "REQUEST_TOO_LARGE", error: "Supervisor request exceeds 64 KiB." })}\n`);
      return;
    }
    const newline = buffer.indexOf("\n");
    if (newline < 0) return;
    handled = true;
    socket.setTimeout(0);
    let request;
    try { request = JSON.parse(buffer.slice(0, newline)); } catch { socket.end(`${JSON.stringify({ ok: false, error_code: "INVALID_JSON", error: "Supervisor request is invalid JSON." })}\n`); return; }
    if (!timingSafeEqual(request.auth_token, authToken)) { socket.end(`${JSON.stringify({ ok: false, error_code: "UNAUTHORIZED", error: "Unauthorized Supervisor request." })}\n`); return; }
    Promise.resolve(dispatch(request)).then((response) => socket.end(`${JSON.stringify(response)}\n`)).catch((error) => socket.end(`${JSON.stringify({ ok: false, error_code: error.code || "SUPERVISOR_COMMAND_FAILED", error: error.message })}\n`));
  });
}

function timingSafeEqual(actual, expected) {
  const left = Buffer.from(String(actual ?? ""), "utf8");
  const right = Buffer.from(String(expected ?? ""), "utf8");
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

function sanitizeCoordinatorStatus(status) {
  return {
    schema_version: status.schema_version,
    generation_id: status.generation_id,
    coordinator_pid: status.coordinator_pid,
    lifecycle_id: status.lifecycle_id ?? null,
    root: status.root,
    runtime: status.runtime,
    provider_state: status.provider_state,
    provider_ready_at_utc: status.provider_ready_at_utc ?? null,
    adapter_enabled: status.adapter_enabled === true,
    adapter_state: status.adapter_state,
    adapter_worker_state: status.adapter_worker_state,
    adapter_worker: status.adapter_worker ?? null,
    last_event: status.last_event ?? null
  };
}

function runChild(commandName, args, cwd, timeoutMs, onSpawn = null, environment = null, protectTransaction = false) {
  return new Promise((resolve) => {
    const child = spawn(commandName, args, {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: environment ? { ...process.env, ...environment } : process.env
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    child.stdout.on("data", (chunk) => { stdout = `${stdout}${String(chunk)}`.slice(-32768); });
    child.stderr.on("data", (chunk) => { stderr = `${stderr}${String(chunk)}`.slice(-32768); });
    const timer = setTimeout(() => { timedOut = true;
      if(protectTransaction){finish({code:1,stdout,stderr:"Original durable writer exceeded its observation deadline.",timedOut:true,executionUnknown:true});}
      else try { child.kill(); } catch { /* best effort */ }
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      finish({ code: 1, stdout, stderr: error.message, timedOut, launchFailed: true, evidenceFailed: false });
    });
    let spawnEvidence = Promise.resolve();
    let spawnEvidenceError = "";
    try {
      if (onSpawn) spawnEvidence = Promise.resolve(onSpawn(child)).catch((error)=>{spawnEvidenceError=String(error?.message||error);});
    } catch (error) {
      if(!protectTransaction) try { child.kill(); } catch { /* only the just-admitted child */ }
      spawnEvidenceError=String(error?.message||error);
    }
    child.once("close", async (code, signal) => {
      clearTimeout(timer);
      let evidenceError = spawnEvidenceError;
      try { await spawnEvidence; } catch (error) { evidenceError = error instanceof Error ? error.message : String(error); }
      evidenceError=evidenceError||spawnEvidenceError;
      finish({
        code: evidenceError ? 1 : (timedOut ? 124 : (code ?? 1)),
        signal,
        stdout: stdout.trim(),
        stderr: [stderr.trim(), evidenceError].filter(Boolean).join("\n"),
        timedOut,
        launchFailed: false,
        evidenceFailed: Boolean(evidenceError),
        executionUnknown: protectTransaction && Boolean(evidenceError)
      });
    });
  });
}

function listen(server, pipeName) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(pipeName, () => { server.off("error", reject); resolve(); });
  });
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const fd = fs.openSync(temp, "wx");
  try {
    writeFdJson(fd, value);
    fs.closeSync(fd);
    renameWithRetry(temp, filePath);
  } finally {
    try { fs.closeSync(fd); } catch { /* already closed */ }
    fs.rmSync(temp, { force: true });
  }
}

function appendLine(filePath, line) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.appendFileSync(filePath, `${line}\n`, "utf8");
}

function readPackageRuntimeContract(payloadRoot) {
  const manifestPath = path.join(payloadRoot, "payload-manifest.json");
  const { value, bytes } = readRequiredJson(manifestPath, MAX_RUNTIME_CONTRACT_BYTES, "Package runtime contract");
  const packageVersion = requiredString(value, "package_version", "Package runtime contract");
  const payloadVersion = requiredString(value, "payload_version", "Package runtime contract");
  const payloadSequence = requiredInteger(value, "payload_sequence", "Package runtime contract");
  const generationId = requiredGenerationId(value, "generation_id", "Package runtime contract");
  const bootstrapProtocol = requiredInteger(value, "bootstrap_protocol", "Package runtime contract");
  const ownerIdentityVersion = requiredInteger(
    value,
    "owner_identity_version",
    "Package runtime contract");
  if (requiredInteger(value, "schema_version", "Package runtime contract") !== 1
      || requiredString(value, "managed_by", "Package runtime contract") !== "com.rice.ai-codedb"
      || payloadSequence < 1
      || bootstrapProtocol < 1
      || ownerIdentityVersion !== OWNER_IDENTITY_VERSION) {
    throw new Error("Package runtime contract identity or protocol is invalid.");
  }
  const controlContract = readControlContract(value, "Package runtime contract");
  if (controlContract.version !== OWNER_IDENTITY_VERSION)
    throw new Error("Package runtime contract does not declare the Owner Identity v2 namespace.");
  const packageFiles = requiredArray(value, "files", "Package runtime contract");
  const seenTargets = new Set();
  let stableWrapperSha256 = null;
  for (const document of packageFiles) {
    requireObject(document, "Package runtime file");
    const source = requiredString(document, "source", "Package runtime file");
    const target = requiredString(document, "target", "Package runtime file");
    const digest = requiredHash(document, "sha256", "Package runtime file");
    const targetKey = target.toLowerCase();
    if (seenTargets.has(targetKey))
      throw new Error("Package runtime contract contains a duplicate target path.");
    seenTargets.add(targetKey);
    if (target !== STABLE_WRAPPER_RELATIVE_PATH)
      continue;
    if (source !== STABLE_WRAPPER_RELATIVE_PATH)
      throw new Error("Package runtime stable-wrapper source path is invalid.");
    stableWrapperSha256 = digest;
  }
  if (!stableWrapperSha256)
    throw new Error("Package runtime contract does not declare the stable wrapper.");
  const packageWrapperPath = path.resolve(payloadRoot, STABLE_WRAPPER_RELATIVE_PATH.replace(/\//g, path.sep));
  assertReviewedPath(payloadRoot, packageWrapperPath, "Package stable wrapper", "file");
  if (hashBytes(readBoundedBytes(packageWrapperPath, MAX_INSTANCE_WORKER_BYTES, "Package stable wrapper")) !== stableWrapperSha256)
    throw new Error("Package runtime stable wrapper bytes do not match its manifest identity.");
  const transitionDocuments = requiredArray(value, "bootstrap_transitions", "Package runtime contract");
  const transitions = [];
  const seen = new Set();
  for (const document of transitionDocuments) {
    requireObject(document, "Package runtime transition");
    const transition = {
      sourceTag: requiredString(document, "source_tag", "Package runtime transition"),
      packageVersion: requiredString(document, "source_package_version", "Package runtime transition"),
      payloadVersion: requiredString(document, "source_payload_version", "Package runtime transition"),
      payloadSequence: requiredInteger(document, "source_payload_sequence", "Package runtime transition"),
      generationId: requiredGenerationId(document, "source_generation_id", "Package runtime transition"),
      bootstrapProtocol: requiredInteger(document, "source_bootstrap_protocol", "Package runtime transition"),
      sourceMarkerSchemaVersion: requiredInteger(document, "source_marker_schema_version", "Package runtime transition"),
      sourceHostUseGateVersion: requiredInteger(document, "source_host_use_gate_version", "Package runtime transition"),
      sourceGenerationLeaseVersion: requiredInteger(document, "source_generation_lease_version", "Package runtime transition"),
      sourceFlatFileCount: requiredInteger(document, "source_flat_file_count", "Package runtime transition"),
      sourceFlatClosureSha256: requiredHash(document, "source_flat_closure_sha256", "Package runtime transition"),
      stableWrapperSha256: requiredHash(document, "source_stable_wrapper_sha256", "Package runtime transition")
    };
    const key = `${transition.packageVersion}\n${transition.payloadVersion}\n${transition.payloadSequence}\n${transition.generationId}\n${transition.bootstrapProtocol}`;
    if (!/^v[A-Za-z0-9.-]{0,127}$/.test(transition.sourceTag)
        || transition.payloadSequence < 1
        || transition.payloadSequence >= payloadSequence
        || transition.bootstrapProtocol < 1
        || transition.sourceMarkerSchemaVersion < 1
        || transition.sourceHostUseGateVersion < 1
        || transition.sourceGenerationLeaseVersion < 2
        || transition.sourceFlatFileCount < 1
        || seen.has(key)) {
      throw new Error("Package runtime contract contains an invalid or duplicate transition.");
    }
    seen.add(key);
    transitions.push(transition);
  }
  return {
    manifestPath,
    sha256: hashBytes(bytes),
    packageVersion,
    payloadVersion,
    payloadSequence,
    generationId,
    bootstrapProtocol,
    ownerIdentityVersion,
    controlContract,
    stableWrapperSha256,
    transitions
  };
}

function readSelectedInstance(root, contract) {
  const runtimeRoot = path.join(root, "AIWork", ".runtime", "codedb");
  const instancesRoot = path.join(runtimeRoot, "instances");
  const generationsRoot = path.join(runtimeRoot, "host", "generations");
  const selectionPath = path.join(runtimeRoot, "control", "current-instance.json");
  assertReviewedPath(runtimeRoot, selectionPath, "current instance selection", "file");
  const { value: selection } = readRequiredJson(selectionPath, MAX_INSTANCE_SELECTION_BYTES, "current instance selection");
  const instanceId = requiredString(selection, "instance_id", "current instance selection");
  const instanceRelativePath = normalizeRelativePath(requiredString(selection, "instance_relative_path", "current instance selection"));
  const selectedGenerationId = requiredGenerationId(selection, "generation_id", "current instance selection");
  const ownerIdentityVersion = requiredInteger(
    selection,
    "owner_identity_version",
    "current instance selection");
  const activationEpoch = requiredString(
    selection,
    "activation_epoch",
    "current instance selection");
  const expectedProjectIdentity = createProjectIdentity(root);
  if (requiredInteger(selection, "schema_version", "current instance selection") !== 1
      || requiredString(selection, "managed_by", "current instance selection") !== "com.rice.ai-codedb"
      || requiredString(selection, "project_identity", "current instance selection") !== expectedProjectIdentity
      || ownerIdentityVersion !== contract.ownerIdentityVersion
      || !/^[0-9a-f]{32}$/.test(activationEpoch)
      || !/^[0-9a-f]{32}$/.test(instanceId)
      || instanceRelativePath !== `AIWork/.runtime/codedb/instances/${instanceId}`) {
    throw new Error("Current instance selection identity is invalid.");
  }

  const instanceRoot = path.resolve(root, instanceRelativePath.replace(/\//g, path.sep));
  assertInside(instanceRoot, instancesRoot, "selected instance");
  assertReviewedPath(instancesRoot, instanceRoot, "selected instance", "directory");
  const instanceManifestPath = path.join(instanceRoot, "instance.json");
  assertReviewedPath(instanceRoot, instanceManifestPath, "selected instance manifest", "file");
  const { value: instance, bytes: instanceBytes } = readRequiredJson(
    instanceManifestPath,
    MAX_INSTANCE_MANIFEST_BYTES,
    "selected instance manifest");
  if (hashBytes(instanceBytes) !== requiredHash(selection, "instance_manifest_sha256", "current instance selection")) {
    throw new Error("Selected instance manifest hash does not match current-instance.json.");
  }

  const generationId = requiredGenerationId(instance, "generation_id", "selected instance manifest");
  const packageVersion = requiredString(instance, "package_version", "selected instance manifest");
  const payloadVersion = requiredString(instance, "payload_version", "selected instance manifest");
  const payloadSequence = requiredInteger(instance, "payload_sequence", "selected instance manifest");
  const bootstrapProtocol = requiredInteger(instance, "bootstrap_protocol", "selected instance manifest");
  const generationRelativePath = normalizeRelativePath(requiredString(instance, "generation_relative_path", "selected instance manifest"));
  const workerRelativePath = normalizeRelativePath(requiredString(instance, "worker_relative_path", "selected instance manifest"));
  if (requiredInteger(instance, "schema_version", "selected instance manifest") !== 1
      || requiredString(instance, "managed_by", "selected instance manifest") !== "com.rice.ai-codedb"
      || requiredString(instance, "project_identity", "selected instance manifest") !== expectedProjectIdentity
      || requiredString(instance, "instance_id", "selected instance manifest") !== instanceId
      || normalizeRelativePath(requiredString(instance, "instance_relative_path", "selected instance manifest")) !== instanceRelativePath
      || requiredString(instance, "state", "selected instance manifest") !== "READY"
      || generationId !== selectedGenerationId
      || generationRelativePath !== `AIWork/.runtime/codedb/host/generations/${generationId}`
      || workerRelativePath !== "wrapper/codedb-project-instance-worker.mjs") {
    throw new Error("Selected instance manifest identity is invalid.");
  }

  const selectedIdentity = {
    packageVersion,
    payloadVersion,
    payloadSequence,
    generationId,
    bootstrapProtocol
  };
  const disposition = classifySelectedGeneration(contract, selectedIdentity);
  const expectedStableWrapperSha256 = getExpectedStableWrapperSha256(
    contract,
    selectedIdentity,
    disposition);
  const stableWrapperPath = path.resolve(
    root,
    STABLE_WRAPPER_RELATIVE_PATH.replace(/\//g, path.sep));
  assertReviewedPath(root, stableWrapperPath, "selected stable wrapper", "file");
  if (hashBytes(readBoundedBytes(
    stableWrapperPath,
    MAX_INSTANCE_WORKER_BYTES,
    "selected stable wrapper")) !== expectedStableWrapperSha256) {
    throw new Error("Selected stable wrapper does not match the Package-declared runtime identity.");
  }
  const generationRoot = path.resolve(root, generationRelativePath.replace(/\//g, path.sep));
  assertInside(generationRoot, generationsRoot, "selected generation");
  assertReviewedPath(root, generationRoot, "selected generation", "directory");
  const packageGenerationsRoot = path.join(path.dirname(contract.manifestPath), "Generations");
  const packageGenerationRoot = path.resolve(packageGenerationsRoot, generationId);
  assertInside(packageGenerationRoot, packageGenerationsRoot, "Package generation");
  assertReviewedPath(path.dirname(contract.manifestPath), packageGenerationRoot, "Package generation", "directory");
  const closure = validateGenerationClosure({
    projectGenerationRoot: generationRoot,
    packageGenerationRoot,
    identity: { packageVersion, payloadVersion, payloadSequence, generationId, bootstrapProtocol },
    workerRelativePath
  });
  const generationManifestHash = closure.generationManifestHash;
  const workerHash = closure.workerHash;
  if (generationManifestHash !== requiredHash(instance, "generation_manifest_sha256", "selected instance manifest")
      || workerHash !== requiredHash(instance, "worker_sha256", "selected instance manifest")) {
    throw new Error("Selected instance does not match the Package-owned immutable generation closure.");
  }
  return {
    instanceId,
    instanceRoot,
    generationId,
    generationRoot,
    disposition,
    ownerIdentityVersion,
    activationEpoch,
    stableWrapperPath,
    stableWrapperSha256: expectedStableWrapperSha256
  };
}

function validateGenerationClosure({
  projectGenerationRoot,
  packageGenerationRoot,
  identity,
  workerRelativePath
}) {
  assertReviewedPath(path.dirname(projectGenerationRoot), projectGenerationRoot, "selected generation", "directory");
  assertReviewedPath(path.dirname(packageGenerationRoot), packageGenerationRoot, "Package generation", "directory");
  const projectManifestPath = path.join(projectGenerationRoot, "generation-manifest.json");
  const packageManifestPath = path.join(packageGenerationRoot, "generation-manifest.json");
  assertReviewedPath(projectGenerationRoot, projectManifestPath, "selected generation manifest", "file");
  assertReviewedPath(packageGenerationRoot, packageManifestPath, "Package generation manifest", "file");
  const projectManifest = readRequiredJson(
    projectManifestPath,
    MAX_GENERATION_MANIFEST_BYTES,
    "selected generation manifest");
  const packageManifest = readRequiredJson(
    packageManifestPath,
    MAX_GENERATION_MANIFEST_BYTES,
    "Package generation manifest");
  const generationManifestHash = hashBytes(projectManifest.bytes);
  if (generationManifestHash !== hashBytes(packageManifest.bytes)) {
    throw new Error("Selected generation manifest does not match the Package generation manifest.");
  }

  const manifest = projectManifest.value;
  if (requiredInteger(manifest, "schema_version", "selected generation manifest") !== 1
      || requiredString(manifest, "managed_by", "selected generation manifest") !== "com.rice.ai-codedb"
      || requiredGenerationId(manifest, "generation_id", "selected generation manifest") !== identity.generationId
      || requiredString(manifest, "package_version", "selected generation manifest") !== identity.packageVersion
      || requiredString(manifest, "payload_version", "selected generation manifest") !== identity.payloadVersion
      || requiredInteger(manifest, "payload_sequence", "selected generation manifest") !== identity.payloadSequence
      || requiredInteger(manifest, "bootstrap_protocol", "selected generation manifest") !== identity.bootstrapProtocol) {
    throw new Error("Selected generation manifest identity is invalid.");
  }

  const entries = requiredArray(manifest, "files", "selected generation manifest");
  if (entries.length === 0) throw new Error("Selected generation manifest contains no files.");
  const expectedFiles = new Map();
  let totalBytes = projectManifest.bytes.length;
  for (const entry of entries) {
    requireObject(entry, "selected generation file");
    const relativePath = normalizeRelativePath(requiredString(entry, "path", "selected generation file"));
    const key = pathKey(relativePath);
    if (relativePath === "generation-manifest.json" || expectedFiles.has(key)) {
      throw new Error("Selected generation manifest contains a duplicate or reserved file path.");
    }
    expectedFiles.set(key, { relativePath, sha256: requiredHash(entry, "sha256", "selected generation file") });
  }

  for (const { relativePath, sha256 } of expectedFiles.values()) {
    const projectPath = path.resolve(projectGenerationRoot, relativePath.replace(/\//g, path.sep));
    const packagePath = path.resolve(packageGenerationRoot, relativePath.replace(/\//g, path.sep));
    assertReviewedPath(projectGenerationRoot, projectPath, `selected generation file ${relativePath}`, "file");
    assertReviewedPath(packageGenerationRoot, packagePath, `Package generation file ${relativePath}`, "file");
    const projectBytes = readBoundedBytes(
      projectPath,
      MAX_GENERATION_FILE_BYTES,
      `selected generation file ${relativePath}`);
    const packageBytes = readBoundedBytes(
      packagePath,
      MAX_GENERATION_FILE_BYTES,
      `Package generation file ${relativePath}`);
    totalBytes += projectBytes.length;
    if (totalBytes > MAX_GENERATION_TOTAL_BYTES
        || hashBytes(projectBytes) !== sha256
        || hashBytes(packageBytes) !== sha256) {
      throw new Error(`Selected generation file is missing, oversized, or drifted: ${relativePath}`);
    }
  }

  const closureFiles = new Map(expectedFiles);
  closureFiles.set(pathKey("generation-manifest.json"), {
    relativePath: "generation-manifest.json",
    sha256: generationManifestHash
  });
  assertFilesystemClosure(projectGenerationRoot, closureFiles, "selected immutable generation");
  assertFilesystemClosure(packageGenerationRoot, closureFiles, "Package immutable generation");

  const workerEntry = closureFiles.get(pathKey(workerRelativePath));
  if (!workerEntry) throw new Error("Selected generation manifest does not declare the instance worker.");
  return { generationManifestHash, workerHash: workerEntry.sha256 };
}

function assertFilesystemClosure(root, expectedFiles, label) {
  const allowedDirectories = new Set([pathKey("")]);
  for (const { relativePath } of expectedFiles.values()) {
    let directory = path.posix.dirname(relativePath);
    while (directory !== ".") {
      allowedDirectories.add(pathKey(directory));
      directory = path.posix.dirname(directory);
    }
  }
  const visit = (directory, relativeDirectory) => {
    const entries = fs.readdirSync(directory, { withFileTypes: true });
    for (const entry of entries) {
      const relativePath = relativeDirectory
        ? `${relativeDirectory}/${entry.name}`
        : entry.name;
      const fullPath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`${label} traverses a symbolic link or junction: ${relativePath}`);
      if (entry.isDirectory()) {
        if (!allowedDirectories.has(pathKey(relativePath)))
          throw new Error(`${label} contains an undeclared directory: ${relativePath}`);
        assertReviewedPath(root, fullPath, `${label} directory ${relativePath}`, "directory");
        visit(fullPath, relativePath);
        continue;
      }
      if (!entry.isFile() || !expectedFiles.has(pathKey(relativePath)))
        throw new Error(`${label} contains an undeclared filesystem entry: ${relativePath}`);
      assertReviewedPath(root, fullPath, `${label} file ${relativePath}`, "file");
    }
  };
  visit(root, "");
}

function classifySelectedGeneration(contract, selected) {
  const current = selected.packageVersion === contract.packageVersion
    && selected.payloadVersion === contract.payloadVersion
    && selected.payloadSequence === contract.payloadSequence
    && selected.generationId === contract.generationId
    && selected.bootstrapProtocol === contract.bootstrapProtocol;
  if (current) return "CURRENT";
  if (selected.payloadSequence > contract.payloadSequence) return failDisposition("NEWER");
  if (selected.payloadSequence === contract.payloadSequence) return failDisposition("SEQUENCE_COLLISION");
  const matches = contract.transitions.filter((transition) =>
    transition.packageVersion === selected.packageVersion
    && transition.payloadVersion === selected.payloadVersion
    && transition.payloadSequence === selected.payloadSequence
    && transition.generationId === selected.generationId
    && transition.bootstrapProtocol === selected.bootstrapProtocol);
  if (matches.length !== 1) return failDisposition("INVALID");
  return "TRUSTED_PREVIOUS";
}

function getExpectedStableWrapperSha256(contract, selected, disposition) {
  if (disposition === "CURRENT") return contract.stableWrapperSha256;
  if (disposition === "TRUSTED_PREVIOUS") {
    const matches = contract.transitions.filter((transition) =>
      transition.packageVersion === selected.packageVersion
      && transition.payloadVersion === selected.payloadVersion
      && transition.payloadSequence === selected.payloadSequence
      && transition.generationId === selected.generationId
      && transition.bootstrapProtocol === selected.bootstrapProtocol);
    if (matches.length === 1) return matches[0].stableWrapperSha256;
  }
  throw new Error(`Selected instance generation disposition is ${disposition}.`);
}

function failDisposition(disposition) {
  throw new Error(`Selected instance generation disposition is ${disposition}.`);
}

function readRequiredJson(filePath, maximumBytes, label) {
  const bytes = readBoundedBytes(filePath, maximumBytes, label);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    throw new Error(`${label} must be UTF-8 without a byte-order mark.`);
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch (error) { throw new Error(`${label} is not strict UTF-8: ${error.message}`); }
  let value;
  try { value = parseStrictJson(text, label); }
  catch (error) { throw new Error(`${label} is invalid JSON: ${error.message}`); }
  requireObject(value, label);
  return { value, bytes };
}

function readBoundedBytes(filePath, maximumBytes, label) {
  const resolved = realFile(filePath, label);
  const bytes = fs.readFileSync(resolved);
  if (bytes.length === 0 || bytes.length > maximumBytes)
    throw new Error(`${label} size is outside the accepted range.`);
  return bytes;
}

function requireObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${label} must be a JSON object.`);
  return value;
}

function requiredArray(value, name, label) {
  if (!Array.isArray(value[name])) throw new Error(`${label}.${name} must be an array.`);
  return value[name];
}

function requiredString(value, name, label) {
  if (typeof value[name] !== "string" || value[name].length === 0)
    throw new Error(`${label}.${name} must be a non-empty string.`);
  return value[name];
}

function requiredInteger(value, name, label) {
  if (!Number.isSafeInteger(value[name])) throw new Error(`${label}.${name} must be an integer.`);
  return value[name];
}

function requiredGenerationId(value, name, label) {
  const generationId = requiredString(value, name, label);
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(generationId)) throw new Error(`${label}.${name} is invalid.`);
  return generationId;
}

function requiredHash(value, name, label) {
  const digest = requiredString(value, name, label);
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error(`${label}.${name} must be a lowercase SHA-256.`);
  return digest;
}

function normalizeRelativePath(value) {
  const normalized = String(value).replace(/\\/g, "/");
  if (!normalized || path.posix.isAbsolute(normalized) || normalized.includes("\0"))
    throw new Error(`Relative path is invalid: ${normalized}`);
  const collapsed = path.posix.normalize(normalized);
  if (collapsed === "."
      || collapsed === ".."
      || collapsed.startsWith("../")
      || collapsed !== normalized)
    throw new Error(`Relative path escapes its reviewed root: ${normalized}`);
  return collapsed;
}

function readOptionalJson(filePath, maximumBytes, label) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return readRequiredJson(filePath, maximumBytes, label).value;
  } catch (error) {
    // Windows replacement can expose a narrow remove/rename gap after the
    // existence check. Only that observed absence is optional; malformed,
    // redirected, oversized, or invalid UTF-8 evidence still fails closed.
    if (!fs.existsSync(filePath)) return null;
    throw error;
  }
}

function parseStrictJson(text, label) {
  let index = 0;
  let depth = 0;
  const fail = (detail) => { throw new Error(`${label} ${detail}`); };
  const skipWhitespace = () => {
    while (index < text.length && [" ", "\t", "\r", "\n"].includes(text[index])) index += 1;
  };
  const readString = () => {
    if (text[index] !== '"') fail(`expected a JSON string at character ${index}.`);
    const start = index++;
    let escaped = false;
    while (index < text.length) {
      const character = text[index++];
      if (character.charCodeAt(0) < 0x20) fail("contains an unescaped JSON control character.");
      if (escaped) {
        escaped = false;
        continue;
      }
      if (character === "\\") {
        escaped = true;
        continue;
      }
      if (character !== '"') continue;
      let result;
      try { result = JSON.parse(text.slice(start, index)); }
      catch (error) { fail(`contains an invalid JSON string: ${error.message}`); }
      for (let offset = 0; offset < result.length; offset += 1) {
        const code = result.charCodeAt(offset);
        if (code >= 0xd800 && code <= 0xdbff) {
          if (offset + 1 >= result.length) fail("contains an unpaired high surrogate.");
          const low = result.charCodeAt(++offset);
          if (low < 0xdc00 || low > 0xdfff) fail("contains an unpaired high surrogate.");
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          fail("contains an unpaired low surrogate.");
        }
      }
      return result;
    }
    fail("contains an unclosed JSON string.");
  };
  const parseValue = () => {
    skipWhitespace();
    if (index >= text.length) fail("contains an incomplete JSON value.");
    depth += 1;
    if (depth > 64) fail("exceeds the accepted nesting depth.");
    try {
      if (text[index] === "{") return parseObject();
      if (text[index] === "[") return parseArray();
      if (text[index] === '"') return readString();
      for (const [literal, value] of [["true", true], ["false", false], ["null", null]]) {
        if (text.startsWith(literal, index)) {
          index += literal.length;
          return value;
        }
      }
      const match = text.slice(index).match(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/);
      if (!match) fail(`contains an unsupported JSON token at character ${index}.`);
      index += match[0].length;
      const number = Number(match[0]);
      if (!Number.isFinite(number)) fail("contains a non-finite or out-of-range JSON number.");
      return number;
    } finally {
      depth -= 1;
    }
  };
  const parseObject = () => {
    index += 1;
    const result = Object.create(null);
    const names = new Set();
    skipWhitespace();
    if (text[index] === "}") { index += 1; return result; }
    while (index < text.length) {
      const name = readString();
      const nameKey = name.toLowerCase();
      if (names.has(nameKey)) fail(`contains a duplicate or case-ambiguous JSON property: ${name}.`);
      names.add(nameKey);
      skipWhitespace();
      if (text[index++] !== ":") fail(`expected : after JSON property ${name}.`);
      result[name] = parseValue();
      skipWhitespace();
      if (text[index] === "}") { index += 1; return result; }
      if (text[index++] !== ",") fail("expected , between JSON object properties.");
      skipWhitespace();
    }
    fail("contains an unclosed JSON object.");
  };
  const parseArray = () => {
    index += 1;
    const result = [];
    skipWhitespace();
    if (text[index] === "]") { index += 1; return result; }
    while (index < text.length) {
      result.push(parseValue());
      skipWhitespace();
      if (text[index] === "]") { index += 1; return result; }
      if (text[index++] !== ",") fail("expected , between JSON array values.");
      skipWhitespace();
    }
    fail("contains an unclosed JSON array.");
  };
  const result = parseValue();
  skipWhitespace();
  if (index !== text.length) fail(`contains trailing content at character ${index}.`);
  return result;
}

function realDirectory(value, label) {
  const resolved = path.resolve(value);
  if (!isDirectory(resolved)) throw new Error(`${label} was not found: ${resolved}`);
  return fs.realpathSync(resolved);
}

function realFile(value, label) {
  const resolved = path.resolve(value);
  if (!isFile(resolved)) throw new Error(`${label} was not found: ${resolved}`);
  return fs.realpathSync(resolved);
}

function isDirectory(value) { try { return fs.statSync(value).isDirectory(); } catch { return false; } }
function isFile(value) { try { return fs.statSync(value).isFile(); } catch { return false; } }
function assertInside(target, root, label) { if (!isPathInside(target, root)) throw new Error(`${label} escapes its reviewed root.`); }
function isPathInside(target, root) { const relative = path.relative(path.resolve(root), path.resolve(target)); return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative)); }
function assertReviewedPath(root, target, label, expectedType) {
  const reviewedRoot = path.resolve(root);
  const reviewedTarget = path.resolve(target);
  assertInside(reviewedTarget, reviewedRoot, label);
  assertNoRedirectedAncestors(reviewedRoot, reviewedTarget, label);
  if (!fs.existsSync(reviewedTarget)) throw new Error(`${label} was not found: ${reviewedTarget}`);
  const finalStat = fs.lstatSync(reviewedTarget);
  if ((expectedType === "file" && !finalStat.isFile())
      || (expectedType === "directory" && !finalStat.isDirectory())) {
    throw new Error(`${label} has the wrong filesystem type.`);
  }
}
function assertNoRedirectedAncestors(root, target, label) {
  const reviewedRoot = path.resolve(root);
  const reviewedTarget = path.resolve(target);
  assertInside(reviewedTarget, reviewedRoot, label);
  const relative = path.relative(reviewedRoot, reviewedTarget);
  let current = reviewedRoot;
  if (relative) {
    for (const component of relative.split(path.sep)) {
      current = path.join(current, component);
      if (!fs.existsSync(current)) break;
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) throw new Error(`${label} traverses a symbolic link or junction: ${current}`);
      if (!pathsEqual(fs.realpathSync(current), current))
        throw new Error(`${label} traverses a redirected filesystem entry: ${current}`);
    }
  }
}
function pathKey(value) { return process.platform === "win32" ? String(value).toLowerCase() : String(value); }
function createProjectIdentity(root) { return `sha256:${hash(root.toLowerCase().replace(/\\/g, "/"))}`; }
function hash(value) { return crypto.createHash("sha256").update(String(value), "utf8").digest("hex"); }
function hashBytes(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function validId(value) { return value && /^[A-Za-z0-9._-]{1,128}$/.test(String(value)) ? String(value) : null; }
function positiveInt(value, fallback) { const number = Number(value); return Number.isInteger(number) && number > 0 ? number : fallback; }
function truncate(value) { return String(value ?? "").slice(-32768); }
function delay(milliseconds) { return new Promise((resolve) => setTimeout(resolve, milliseconds)); }
function print(marker, value) { process.stdout.write(`[${marker}] codedb project supervisor ${value.action || "status"}.\n${JSON.stringify(value)}\n`); }

await main();
