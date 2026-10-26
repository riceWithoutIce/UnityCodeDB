# Candidate handoff structural review

Date: 2026-10-26. Review mode: read-only. No source, Test5 runtime, process,
or historical evidence was changed.

## Boundary under review

The path is:

`instance-engine -> watch-manager -> Coordinator -> lifecycle state files`

The relevant persistent state is split between `desired-state.json`,
`manual-runtime.json`, Coordinator state, instance state, and materializer
cleanup/activation records. The candidate path performs a verification owner
start, a release, a normal owner start, and a stable-entry probe.

## Findings

### BLOCKER: internal candidate release changes user intent

`Complete-InstanceCandidateWatchHandoff` invokes the watch manager with
`-Action Stop`. The public Stop branch writes `manual-runtime.json` with
`mode = stopped` for the active Editor session. The immediately following
`Ensure -RequireNewOwner` honors that marker and exits through its manual-stop
branch. That branch calls Coordinator stop and returns `already_stopped`, so
the normal owner is never started.

This is a responsibility leak: a candidate verification operation changes a
user-facing runtime preference. It explains the real poc.45 output and is a
normal-path blocker.

### BLOCKER: release and normal start are not one handoff transaction

The engine models `candidate_releasing`, `candidate_released`, and
`normal_starting` in a local `HandoffState`, but the actual transition is two
independent CLI invocations with persistent side effects between them. There
is no transaction record or Coordinator-level handoff admission that binds
the release result to the following normal owner start. A valid release can
therefore leave a state that suppresses the next start.

Failure cleanup repeats the public Stop path, so the same semantic leak can
also occur while handling a failed candidate.

### P1: command result lacks operation context

The caller selects the last JSON line from the watch-manager stdout and treats
it as the normal-start result. The JSON has `action` and lifecycle fields, but
no command/operation identity proving that it came from the `Ensure` phase.
`already_stopped` is a valid Coordinator response for a stop command, yet it
is indistinguishable at this boundary from a malformed or prematurely
short-circuited normal start. The new diagnostic observation reports the
rejected fields but cannot recover the missing phase identity.

### P1: state authority and precedence are implicit

`desired-state.json` represents automatic policy, `manual-runtime.json`
represents a session-scoped user override, and Coordinator state represents a
live owner. The manager applies precedence procedurally rather than through a
typed state contract. Internal candidate operations are not represented as a
separate authority, so they reuse user override semantics accidentally.

### FOLLOW-UP: duplicated readiness contracts

The adapter operational allowlist (`watching`, `pending`, `building`) and
owner/lifecycle checks are repeated in Coordinator, watch-manager, package
caller, and diagnostics. The poc.45 patch changed multiple consumers in one
generation but did not introduce a single canonical contract. Future producer
or consumer changes can drift again.

### FOLLOW-UP: focused harness does not exercise the failing side effect

The candidate handoff harness replaces native execution with a synthetic
`Invoke-InstancePowerShellScript` and a synthetic owner. It verifies command
ordering and rejected result shapes, but it does not execute the watch
manager's real Stop branch, create `manual-runtime.json`, or run the real
Ensure precedence logic. The harness therefore proves the parser and order,
not the production state transition that failed in Test5.

### FOLLOW-UP: diagnostic and UI patches are downstream containment

The poc.45 additions bound handoff diagnostics and retain failed results in
Manager display/copy paths. These are useful containment changes, but they do
not alter ownership, state authority, or handoff semantics. They must not be
counted as a lifecycle repair.

## Patch-style assessment

The current patch style is locally conservative but too narrow for this
boundary:

- it adds guards and allowlists around existing commands;
- it preserves the public Stop command and reuses it internally;
- it adds diagnostics after the transition has already failed;
- it relies on repeated string/field checks instead of a typed handoff result;
- it validates the final JSON line rather than an operation-scoped result;
- it proves synthetic branches without a regression for manual-runtime
  preservation.

This style avoids broad refactoring, but it also leaves the coupled state
machine intact. Repeating the same kind of patch would likely produce another
static PASS with a live handoff failure.

## Design boundaries for the next planning discussion

1. Keep user-facing `Stop` semantics unchanged.
2. Add a distinct authenticated internal candidate-release operation that
   stops only the candidate lifecycle and preserves the user manual-runtime
   intent.
3. Make handoff admission operation-scoped: release, normal start, owner,
   generation, and phase must be represented in one structured contract.
4. Define explicit authorities and precedence: user policy, user session
   override, live Coordinator owner, candidate handoff transaction, and
   retained cleanup effects.
5. Make failed handoff compensation preserve intent and report the exact
   phase; it must not silently write a user Stop marker.
6. Add a focused production-path regression with an active Editor session:
   candidate owner -> internal release -> normal Ensure, asserting that the
   manual marker is unchanged and the normal owner starts.
7. Keep Test5's failed runtime as evidence until a separately authorized
   recovery/cleanup decision; do not use it as a repair fixture.

These are planning constraints only. No repair, cleanup, retry, or new real
Install is authorized by this review.
