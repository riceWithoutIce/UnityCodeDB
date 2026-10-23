# CodedbTest_2 real MCP acceptance

Date: 2026-10-23. Source: user-provided target-session receipt. Status: PASS.

- cwd: `G:\RiceProgram\Test\CodedbTest\CodedbTest_2`
- Namespace: `mcp__codedb_codedbtest_2__*`, six tools visible.
- Package: `0.3.0-preview.5`; generation: `poc.44`; lifecycle: `READY`.
- `codedb_status({})`: one call, `isError=false`.
- Fixed `codedb_text_search`: one call, `isError=false`; unique hit at
  `Assets/CodeDBValidation/CodeDBQueryProbe.cs:5` with the expected marker.
- No retry, alternative service, Install, Repair, Restart, Uninstall, file or
  configuration mutation.

The status and query responses did not provide formal
`project_identity`, `instance_id` or `activation_epoch` fields. This functional
PASS therefore does not establish response-side identity attribution, idle
heartbeat stability, or the complete cause of `Unconfirmed`, `Needs attention`
or `Starting` transitions.