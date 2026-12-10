// Zod request validation — replaces req[source] with the parsed data, which
// STRIPS unknown fields. That is what discards a client-sent workspaceId in
// the body: req.workspaceId (set by workspaceScope) is authoritative.
// Details shape per API docs §1.4: [{ field, message }].
import { sendError } from '../../../../packages/shared/src/response.js';

export function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const details = result.error.issues.map((i) => ({
        field: i.path.length ? i.path.join('.') : source,
        message: i.message,
      }));
      return sendError(res, 400, 'Validation failed', 'VALIDATION_ERROR', details);
    }
    req[source] = result.data;
    next();
  };
}

export default validate;
