// Offline delivery seam for an already-issued project-local MCP capability.
// It validates identity only. It does not discover, launch, reconnect or touch files.
import { equal } from './codedb-session-contract.mjs';
import { HostContractError, validateEndpoint, validateMcpCapability } from './codedb-session-host-contract.mjs';

const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const clone = value => structuredClone(value);
const freeze = value => {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};

export function createMcpDelivery(input) {
  if (!exact(input, ['endpoint', 'capability'])) throw new TypeError('Endpoint and MCP capability are required.');
  const endpoint = clone(input.endpoint);
  const capability = clone(input.capability);
  validateEndpoint(endpoint);
  validateMcpCapability(capability);
  if (endpoint.project_identity !== capability.project_identity
      || !equal(endpoint.binding, capability.binding)
      || endpoint.endpoint_epoch !== capability.endpoint_epoch) {
    throw new HostContractError('BINDING_CONFLICT', 'MCP capability and endpoint identity differ.');
  }
  return freeze({ endpoint, capability });
}
