# Controlled notify overlay — internal Windows shell

Rice-authored overlay for notify8.2.0 Windows, under the Package MIT license.
Original notify is CC0-1.0; original package inputs remain immutable outside this
directory. These are overlay sources, not a copied editable registry dependency.
No archive checksum is rewritten. The local build task assembles a fresh candidate
and adds an internal module to its unchanged legacy Windows implementation.

The overlay implements the resource kernel, an internal fixed-root Windows
factory, same-thread APC thunk, native wait/wakeup and exclusive completion holder.
Same-source fake tests exercise OS/clock/sink/wait/join seams; native watcher IO
qualification remains separate. Legacy APIs never select these modules. Mutable
watch/configure commands, Provider event conversion, authenticated clock binding
and the service-generation lifetime anchor are not implemented by this slice.

The kernel owns watch registration and pending Box<ReadOp> allocations, reserves
slots/paths before open, keeps stopping/unknown handles, separates pending IO from
callback-owned frames, preserves resubmit-before-delivery, retains first faults
and one arbitrary panic payload, and keeps the original internal cutoff unchanged.
It reports only resource facts, never service_quiesced or a thread-stop proof.

Native shell obligations are essential: keep core/port/sink alive through every
actual callback; submit failure means no future callback; begin_callback may only
receive an actually completed registered allocation; callback must not reenter;
server_step runs after the FFI routine really returned. Counter zero inside the
Rust body alone does not prove FFI return. The port must capture original OS codes.
Clock/deadline inputs are private owner ports, not wire authentication or boot IDs.

The nonblocking/nonreentrant sink must enforce its own cumulative queue quotas
from the same explicit owner policy; callback quotas do not prove arbitrary handler
memory bounded. A handler may not invoke manager/index/log/alertable wait or the
same watcher. It remains strongly owned outside callbacks. Panic payload is never
formatted or destroyed in a callback; core/sink final destruction is a shell task.
No guarantee covers UB, OOM/abort or a malicious native pointer.

Core dropping is not disposal or proof: the shell keeps it alive while IO or
unknown resources remain. Completion poll borrows the actual JoinHandle HANDLE,
observes Windows thread termination, then joins outside all shared locks. It checks
the original deadline before/after join; expiry never releases join ownership.
Operation Drop only requests stop. Completion must stay in its service-generation
owner until joined. Premature Drop retains its boxed whole bundle deliberately:
an abnormal lifetime-contract fallback, never normal timeout handling or successful
disposal. This internal API does not itself enforce generation admission.

Wake release/close share one lock; only the server closes outside alertable wait.
After handle-wait failure the original thread uses finite alertable SleepEx to
drain existing IO. No new thread, clock grace, retry-close or renewed proof exists.
Server and APC access stable UnsafeCell storage only in disjoint scopes; no Core
reference crosses wait. Ports are private trusted nonpanicking primitives; the
nonblocking/nonreentrant sink contract is mandatory. Rust unwind containment does
not cover UB/OOM/abort/panicking panic hooks or a violated native port contract.
