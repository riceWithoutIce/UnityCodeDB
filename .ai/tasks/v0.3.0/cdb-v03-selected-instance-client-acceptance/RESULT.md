# cdb-v03 selected instance client acceptance

Date: 2026-10-27 (Asia/Shanghai).
Status: **FUNCTIONAL_PASS / RESPONSE_IDENTITY_LIMITED / POINTER_STABILITY_NOT_PROVIDED**.

The target Test6 session reported the authorized bounded sequence exactly once:
one `codedb_status`, followed by one fixed `codedb_text_search`. No retry,
refresh, reconnect, lifecycle operation or extra CodeDB call was reported.
This result is attributed to the selected instance shown in the status response,
`649381f080514f1d85776391ff528f19`, and generation `poc.46`.

## Calls and outcomes

### Status — PASS

Tool namespace reported by the target session:
`mcp__codedb_codedbtest_6__codedb_status`.

Parameters: `{}`. The complete response was supplied by the user and had
`isError=false`. It reported:

- wrapper ready for instance `649381f0`;
- Package `0.3.0-preview.5`;
- selected generation/payload `poc.46`, sequence `46`;
- generation manifest
  `fcf62785e22adf18068c16483e17d5318f50cc09cf291ac79c6d215313e96c58`;
- policy enabled, Editor demand online, automatic refresh active;
- lifecycle reason `READY`;
- Watch coordinator `ready`, watcher generation `poc.46 (current)`;
- Provider executable/config, Provider index, shader adapter manifest present;
- tool profile `Discover Read only`.

The response did not include formal `project_identity`, `instance_id` or
`activation_epoch` fields. The instance identity is visible in the wrapper and
active-provider path, but those strings are not substituted for formal response
identity.

### Fixed query — PASS

Tool namespace reported by the target session:
`mcp__codedb_codedbtest_6__codedb_text_search`.

Parameters:

```json
{"query":"CODEDB_V03_TEST6_POC46_20261027","path_glob":"Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs","regex":false,"limit":5}
```

The complete response was supplied by the user and had `isError=false`. It
returned exactly one provider hit:

```text
Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs:5
internal const string Marker = "CODEDB_V03_TEST6_POC46_20261027";
```

## Evidence classification

| Gate | Result | Boundary |
| --- | --- | --- |
| Status functionality | PASS | One successful READY response on the selected new instance. |
| Query functionality | PASS | One unique expected path/line/marker hit. |
| Selected-instance attribution | LIMITED | Instance is named in response text/path, but formal identity fields were absent. |
| Pointer stability | NOT_PROVIDED | Target receipt did not include pointer before/after bytes or hashes; no follow-up call is authorized by this consumed one-shot task. |
| Actual cwd / host chat ID | NOT_PROVIDED | Not included in the forwarded receipt; neither is inferred. |
| Tool inventory | NOT_PROVIDED | Exact called tool names are recorded; a full visible-tool inventory was not supplied. |

The fixed query result belongs to the new instance reported by status; it is
not transferred from the earlier instance `0beb8fc386634013b3f21cd402a8d8c7`.
The two functional gates therefore close for this bounded target-session run,
while identity attribution and pointer stability remain explicit evidence
limitations.

## Scope limits

This does not prove a new client/chat registration boundary beyond the target
session's own report, loaded Editor assemblies, complete Package inventory,
long-term readiness, Manager transition stability, shutdown behavior, cleanup
completion, freshness SLA, performance, Discover Read completeness, formal
response identity support or release readiness. The prior `CleanupMono` issue
remains deferred pending a natural incident. Existing `CLEANUP_STATE=PENDING`
and `SUPERVISOR_HANDOFF_UNCONFIRMED` evidence are not rewritten by this PASS.

No source, test project, Package, configuration or runtime state was changed by
the development session while recording this result. No Install, Uninstall,
Repair, Restart, process control, MCP retry, commit, push, tag, Release or board
update was performed.

Current task: cdb-v03-selected-instance-client-acceptance.
Current status: COMPLETE / FUNCTIONAL_PASS / IDENTITY_LIMITED.
Next notification: user in current chat.
Next action: reconcile this result into the v0.3 candidate matrix; choose the
next bounded runtime release gate or decide whether to defer remaining gaps.
Human decision or authorization required: yes for any further real acceptance,
release scope decision, commit, tag, push or publication.
