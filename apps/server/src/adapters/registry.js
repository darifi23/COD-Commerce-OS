// Adapter registry — keyed by provider. Adapters register themselves
// (or are registered by their index module); services resolve an adapter
// for a workspace integration via `adapterForIntegration()` in
// services/integrationsService.js. Unknown providers throw — a caller
// must never silently fall back to a different provider's adapter.
import { ApiError } from '../../../../packages/shared/src/errors.js';

const registry = new Map();

export function registerAdapter(provider, AdapterClass) {
  if (!provider || typeof AdapterClass !== 'function') {
    throw new Error('registerAdapter requires a provider key and an adapter class');
  }
  registry.set(provider, AdapterClass);
}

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
