// Adapter registry — keyed by provider. Adapters register themselves
// (or are registered by their index module); services resolve an adapter
// for a workspace integration via `adapterForIntegration()` in
// services/integrationsService.js. Unknown providers throw — a caller
// must never silently fall back to a different provider's adapter.
//
// Carrier adapters are keyed `carrier:<code>` (e.g. `carrier:mock`,
// `carrier:sendit`); services/integrationsService.buildCarrierAdapter
// resolves through here.
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { MockCarrierAdapter } from './carriers/mock.js';
import { SenditCarrierAdapter } from './carriers/sendit.js';

const registry = new Map();

export function registerAdapter(provider, AdapterClass) {
  if (!provider || typeof AdapterClass !== 'function') {
    throw new Error('registerAdapter requires a provider key and an adapter class');
  }
  registry.set(provider, AdapterClass);
}

// Carrier adapters, registered at import time.
registerAdapter('carrier:mock', MockCarrierAdapter);
registerAdapter('carrier:sendit', SenditCarrierAdapter);

export function getAdapterClass(provider) {
  const cls = registry.get(provider);
  if (!cls) throw ApiError.notFound(`No adapter registered for provider: ${provider}`, 'NOT_FOUND');
  return cls;
}

export function createAdapter(provider, opts = {}) {
  const Cls = getAdapterClass(provider);
  return new Cls(opts);
}

export function registeredProviders() {
  return [...registry.keys()];
}

export function hasAdapter(provider) {
  return registry.has(provider);
}

export default { registerAdapter, getAdapterClass, createAdapter, registeredProviders, hasAdapter };
