# Diagnostic Package export: attempt 03 PASS

Date: 2026-10-23. Status: PREFLIGHT_PASS / EXPORT_PASS / BYTE_CLOSURE_PASS.

Subsequent authorized exact-artifact checks are now PASS: PathProvenanceOnly
and 91 focused IPC checks, each invoked once. See
[ARTIFACT-FOCUSED-CHECKS-01-RESULT.md](ARTIFACT-FOCUSED-CHECKS-01-RESULT.md).
The export-time NOT_RUN rows below remain historical; consumer and Unity gates
are still pending.

The user explicitly approved [EXPORT-ATTEMPT-03-PLAN.md](EXPORT-ATTEMPT-03-PLAN.md)
once. One prerequisite invocation and one unchanged exporter invocation completed
successfully. No retry, new commit or consumer delivery occurred.

## Source and execution

- Source commit: `e642737e3ca253e6b591d0a117a43fc6ca675a51`.
- Task checkout: `<repository-root>/.worktrees/cdb-identity-handoff-heartbeat-followup`.
- Child-local correction: exclude only the Core host Modules directory derived
  from the running host's PSHOME; retain all other PSModulePath entries.
- No persistent parent/global environment change or module installation.
- Prepared prerequisite script SHA-256:
  `987737497d9da42c1936758ea87c5612e73fa954938f56229bdddf3fad0b380b`.
- Preflight: Windows PowerShell Desktop `5.1.19041.6456`, Get-FileHash is a
  Function, system Utility module version `3.1.0.0`, loaded identity is its
  `.psd1` manifest. Exit 0, explicit PASS.
- Original exporter: exit 0, no stderr. Started `2026-10-23T06:28:43.081243Z`,
  finished `2026-10-23T06:29:07.021453Z`.

This confirms that the scoped environment correction resolves this export
blocker for the observed boundary. It does not repair or explain the Unity
heartbeat/identity-transition behavior under investigation.

## Artifact and required export gates

All artifact paths below are relative to the task checkout.

- Output root: `.artifacts/exports/lifecycle-evidence-e642737-desktop-modules-02/`.
- ZIP: `com.rice.ai-codedb.zip`, 3,470,328 bytes.
- Exact extracted Package: `review/com.rice.ai-codedb/`.
- Package file count: 667; total uncompressed bytes: 14,154,570.
- ZIP SHA-256:
  `82ab329609fe1b6f05ba7fe34a19279fd005b28a3a07c6a20c6d8d8815a18de4`.

| Gate | Result |
| --- | --- |
| Commit-stage production admission | PASS; 62 declared sources |
| Commit-stage byte closure | PASS; zero mismatches |
| Exact ZIP production admission | PASS; 62 declared sources |
| Exact ZIP byte closure | PASS; zero mismatches |
| Native build binding, original validator route | PASS in both closure passes |
| Staged/extracted complete file inventory equality | PASS; all 667 files |
| Four frozen candidate files, worktree/staged/extracted hashes | PASS |
| Primary index and protected unrelated dirty bytes unchanged | PASS |
| Additional extracted-artifact PathProvenanceOnly / focused IPC checks | NOT_RUN |
| Consumer copy/reference switch, Unity and real MCP acceptance | NOT_RUN |

Both original closure passes reported:

- Generation manifest:
  `f7ff1d0777b6d7e4daa846139b22bdf86686e7778234a2a7e8264f6d61694fbb`.
- Host-current hash:
  `c5c28d48d7e9bf2e6b2db550d63955e4b21ae2e62a0713003e5faeb48c6070b6`.
- Runtime contract hash:
  `ebf044f122f8fe878682caf5dee8ba8adb71068ea8bd8d24b5d720cee591acd5`.

## Retained evidence

- [EXPORT-ATTEMPT-03-PREFLIGHT.json](EXPORT-ATTEMPT-03-PREFLIGHT.json), SHA-256
  `96eeb687196fe2a6542ebc664e0d6d379b2034f48de33f55a30292657d33cb9c`.
- [EXPORT-ATTEMPT-03-EXECUTION.json](EXPORT-ATTEMPT-03-EXECUTION.json), full raw
  exporter stdout/stderr, SHA-256
  `ba057b042d73ec1930ed95fe6c835edf3dd42066b5629db420ce4a3c1f5c71b5`.
- [EXPORT-ATTEMPT-03-POSTCHECK.json](EXPORT-ATTEMPT-03-POSTCHECK.json), individual
  candidate hashes and preservation checks.
- Complete Package inventory: `PACKAGE-INVENTORY.json` under the output root,
  SHA-256 `3ca1944d9065ec5ee6c7206d877dd87add9879fff73bcdf5e4af55c54bfb84d1`.
- Primary index SHA-256 remains
  `74aaa666f53eb641db7452e149c0f1cc2823f3da725962a00193ab910f87fef2`.

Earlier export failure and prerequisite-check failure receipts are preserved.
No normalization, cleanup, rollback, product change or reference write occurred.

## Next gate

This bounded preflight/export envelope is complete. The exact extracted
artifact's previously specified PathProvenanceOnly and focused IPC evidence is
still pending; source-checkout PASS does not replace it. Consumer delivery and
human Unity observation remain separate later gates. This is an internal
diagnostic artifact, not a public-release or lifecycle-root-cause acceptance.
