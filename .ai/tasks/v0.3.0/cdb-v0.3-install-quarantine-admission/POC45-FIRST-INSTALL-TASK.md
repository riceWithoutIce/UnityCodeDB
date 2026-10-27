# poc.45 first Install task

Target: `<external-test-root>/CodedbTest_5`
Candidate: Package `0.3.0-preview.5`, generation `poc.45`

## Human action

With the project already open, no compiler errors, and Manager showing
`Not installed`, click **Install** exactly once. Let the command finish and
use **Copy output** to provide the complete original output, including Action
ID, Exit Code, phase lines, cleanup state, warnings, and `COMMAND_RESULT`.

## Stop boundary

- Do not click Install again.
- Do not click Repair, Restart, or Uninstall.
- If Manager becomes `Needs attention`, `Unconfirmed`, or `Starting`, stop and
  preserve the first state and complete output.
- An exit code of 0 is not sufficient by itself; retain candidate verification,
  ownership/handoff, cleanup, and final product state separately.

This is one bounded real Install attempt. It does not authorize a retry,
rollback, process control, MCP query, or lifecycle continuation after an
error. A successful Install still requires a separate bounded status/query
acceptance in the target project.
