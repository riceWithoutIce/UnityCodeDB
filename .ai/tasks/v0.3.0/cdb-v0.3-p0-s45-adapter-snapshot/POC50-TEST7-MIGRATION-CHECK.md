# Test7 Needs attention after poc.50 Package import

2026-10-28. READ_ONLY_MIGRATION_GATE_CONFIRMED; target unchanged by this check.
User supplied two Manager screenshots and requested investigation. This check
read named disk identities and direct selection/lifecycle consumers only. No
Install/Remove/Uninstall/preflight replay, process control, MCP, repair or retry.

## Findings

Package reference points to delivered poc.50; its payload manifest hash remains
289e4875a4c41ac1e0d35237299de8dbd4ed6e23dddd7cfefc01457451a1cee4.
Selected pointer and host current remain poc.48. Pointer hash is unchanged:
b1e5872dac6940f611f07bb6e120d0b3cff2ec0309607c739f1a21f35963659b.
Selected instance is 6f4f6d7fe6a2471a8ee19f62b5fed70a, Owner Identity version 2;
instance hash still 1ca4630ef630e04ebde4dcc28aa0dde64726c23ae66c70faa3e4b5f799568b0b.
Runtime and delivered Package historical poc.48 manifests both hash to
d31c2fe829041274bcf89cb6f197bbc0ae0f5c81149ebcc1a9ab3cf80b891c7f.

The poc.50 payload manifest declares poc.48 as trusted previous, not current.
AICodedbProjectIntegrationState.cs:573 routes this selection through
ValidateTrustedPreviousIdentity; line 614 says remove/reinstall and no automatic
handoff. AICodedbEditorLifecycle.cs:1571 TryRouteHistoricalRemoval blocks operational
admission; line 1615 emits exactly the previous-v2 diagnostics-only/removal text
shown in screenshot 2. Tools~/codedb-instance-engine.ps1:6407 independently reports
TRUSTED_PREVIOUS / controlled removal and reinstall / NEEDS_ATTENTION.

Thus this is the current supported migration restriction, not evidence of a new
F1/F2 adapter startup regression. Waiting for Ready is not the supported action.
Screenshot 1 shows the intermediate older product-status presentation; screenshot
2 shows the dedicated historical-removal presentation. No timing/causal UI bug
claim is made from the screenshot pair alone. UI says removal preflight passed;
that is observed display evidence, not a fresh independent ownership check here.

## Plan correction and bounded route choices

The earlier acceptance plan's direct-Install activation step overlooked this
existing previous-v2 restriction. Do not execute that step on the retained selection.
No direct Install attempt has been made or counted as failed. The F1/F2 candidate
and source/exact-artifact PASS remain unchanged; real F1 acceptance is NOT STARTED.

Recommended route: reuse Test7 through the product-supported controlled removal,
then fresh activation. Obtain a separate grant for exactly one human-triggered
Remove CodeDB Integration action. Preserve the pointer/instance/UI evidence first
(done), collect its complete original output, and stop on any failure/unconfirmed
outcome or retained-scope ambiguity. Manager reruns its own ownership/removal
preflight at execution; no manual deletion, process stop, permissive override or
automatic retry is allowed. Verify the declared post-removal state before asking
for or executing a fresh Install. Do not bundle removal success with assumed
physical cleanup or silently authorize the downstream Install.

Alternative: keep Test7 unchanged and use a separately authorized clean project.
That avoids this migration path but does not prove it passed; no new project is
needed merely because this known gate exists. User selects route. Do not expand
this acceptance into automatic-upgrade implementation or historical recovery.

## Preserved evidence and current stop

.artifacts/diagnostics/poc50-test7-previous-v2-01/result.json maps original byte
hashes to preserved pointer, instance, host current and both screenshots.
Original baseline/delivery records remain unchanged. Package source not modified.

Current status: BLOCKED_ON_PREVIOUS_V2_SUPPORTED_MIGRATION_ROUTE.
Next decision: authorize one product Remove action on Test7, or explicitly select
another baseline. No external action is authorized by this diagnosis report.
