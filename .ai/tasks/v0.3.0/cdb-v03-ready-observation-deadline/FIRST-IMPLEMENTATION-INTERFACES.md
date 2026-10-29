# Ready observation deadline interface

Implementation snapshot: `codex/install-quarantine-admission` at source base
`eebb46c3b1ed2094b44d3e4e59eae2197b7b3b64`.

The passive `materialize / ObserveIntegration` attempt owns one deadline that
starts before the NamedPipe connection. The connection remains bounded by the
existing 1500 ms sub-limit. The complete attempt budget is 15000 ms and covers
connection, queue wait, PowerShell classification, output transfer, and the
Bridge acceptance checks. Ordinary commands keep the existing 1500 ms exchange
bound.

The C# request carries `observation_deadline_epoch_ms`. The project Supervisor
uses the remaining time for the ObserveIntegration materializer child and caps
the read at 15000 ms when invoked without an explicit deadline. The deadline is
excluded from the query coalescing key, so periodic observations retain one
coalesced classifier owner.

Manager's post-command wait consumes the same 15000 ms contract and cannot
cancel a valid observation after the old 5000 ms cutoff. Caller cancellation,
lifecycle changes, and late responses remain guarded by the existing linked
token and generation/context checks; no late result is admitted by this change.

This interface does not change the 10 s cadence or 30 s original-observation
freshness gate, and it does not alter mutation/shutdown timings.
