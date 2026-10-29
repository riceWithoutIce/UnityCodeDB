# F2 bounded follow-up result

Status: F2_REPAIRED / STATIC_COMPILE_PASS / COMPOSED_LIFECYCLE_FIXTURE_PASS /
REVIEW_PENDING. F1/F3/F4 were not reopened.

The synchronous reconcile observation owner now hands management observation and
removal preflight reads to an attempt-owned completion handoff. The lifecycle
worker returns at the absolute 15000 ms attempt boundary; its already-owned
ProcessRunner may finish its own output drain in the background. Revision,
deadline, selection and identity guards prevent that late worker from publishing
product, runtime, lease or lifecycle facts. The read-only ProcessRunner,
maintenance command ownership, lease and shutdown paths were not changed.

AICodedbObservationAttempt.RunRead is used for the synchronous reconcile's
management read and awaited removal preflight. Passive refresh already used the
same completion race. A cancelled/expired worker's exception is observed by a
continuation and cannot become an unhandled task or late publication. Existing
mutation Upgrade/Ensure ownership remains outside this observation read handoff.

## Composed evidence

Final source was compiled by the task-owned pinned Unity compiler/reference
manifest inside `f2-08` (`transport-host.ps1 -F2`). The actual fixture ran the
compiled lifecycle code with production Bridge, production Supervisor IPC and
production PowerShell classifier. It retained the selected instance and
coordinator identities from the owned fixture.

Checks passed:

- normal production IPC observation → lifecycle removal preflight → final Ready;
- classifier delay plus preflight delay exhausted the shared attempt at
  15007.0 ms, returned false and displayed ObservationUnconfirmed;
- selection activation epoch changed while delayed preflight was running;
  final publication rejected the late result and displayed unconfirmed.

Receipt: `.artifacts/tests/cdb-v03-ready-observation-deadline/f2-08/consumer-result.json`.
First F2 compile failure (`f2-01`, missing RuntimePlatform) and earlier failed
fixture runs (`f2-02` through `f2-06`) remain in place. They are not relabeled.

## Boundaries

The fixture injects lower installation facts and coordinator state and uses an
Application-only managed Unity shim. Unity callback scheduling, Play/reopen,
real machine prerequisites, real Provider/MCP, Test8, consumer acceptance and
release gates were not run. It exercises production IPC and classifier, not a
native Unity Editor process. The direct-fallback branch was not separately
composed in this final run; the production IPC composition is the accepted F2
route for this fixture.

No commit/export/delivery/reset/clean or external process control occurred.
Only owned isolated children ran and were authenticated/stopped. The Coder is
stopping here; no Verifier was started.
