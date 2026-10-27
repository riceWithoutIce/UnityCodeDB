# Test6 cleanup observer delivery

Date: 2026-10-27 (Asia/Shanghai).
Status: DELIVERY_PASS / HUMAN_COMPILE_AND_CACHED_READY_PASS /
BOUNDED_CLEANUP_OBSERVER_PASS.

Authorization: user approved Test6 delivery/Unity acceptance, then explicitly
confirmed Test6 was closed and delivery could proceed. Unity operation remains
human-owned.

## Candidate and destination

- Candidate commit: `5218091daee807a0000866987c553c2a898b8792`.
- Package tree: `4351b0a5ca946bde8ca53a4d336a17fdfb9ebf83`.
- Package `0.3.0-preview.5`; unchanged immutable generation `poc.46`.
- ZIP SHA-256:
  `2ae9323583efb8ca866014e44c6ac815a56bd53192443ab7e9964c6df76cbc35`.
- Project: `G:/RiceProgram/Test/CodedbTest/CodedbTest_6`, Unity `2022.3.62f3`.
- New Package:
  `G:/RiceProgram/Test/CodedbTest/Packages/5218091-cleanup-observer/com.rice.ai-codedb`.
- Both references now:
  `file:../../Packages/5218091-cleanup-observer/com.rice.ai-codedb`.
- Previous reference retained in exact file preimages:
  `file:../../Packages/shutdown-diagnostics-01/com.rice.ai-codedb`.

## Execution and preservation

One preflight and one execution, no failure/retry. UTC:
`2026-10-27T06:52:15.479Z` to `2026-10-27T06:52:21.833Z`.

Source, ZIP, new destination and all 738 files matched the frozen inventory.
The only consumer writes were the new Package directory and an exact single
reference-string replacement in each of manifest and lock. Other JSON values,
formatting and encoding are preserved; relative-path resolution was verified
against the new destination.

Named project binding hashes were unchanged during delivery:

- `.codex/config.toml`, Unity version, current/last-known-good pointers,
  desired state, current instance manifest and Test6 marker probe.
- Current instance `649381f080514f1d85776391ff528f19`.
- Activation epoch `29c8a0500e0244febe3fccf23fc0e2c4`.
- Current pointer SHA-256:
  `ca9602cea2fc2cb7ff3827d16efc4eb5ee29fdba2753018615459d472f991695`.
- Desired state remains `INSTALLED / PENDING`.

The previous Package contains one Unity-generated test `.meta` absent from the
738-file frozen candidate. That old directory is retained unchanged. This is
recorded inventory drift in the prior consumer copy, not a new product source
change. The only shared production file differing between those two Package
copies is `Tools~/codedb-instance-engine.ps1`.

Receipt and exact manifest/lock preimages:
`.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/delivery-test6-01/`.
Pre/post SHA-256 values and write order are in its `receipt.json`.

No runtime file, lease, old Package or probe was modified or deleted. No
Unity launch, process scan/control, real Install/Uninstall, Repair, Restart,
MCP or board/push operation was performed.

## Next human gate

Open the existing Test6 manually; allow import/compilation and Manager's normal
background reconcile. Report compilation errors and the Manager state.
This is an existing installed integration: Ready is expected rather than Not
installed. Do not click Install/Repair/Restart/Uninstall at this checkpoint.
If an anomaly appears, preserve the first error/output and stop operations.

After the human compile/Ready report, collect one bounded read-only observation
of the new cleanup-scheduling result and its stage/code, with explicit
attribution to this Package. `RetainedOnly` versus `RetirementPending` depends
on actual authority; do not force either expected disposition from historic
state. `PENDING` may remain legitimate and must not be rewritten to COMPLETE.

No new lifecycle cycle or repeated Install is needed merely to exercise this
observer. A later lifecycle step is admitted only from the observed state and
the agreed user path. Delivery/Ready alone cannot close physical cleanup,
Supervisor handoff, shutdown hang or release acceptance.

## Human import report and bounded read-only observation

The user reported no compilation errors. Screenshot
`codex-clipboard-315563d2-5570-44f4-8e54-086acb01697f.png` shows
`CodedbTest_6 · Ready`, Package `0.3.0-preview.5`, and explicitly cached
readiness. Background cleanup is `Not checked` in that cached display. The
screenshot alone does not establish a new cleanup check.

Read-only inspection then found an already completed automatic
`materialize:Probe` operation. No command, IPC, MCP, refresh or lifecycle action
was invoked by the inspection.

| Field | Recorded value |
| --- | --- |
| Operation ID | `bc1c7b2990244d5fb3c692083a7e2a0b` |
| Start UTC | `2026-10-27T07:05:38.700Z` |
| Complete UTC | `2026-10-27T07:05:47.434Z` |
| Exit / stderr | `0` / empty |
| Timeout / output overflow / drain incomplete | all `false` |
| Product state | `READY` |
| Cleanup state | `PENDING` |
| Cleanup disposition | `RetainedOnly` |
| Observer inputs | 48 |
| Detail / error_code / error_phase / error_type | all empty |
| CLEANUP_DIAGNOSTIC marker | absent |

Persisted child execution arguments name the new candidate's
`Tools~/materialize-codedb-host-payload.ps1`. On-disk engine, materializer,
Supervisor and Editor lifecycle hashes match the frozen candidate inventory.
Both manifest/lock references still match the delivered Package. The selected
instance, epoch, desired state and pointer hash remain the delivery baseline;
the pointer also remained byte-stable through the capture.

Capture UTC: `2026-10-27T07:07:53.263Z` to `07:07:53.270Z`.
Original operation SHA-256:
`9af5cacf2750f21dd3ec12ba98a5e38feb8ed617c8897dbc57660d161d7a7156`.

Retained evidence:

- `.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/test6-observation-01/operation.json`
- `.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/test6-observation-01/summary.json`

This supports the narrow real-consumer result: this candidate's observer
classifies the preserved Test6 state as `RetainedOnly` without degrading to
`Unresolved`. `PENDING` remains valid retention; it is not physical cleanup
completion and does not authorize deleting retained instances or holders.

The attribution is persisted child-path evidence plus on-disk source hashes,
not an attestation of loaded Editor assemblies or formal MCP response identity.
No long-term repeated-cleanup prevention, UI stability, shutdown fix, complete
Supervisor retirement, fresh Install cycle or release readiness is claimed.

## Closure

This task is closed for the observer repair and Test6 bounded evidence scope.
The candidate is committed, exported, delivered, imported without compile
errors, and observed as `READY` / `RetainedOnly`. Remaining lifecycle,
shutdown, formal MCP identity and release gates stay as separate follow-up
tasks and are not reopened by this closure.
