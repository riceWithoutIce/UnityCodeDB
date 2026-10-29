# F2 follow-up interface amendment

The strict 15000 ms outward lifecycle boundary now applies to synchronous
reconcile observation reads as well as passive refresh. Management observation
and awaited removal preflight execute through AICodedbObservationAttempt.RunRead:
the caller races the owned read task against the same absolute deadline. At
expiry, the lifecycle returns without waiting for ProcessRunner output drain;
the owned read task may finish privately, but its result cannot publish product,
runtime, lease or lifecycle facts. The existing ProcessRunner and its 1000 ms
drain policy are unchanged.

The final acceptance guard rechecks attempt lifetime and selected instance/
activation epoch. Existing mutation commands retain their own maintenance
ownership and are not shortened. F2 fixture evidence is in F2-RESULT.md;
passive/transport and Unity/Test8 boundaries remain as previously recorded.
