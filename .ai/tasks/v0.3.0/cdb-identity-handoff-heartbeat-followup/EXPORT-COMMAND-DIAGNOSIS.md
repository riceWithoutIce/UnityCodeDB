# Export command-resolution diagnosis

Date: 2026-10-23. Status: ENVIRONMENT_INCOMPLETE / EXPORT_REMAINS_STOPPED.

The user subsequently approved the proposed envelope once. Its prerequisite
guard failed before exporter invocation; see
[EXPORT-ATTEMPT-02-RESULT.md](EXPORT-ATTEMPT-02-RESULT.md). Command resolution
succeeded, but the new guard had an overly specific module-path expectation
and did not retain actual command metadata before failure. No export replay
occurred and no further attempt is active.

## Established observations

The failed export remains the single attempt recorded in
[COMMIT-EXPORT-RESULT.md](COMMIT-EXPORT-RESULT.md). No exporter, validator or
product code was executed again during this diagnosis.

1. The tool host is PowerShell Core; the exporter and its validator child use
   Windows PowerShell Desktop 5.1.19041.6456.
2. The inherited module search path places the host's bundled Core module
   directory before the Windows PowerShell system module directory.
3. The first read-only discovery probe reproduced missing Get-FileHash at the
   nested Desktop process boundary. Both Utility module manifests were visible.
4. A second bounded discovery probe recorded no Utility module initially loaded.
   After Get-Command Get-FileHash, Utility version 7.0.0.0 was loaded from the
   host's bundled Core directory, Get-FileHash was not exported, and command
   discovery returned CommandNotFoundException.
5. Static manifest inspection confirms that this Core module declares Core
   compatibility and exports Get-FileHash as a cmdlet through its DLL. The
   system Desktop Utility module is version 3.1.0.0, declares Desktop
   compatibility, and exports Get-FileHash as a function through its additional
   Microsoft.PowerShell.Utility.psm1 file; that file defines the function.

The missing command is therefore localized to cross-edition module resolution
at the task-launch environment boundary. This is stronger than a search-path
hypothesis: the incompatible-source module's loaded path and absent command
were observed. The failed exporter itself was not instrumented, so its exact
loaded module path is not retrospectively proven. The independent probe uses
the same nested shell boundary and reproduces the command failure.

This is a delivery-environment prerequisite failure. It is not an observed
Package hash mismatch or evidence about Unity lifecycle transitions. No finding
here changes the prior focused test results or proves release readiness.

## Evidence

- [EXPORT-COMMAND-DISCOVERY.json](EXPORT-COMMAND-DISCOVERY.json): first bounded
  command-discovery receipt and inherited search-path ordering.
- [EXPORT-MODULE-RESOLUTION.json](EXPORT-MODULE-RESOLUTION.json): loaded-module
  source and missing export after command discovery.
- [EXPORT-EXECUTION.json](EXPORT-EXECUTION.json): original, unchanged failure.

Machine-specific paths are retained only in raw local observation receipts;
they are not durable launch configuration or product defaults.

## Concrete next envelope, proposed only

Keep source commit e642737e3ca253e6b591d0a117a43fc6ca675a51 and the original
exporter/validator unchanged. Preserve the failed output and receipts.

For one newly authorized attempt:

1. Derive the current Core host's Modules directory from its runtime PSHOME;
   remove only that directory from PSModulePath in the new launch child's
   environment. Preserve all other entries and the parent/global environment.
   Do not introduce literal machine paths or a persistent configuration fix.
2. Make one prerequisite check through the same nested Desktop boundary:
   Get-FileHash must resolve as the system Desktop Utility function. If it does
   not, stop without export or another environment repair.
3. Run the original exporter once for the same commit into a fresh destination
   under `<task-worktree>/.artifacts/exports/`. Do not reuse or overwrite the
   failed destination. Preserve normal admission and byte-closure gates.
4. Stop on the first failure. No substitute hash function, alternate validator,
   module installation, explicit module-import workaround, product repair or
   automatic replay is included. Report ZIP/closure results separately from
   consumer delivery, Unity and real MCP acceptance.

The prior one-shot commit/export sequence stopped on its first failure. This
diagnosis does not renew that execution allowance. The new child-local
environment envelope and export attempt require explicit agreement. Consumer
reference switching and Unity operations remain outside this proposal.
