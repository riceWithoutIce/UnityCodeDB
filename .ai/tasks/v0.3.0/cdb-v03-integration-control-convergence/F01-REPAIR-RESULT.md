# F01 repair: Manager generation-script binding

Status: F01_SOURCE_ISOLATED_CLOSED, 2026-10-28; independent targeted re-review PASS.
User decision: repair the sole confirmed review blocker F01.

## Change

The shared ProjectLocal PowerShell launch path now recognizes generation scripts,
reads the authenticated current instance and Package contract, and attaches an
explicit activated binding before selecting direct execution or the durable writer.
The binding therefore participates in the existing durable argument hash and is
forwarded unchanged by the writer. Existing script arguments remain ordered and
unchanged. Missing/current-generation mismatches refuse before dispatch. Backend
selection, epoch and generation checks remain authoritative immediately before work.

Production changes since reviewed snapshot: ProcessRunner binding producer/shared
dispatch and the immediately related watcher comment in Actions. No canonical
payload or immutable generation bytes changed. No environment or legacy fallback.

## Evidence

- STATIC_COMPILE PASS: `.artifacts/tests/candidate-handoff/integration-control-compile-08/result.json`.
  Whole Editor and test assemblies compiled; no NUnit/Unity execution.
- CONTRACT_ISOLATED PASS: `.artifacts/e/e9ee43/result.json`, 11 groups.
  New `--manager-direct-only` mode uses the actual compiled C# pure argument producer,
  actual JS/PowerShell binding readers, and actual adapter builder/probe. Eight direct
  script argument shapes accepted, four producer negative cases rejected. Missing
  binding/stale epoch still rejected; foreign environment and legacy sentinels unchanged.
- Durable route coverage is STATIC wiring only: binding precedes route choice and
  argument hashing; existing writer validates and forwards complete argv. No claim
  of a new real durable Manager interaction.
- `.artifacts/e/e9ee43/manager-input.json` records compiled assembly, producer runtime
  and harness hashes; compile manifest validates source/reference/compiler inputs.
- Original Coordinator/native/worker, public materializer, handoff and classifier
  passing batches were not rerun. No new generation was generated.

## Preserved validation failures and reassessment

- `018464`: source hash drift after watcher comment update; recompiled final source.
- `043528`: PS5 reflection host cannot load netstandard 2.1 dependency. Producer
  moved to explicitly supplied existing PS7; PS consumer remains PS5.
- `18b921`, `885d79`: reflection argument arrays retained PSObject wrappers. The
  localized cast correction was insufficient. This exceeded the nominal mechanical
  correction budget; the issue was reassessed as fixture interop rather than product
  logic, and one centralized unwrapping adapter replaced scattered reflection calls.
  No product fallback or runtime-reader behavior was altered for the fixture.
- `488b4d`: all eight cross-language contexts and the actual probe had succeeded;
  fixture incorrectly expected echoed source content. Existing probe reports path
  and line only. Expectation corrected to unique hit/path/line; final `e9ee43` passed.
- All failed receipts retained. No failure is presented as a product acceptance PASS.

## Remaining gates

Targeted independent F01 re-review PASS; see F01-REREVIEW.md. Real Unity/EditMode, Manager buttons,
Provider/MCP, F1 offline A-to-B, concurrent mutation, recovered-terminal handoff,
commit/export/consumer delivery remain NOT_RUN or retain their prior OPEN boundary.
No desktop/process control, global configuration, commit, export or delivery performed.
