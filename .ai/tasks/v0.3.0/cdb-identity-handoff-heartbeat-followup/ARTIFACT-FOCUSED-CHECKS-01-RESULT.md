# Exact-artifact focused checks: PASS

Date: 2026-10-23. Status: ARTIFACT_FOCUSED_PASS.

Subsequent separately approved consumer copy and reference switch completed
successfully after human confirmation that Unity was closed. See
[CONSUMER-DELIVERY-01-RESULT.md](CONSUMER-DELIVERY-01-RESULT.md).
Human Unity validation and runtime-transition diagnosis remain pending.

The user authorized continuing with the two named exact-artifact checks.
PathProvenanceOnly ran once and passed; the existing IPC harness then ran once
and passed all 91 focused checks. No exception, timeout or retry occurred.

## Exact artifact binding

- Source commit: `e642737e3ca253e6b591d0a117a43fc6ca675a51`.
- ZIP SHA-256:
  `82ab329609fe1b6f05ba7fe34a19279fd005b28a3a07c6a20c6d8d8815a18de4`.
- Package under test, relative to the task checkout:
  `.artifacts/exports/lifecycle-evidence-e642737-desktop-modules-02/review/com.rice.ai-codedb/`.
- IPC harness SHA-256:
  `ba386c74116a29458169b9a9dab1592a0788ed999ead831ba9b2e2160ec9020a`.
- Shipped Bridge SHA-256:
  `b2fe1c6564ea0bf5f386eaf40e1ca6ace7643f925203ff520ffb202500a2bfe5`.
- IPC runtime: PowerShell `7.6.5`, `.NET 10.0.11`.

The exact extracted Package matched the full 667-file inventory before and
after execution. The IPC receipt independently binds the shipped harness and
Bridge hashes. The harness generated its fixture through its existing source
extraction route, with test outputs under the review tree's own
`.artifacts/tests/s42-ipc-diagnostics/` root; no alternate harness was used.

## Results and preservation

| Gate | Result |
| --- | --- |
| Exact-commit export admission and byte closure | Prior PASS; retained |
| Extracted Package PathProvenanceOnly | PASS; one invocation, exit 0 |
| Canonical helper projections and decoding/caller bindings | PASS |
| Extracted Package IPC diagnostics | PASS; one invocation, exit 0, 91 checks |
| ZIP and complete extracted Package bytes unchanged | PASS |
| Four frozen source files unchanged | PASS |
| Protected unrelated dirty files and primary index unchanged | PASS |
| New Unity/EditMode, real services or MCP evidence | NOT_RUN |
| Consumer copy/reference switch | NOT_RUN |

The Windows PowerShell path check used the previously validated child-local
Core-module exclusion. The PowerShell 7 IPC child used its normal inherited
environment. No persistent machine/parent environment change, module install,
product change, additional export or new commit occurred.

## Retained receipts

- [ARTIFACT-FOCUSED-CHECKS-01-PATH.json](ARTIFACT-FOCUSED-CHECKS-01-PATH.json):
  raw path-check stdout/stderr and exact input binding; SHA-256
  `2d034fe2d076fb2a8063c048afb941603863583e8b0620bc62d60ba0a2652a77`.
- [ARTIFACT-FOCUSED-CHECKS-01-IPC.json](ARTIFACT-FOCUSED-CHECKS-01-IPC.json):
  raw IPC invocation stdout/stderr, runtime and harness binding; SHA-256
  `3b8658715126842e2c4a64c6d0604ac7e4dbc7b38068a7af46b691ef75db897e`.
- [ARTIFACT-FOCUSED-CHECKS-01-POSTCHECK.json](ARTIFACT-FOCUSED-CHECKS-01-POSTCHECK.json):
  final preservation and artifact checks.
- Harness receipt, relative to the task checkout:
  `.artifacts/exports/lifecycle-evidence-e642737-desktop-modules-02/review/.artifacts/tests/s42-ipc-diagnostics/3ca8fbce23da426d949024223eefe7e8/receipt.json`;
  SHA-256 `885dbec2c5c6238fbc5e0d18c3143d7e3d8bd21a94a51497c2577654b9f75f12`.

## Next boundary

The named source/export/artifact prerequisites for this diagnostic candidate
are complete. A later consumer delivery requires an explicit reference-switch
envelope and confirmation that the target Unity Editor is closed before any
copy or manifest/lock write. This result does not authorize that switch.

The original purpose remains additional attributable reconcile evidence for
Ready/Unconfirmed/Needs attention/Starting transitions. Focused isolated IPC
checks do not identify that runtime root cause or prove the diagnostic Package
has been accepted by Unity. Earlier human EditMode evidence retains its stated
attribution and limitations; no new Unity result is claimed here.
