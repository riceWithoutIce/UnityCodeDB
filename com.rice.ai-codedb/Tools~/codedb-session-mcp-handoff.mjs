import { addAbortListener } from 'node:events';
import { equal, validateBinding } from './codedb-session-contract.mjs';
import { HostContractError } from './codedb-session-host-contract.mjs';
import { createMcpDelivery } from './codedb-session-mcp-delivery.mjs';

const identityKeys = ['project_identity', 'binding', 'endpoint_epoch'];

function matchesIdentity(identity, endpoint) {
  try {
    if (!identity || typeof identity !== 'object' || Array.isArray(identity)
        || Reflect.ownKeys(identity).length !== identityKeys.length
        || !identityKeys.every(key => Object.hasOwn(identity, key))) {
      return false;
    }

    const peer = structuredClone(identity);
    validateBinding(peer.binding);
    return peer.project_identity === endpoint.project_identity
      && peer.endpoint_epoch === endpoint.endpoint_epoch
      && equal(peer.binding, endpoint.binding);
  } catch {
    return false;
  }
}

// The owner pairs a peer selected through a trusted channel. Possession of
// the returned receiver is what authorizes its one local delivery.
export function createMcpHandoff(delivery, tenureSignal) {
  if (!(tenureSignal instanceof AbortSignal)) throw new TypeError('Owner tenure signal required.');

  let packet = createMcpDelivery(delivery);
  let paired = false;
  const revocation = new AbortController();
  let abortSubscription;

  function close() {
    if (revocation.signal.aborted) return;
    packet = null;
    abortSubscription?.[Symbol.dispose]();
    abortSubscription = null;
    revocation.abort();
  }

  function requireOpen() {
    if (revocation.signal.aborted) {
      throw new HostContractError('CLOSED', 'MCP handoff is closed.');
    }
  }

  function requireUnpaired() {
    requireOpen();
    if (paired) {
      throw new HostContractError('REPLAY_REJECTED', 'MCP handoff was already paired.');
    }
  }

  function receive() {
    requireOpen();
    if (packet === null) {
      throw new HostContractError('REPLAY_REJECTED', 'MCP handoff was already received.');
    }

    const result = Object.freeze({ ...packet, signal: revocation.signal });
    packet = null;
    return result;
  }

  if (tenureSignal.aborted) close();
  else abortSubscription = addAbortListener(tenureSignal, close);

  return Object.freeze({
    pair(identity) {
      requireUnpaired();
      const sameIdentity = matchesIdentity(identity, packet.endpoint);
      requireUnpaired();
      if (!sameIdentity) {
        throw new HostContractError('BINDING_CONFLICT', 'MCP peer identity differs from the owner tenure.');
      }

      paired = true;
      return Object.freeze({ receive });
    },
    close
  });
}
