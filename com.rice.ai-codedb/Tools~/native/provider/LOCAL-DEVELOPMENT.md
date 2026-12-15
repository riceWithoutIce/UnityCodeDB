# Provider source and local clock library

This directory is the editable local-development source, not a release payload.
`UPSTREAM.json` binds 22 unchanged upstream files from killop/codedb-mcp 0.5.0,
commit `28e3912d5cd67ff3499734984f3e3d626a204796`, including the original lock.
The immutable historical baseline and build evidence remain elsewhere.

**Upstream licensing is UNKNOWN and redistribution is not cleared.** The pinned
complete tree has no LICENSE/COPYING/NOTICE and the acquired README/Cargo.toml
provide no license grant. Public availability is not a license. The parent Rice
Package MIT license does not relicense these upstream files. Do not publish,
package or redistribute this directory or a derived executable until the
upstream permission and all required dependency notices are resolved.

Rice-authored additions `src/lib.rs` and `src/qpc.rs` are MIT under the parent
Package license. This does not change upstream ownership or distribution status.
The raw clock uses two direct Kernel32 ABI declarations. The controlled-watch
library now adds one exact Windows-only windows-sys0.60.2 dependency (already in
the qualified corpus); Cargo.lock changes only the root dependency list. These
are deliberate Rice local deltas from the manifest/lock recorded in UPSTREAM.json;
the immutable original22-file baseline and its build evidence remain preserved.
The original binary main/watcher and business routes remain unchanged.

The own internal `controlled_watch` library owns a bounded UTF16 event ingress,
one explicit-settlement batch and one watch-generation completion. Its Windows
adapter composes the SAME source files from sibling `../notify-patch`, using
explicit source paths. Preserve the native/provider and native/notify-patch layout
in build copies; do not copy a second mutable unsafe implementation or modify the
registry package. The local library uses its own direct windows-sys dependency;
the original notify dependency/lock version and legacy binary API are unchanged.

Only a future service owner may select this opt-in component. It does not yet
replace `start_project_watcher`, apply paths to ProjectManager, provide config/
initial-index/log writer completion, authenticate R1 or produce service_quiesced.
The private raw clock wrapper uses a trusted local domain from that future owner;
it adds no caller-now, UTC, clock fallback or independently minted wire proof.
One owner cannot start a second generation even after timeout/failed startup;
latest config revision is one marker only. Process-wide generation admission
still belongs to the later service owner. Event payload accounting is UTF16 bytes
through queue/lookahead/held batch, not a whole-process memory bound.

The next opt-in layer `controlled_watch::{apply,project}` plans bounded normalized
known/changed/deleted paths and charges temporary changed/deleted Vec copies
through the synchronous consuming ProjectManager call. Failure retains originals
and closes dispatch; it never automatically retries or reinserts clones. Own
lib.rs now composes the unchanged upstream business modules so this adapter has a
real typed ProjectManager implementation. Module inclusion starts no service or
watcher and does not grant upstream redistribution rights. The adapter does not
bound Codebase's internal index/cache allocations, cold manager.get/index/model
work, configuration clones, or logger writes; those remain later service gates.
The source/fake slice compiles that real adapter but executes only fake effects.

The opt-in Windows `controlled_watch::reactor` keeps the original generation on
the control thread and owns one persistent synchronous apply worker. Its single
outstanding slot includes queued/running/unacknowledged-result state. Only the
same charged Batch is handed off; there is no additional raw-event payload quota
or query queue. Retirement closes the original gate and worker input; control
can still poll native completion without acquiring planner/manager locks. An
external signal is forwarded by the next control poll. Worker OS termination
is observed on its borrowed handle before join (including TLS completion).
Unsettled/unknown premature Drop conservatively retains original handles/state;
it is not a normal shutdown API. Worker outcomes are not service_quiesced, R1,
index-fresh or deadline-proof results. Initial-index/config/log writer activity
and the actual service scheduling loop remain separate integration work.

Explicit service-mode Reactor initialization and fixed query.find now use that
same worker/slot as watch apply. Initialization calls the real typed seed port;
query routing accepts only query text and1..50 results on the fixed manager.
Fake evidence never runs these real operations. Envelope limits are explicit:
query bytes plus maximum reply bytes reserved before copying, held through
handoff/running/unacknowledged reply AND consumer-held Response destruction.
The response exposes only borrowed contents, never a consuming String extraction
that could leave the original quota behind. Upstream JSON/query/index/cache
allocations remain outside this envelope bound; oversize results are rejected
without truncation, not claimed impossible to allocate inside upstream code.
Initialization and queries don't close configuration/logging writer lifetimes;
their independent producer fence/completion is still required before service proof.

The own Windows `controlled_log` resource now offers an explicitly bounded
producer fence and exclusively owned writer completion. Retained log payload
includes queued/current/failed lines and LF bytes; producer clones cannot bypass
the fence or keep the drained worker asleep forever. Fake sink/thread evidence
only: the real file sink is compiled without activation. It observes sync and
explicit raw-handle close, retaining unknown-close state without retry. First
failure retains bounded original lines and sink; a flush or empty queue never
substitutes for OS thread termination and join. Existing global event_log routes
remain untouched, so this module alone doesn't establish logging=true service
qualification. Later service composition must route actual producers here and
close them in the correct order; configuration/generation coordination remains.

The opt-in Windows `controlled_config` owns only one config sampling source
thread, not a Manager or reload worker. It uses wakeable polling, a bounded
latest revision slot and one reserved reload lease for the service's existing
business lane. A lease must begin under the same gate as retirement; reserved
work cannot start afterward, while begun work requires explicit settlement.
Known-not-started Reserved leases can explicitly cancel after the gate closes;
Begun/Failed activities cannot cancel and unacknowledged Drop retains ownership.
Active plus latest byte ownership is bounded before copies; monotonic revision
high-water rejects rollback. Timeout, unknown, panic, abandoned activity, failed
source/close or wait preserves first fault and original source/payload occupancy.
Source return, explicit finish/close, OS thread termination including TLS, join
and activity settlement are separate facts. No real config read/parse/reload or
service-lane wiring runs in this slice, no generation replacement is automatic,
and config_settled never establishes service_quiesced. Legacy config_watcher
and all Manager reload entrypoints remain untouched. Evidence is own source
threads/fake source/manual lease tests plus formal frozen/offline lib compile.

`qpc::QpcClock::open()` takes no input and validates/caches QPF independently.
`read(&mut self)` returns a fresh `Reading { ticks: i64, frequency: i64 }` in the
nonnegative/positive signed-i64 subset. Failures or backwards readings latch the
reader unavailable; equality is allowed. No absolute time/deadline conversion,
caller-supplied clock, UTC/performance fallback or authority identity lives here.
Only Windows x64 is currently qualified for this library.

The optional config-enabled Reactor now consumes one irreversible ConfigLane
binding and executes explicit ReloadPort on its existing business worker/slot.
No real Manager reload adapter is installed; actual changed roots/options/planner
and generation coordination remain later work. Busy calls leave latest untouched;
source faults close dispatch, reply ownership keeps the common slot, and unknown
or failed reload keeps config's original charged payload. A config revision marker
does not mean a replacement watcher/options change has occurred. Source completion
and worker/native/log completion remain separate full-service gates.

Build in the ignored persistent native-build root with fixed Node/Rust/MSVC/SDK;
never generate target, Cargo cache, model or service files under this directory.
See the current provider-qpc task for exact source/test/build evidence. No
executable is automatically installed or selected by adding this source tree.
