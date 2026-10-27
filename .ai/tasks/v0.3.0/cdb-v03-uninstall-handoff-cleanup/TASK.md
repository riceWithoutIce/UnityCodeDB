# v0.3 uninstall handoff and retained-cleanup classification

Date: 2026-10-27 (Asia/Shanghai)

Status: CLOSED_FOR_THIS_SCOPE / EXACT_EXPORT_PASS /
TEST6_BOUNDED_OBSERVER_PASS.

Objective: classify the Test6 `UNINSTALLED + CLEANUP_PENDING +
SUPERVISOR_HANDOFF_UNCONFIRMED` result and determine whether the retained
cleanup is legitimate, unresolved ownership, or a product defect.

Scope executed:

- Read the preserved Uninstall and Fresh Install receipts.
- Read the delivered Test6 control documents, removal intent, instance manifests,
  lease records and Supervisor event journal.
- Read the current Package source for cleanup scheduling, retirement admission,
  logical Uninstall and Supervisor retirement.

The diagnostic stage excluded source changes. The later user-authorized repair
permits only observer input hashing, stable sanitized error codes/stages,
synthetic fixtures, and focused offline/static verification.

Repair file allowlist:

- `com.rice.ai-codedb/Tools~/codedb-instance-engine.ps1`: only
  `Get-InstanceCleanupSchedulingInputs` and
  `Write-InstanceCleanupSchedulingObservation`.
- This task directory: focused fixture, task/result records, next-stage plan.

Excluded throughout: Unity launch/close, real Install/Uninstall or convergence,
MCP calls, process scans/control, lease deletion, consumer runtime mutation,
cleanup commands, changes to cleanup eligibility/ownership/trigger conditions,
retry/timeout/heartbeat or Manager state behavior.

Acceptance: reproduce the original input error first; verify production
classification and readers using synthetic on-disk control documents, empty and
nonempty inventory hashes, deterministic observations, failure stages,
sanitized bounded output, and unchanged fixture files/directories. Run the
focused fixture and parse checks with Windows PowerShell 5.1.

The result is recorded in `RESULT.md`. The authorized repair is limited to
cleanup-scheduling observation input hashing; consumer, Unity, Install and
Uninstall validation remain separate gates. A later explicit user grant
authorized Test6 delivery/Unity acceptance; its exact execution and bounded
read-only result are recorded in `TEST6-DELIVERY-RESULT.md`. No new
Install/Uninstall cycle has been executed in this observer repair task.
