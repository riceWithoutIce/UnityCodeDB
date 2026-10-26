# Next scope: candidate-to-normal ownership handoff

Date: 2026-10-26. Status: `IMPLEMENTED / FOCUSED_HARNESS_PASS`.
Input: REPAIR-RESULT.md and PRECHILD-SCOPED-REVIEW.md in this checkout; primary
task records BUGS.md and TEST3-UNKNOWN-PROBE-ANALYSIS.md.

## Objective and order

Address the normal Install handoff defect before another real lifecycle attempt.
The prospective NO_CHILD repair is reviewable but does not remove the exclusive
candidate Coordinator mismatch. Another clean project alone would only remove
old evidence and could reproduce the original defect.

Keep three outcomes distinct:

1. Controlled pre-child failure creates explicit durable evidence: focused
   HARNESS PASS and scoped same-session review complete.
2. Successful candidate verification transitions into normal runtime ownership:
   implemented in this slice and covered by the focused HARNESS fixture.
3. Recovery of already ambiguous Test3 history: separate policy/acceptance route;
   no current supported clearance was established by this analysis.

## Preferred reuse direction and constraints

First establish whether the existing lifecycle-bound Stop followed by the normal
owner startup can complete the transition under the existing transaction and
Editor-demand authority. The current generation watch manager already accepts
Stop -ExpectedLifecycleId; the candidate failure path uses it. The normal
Supervisor starts a non-exclusive Coordinator and rejects a foreign exclusive
lifecycle. These are existing primitives, not yet a proven success-path handoff.

The proposed source scope is the Package-owned instance orchestration and its
focused tests/contract notes. Keep published immutable generation bytes and
payload identity unchanged if existing primitives suffice. If they do not,
record that specific contract conflict before choosing a new payload route.

Freeze the exact ordering against these requirements before implementing:

- Candidate verification and normal runtime readiness are separately observed.
  A passing candidate query is not normal-owner readiness.
- Release only the candidate owner attributable to this action, instance and
  lifecycle. A foreign owner, unknown result or lifecycle change fails safely.
  Do not stop by process name or bare PID, or merely clear lock/state files.
- Normal startup and the final stable-entry probe must exercise the intended
  ownership mode. Check whether the probe itself can start another candidate
  owner before accepting the ordering. Do not assume that Stop alone fixes it.
- Preserve activation transaction semantics. A precommit handoff failure must
  not select an unverified candidate; a postcommit failure must report the
  committed selection and its actual unavailable state under the existing
  contract. Do not invent a rollback after irreversible commit.
- Success must not depend on candidate lease expiry, fixed sleep or silent
  retry. Temporary and transferred Editor leases must retain their declared
  ownership; do not delete a shared human Editor lease as candidate cleanup.
- Use the existing path/identity/process contracts required by these operations.
  Do not add all-history validation, generic recovery infrastructure or unrelated
  heartbeat/Manager refactoring.

## Bounded source evidence

Use isolated fixtures for this original finding and adjacent failures only:

- Candidate verification succeeds; the exclusive owner is explicitly released
  or transferred through the agreed authority; normal-owner readiness is observed
  before success. Assert that the final probe cannot recreate the mismatch.
- Foreign lifecycle is not stopped or adopted. Failed/unknown handoff does not
  become success, and lease expiry is not used as the transition mechanism.
- Candidate verification failure preserves the existing cleanup/result behavior.
  Exercise the relevant precommit/postcommit failure boundary honestly.
- Existing pre-child certification and UNKNOWN refusal remain intact. Reuse
  unchanged evidence where applicable; rerun only when the new diff affects it.

Classify synthetic evidence as HARNESS. The paused broad readmission fixture
does not receive an automatic retry or repair budget from this plan.

## Existing Test3 history disposition

Preserve the four original UNKNOWN records and existing failed/recovered results.
No current file or matching error string reconstructs the original execution
certificate. Neither a future source fix, dead parent, elapsed time, successful
Uninstall nor moving history out of the admission namespace proves no child ran.

Do not add an automatic historical exception or replay Fresh Install to confirm
the already established refusal. After the prospective handoff is fixed, present
one bounded baseline decision for the real route:

- Use a clean baseline to validate the fixed normal lifecycle, preserving Test3
  as an unresolved historical recovery case; this does not close its failure.
- Retain Test3 as the acceptance baseline only with a separately defined supported
  recovery or explicitly bounded maintenance reset. A maintenance reset is
  environment preparation and cannot be reported as product recovery PASS.

No baseline is selected or reset here. If recovering these incomplete records is
inside the release promise, keep that release gate open until an agreed supported
route is demonstrated. Avoid expanding the current repair into an unbounded
historical recovery subsystem.

## Execution boundaries

This plan does not authorize or perform new product edits, commit/export,
Package/reference delivery, consumer history edits, process control, Unity
operations or real Install. Current source review is complete; implementation
scope and later human lifecycle acceptance remain distinct. Unity need not close
for this planning stage; confirm its state when an actual delivery is agreed.
