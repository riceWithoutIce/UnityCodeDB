# CodeDB Product Backend Entry

The supported product flow is the Unity Editor menu `Window > CodeDB > Backend Control`.

1. Open the window and review the observed installation state.
2. Select `Configure` once the trusted product installation is available for this project.
3. Select `Start`, wait for the state to become `Running`, then enter a file name or project-relative path and select `Find`.
4. To search file contents when the filename is unknown, enter the literal text in `Content search` and select `Search content`. The UI sends the query unchanged (up to 512 characters), with limit `20` and a `5000 ms` request deadline; it does not enable regex or glob matching.
5. Review the content-search route, completeness, source references and raw response. Reported file paths are selectable, and `Unknown` completeness or empty `source_refs` values are displayed as returned; the UI does not invent `Complete` or references. At most 50 file results are displayed; that result limit does not promise 50 expanded source lines.
6. Select a structured Find or content-search hit to bind its exact project-relative path to `File read`. A copy-path action is also available. Set `Start line` and `End line` (defaults `1` and `200`, at most 200 lines), then select `Read`.
7. Review the bound path/range and the selectable, scrollable backend text. The text may include a hash header or line prefixes and may come from the index; `Unknown` does not claim a current disk snapshot.
8. Select `Stop` and wait for the runtime to report a settled stopped state. `Restart` is enabled only when the runtime says the original entry is restartable.

The window observes the Runtime product-backend access API. Opening, repainting, closing or reloading the window does not start, stop, recover or adopt a backend. Errors are shown without an automatic retry. A revoked Editor session is shown as unavailable and is not automatically recovered.

Changing the Find or Content search query, read path or line range, repeating Find, Content search or Read, stopping, restarting, losing the readable session, or closing the window invalidates affected pending results. The UI never infers a path from prose and never falls back to direct disk reads.

Script compilation is coordinated by the Runtime, independently of whether this window is open. During the compilation transition, the window clears previous Find, content-search and Read results, including replies that arrive before the next repaint. `Stopping for compilation` means the original backend work and resources are still settling; `Compiling scripts` means compilation is still in progress. These states do not confirm a completed stop.

After compilation and a confirmed stop, continue with the enabled explicit `Configure`, `Start` or `Restart` action. A new domain creates a fresh entry and requires `Configure` before `Start`; CodeDB does not automatically restart or adopt the previous backend. If compilation fails without a domain reload, fix the script errors first. If the window reports `Stop not confirmed`, starting remains blocked; preserve the reported error rather than starting a second backend. The M6 compilation workflow currently has offline implementation evidence only; real Editor compilation, reload timing and complete settlement remain subject to bounded acceptance.

Wait for `Stop` to finish before closing the Editor or explicitly reloading the domain. The compilation coordinator targets ordinary C# saves followed by Unity automatic refresh; explicit synchronous refresh or other reload triggers are not covered by that workflow. A successful normal Stop prepares retained history for a later explicit Start. Under the verified-history policy, structurally valid history from the same project may belong to an older release/profile and remains inert inventory. Coordinator execution records are accepted on a later cold start only when the archived stopped publication provides the exact path, revision, hash, project identity, binding and admission identity. If Stop fails or remains unconfirmed, the entry offers no automatic recovery. A later Start refuses retained active files, unknown layouts, foreign-project records and unstable history, and it does not clean up or adopt an earlier backend.

This entry is intended for the supported Windows Unity Editor product path supplied by the runtime installation. The offline UI tests do not establish Player/device support, a real installation, provider execution, package compilation, or release acceptance.
