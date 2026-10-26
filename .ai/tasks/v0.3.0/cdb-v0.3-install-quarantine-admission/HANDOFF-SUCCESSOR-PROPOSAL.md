# Proposed successor route for watch handoff

Date: 2026-10-26. Status: PROPOSED / NOT_AUTHORIZED_FOR_IMPLEMENTATION.
Depends on HANDOFF-DIAGNOSTICS-UI-RESULT.md. This proposal does not authorize
commit/export/delivery, real Install retry, history removal or a new Unity project.

## Evidence and problem

The retained Test4 terminal proves candidate verification completed and normal
handoff then failed. It does not preserve the returned status JSON, so the exact
rejected field remains unknown. Do not reinterpret it as a proven adapter-state
failure. Package diagnostics and Manager display repair improve the next evidence
boundary but do not change the immutable producer.

The delivered poc.44 scripts have two source-level inconsistencies:

1. manage-codedb-project-watch.ps1's existing-running shortcut can return before
   RequireNewOwner reaches Coordinator start. The Package caller then correctly
   rejects a running/attached response rather than selecting an unproved owner.
2. The manager start check and Package handoff accept only Adapter watching,
   while Coordinator isLaunchReady also admits pending/building with a ready
   worker. Changing only the caller cannot close this producer/consumer boundary.

## Bounded implementation proposal

Preserve poc.44 exactly. Use the existing canonical payload identity route to
create a successor generation and all required manifest/current projections;
derive sequence/version/id from that authority rather than inventing independent
literals. Include a successor Package identity if required by that route.

Change only the watch-manager source and its generated successor projection,
the Package handoff consumer, their directly coupled fixtures and identity/contract
records. Inspect the existing Coordinator start/launch-readiness producer; do not
rebuild its ownership, lease, maintenance, heartbeat or identity architecture.

- RequireNewOwner must always reach the existing Coordinator require-new check.
  An already-running same-generation service is not proof of a newly established
  owner. Refusal remains refusal; do not stop or take over an unrelated owner.
- Align manager and caller with the existing Coordinator launch contract for
  watching/pending/building. Preserve strict typed generation/lifecycle/action/
  exclusive-owner checks. Avoid new PID/age/liveness authorities and duplicate
  state machines.
- Preserve bounded structured failure fields at each directly affected check.
  Evidence must not grant activation or turn an unknown result into success.
- Leave candidate verification -> exact Stop -> require-new normal start ->
  validated activation -> stable-entry probe ordering unchanged.

## Consumer closure and acceptance

| Boundary | Production producer / consumer | Focused evidence |
| --- | --- | --- |
| require-new request/result | successor watch manager -> existing Coordinator start -> manager | real script branch with synthetic Coordinator CLI seam; existing owner refuses, no stop/takeover |
| launch readiness | Coordinator result -> successor manager -> Package handoff | watching/pending/building accepted only under the existing ready/ownership contract; wrong owner/exclusive/attached/malformed rejected |
| activation and failure | Package handoff -> instance activation/cleanup | original convergence harness; failure never selects a candidate, unknown effects retained |
| failure presentation | retained terminal/journal -> Manager conflict restore -> ActivityPanel | focused Editor tests and separate human UI check; Copy output without mutation/Clear permission |
| identity | existing canonical contract -> manifests/current/materializer/consumers | successor identity closure, package boundary, immutable predecessor byte checks |

No live process/Provider/Unity/MCP execution in source acceptance. Use the existing
fixtures and owned output roots. Preserve Test3 UNKNOWN, Test4 failure and prior
observed generation bytes. A stable source result precedes independent review,
commit/export and any separately authorized delivery/one real Install attempt.

## Route boundary

The existing workflow package identity gate requires a successor for any correction
to a frozen or externally observed immutable generation. This expands the present
Package/UI-only change allowlist and identity scope. Approval is needed for that
specific successor source/fixture/identity work; it does not include consumer
delivery, Unity operations, historical recovery or installation retries.
