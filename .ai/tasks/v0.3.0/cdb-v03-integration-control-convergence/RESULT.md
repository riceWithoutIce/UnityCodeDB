# Integration control convergence: stable Coder result

Date: 2026-10-28. Status: CODER_STABLE_AWAITING_REVIEW.
Checkout: G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission.
Branch: codex/install-quarantine-admission.
Base: aa427186371348aba2f91f2e8b320006557c4afe. No new commit.

## Result and changed responsibility

The Package backend now owns integration classification and plans. Management
observation and confirmed removal do not require constructing a runnable selected
Supervisor. Node retains IPC/serialization/runtime ownership; C# validates binding,
publishes the Editor lease and follows the returned plan. Manager uses independent
bound facts. Replaced route bodies and retained compatibility entries are inventoried
in BRANCH-INVENTORY.md; previous user/task files remain untouched.

Explicit execution binding crosses candidate/activated management, Coordinator,
native launcher, worker and builder. It cannot derive output authority from inherited
environment. Candidate binding has no fabricated activation epoch. After activation
commit the existing authenticated handoff releases the candidate-bound normal owner
and starts a normal owner with committed binding, before stable-entry verification.
Postcommit failure retains commit/effects and names the actual failed phase.

Public-entry testing also exposed a related classification gap: a committed v2
selection before first Supervisor startup was passed to the v1 removal reader.
Removal now derives v2 identity with the existing exact decoder and treats an absent
Supervisor namespace as empty evidence. Existing selection, activation, holders,
unknown-namespace refusal, preflight fingerprint and lock-time admission remain.

## Evidence and exact limits

Artifact paths are relative to the checkout, not the Package. Relevant source hashes
are frozen in SOURCE-SNAPSHOT.json. No real consumer/registration/Unity/MCP operation
was performed in this implementation phase.

| Receipt | Result and evidence level |
| --- | --- |
| .artifacts/e/8cb85a/result.json | 11 groups PASS, CONTRACT_ISOLATED. Child-owned actual Coordinator CLI -> native daemon -> PS worker -> builder with synthetic Provider/lease. Exact inputs in EXECUTION-BINDING-RESULT.md. |
| .artifacts/i/4a6b7b02/result.json | 9 groups PASS, CONTRACT_ISOLATED. Public on-disk materializer + production transaction engine; precursor poc.51 Install, migration classification, refusal of implicit upgrade, common historical Remove, explicit Fresh Install, distinct instance/epoch, independent runtime evidence, wrong epoch rejection and failed candidate effects. 11 calls; Provider not executed. |
| .artifacts/tests/candidate-handoff/integration-control-handoff-02/result.json | 62 checks PASS, HARNESS. Existing transaction/handoff with synthetic native observations; candidate then committed binding order, stop/start failures, unproved effects, invalid readiness, stable-entry failure and committed-handoff failure. |
| .artifacts/tests/integration-observe-01/result.json | PASS, CONTRACT_ISOLATED. Actual Node CLI management observe without selection/daemon, then authenticated Supervisor IPC observation with synthetic Coordinator/materializer. No maintenance-operation admission. |
| .artifacts/tests/integration-plan-01/result.json | 21 checks PASS, HARNESS. Actual backend classifier with synthetic lower facts: repeated Ready + RetainedOnly/None/unknown cannot schedule retirement, retirement authority separate, missing runtime preserves commit, contradictory selected/uninstalled rejects. |
| .artifacts/tests/candidate-handoff/integration-control-compile-06 | PASS static Editor and test assembly compilation against existing manifest-bound Unity references, after removing unused Actions fallback helpers. Unity/NUnit was not executed. |
| .artifacts/tests/integration-control-final-checks-02/source-snapshot.json | Final PS AST for changed parent scripts; source hashes; existing immutable generation changes = 0. Changed parent Node files and harnesses also passed node --check; git diff --check passed. |

Read-only package closure command passed:

```powershell
& com.rice.ai-codedb/Tests~/test-codedb-package-release-closure.ps1 `
  -AdmissionProjectRoot .artifacts/i/generation-admission-52-final
```

This admission root is logical and is intentionally not created. Production payload
admission file_count=71, source_count=71, mismatch=0; native VerifyOnly passed for flat
and generation copies. No regeneration occurred during final verification.

- Package: 0.3.0-preview.5; generation: poc.52; sequence: 52.
- Generation manifest SHA256: b53deb86a3a908cd15cf5088069a53984527e729335b26d4979522d80f74ef91.
- host-current SHA256: 18644669089f6423857d376ccf9d320f0e8f06acc0d6267e1ec90890304d67b3.
- Runtime contract SHA256: e8da93a6df9043be27ac0a450455aff770fef8eb7b49f2c981debe429c3d43c7.

## Frozen scenario coverage

| INTERFACES scenario | Current evidence boundary |
| --- | --- |
| 1 First Install | Public-entry CONTRACT_ISOLATED PASS. |
| 2 Previous/migration + management removal | Public-entry CONTRACT_ISOLATED PASS, including no Supervisor namespace. No runtime admitted merely by observing. |
| 3 Logical removal then separately confirmed Fresh Install | Public-entry CONTRACT_ISOLATED PASS; old removal intent retained/inert, new selection distinct and unrelated registration preserved. Synthetic run, not real lifecycle acceptance. |
| 4 Selection/target/holder changes | Existing lock/fingerprint/holder guards preserved; wrong runtime epoch and stale execution binding reject. New end-to-end adversarial concurrent mutation run NOT_RUN. Review this existing guard wiring, do not describe it as a new runtime PASS. |
| 5 Explicit context and foreign environment | Child actual process-chain CONTRACT_ISOLATED PASS. |
| 6 Failed candidate/handoff | Public failure effects + HARNESS handoff rejection PASS; no selected unverified candidate. |
| 7 Committed activation with later failure | HARNESS PASS for stable-entry and activated handoff failure. |
| 8 Terminal vs handoff | Original command/action readers preserved; observation records these NOT_EVALUATED rather than inferring them from commit/runtime. Existing transport/NUnit sources compile. New real recovered-terminal + unconfirmed-handoff run NOT_RUN. |
| 9 Ready + intentional retention | Classifier HARNESS PASS and reader NUnit source compiled. Actual Unity long-duration behavior NOT_RUN. |
| 10 Reopen + offline A-to-B | Child synthetic actual process-chain evidence only. Real F1 gate remains OPEN; cannot close it with this implementation result. |

## Preserved failure receipts and bounded corrections

- Public entry .artifacts/i/2eb46390 failed before mutation because fixture root did
  not match the reviewed 32-hex fixture layout; fixture layout corrected once.
- .artifacts/i/834099b7 failed in the archived predecessor activation callback: the
  harness invoked the public script inside an extra script scope. Dot-sourcing into
  the top-level -File runner restored actual entry scope; no production callback or
  old generation patched to accommodate the fixture.
- .artifacts/i/e9612bc7 then exposed the v2-without-Supervisor historical removal gap.
  One directly related production correction produced final 4a6b7b02 PASS.
- Handoff run integration-control-handoff-01 failed at the old three-call expectation.
  It was corrected to four watch calls (candidate/activated) plus stable probe;
  integration-control-handoff-02 passed. Product order was not weakened.
- Child failures/corrections are preserved in EXECUTION-BINDING-RESULT.md.

## Next gate

Update 2026-10-28: independent review found sole blocker F01; user authorized its
repair. F01-REPAIR-RESULT.md and F01-REREVIEW.md supersede the historical pending
review text below. Targeted re-review PASS, F01 closed at source/isolated level;
real acceptance and handoff boundaries remain unchanged.

GUARDED independent review is outstanding. Only one coder was authorized, so no
Verifier has been started. Review this stable snapshot and existing evidence once;
return prioritized findings together to the user. In particular assess shared
admission, historical compatibility and the explicit unrun boundaries above. Do not
silently rerun unchanged tests or promote these results to live acceptance.

No commit, push, export, Test7 delivery, global configuration change or Release was
performed. Real Unity/EditMode/MCP, consumer delivery and F1 need their own authorized
gate. Random exit hang, Play latency and MCP response identity are unchanged scope.
