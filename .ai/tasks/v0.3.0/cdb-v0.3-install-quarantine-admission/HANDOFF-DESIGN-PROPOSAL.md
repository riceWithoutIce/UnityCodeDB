# Candidate handoff design proposal

Status: PROPOSAL / NOT IMPLEMENTED
Scope: candidate-owner release and normal-owner admission only.

This proposal follows `HANDOFF-STRUCTURAL-REVIEW.md`. It does not authorize
source changes, Test5 cleanup, real Install, retry, or process control.

## 1. State authorities

Keep five authorities separate:

| Authority | Meaning | May change it |
| --- | --- | --- |
| desired state | project automatic policy (`enabled`/`disabled`) | policy actions and setup migration |
| manual runtime | user session override (`started`/`stopped`) | explicit user Start/Stop only |
| Coordinator owner | live authenticated lifecycle and worker state | Coordinator admission and shutdown |
| handoff transaction | ephemeral candidate-to-normal transition | instance engine only |
| retained effects | uncertain cleanup/ownership evidence | recovery admission only |

Candidate verification and release must never write the manual runtime
authority. A failed handoff must preserve the pre-handoff manual state.

## 2. Internal release operation

Keep public `Stop` unchanged. Add an internal operation with a distinct name,
for example `ReleaseCandidateOwner`, carrying:

- expected candidate lifecycle ID;
- expected generation and project identity;
- authenticated owner/instance identity;
- operation ID and phase;
- `preserve_manual_runtime = true` as an invariant, not a caller convention.

The operation may stop only the authenticated candidate Coordinator and its
owned worker. It must not create, delete, or rewrite `manual-runtime.json`.
Foreign, stale, missing, or ambiguous owner evidence remains a refusal or
retained-unknown outcome.

The failure cleanup path must use the same internal release operation when
the handoff state is `candidate_active`; it must never fall back to public
Stop implicitly.

## 3. Operation-scoped result contract

The watch manager should return one structured envelope for each invocation:

```json
{
  "schema_version": 1,
  "operation": "candidate_release",
  "phase": "RELEASE",
  "action": "stopped",
  "project_identity": "...",
  "generation_id": "poc.45",
  "lifecycle_id": "candidate-...",
  "exclusive_lifecycle": true,
  "manual_runtime_preserved": true,
  "owner_disposition": "released"
}
```

The normal start result uses `operation = normal_start` and `phase = START`,
with `action = started`, `lifecycle_id = unity-bridge`, provider/adapter
readiness, and the same identity fields. `already_stopped` may remain a valid
Coordinator response for public Stop, but it cannot satisfy the normal-start
contract and cannot be selected merely because it is the last JSON line.

The caller must validate the operation, phase, identity, lifecycle, ownership,
generation, provider, adapter and manual-preservation fields together.

## 4. Handoff sequence

The instance engine should expose one logical handoff transaction:

1. `CANDIDATE_VERIFIED`
2. `CANDIDATE_RELEASE_REQUESTED`
3. `CANDIDATE_RELEASED`
4. `NORMAL_START_REQUESTED`
5. `NORMAL_OWNER_READY`
6. `STABLE_ENTRY_VERIFIED`
7. `COMMITTED`

Each transition records the operation ID and owner identity in the transaction
receipt. A failed transition records the phase and preserves the pre-handoff
user intent. There is no implicit “stop then infer the next command from the
last output line”.

## 5. Test matrix before another real Install

Focused production-path tests must cover:

- active candidate + active Editor session: internal release leaves manual
  runtime unchanged and normal Ensure starts `unity-bridge`;
- no candidate owner: release returns an explicit no-owner result and does not
  write manual runtime;
- foreign or stale owner: release refuses without stopping it;
- manual runtime already `stopped`: normal start remains suppressed when the
  user requested that state, but candidate release does not create it;
- normal start failure: manual runtime remains unchanged and candidate effects
  are retained according to the existing safety policy;
- public user Stop: existing behavior and manual marker remain unchanged;
- result envelopes: Stop/Release/Start cannot be confused by output ordering;
- Manager display: phase-specific failure is retained without granting new
  admission or exposing arbitrary child output.

The current synthetic candidate harness is insufficient by itself. It must
exercise the real watch-manager state transitions with a bounded fake
Coordinator seam, including the manual-runtime file behavior, while retaining
the no-external-process boundary.

## 6. Implementation boundary

The first implementation slice should be limited to:

- watch-manager internal release command and result envelope;
- instance-engine caller and failure cleanup call site;
- shared result-contract parser/fixture updates;
- focused production-path regression tests;
- successor generation and static/package closure checks.

Coordinator ownership, heartbeat policy, provider protocol, Manager UI copy,
and historical cleanup policy remain unchanged unless a focused regression
proves they are directly affected. Real Unity Install remains a separate gate
after the source snapshot is reviewed and exported.
