import { canonical, equal, validateBinding, ContractError } from './codedb-session-contract.mjs';
import { MAINTENANCE_ACTIONS } from './codedb-session-maintenance-owner.mjs';

export const MAINLINE_QUERY_ROUTES = Object.freeze(['query.find', 'query.search', 'query.text_search', 'query.read', 'query.context']);
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const fail = (code, message = code) => { throw new ContractError(code, message); };
const copy = value => {
  const clone = structuredClone(value);
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } };
  freeze(clone); return clone;
};
const identity = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);

const ownerContract = (value, name, methods) => {
  if (!value || typeof value !== 'object' || !methods.every(method => typeof value[method] === 'function'))
    throw new TypeError(`Explicit ${name} owner is required.`);
  return value;
};

const validateEndpoint = endpoint => {
  if (!exact(endpoint, ['project_identity', 'binding', 'endpoint_epoch']) || !identity(endpoint.project_identity)
      || typeof endpoint.endpoint_epoch !== 'string' || !/^[a-f0-9]{32}$/.test(endpoint.endpoint_epoch))
    throw new TypeError('Exact mainline endpoint identity required.');
  try { validateBinding(endpoint.binding); } catch { throw new TypeError('Exact mainline endpoint binding required.'); }
  return Object.freeze(copy(endpoint));
};

// Wiring-only composition. It does not own queues, lifecycle, admission, journal,
// migration effects or processes; each call remains with the explicitly injected owner.
export function createMainlineComposition(options = {}) {
  if (!exact(options, ['endpoint', 'query', 'observation', 'maintenance', 'migration']))
    throw new TypeError('Exact mainline owner set required.');
  const endpoint = validateEndpoint(options.endpoint);
  const query = ownerContract(options.query, 'query', MAINLINE_QUERY_ROUTES);
  const observation = ownerContract(options.observation, 'observation', ['execute']);
  const maintenance = ownerContract(options.maintenance, 'maintenance', ['execute']);
  const migration = ownerContract(options.migration, 'migration', ['migrate']);
  const queryOwners = Object.freeze(Object.fromEntries(MAINLINE_QUERY_ROUTES.map(route => [route, query[route]])));
  let closed = false;
  const live = () => { if (closed) fail('BACKEND_UNAVAILABLE', 'Mainline composition is closed.'); };
  const identityCheck = request => {
    if (!request || typeof request !== 'object' || Array.isArray(request)
        || !Object.hasOwn(request, 'project_identity') || !Object.hasOwn(request, 'binding')
        || request.project_identity !== endpoint.project_identity
        || !equal(request.binding, endpoint.binding)) fail('BINDING_CONFLICT', 'Owner request belongs to another project epoch.');
  };
  const dispatch = async request => {
    live();
    if (!request || typeof request !== 'object' || typeof request.kind !== 'string') fail('INCOMPATIBLE_SCHEMA', 'Mainline request kind required.');
    identityCheck(request);
    if (request.kind === 'query') {
      if (!MAINLINE_QUERY_ROUTES.includes(request.route)) fail('CAPABILITY_UNAVAILABLE', 'Query route is not explicitly wired.');
      return queryOwners[request.route](copy({ ...request, project_identity: endpoint.project_identity, binding: endpoint.binding }));
    }
    if (request.kind === 'observation') return observation.execute(copy({ ...request, project_identity: endpoint.project_identity, binding: endpoint.binding }));
    if (request.kind === 'maintenance') {
      if (!MAINTENANCE_ACTIONS.includes(request.action)) fail('CAPABILITY_UNAVAILABLE', 'Maintenance action is not explicitly wired.');
      return maintenance.execute(copy({ ...request, project_identity: endpoint.project_identity, binding: endpoint.binding }));
    }
    if (request.kind === 'migration') return migration.migrate(copy({ ...request, project_identity: endpoint.project_identity, binding: endpoint.binding }));
    fail('CAPABILITY_UNAVAILABLE', 'Mainline request kind is not wired.');
  };
  return Object.freeze({
    endpoint,
    dispatch,
    capabilities: () => Object.freeze({ query: [...MAINLINE_QUERY_ROUTES], observation: true, maintenance: [...MAINTENANCE_ACTIONS], migration: true }),
    close() { closed = true; return Object.freeze({ status: 'Closed' }); },
    get resources() { return Object.freeze({ closed, queue_count: 0, process_count: 0 }); }
  });
}
