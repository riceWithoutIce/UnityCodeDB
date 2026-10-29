# Coder result — ready observation deadline

Status: `SOURCE_IMPLEMENTED / L0_PASS / UNITY_AND_L1_DEFERRED`

## Changed source

- `com.rice.ai-codedb/Editor/AICodedbSupervisorBridge.cs`
  - Added the 15000 ms passive observation budget.
  - Kept the 1500 ms connection sub-limit and ordinary command exchange bound.
  - Added an absolute observation deadline to the request and passed the
    observation-specific exchange budget through the pipe transport.
- `com.rice.ai-codedb/Editor/AICodedbManagerWindow.cs`
  - Replaced the independent 5000 ms observation cutoff with the shared
    15000 ms observation budget.
- `com.rice.ai-codedb/Tools~/codedb-project-supervisor.mjs`
  - Bounded ObserveIntegration's child by the remaining request deadline,
    while mutation materializers retain their existing 15 minute cap.
  - Excluded the deadline field from query coalescing identity.

## Evidence

`node --check com.rice.ai-codedb/Tools~/codedb-project-supervisor.mjs` passed.
The owned static/assembled boundary harness
`isolated-observation-deadline.mjs` passed all five scenarios: connection
sub-limit, 15 s deadline, no earlier Manager cutoff, remaining child budget,
and preserved coalescing. Receipt output is retained at
`.artifacts/tests/cdb-v03-ready-observation-deadline-l0.txt`.

`git diff --check` passed.

Unity compilation, EditMode/NUnit execution, actual compiled C# pipe exchange,
PowerShell classification, real Supervisor/Provider, Test8, Play mode, MCP,
consumer acceptance, and release/delivery were not run under this bounded task.
No commit, export, delivery, process control, or Unity/MCP operation was done.

## Boundary note

`RefreshIntegrationStatusAsync` already rejects failed/late observations and
the Manager linked lifetime prevents late application. This patch leaves the
existing product/runtime high-water, identity, ordering, and 30 s freshness
predicates intact. A new UI product enum or backend cache protocol was not
introduced.
