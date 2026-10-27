# Fixed handoff candidate delivery to Test4

Date: 2026-10-26. Status: COMPLETE / DELIVERY_PASS.
Authority: the user accepted the proposed CodedbTest_4 route and reported that
the project was created and closed, responding to the concrete artifact and
delivery proposal in HANDOFF-REAL-ACCEPTANCE-PLAN.md. Continue the agreed delivery
without another confirmation. No new commit/push grant is inferred.

Candidate 8f8971dd8ac5e940ecf70d53dbc2781dcd4f0c52; Package tree
423c60ae97c54306c99ff881a9d92af112b9af79; ZIP SHA-256
9e599f4df559b4d38916fb551ada1848674db0d81155d2633faba38b2de8087d.
674 exact artifact files. Prior export/production/byte closure and 54 extracted
artifact HARNESS checks PASS. Preserve their original receipts and failures.

Project is `<external-test-root>/CodedbTest_4`, Editor 2022.3.62f3.
Current read-only preflight: Assets/Packages/ProjectSettings present; no CodeDB
dependency, AIWork, .codex or Temp/UnityLockfile. This corroborates the human
closed-Editor prerequisite; no process scan or Editor launch/stop is performed.

Preimage SHA-256:

- manifest: 5e9e9601dc2749a734a4e8f9bebfca0a3b12a8e6842784c5bf0575e0e26d15e1
- lock: 2e64daa498edb8d35f9773c45b069a853d71d3364f3d48b6e13c60a8b1f0edf6
- ProjectVersion: b51164d22c4d2716ba8aee7f0b59d6b7dd0efa8552fd1db2a8c3b123fae3a1ec

Writes: one new directory under external test root,
`Packages/8f8971d-v03-watch-handoff/com.rice.ai-codedb`; CodeDB dependency only
in Test4 Packages/manifest.json and packages-lock.json. Reference in both:
`file:../../Packages/8f8971d-v03-watch-handoff/com.rice.ai-codedb`.
Preserve unrelated JSON bytes, Editor metadata, old projects and Packages.
No runtime/registration/probe writes, dependency installation or testables edit.

Use deliver-handoff.cjs with the external test root passed at execution, not
embedded in the script. One read-only preflight, then one delivery. Backups and
journal under owning worktree
`.artifacts/tests/install-handoff/delivery-8f8971d-CodedbTest_4/`.
Require absent destination and evidence roots; reject redirects/preimage drift;
verify complete copied inventory against frozen commit; record exact writes.
On failure retain partial effects and stop; no automatic rollback or replay.

Budget: STANDARD_30M. No Unity/MCP/process control, Install/Uninstall, historical
reset, deletion, merge/push/tag/release or board updates. Human opening and
functional acceptance are downstream steps, not implied by file delivery PASS.
