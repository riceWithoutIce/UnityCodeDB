# Candidate-to-normal ownership handoff result

Date: 2026-10-26. Outcome: `FOCUSED_HARNESS_PASS / REAL_LIFECYCLE_NOT_RUN`.

## Implementation

`com.rice.ai-codedb/Tools~/codedb-instance-engine.ps1` now completes the
candidate lifecycle before activation:

1. Candidate verification remains exclusive and instance/lifecycle bound.
2. The exact candidate lifecycle is stopped with `-ExpectedLifecycleId`.
3. A new non-exclusive `unity-bridge` lifecycle is required with
   `-RequireNewOwner`.
4. The result must report `action=started`, matching lifecycle,
   `exclusive_lifecycle=false`, Provider `ready`, and Adapter `watching`.
5. Only then does activation and the existing stable-entry probe run.

The candidate Editor lease heartbeat remains active during both bounded native
operations. A failed or incomplete stop/start does not select the candidate.
Handoff state distinguishes candidate-active, release/start-in-progress and
normal-ready cases so an unconfirmed normal start is retained rather than
stopped by a stale candidate lifecycle. Successful activation stores the normal
owner lifecycle for later cleanup. No immutable generation or wrapper bytes were
changed.

## Focused evidence

Test: `com.rice.ai-codedb/Tests~/test-codedb-candidate-watch-handoff.ps1`.
Receipt: `.artifacts/tests/candidate-handoff/handoff-03/result.json`.
Evidence level: `HARNESS`; native watch commands, process observations, Provider,
Unity and MCP are synthetic or disabled.

Result: **42 checks PASS**, including:

- exact release → normal start → stable probe ordering;
- candidate lifecycle binding and normal `unity-bridge` ownership;
- foreign lifecycle untouched;
- known stop failure and incomplete stop retained as failure/pending;
- normal start failure, wrong lifecycle, exclusive response, not-ready response,
  attached response and missing output rejected;
- candidate verification failure does not enter handoff;
- postcommit stable-entry failure retains committed selection and reports
  `INSTANCE_STABLE_ENTRY_FAILED`.

The focused pre-child producer/consumer regression was rerun after this engine
change: `.artifacts/tests/s32-install/handoff-prechild-consumer-02/consumer-result.json`,
**12 checks PASS**. Existing `UNKNOWN` refusal and pending-history guards remain.

PowerShell 5.1 parsing, Node syntax checks and `git diff --check` pass. No real
Install, Unity, Provider, MCP, process control, Package delivery, commit or
publication was performed. Test3's historical UNKNOWN records remain untouched.

Current changed source hashes:

| File | SHA-256 |
| --- | --- |
| `com.rice.ai-codedb/Tools~/codedb-instance-engine.ps1` | `a71f8bf53778ede4225bd4ad5a01d1d0f0a0de713d80364cdfcfb5bacb4a2b5c` |
| `com.rice.ai-codedb/Tests~/test-codedb-candidate-watch-handoff.ps1` | `73db5c8ee3c6c845eaabbbed8cf2d20f006aa500b29821206ecb502b830d6657` |
| `com.rice.ai-codedb/Documentation~/v0.3.0-p0-host-action-execution.md` | `99b5892934dc4ff7dc5073de0f602007477e73bfdb7ee4c7a41dcbb302348640` |

## Limits and next gate

This closes the prospective source-level ownership handoff finding only for the
focused harness. It does not prove the real Test3 lifecycle, long-term Manager
stability, response identity, historical recovery or release readiness. The next
step requires independent Verifier review, then separately authorized candidate
export/delivery and one real normal Install lifecycle.
