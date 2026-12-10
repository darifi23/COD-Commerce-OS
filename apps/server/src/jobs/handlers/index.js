// Job handlers — one function per job type (SYSTEM_ARCHITECTURE §10).
// Every handler is IDEMPOTENT (safe to retry) and never throws a secret.
// Handlers receive (payload, { attempt, maxAttempts, jobId }) and return
// a plain result object. They do NOT import the queue (no cycle): the
// queue imports this registry.
import { deliverWhatsAppMessage } from './whatsappSend.js';
import { syncShipmentTracking } from './carrierSync.js';
import { syncIntegration } from './integrationSync.js';
import { syncSenditDistrictsJob } from './senditDistrictsSync.js';
import { runAutomation } from './automationRun.js';

export const HANDLERS = Object.freeze({
  'whatsapp.send': deliverWhatsAppMessage,
  'carrier.sync': syncShipmentTracking,
  'integration.sync': syncIntegration,
  'sendit.districts_sync': syncSenditDistrictsJob,
  'automation.run': runAutomation,
});

export function getHandler(name) {
  return HANDLERS[name] ?? null;
}

export function hasHandler(name) {
  return Boolean(HANDLERS[name]);
}

export const JOB_NAMES = Object.freeze(Object.keys(HANDLERS));

export default { HANDLERS, getHandler, hasHandler, JOB_NAMES };
