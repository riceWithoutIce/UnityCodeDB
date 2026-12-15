// Trusted local owner only. No request route, credential discovery, disk IO,
// Editor eligibility, native qualification or lifecycle evidence is created here.
import { randomBytes, createHash } from 'node:crypto';
import { exact } from './codedb-session-resource-budget.mjs';
import { canonical, equal } from './codedb-session-contract.mjs';
import { validateEndpoint, validateMcpCapability, validateRoleCapability } from './codedb-session-host-contract.mjs';
import { ROUTES } from './codedb-session-work-admission.mjs';

const freeze = x => {
  if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); }
  return x;
};
const copy = x => freeze(structuredClone(x));
const name = x => typeof x === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(x);
const positive = x => Number.isSafeInteger(x) && x > 0 && x <= 2147483647;

export function createSessionRoleIssuer(options) {
  if (!exact(options, ['grants', 'enabledRoutes', 'maxGrants', 'qualificationMs', 'maxMemberships', 'controlEvidence'])
      || !positive(options.maxGrants) || !positive(options.qualificationMs) || !positive(options.maxMemberships)
      || !options.controlEvidence || typeof options.controlEvidence !== 'object'
      || !Array.isArray(options.enabledRoutes) || options.enabledRoutes.length > ROUTES.length
      || new Set(options.enabledRoutes).size !== options.enabledRoutes.length || !options.enabledRoutes.every(r => ROUTES.includes(r))
      || !Array.isArray(options.grants) || !options.grants.length || options.grants.length > options.maxGrants)
    throw new TypeError('Finite trusted grants, enabled routes and existing control evidence required.');
  const enabled = new Set(options.enabledRoutes), ids = new Set();
  const grants = options.grants.map(g => {
    if (!exact(g, ['grant_id', 'role', 'scopes', 'scope', 'share_group']) || !name(g.grant_id) || ids.has(g.grant_id)
        || !['Editor', 'MCP', 'Viewer'].includes(g.role) || !name(g.scope) || !name(g.share_group)
        || !Array.isArray(g.scopes) || new Set(g.scopes).size !== g.scopes.length || g.scopes.length > enabled.size
        || !g.scopes.every(r => enabled.has(r)) || g.role === 'Viewer' && g.scopes.length !== 0
        || g.role === 'MCP' && g.scopes.some(r => !r.startsWith('query.')))
      throw new TypeError('Exact independent role grant required; Viewer is read-only and MCP is query-only.');
    ids.add(g.grant_id); return copy(g);
  });
  const qualificationMs = options.qualificationMs, maxMemberships = options.maxMemberships;
  // Existing lifecycle owner supplies these functions; do not clone function
  // identity or replace real evidence with a generated all-true verifier.
  const controlEvidence = Object.freeze({ ...options.controlEvidence });
  let used = false, issued = null;
  const issue = input => {
    if (used) throw new TypeError('Role issuer is single-tenure and single-use.');
    used = true;
    if (!exact(input, ['authority', 'endpoint'])) throw new TypeError('Exact runtime issuance input required.');
    const endpoint = copy(input.endpoint); validateEndpoint(endpoint);
    if (input.authority?.location?.project_identity !== endpoint.project_identity || !equal(input.authority.binding, endpoint.binding))
      throw new TypeError('Issuer must bind the original runtime authority.');
    const records = grants.map(grant => {
      const capability = copy({ schema_version: 1, kind: grant.role === 'MCP' ? 'codedb_mcp_capability' : 'codedb_role_capability',
        project_identity: endpoint.project_identity, binding: endpoint.binding, endpoint_epoch: endpoint.endpoint_epoch,
        credential_id: randomBytes(16).toString('hex'), principal_id: randomBytes(16).toString('hex'),
        role: grant.role, scopes: grant.scopes, secret: randomBytes(32).toString('hex') });
      if (grant.role === 'MCP') validateMcpCapability(capability); else validateRoleCapability(capability, grant.role);
      return Object.freeze({ grant, capability, channelCredential: Object.freeze({}),
        principal: copy({ principal_id: capability.principal_id, role: grant.role }),
        sharingKey: createHash('sha256').update(canonical({ project_identity: endpoint.project_identity,
          binding: endpoint.binding, endpoint_epoch: endpoint.endpoint_epoch, scope: grant.scope, share_group: grant.share_group })).digest('hex') });
    });
    const base = Object.freeze({ project_identity: endpoint.project_identity, binding: endpoint.binding });
    const sameIdentity = request => request?.project_identity === base.project_identity && equal(request.binding, base.binding);
    const byCredential = credential => records.find(r => r.channelCredential === credential);
    const adapters = Object.freeze({
      authenticate({ request, credential, challenge }) {
        const r = byCredential(credential);
        if (!r || r.grant.role === 'Viewer' || request?.role !== r.grant.role || !sameIdentity(request)) return null;
        // Null means no Coordinator fact was supplied. It never manufactures a
        // producer/epoch/revision from the capability or a legacy Ready state.
        return Object.freeze({ ...base, request, challenge, principal: r.principal, scopes: r.capability.scopes, coordinator_fact_ref: null });
      },
      authenticateViewer({ request, credential, project_identity, binding, challenge }) {
        const r = byCredential(credential);
        // All authenticated roles may observe, but only the existing channel
        // creates their observation session. This grants no Editor/work lease.
        if (!r || !sameIdentity(request) || project_identity !== base.project_identity || !equal(binding, base.binding)) return null;
        return Object.freeze({ ...base, request, challenge, principal: r.principal });
      },
      authorize({ request, principal, challenge }) {
        const r = records.find(r => equal(r.principal, principal));
        if (!r) return null;
        return Object.freeze({ ...base, request, challenge, principal: r.principal,
          allowed: r.grant.role !== 'Viewer' && request?.scope === r.grant.scope && r.grant.scopes.includes(request.route),
          sharing_key: r.sharingKey });
      },
      controlEvidence
    });
    issued = records;
    return Object.freeze({ credentials: Object.freeze(records.map(r => Object.freeze({ capability: r.capability, channelCredential: r.channelCredential }))),
      adapters, business: Object.freeze({ qualificationMs, maxMemberships,
        credentialFor: capability => records.find(r => equal(r.capability, capability))?.channelCredential }) });
  };
  return Object.freeze({
    // Runtime receives only the exact issue port. Capability delivery remains
    // an explicit trusted-owner operation, never a method on the wire client.
    issuer: Object.freeze({ issue }),
    capabilityFor(grantId) {
      if (!issued) throw new TypeError('Capabilities are available only after original runtime issuance.');
      const r = issued.find(r => r.grant.grant_id === grantId);
      if (!r) throw new TypeError('Unknown trusted grant.');
      return r.capability;
    }
  });
}
