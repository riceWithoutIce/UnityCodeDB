# Test7 controlled removal result

2026-10-28. Status: REMOVE_INTEGRATION_PASS_INSTALL_PENDING_EDITOR.
User requested handling after the concrete controlled removal -> verify -> Install
proposal. That authorizes the bounded group, including one downstream Install;
no repeat Install approval is required when the Editor prerequisite is satisfied.

Native-window inspection found no Test7 Editor window (another Unity project's
window was present and not operated). No Unity was launched. Removal used the
exact delivered Package's public backend entry, not UI automation or manual
deletion. Materializer hash matched the exact frozen extraction:
c22f64a79ba99a0742da28eafecd9f9f24fe89e6e769692e58f804df64d461f6.

One RemoveIntegrationPreflight returned AVAILABLE, exit 0. One RemoveIntegration
carried its fresh authenticated handoff, ConfirmedProjectMutation and unique
origin action/operation IDs, no fixture/bypass flags. It completed 02:10:19 UTC
(10:10:19 Beijing), exit 0, UNINSTALLED, COMPLETE,
reason INTEGRATION_REMOVAL_COMPLETE, cleanup PENDING, mutation scope instance_activation.
Action ID: 388b2c8c5133447680afbada5826dd3c.
Operation ID: 90377a5186ab45b9aac924f442babae7.
Elapsed about 100 seconds; no timeout, retry, failure or process termination.

Post-removal read-only checks passed:
- desired state UNINSTALLED; cleanup PENDING, not physical cleanup COMPLETE;
- current and last-known-good instance pointers absent;
- managed codedb-codedbtest-7 MCP registration absent;
- old poc.48 instance remains and its manifest hash is unchanged;
- HLSL A probe hash is unchanged; manifest/lock still select delivered poc.50.

Evidence root: .artifacts/operations/poc50-test7-migration-01/.
Raw stdout/stderr, preflight/removal process receipts, and
post-removal-verification.json are retained. Original old-identity screenshots
and pointers remain in .artifacts/diagnostics/poc50-test7-previous-v2-01/.
No general process scan/control, runtime hand edits, real MCP query or user-source
changes occurred. Historical instances/indexes are retained, no cleanup authorized.

Install attempts: zero. Current prerequisite is human open of Test7 using the
chosen Editor. Manager-based installation must provide the real Editor identity
and Supervisor candidate handoff; do not manufacture a lease or silently replace
the agreed normal Editor path with headless execution. Once opened, inspect
Uninstalled/Not installed, then perform the already authorized single Install.
Stop on failed/unconfirmed outcome, retain full output, no retry. Real baseline A
and offline-change B acceptance remain unrun, as do full R4 and release gates.
