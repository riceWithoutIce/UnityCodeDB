# poc.46 stage result and proposed follow-up tasks

Date: 2026-10-27 (Asia/Shanghai). Accepted stage conclusion: LIMITED_PASS.
Meaning: bounded functionality accepted; complete lifecycle and release not closed.
The user agreed this classification and requested recording plus next-task alignment.

## Candidate and evidence boundary

Package commit: e7b65d594601fa9396a25447e144c8d6b572273e.
Package: 0.3.0-preview.5; generation poc.46; consumer CodedbTest_6.
ZIP SHA-256: 7ca3923f6775d34a14079b5968918ed889c61b81f177f78da6866205e12b6576.
Use the individual result records for original receipts and narrower claims.

| Checkpoint | Accepted outcome | Evidence |
| --- | --- | --- |
| Frozen export and exact artifact | PASS, 736 files; admission/byte closure; 59-check HARNESS | POC46-FREEZE-EXPORT-RESULT.md |
| Delivery and human pre-install | PASS; no compiler errors; Not installed | POC46-DELIVERY-RESULT.md |
| First Install and candidate handoff | PASS, exit 0, new normal owner, activated instance | POC46-FIRST-INSTALL-RESULT.md |
| First instance target-client functionality | PASS, one status and one fixed query, pointer stable | POC46-TEST6-TARGET-CLIENT-RESULT.md |
| Formal response identity | LIMITED, three fields not provided in either response | Same target-client result |
| First close/reopen | Reopen Ready as reported; normal shutdown NOT PASS | POC46-TEST6-CLOSE-REOPEN-RESULT.md |
| Logical Uninstall | PASS, exit 0; cleanup PENDING; Supervisor handoff UNCONFIRMED | POC46-TEST6-UNINSTALL-RESULT.md |
| Fresh Install and new candidate handoff | PASS, exit 0; old inert removal closure not adopted as predecessor | POC46-TEST6-FRESH-INSTALL-RESULT.md |
| Physical cleanup | NOT ESTABLISHED; last action receipt says PENDING | Install/Uninstall/Fresh Install receipts |
| Final reopen and new-instance external client | NOT RUN | No evidence reused from prior instance |

The first client result belongs to instance 0beb8fc386634013b3f21cd402a8d8c7.
Fresh Install activated 649381f080514f1d85776391ff528f19. Do not transfer
response attribution or query evidence between those instances. Reported UI
Ready and installer-internal stable-entry checks do not replace new-client evidence.

LIMITED_PASS does not close the CleanupMono shutdown issue, uninstall handoff
warning, physical cleanup, Test5 recovery, Manager fluctuations, formal response
identity, long-term stability, performance or release gates. Cleanup PENDING
alone is neither proof of failure nor proof of legitimate indefinite retention.
This stage ends without further acceptance retries merely to obtain full PASS.

## Proposed work order

| Order | Work item | Concrete outcome |
| --- | --- | --- |
| 1 | Read-only shutdown stall diagnosis | Attributable wait/callback evidence or a precise evidence gap; no assumption that CleanupMono identifies CodeDB |
| 2 | Uninstall handoff and retained cleanup classification | Determine whether terminal warning is reporting-only, ownership is unresolved, or cleanup is legitimately retained/actionable; preserve original outcomes |
| 3 | Any bounded repair justified by those findings | Agree root cause and affected contract first; fix with focused source/consumer evidence, without broad lifecycle refactor |
| 4 | Remaining exact-candidate acceptance | Final close/reopen and bounded client check on the actual selected instance, after shutdown risk and candidate identity are aligned |
| 5 | v0.3 release-gate reconciliation | Reconcile roadmap obligations, formal identity scope, runtime isolation evidence, deferred issues and release candidate; no release claim from this stage |

Orders 1 and 2 may share a cause, but are separate observations until evidence
establishes a common chain. Fresh Install success does not retrospectively
confirm the previous Uninstall Supervisor handoff. Do not reopen Test5 recovery
or create another Unity project as an automatic fallback for either item.

## Next proposed task: read-only shutdown diagnosis

Objective: explain the observed Test6 shutdown stall or identify exactly what
evidence is missing before proposing a repair or a new reproduction.

Inputs: protected screenshot and recorded human sequence, delivered candidate
Editor quitting/reload and shutdown call chain, relevant existing Test6 lifecycle
evidence and narrowly attributable Editor.log excerpts if retained. Shared Editor
logs may contain package paths rather than the project name: select the project
or package/session interval first; do not attribute every CodeDB log to Test6.
New sessions may have superseded the old Editor.log; absence is a reported gap,
not permission to rerun Unity or broaden searches indefinitely.

Questions to resolve:

1. Did the old Editor exit normally, recover after waiting, or require forced exit?
   Current record does not provide final exit method or total duration.
2. Which CodeDB quitting callbacks, outstanding tasks, IPC, locks or child wait
   paths could remain active in the exact candidate? Source possibility alone is
   not proof that any path actually blocked this run.
3. Do existing timestamps/completion records bind an actual unfinished wait to
   this shutdown, or only show the general Unity CleanupMono phase?

Output: a compact timeline, candidate-bound source/consumer map, evidence-backed
findings ordered by user impact, and one proposed bounded repair or observation.
Missing attribution stays INCONCLUSIVE. No threshold tuning, speculative
timeouts, new heartbeat system or general ownership refactor is implied.

Proposed write scope: task-owned diagnosis/result records and minimum sanitized
evidence excerpts only. No Package/consumer/runtime configuration changes, Unity
launch/close, Install/Uninstall, refresh/reconnect, MCP, process termination,
lease deletion, live dump/debugger, commit/push, board update or new agent/chat.
This document prepares the task; it does not execute diagnosis or authorize those
external actions. Any new reproduction is aligned separately after existing
evidence and its limits are known.

## Current recording boundary

This turn updates local task records only, with no source changes, tests, runtime
inspection, acceptance replay, commit or board synchronization. Existing dirty
and untracked state remains preserved. Local records are not a GitHub issue or
project-board update. The user's next alignment determines the execution task.
