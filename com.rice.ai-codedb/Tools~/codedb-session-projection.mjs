// Pure projection of already accepted facts. No IO, clocks, authentication,
// checks, scheduling or business side effects belong in this module.
const content = fact => fact && JSON.parse(fact.fact_json);
const key = fact => fact && `${fact.producer_epoch}:${fact.source_revision}:${fact.fact_sha256}`;
export const factKey = key;

export function coordinatorBackend(fact, startup) {
  if (['failed', 'exited'].includes(fact.provider_state)) return 'Faulted';
  if (fact.provider_state === 'ready' && (!fact.adapter_enabled || ['pending', 'building', 'watching'].includes(fact.adapter_state))) return 'Running';
  if (startup && ['starting', 'restarting'].includes(fact.provider_state)) return 'Starting';
  return 'Degraded';
}

export function projectSnapshot(publication, location, context) {
  const { backend, editor, refresh } = publication.internal_facts;
  const coordinator = publication.accepted_sources.find(f => f.source_kind === 'coordinator');
  const latest = publication.accepted_sources.find(f => f.source_kind === 'observation');
  const accepted = publication.accepted_observation;
  const result = content(accepted), progress = content(latest);
  const eligibility = editor.service_eligibility;
  const observation = {
    state: 'None', operation_id: progress?.check_operation_id ?? null,
    accepted_evidence_observed_at: result?.evidence.observed_at ?? null,
    result_revision: accepted?.source_revision ?? null, reason: 'NO_ACCEPTED_EVIDENCE',
    source_revision: latest?.source_revision ?? null
  };
  if (accepted) {
    const validity = context.evidence;
    observation.operation_id ??= result.check_operation_id;
    if (validity?.key === key(accepted) && validity.invalid === 'EVIDENCE_EXPIRED') {
      observation.state = 'Stale'; observation.reason = validity.invalid;
    } else if (!validity || validity.key !== key(accepted) || validity.invalid) {
      observation.state = 'Unconfirmed'; observation.reason = validity?.invalid ?? 'EVIDENCE_NOT_APPLICABLE';
    } else if (result.reason_code !== 'EVIDENCE_CONFIRMED') {
      observation.state = 'Unconfirmed'; observation.reason = result.reason_code;
    } else {
      observation.state = 'Ready'; observation.reason = 'EVIDENCE_CONFIRMED';
    }
  } else if (progress?.phase === 'Running') {
    observation.state = 'Checking'; observation.reason = 'CHECK_RUNNING';
  } else if (progress?.phase === 'Failed' || refresh.state === 'Failed') {
    observation.state = 'Unconfirmed'; observation.reason = progress?.reason_code ?? refresh.failure_code;
  } else if (latest) {
    observation.state = 'Unconfirmed'; observation.reason = 'SOURCE_UNCONFIRMED';
  }

  const cap = (state, reason, revision) => ({ state, reason, revision });
  function limit(candidate) {
    if (eligibility === 'Offline') return cap('Offline', 'EDITOR_OFFLINE', candidate.revision);
    if (eligibility !== 'Online') return cap('Blocked', 'LEASE_UNVERIFIED', candidate.revision);
    if (['Draining', 'Stopped', 'Faulted'].includes(backend.state)) return cap('Blocked', `BACKEND_${backend.state.toUpperCase()}`, candidate.revision);
    return candidate;
  }
  const query = content(coordinator)?.provider_query;
  let queryCapability = cap('Blocked', 'QUERY_SOURCE_UNCONFIRMED', coordinator?.source_revision ?? null);
  if (query) queryCapability = cap(query.state === 'Available' ? 'Available' : query.state === 'Starting' ? 'Starting' : 'Blocked', query.reason_code, coordinator.source_revision);
  if (backend.state === 'Starting' && queryCapability.revision !== null) queryCapability = cap('Starting', 'BACKEND_STARTING', queryCapability.revision);
  const refreshCapability = backend.state === 'Starting'
    ? cap('Starting', 'BACKEND_STARTING', refresh.revision)
    : ['Queued', 'Running'].includes(refresh.state)
      ? cap('Blocked', 'CHECK_IN_PROGRESS', refresh.revision)
      : cap('Available', 'CHECK_SCHEDULER_IDLE', refresh.revision);
  const capabilities = { query: limit(queryCapability), refresh: limit(refreshCapability) };
  for (const action of ['install', 'repair', 'upgrade', 'uninstall']) {
    const scope = context.operations.find(o => o.action === action);
    const fact = scope && publication.accepted_sources.find(f => f.source_kind === 'operation' && f.operation_id === scope.operation_id);
    const operation = content(fact);
    let candidate = cap('Blocked', 'NO_CURRENT_OPERATION_PREFLIGHT', null);
    if (operation?.action === action && operation.preflight) {
      const active = publication.registrations.some(r => r.producer_epoch === fact.producer_epoch && r.state === 'Active');
      candidate = cap('Blocked', operation.phase === 'Preflight' ? operation.preflight.reason_code : `OPERATION_${operation.phase.toUpperCase()}`, fact.source_revision);
      if (active && operation.phase === 'Preflight') {
        const validity = context.preflights.find(p => p.operation_id === fact.operation_id);
        if (validity?.expired) candidate = cap('Stale', 'PREFLIGHT_EXPIRED', fact.source_revision);
        else if (validity?.invalid) candidate = cap('Blocked', validity.invalid, fact.source_revision);
        else if (validity && operation.preflight.state === 'Allowed') candidate = cap('Available', 'PREFLIGHT_ALLOWED_FOR_CURRENT_OPERATION', fact.source_revision);
      }
    }
    capabilities[action] = limit(candidate);
  }
  return {
    schema_version: 1, kind: 'codedb_snapshot', project_identity: publication.project_identity,
    control_root: { project_root: location.project_root, authority_relative_path: 'AIWork/.runtime/codedb/control/supervisor' },
    binding: structuredClone(publication.binding), snapshot_revision: 1, snapshot_published_at: publication.committed_at,
    backend: { state: backend.state, observed_at: backend.observed_at, reason: backend.reason_code, source_revision: backend.revision },
    editor: { service_eligibility: eligibility, last_lease_observed_at: editor.last_lease_observed_at, source_revision: editor.revision },
    observation,
    refresh: { state: refresh.state, operation_id: refresh.operation_id, started_at: refresh.started_at,
      deadline_at: refresh.deadline_at, completed_at: refresh.completed_at, failure: refresh.failure_code, source_revision: refresh.revision },
    capabilities
  };
}
