# Prospective pre-child admission repair result

Date: 2026-10-26.
Status: `FOCUSED_HARNESS_PASS / REAL_LIFECYCLE_NOT_RUN`.

## Snapshot and scope

Checkout: `<repository-root>/.worktrees/cdb-v03-install-quarantine-admission`.
Branch: `codex/install-quarantine-admission`.
Base: `d84b5ca88b1adb57748b2988aa79cc9c7e6e8be9`.
This is an uncommitted source snapshot, not a delivered Package or release.

The repair covers the prospective Coordinator service-mismatch branch before
child admission. Candidate-to-normal ownership handoff was subsequently added
as the explicitly bounded next slice; its result is recorded separately in
`HANDOFF-RESULT.md`. Existing UNKNOWN records, admission readers and
heartbeat/Manager design remain outside both repairs.

## Implementation

- `com.rice.ai-codedb/Tools~/codedb-project-supervisor.mjs`: the exact mismatch
  branch may certify NO_CHILD only for a running/admitted operation with UNKNOWN,
  null child and no child_execution. It persists
  `COORDINATOR_PRE_ADMISSION_FAILURE` at that boundary. Existing execution
  evidence remains unchanged. Publication failure restores the in-memory UNKNOWN
  and prior error_code; the original configuration-mismatch error still fails
  the command. No generic finish/recovery inference was added.
- `com.rice.ai-codedb/Tests~/test-codedb-project-supervisor.mjs`: the existing
  disposition fixture now carries the mismatch through failure/persistence and
  exercises existing-child, conflicting-phase, legacy and publication-failure
  guards. It retains the admission-error fixture separately. Synthetic instance
  fixtures include the stable manifest decoder required by the current wrapper.
- Task-local `run-prechild-consumer.ps1` and `test-prechild-consumer.ps1`: exercise
  the producer records through the existing locked production entry point
  `Assert-ProjectInstallExecutionAdmission`. OS observations and retained-instance
  closure are synthetic; no Provider, Unity or MCP is started.

## Validation

| Check | Result and evidence boundary |
| --- | --- |
| Node syntax, both changed MJS files | PASS; checked again during finalization |
| Windows PowerShell 5.1 parse | PASS for instance engine, materializer, strict JSON and manifest-contract dependencies, and both new task scripts |
| `git diff --check` | PASS |
| `--s32-disposition-fixture` | PASS from the completed repair run; retained without another behavioral rerun |
| Coordinator readiness-timeout focused test | PASS reported by the preceding repair run; not rerun or upgraded to real-runtime evidence |
| Producer to locked Install admission | PASS, 12 checks, HARNESS; original receipt inspected and all six recorded source hashes revalidated during finalization |
| Full `coordinator-readmission` filter | NOT PASS; affected route paused at the existing short-lived PowerShell child identity/recovery fixture limitation reported by the repair run |
| Independent Verifier | NOT RUN |
| Exported candidate, Unity compile, real Install/lifecycle, target-client MCP | NOT RUN |

Retained producer/consumer receipt:
`.artifacts/tests/s32-install/repair-prechild-consumer-05/consumer-result.json`.
Its adjacent `manifest.json` binds the Node executable, Windows PowerShell 5.1,
source hashes and task-owned output/temp/local roots. Evidence level is HARNESS;
the result is not a real Fresh Install.

The 12 checks establish that the newly certified failed pre-child operation and
existing ready NO_CHILD operation are admitted, while the original command stays
failed. Publication failure, missing legacy disposition, missing child evidence,
conflicting NO_CHILD, explicit historical UNKNOWN, incomplete terminal output and
hidden pending history remain refused. Producer input bytes remain unchanged.

The broader readmission failure is not attributed to this repair and is not
hidden by the focused PASS. No further fixture repair, unchanged rerun, timeout
increase or fallback was attempted during finalization. The initial nested
PowerShell parse invocations expanded variables in the outer shell and failed
before parsing the target files. Correctly quoted Windows PowerShell 5.1 parsing
then passed all six files; those invocation errors are not product assertions.

## Frozen source identity

The table below is the pre-handoff producer/consumer receipt identity. The
engine changed in the subsequent handoff slice; current hashes and its receipt
are recorded in `HANDOFF-RESULT.md`.

SHA-256 values below match the inspected consumer-run manifest:

| Package-relative file | SHA-256 |
| --- | --- |
| `Tools~/codedb-project-supervisor.mjs` | `4b3e1eb697922f29a65f56fcbcdcab5a6f0c07b4a259196fe4c437dc7f0659cc` |
| `Tests~/test-codedb-project-supervisor.mjs` | `6bd528c2d58eec40f334c6e0c5411406783dd633f75ab871d87eaedc8e1a5c56` |
| `Tools~/codedb-instance-engine.ps1` | `530d1c3b63e595788b5ab7baf2748ece593f9eeaca6d14c714a0c2d7e03bd2b7` |
| `Tools~/materialize-codedb-host-payload.ps1` | `70d94d2d7fc57ca7dbe92ceed3395a59af10df7177c565374e3ecd31c1949b1d` |
| `Payload~/AIWork/codedb/shared/codedb-strict-json.ps1` | `cf30671af81fdf06be2a45be2749e35667032324c40005e59ab516aa853e42a4` |
| `Payload~/AIWork/codedb/shared/codedb-instance-manifest-contract.ps1` | `1475c473e5fba702841caf1d8973c6e9af0bd3330d5dabee46c8189adfa94eb2` |

Task script hashes at finalization:

- `run-prechild-consumer.ps1`:
  `ac1539a38c97d55ef35af114e59bd5c54049872d244c68f7e8ddf8607dd77e0e`.
- `test-prechild-consumer.ps1`:
  `09643fea82862f95606e10af9ffebd183b3101307642bd0c80f583aa3313136e`.

## Handoff and remaining gates

The source diff was inspected in this session; this is not independent Verifier
acceptance. No Package delivery, external project mutation, Unity operation,
Install/Uninstall/Fresh Install, commit, push or release occurred in finalization.
Unity does not need to close for this source/documentation stage.

Do not replay Test3 Fresh Install solely because these regressions passed. Its
already retained UNKNOWN history lacks the new execution-boundary certificate
and remains unresolved. The supported existing-history disposition still needs a
separate agreed route before a real lifecycle attempt. Preserve the existing
records and earlier results.

The next review can freeze this narrow snapshot and check the original producer
finding plus adjacent admission regressions. Candidate export/delivery and human
Unity lifecycle acceptance remain separate gates. This result does not close
Manager state fluctuation, response identity, long-term stability or release
readiness.
