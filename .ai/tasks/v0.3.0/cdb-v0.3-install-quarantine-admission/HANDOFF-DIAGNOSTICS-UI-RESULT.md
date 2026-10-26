# Install handoff diagnostics and retained failure display result

Date: 2026-10-26. Status: PACKAGE_SOURCE_AND_OFFLINE_CHECKS_PASS /
EDITOR_TESTS_NOT_RUN / SUCCESSOR_ROUTE_REASSESSMENT_REQUIRED.
Authority and scope: HANDOFF-DIAGNOSTICS-UI-TASK.md. Base remains
eee0e3a51fc821d4700722ab959272fabed89e09; this is an uncommitted scoped diff,
not an independent Verifier admission or a release/delivery snapshot.

## Changes

The Package handoff emits an allowlisted bounded structured observation before
rejecting missing, malformed or mismatching returned status. Expected/observed
fields, rejected fields, parse-failure flag and stdout/stderr character counts
are recorded. Raw output/parser messages and nested, long or path-like values
are not serialized into that observation. Diagnostic projection does not grant
permission: original strict string/boolean checks and watching-only acceptance
remain. No new worker-ready or process-liveness guard was added.

Manager conflict restoration retains a complete, authenticated, same-action
failed terminal in the display-only InitialCommandResult. The existing output
and Copy output path can use it, while the conflict remains unresolved.
ActivityPanel displays the known failure with a separate unresolved-ownership/
effects warning. It does not release the index, clear pending SessionState,
complete recovery, authorize another change or manufacture a successful result.
Missing, foreign, unauthenticated, nonterminal, incomplete and successful results
are excluded from this new failure-display path. Existing competing-authority
checks and TryCompleteRecovery/TryStart/Clear gates are unchanged.

Direct consumer map: strict native return -> Package handoff checks/diagnostic;
journal HistoricalResult -> conflict session InitialCommandResult -> existing
SelectDisplayResult -> ActivityPanel summary/output/footer. Diagnostic JSON is
additive command output, not a new identity or admission record. Original command
receipts, journal schemas and immutable runtime records are not rewritten.

## Evidence

| Check | Result | Receipt / limitation |
| --- | --- | --- |
| focused handoff HARNESS | 62 PASS | .artifacts/tests/candidate-handoff/handoff-09/result.json; native watch/process/Provider observations synthetic; no real services |
| affected pre-child producer -> locked Install consumer | 12 PASS | .artifacts/tests/s32-install/handoff-prechild-consumer-03/consumer-result.json |
| C# Editor and test assemblies | STATIC_COMPILE PASS | .artifacts/tests/candidate-handoff/manager-compile-01/result.json; existing compiler/references hash-checked; no Editor or test execution |
| PS5.1 parsing | PASS | engine and handoff fixture; final fixture also parsed/executed by handoff-09 |
| Package PathProvenanceOnly | PASS | path check and canonical instance-helper/real caller bindings |
| git diff --check | PASS | scoped final source |
| immutable Payload diff | NONE | predecessor files/manifests unchanged |
| seven Manager conflict restoration cases | NOT_RUN | added in ManagerUiTests; fixture requires the real synchronous Unity Editor main thread |
| Unity UI / real Install / MCP / long-term stability | NOT_RUN | no consumer delivery, process control or retry |

The 62 checks include strict rejection of boolean string/number coercion, nested
fields, malformed/missing JSON, wrong/attached/exclusive owners, pending/building
under the unchanged contract, candidate failure and postcommit stable-probe
failure. They also check diagnostic bounds/redaction and preservation of unknown
effects. This combines changed pure checks (L0) and their direct convergence
consumer (affected L1); it is not proof of the immutable producer's behavior.

Existing tools were reused for compilation only. No environment install or
fallback was introduced. Manager runtime tests were not substituted with fake
SessionState or a surrogate main thread.

Receipt SHA-256:

- handoff-09/result.json: 30a1672d04e27575f321eb91a03534fb23f29655664e4533f5cfe9361f9875af
- handoff-prechild-consumer-03/consumer-result.json: ecb9c5acbe00698c28a7eb2ace486b0f6e43f28fa05b01635781ee0fc4cd67af
- manager-compile-01/result.json: e742718057fa8214fc3144aafb4e002108024aa95254460528b29660c383b5c4

## Preserved correction history

Earlier investigative edits to legacy and poc.44 watch-manager bytes caused
handoff-06/07 source-hash failures before candidate assertions. These failures
are preserved; the edits were fully withdrawn, with no manifest rehashing.
They are not product-root-cause evidence. The immutable boundary was restored
before the passing handoff-08/09 runs.

handoff-08 passed 62 checks. Path provenance then rejected a synthetic absolute
path literal in the test fixture. It was changed to an equivalent assembled
fixture value, followed by final handoff-09 and provenance PASS. The earlier
receipts were not overwritten. Routine command-quoting/patch-context corrections
did not change the product contract or real project state.

## Open cause and next route

Test4's retained failure proves that normal handoff failed after candidate
verification. Its actual returned status JSON was not retained, so the precise
rejected field is still unknown. Do not claim pending/building caused it or that
the real installation issue is now fixed.

Source inspection found an immutable watch-manager shortcut that bypasses
RequireNewOwner and a watching-only start check differing from Coordinator
launch readiness. Caller-only relaxation cannot fix that producer/consumer
boundary. HANDOFF-SUCCESSOR-PROPOSAL.md gives a bounded successor route, preserving
poc.44, ownership refusal, historical effects and the existing identity authority.
That generation/identity scope is outside the current Package/UI-only envelope.

No commit/export/delivery or Test4 retry was performed. No historical cleanup,
primary checkout edit, Unity/MCP/Provider launch or live runtime scan occurred.

## Scoped source SHA-256

| File (under com.rice.ai-codedb) | SHA-256 |
| --- | --- |
| Tools~/codedb-instance-engine.ps1 | 18f4f41305b26c6b892b52dbde60cea50f9c4f3c2c8eefb75f584eba0f818c6f |
| Editor/AICodedbManagerWindow.cs | 8e51fe7cafa68366f07010218aec8b3e3ebca9d30eb7ff245097809ba1733123 |
| Editor/AICodedbActivityPanel.cs | 68b1ff293887930c8a224649d2a9dd6ccc47967217c9dacb305f4e1d7e04f208 |
| Tests~/test-codedb-candidate-watch-handoff.ps1 | 308b27a836cbb3eb67f06d98525dcbd7571843c5363d94afaaaca157791e16cd |
| Tests/Editor/AICodedbManagerUiTests.cs | fcab13dff06cbae32f6a4465f06b35e5011156430ba9c12d19b3eff3ccabff3b |
| Documentation~/v0.3.0-p0-host-action-execution.md | d13ebb1b864d081fff84016e0113c40a686a4c744cd44da363e3f64ad5d6fd65 |
