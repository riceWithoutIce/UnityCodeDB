# Test6 poc.46 bounded target-client result

Date: 2026-10-27 (Asia/Shanghai). Evidence: user-forwarded target-chat receipt.
No development-chat CodeDB invocation or independent runtime observation was made.

| Gate | Result |
| --- | --- |
| Status functionality | PASS: READY, Package/generation/manifest match |
| Query functionality | PASS: one exact path/line-5/marker hit |
| On-disk candidate binding | PASS as reported by target chat |
| Formal response identity attribution | LIMITED: three fields absent in both responses |
| Pointer stability | PASS: directly compared bytes identical |

Actual cwd: `G:\RiceProgram\Test\CodedbTest\CodedbTest_6`.
Host-attributed chat ID: not provided; no scanning or inference.
Counts: status 1, text_search 1, other CodeDB RPC 0, retries 0.

## Reported preflight

Manifest and lock both reference
`file:../../Packages/e7b65d5-poc46-handoff/com.rice.ai-codedb`.
Resolved Package is the shared sibling Packages directory, not project-local
Packages/e7b65d5-poc46-handoff. Package version: 0.3.0-preview.5.
Bridge SHA-256:
`5bf31347fd9f1c9017bfaf8fc847214e4f861b9ceaabc71c5fe7658d90dfd1fc`.

```toml
[mcp_servers.codedb-codedbtest-6]
command = "node"
cwd = "G:/RiceProgram/Test/CodedbTest/CodedbTest_6"
args = ["AIWork/codedb/wrapper/codedb-project-wrapper.mjs", "--root", "."]
startup_timeout_sec = 120
```

Disk identity (not formal response attribution):

- project_identity: `sha256:3a4ae83558fd056e9c9200b1f93f3701ae41c0d833aa5f283b59820600dab8f6`.
- instance_id: `0beb8fc386634013b3f21cd402a8d8c7`.
- pointer activation_epoch: `f306eb36637544498f77d1f471e32a9f`.
- Instance state READY; generation/payload poc.46; sequence 46.
- Instance SHA-256: `84543c35f6de38585ecbbc8f0350350c15d7783ff0e27f0c136c63cd7d0e372e`.
- Generation manifest SHA-256: `fcf62785e22adf18068c16483e17d5318f50cc09cf291ac79c6d215313e96c58`.
- Probe: Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs, 165 bytes.
- Probe SHA-256: `09a7567705406fb89c22c96cabc24a726ca356a333bb9e2588bb3ecc0aaca489`.

All six target tools reported visible:

```text
mcp__codedb_codedbtest_6__codedb_context
mcp__codedb_codedbtest_6__codedb_find
mcp__codedb_codedbtest_6__codedb_read
mcp__codedb_codedbtest_6__codedb_search
mcp__codedb_codedbtest_6__codedb_status
mcp__codedb_codedbtest_6__codedb_text_search
```

## Call 1 original response

Tool: mcp__codedb_codedbtest_6__codedb_status. Parameters: `{}`.
Start/end: 2026-10-27 10:11:49 +08:00, both at second resolution
(02:11:49 UTC). Do not infer zero elapsed time from these rounded clocks.
isError=false; one content text block, full text:

```text
[OK] codedb-codedbtest-6-0beb8fc3 wrapper ready.
Package version: 0.3.0-preview.5
Selected generation: poc.46
Payload sequence: 46
Bootstrap protocol: 1
Generation manifest: fcf62785e22adf18068c16483e17d5318f50cc09cf291ac79c6d215313e96c58
Legacy sessions: 0
Unity root: .
Provider executable: present
Provider config: present
Policy state: enabled
Manual runtime: none
Desired state: enabled
Editor demand: online
Automatic refresh: active
Lifecycle reason: READY
Watch config: present
Watch coordinator: ready
Watcher generation: poc.46 (current)
Shader watcher: watching
Active provider config: AIWork/.runtime/codedb/instances/0beb8fc386634013b3f21cd402a8d8c7/config/codedb-mcp.watch.toml
Provider index: present
Shader adapter manifest: present
Tool profile: Discover Read only
Shader adapter files: 0
Shader adapter lines: 0
[TIMING] {"schema_version":1,"tool":"codedb_status","total_ms":21.54,"queue_ms":0,"provider_process_ms":0,"provider_core_ms":null,"adapter_ms":0,"merge_ms":0,"read_ms":0,"provider_attempts":0,"provider_route":"none","provider_shared":false,"output_bytes":829}
```

## Call 2 original response

Tool: mcp__codedb_codedbtest_6__codedb_text_search.
Start/end: 2026-10-27 10:12:02 +08:00, both at second resolution
(02:12:02 UTC). Parameters:

```json
{"query":"CODEDB_V03_TEST6_POC46_20261027","path_glob":"Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs","regex":false,"limit":5}
```

isError=false; one content text block, full text:

```text
[OK] codedb_text_search found 1 unique hit(s) for: CODEDB_V03_TEST6_POC46_20261027
[HIT] Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs:5 [provider]
    internal const string Marker = "CODEDB_V03_TEST6_POC46_20261027";
[TIMING] {"schema_version":1,"tool":"codedb_text_search","total_ms":10.77,"queue_ms":0.07,"provider_process_ms":2.78,"provider_core_ms":null,"adapter_ms":0,"merge_ms":0.25,"read_ms":0,"provider_attempts":1,"provider_route":"coordinator","provider_shared":false,"output_bytes":220}
```

Local source line 5 was reported as:

```csharp
        internal const string Marker = "CODEDB_V03_TEST6_POC46_20261027";
```

## Identity and stop boundary

Both responses: project_identity, instance_id and activation_epoch are each
not provided. Wrapper names, config paths and local identity were not used as
formal response identity. Functional PASS does not close that evidence limitation.

Only pointer reread followed the query. Reported original/final SHA-256:
`4c1eb01fab76cc9bae0d1a444a0ddd4174f2b0006295e0d52be6d9e1359ea2ad`.
Target chat reports no refresh, reconnection, lifecycle control, source/config
write or extra scans. It completed and stopped. No bugs are automatically closed.
Close/reopen, Uninstall/Fresh Install, final reopen, historical recovery,
long-term stability, performance and release acceptance remain separate gates.
