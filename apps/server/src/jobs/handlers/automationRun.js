// Handler: automation.run — execute one automation run.
// Payload: { workspaceId, runId, depth }. Idempotent: a run already
// `succeeded` is a no-op success. On failure the handler throws so the
// queue retries per policy (exponential backoff, up to 3 attempts); the
// run row records `failed` on intermediate attempts and `dead` on the
// final one, so the failure stays visible in run history.
//
// The service is imported dynamically: automationService imports
// whatsappService, which imports the queue, which imports this registry
// — a static import here would close that cycle at module-evaluation
// time. The handler body only ever runs after all modules loaded.
export async function runAutomation(payload, { attempt, maxAttempts }) {
  const { runId } = payload ?? {};
  if (!runId) throw new Error('automation.run job is missing runId');
  const { executeRun } = await import('../../services/automationService.js');
  return executeRun(runId, { attempt, maxAttempts });
}

export default runAutomation;
