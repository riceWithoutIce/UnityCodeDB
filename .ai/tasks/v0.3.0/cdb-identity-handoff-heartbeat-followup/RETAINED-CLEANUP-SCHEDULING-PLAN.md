# Retained cleanup scheduling — minimal repair proposal

Date: 2026-10-23
Stage: ALIGN; proposal only. Product implementation and regression execution
have not started.

Source baseline: task worktree HEAD
`e642737e3ca253e6b591d0a117a43fc6ca675a51`.
Paths below are relative to `<task-worktree>/com.rice.ai-codedb`.

## Problem and intended result

See [producer trace](RUN-02-STATIC-ANALYSIS.md#cleanup-producer-trace--2026-10-23).
The cleanup producer can intentionally retain an instance under a normal
removal intent and report Pending. The lifecycle consumer treats every
Ready/current/Pending combination as automatic retirement work. Each admitted
cycle can run initial Probe, Upgrade, then Probe without an input change that
could finish this retained cleanup.

Repair this scheduling mismatch: unchanged, validated retained-only effects
must not by themselves repeatedly admit maintenance. Pending remains Pending;
retained instances, intents and leases remain protected. This proposal does
not establish the cause of every historical UI transition or query STARTING.

## Responsibility and result contract

Keep authority validation in `Tools~/codedb-instance-engine.ps1`. C# must not
reimplement deletion authority, intent validation or holder ownership checks.
Reuse existing validators and cleanup branches to produce a read-only
observation alongside the existing Pending/Complete result.

Proposed scheduling dispositions (names are internal, not public API):

| Disposition | Meaning | Automatic cleanup scheduling |
| --- | --- | --- |
| None | No pending effect was established | No cleanup-only maintenance |
| RetainedOnly | Every remaining pending effect is covered by validated intentional retention; no other retirement work is established | No cleanup-only maintenance while binding remains current |
| RetirementPending | Existing automatic retirement authority has work to attempt or holders to await; retained effects may coexist | Preserve existing bounded retirement path and holder checks |
| Unresolved | Missing, invalid, conflicting or incomplete evidence prevents classification | No inferred retention, completion or deletion authority; expose cleanup diagnostic |

RetirementPending means work belongs to the existing retirement protocol, not
that deletion is immediately permitted. Holder drain still controls deletion.
Unresolved evidence takes precedence over a claim of RetainedOnly. A mixture
of validated retention and validated actionable retirement must not be
collapsed into RetainedOnly.

An absent observation is distinct from an explicitly unresolved observation:
after initial admission, obtain one observation using the existing Probe
route. Repeated identical unresolved inputs must not create a new automatic
retry loop. Preserve the diagnostic until inputs change or an explicit
operation requests reevaluation. This rule governs cleanup-only scheduling;
initial deployment and real availability recovery remain independently eligible.

The observation must account for the combined cleanup domain, including
versioned retirement controls, other-instance effects and legacy cleanup.
The current combined function short-circuits on instance Pending; that cannot
be used as proof that no other work exists. Read-only inspection must establish
the relevant remaining work or report Unresolved. Do not invoke cleanup just
to classify it or silently grant legacy cleanup permission.

Add one minimal internal materializer output record for this observation,
parsed by `AICodedbHostPayloadMaterializer.cs`. Its required content is the
disposition and binding to the evaluated inputs. Keep existing command result
and cleanup markers compatible. This is an internal result-contract addition,
not a claim of zero protocol change. No public MCP identity/schema or durable
desired-state schema change is proposed.

## Two lifecycle decision points

1. Before the initial Supervisor Probe, `BackendNeedsReconcile` /
   `ShouldRunInstalledInstanceConvergence` must recognize a current, previously
   validated RetainedOnly observation. Only skip the cleanup-only reason for
   starting maintenance; retain all independent admission and readiness rules.
2. After an admitted Probe, `ResolveCurrentInstanceConvergencePlan` must use
   the new observation. Ready/current/Pending plus RetainedOnly selects None;
   RetirementPending selects the existing Retire branch. Unresolved does not
   turn into a retirement attempt merely because durable cleanup is Pending.

Changing only the Retire decision leaves the preceding Probe loop intact.
Changing only the entry decision leaves forced or newly admitted reconciles
able to select retirement from an undifferentiated Pending value.

## Binding and invalidation

Use a process-local observation published with the existing lifecycle cache.
Do not add a persistent scheduling database, a new background service or an
independent watcher. A domain reload drops the observation and requires fresh
classification during normal admission.

The observation's input binding must cover current selection/activation,
Package identity, desired state, the relevant intent/control documents and
the inventory of instance and legacy cleanup subjects. Added or removed
subjects must invalidate it as well as changed documents. Do not use only the
Package fingerprint, directory existence, a time delay or the last Ready flag.

Revalidate this small input binding in the existing background reconcile
worker before applying the skip. The producer supplies the inputs it actually
evaluated; the consumer checks their content and collection membership, not
their authority semantics. Read failures or changed inputs invalidate the
observation. Check the binding around classification/publication so concurrent
input changes cannot publish a reusable observation from inconsistent reads.
Do not recursively hash the entire payload or add main-thread filesystem work.
Exact record fields and bounded inventory helpers are implementation details
to review against existing readers before editing; if these require a broader
control-system redesign, stop and return to ALIGN.

Routine lease heartbeats are not a reason to invalidate RetainedOnly: the
ordinary retained-intent branch intentionally does not depend on holder drain.
For authorized retirement, keep existing holder polling; do not suppress it
using a retained-only observation. This cache never supplies Ready evidence,
extends readiness validity or overrides independent Supervisor observations,
authentication failures, disconnects or availability loss.

## Expected source scope

| File | Minimal change |
| --- | --- |
| `Tools~/codedb-instance-engine.ps1` | Reuse existing cleanup validation to classify reasons and emit the bound read-only observation; preserve current mutation permissions |
| `Editor/AICodedbHostPayloadMaterializer.cs` | Parse the internal observation; preserve it through product-status construction without changing Ready criteria |
| `Editor/AICodedbEditorLifecycle.cs` | Publish/invalidate the observation and consume it at entry and convergence-plan decisions; preserve it through status-copy helpers where applicable |
| Existing focused Editor and PowerShell tests | Cover producer classification, parser behavior and actual scheduled command admission |

Only include `Tools~/materialize-codedb-host-payload.ps1` if its invocation or
output forwarding requires adjustment. Do not change Supervisor maintenance
mapping, UI mapping, heartbeat thresholds, public MCP tools, immutable payload
generations, installation ownership or consumer project references by default.

## Required focused regression plan — NOT RUN

| Case | Required result |
| --- | --- |
| Ready/current, only validated retained effects, unchanged inputs | First classification may Probe; subsequent scheduled ticks admit neither Probe nor Upgrade for cleanup alone; Pending and retained files remain intact |
| Authorized versioned retirement with live holders, then drain | Existing wait/safety behavior remains; later bounded retirement can progress after valid drain |
| Retained effects plus authorized retirement | Automatic retirement remains eligible; retained effects remain protected |
| Unclassified legacy or other-instance effects | Cannot claim RetainedOnly from a short-circuited instance result |
| Selection, activation, Package, desired state, intent/control content or cleanup-subject inventory changes | Old observation is rejected and one fresh classification can be admitted |
| Absent, malformed, contradictory or explicitly unresolved observation | No fabricated retention, Complete or Ready; unchanged unresolved evidence does not schedule repeated cleanup-only retries |
| Real availability loss or lost authenticated operational evidence | Existing recovery/blocking rules apply independently of cleanup suppression |
| Missing current instance / invalid current identity | Initial deployment remains possible / invalid identity remains blocked |
| Domain reload and concurrent input change | No stale cross-domain observation or reusable mismatched binding |
| Editor callback and Manager paths | No new main-thread filesystem/hash/process/PowerShell work |

Start with `Tests/Editor/AICodedbEditorLifecycleTests.cs` cases around
`ShouldRunInstalledInstanceConvergence` and
`ResolveCurrentInstanceConvergencePlan`, plus the existing availability-loss,
missing-instance and identity-blocked cases. Add command-admission assertions:
enum-only tests are insufficient to prove that the initial Probe is skipped.

Reuse `Tests~/test-codedb-retained-mcp-install.ps1` preservation expectations
and existing retirement fixtures where practical. Its current live-holder
coverage alone does not demonstrate retirement after drain. Select focused
filters after implementing the approved change; no full suite is proposed by
default. Static/focused PASS will remain separate from human Unity acceptance,
real target-client queries and any release claim.

## Stage boundary

This document is the reviewable repair proposal. No product change, test run,
consumer delivery, MCP call, observer rerun or Unity operation is included in
this planning step. A subsequent implementation scope can include the four
source/test areas above; package delivery and consumer acceptance remain
separate gates. Unity need not be closed for the present planning work.
