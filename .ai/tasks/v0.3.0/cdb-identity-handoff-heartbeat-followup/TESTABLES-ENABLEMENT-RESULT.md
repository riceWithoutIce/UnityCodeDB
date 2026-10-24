# CodedbTest_2 package test discovery enablement

Date: 2026-10-24. Status: CONFIGURATION CHANGE PASS / TEST RUN PENDING.

The human reported `CodedbTest_2` compiled without errors and Manager was
Ready, but Unity Test Runner showed `No tests to show`. Static inspection found
the Package test assembly and test scripts present, including
`Tests/Editor/Rice.AICodedb.Editor.Tests.asmdef` with the `TestAssemblies`
optional reference. The project manifest lacked the Unity Package Manager
`testables` declaration, so package tests were not discoverable.

With explicit approval, only the top-level `testables` property was added to:

`<consumer-root>/Packages/manifest.json`

```json
"testables": [
  "com.rice.ai-codedb"
]
```

The CodeDB dependency remains:

`file:../../Packages/e5729b2-manager-ui-transition/com.rice.ai-codedb`

The updated manifest parses successfully. Current manifest SHA-256 is
`5e5d6204c25afe9b947df43a5c4b9c52054c72d0568b940cd55f8e60df62cdaa`.
The current lock file still points to the same Package and was not written by
this change; its current SHA-256 is
`5fa8fd9cb2883638615ccc68079aaf4067eebb81fc41f0d605366e44359de234`.
Unity may regenerate lock metadata during its normal refresh; that is retained
as separate Unity-generated state.

No Package source, runtime code, MCP registration or readiness logic changed.
No MCP query was made. The next human action is to wait for Package refresh,
then reopen/refresh Test Runner and check for `Rice.AICodedb.Editor.Tests`.
Only the three prepared Manager tests should be run; if they remain absent,
preserve the Unity state and stop for another read-only diagnosis.
