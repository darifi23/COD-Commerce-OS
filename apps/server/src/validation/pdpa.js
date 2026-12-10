// PDPA deletion confirmation schemas — docs/PDPA_DATA.md.
// Deletion is confirmed by re-typing an exact identifier (workspace name
// for a workspace, account email for an account) so a stray click or a
// forged form can never delete data.
import { z } from 'zod';

export const deleteWorkspaceSchema = z.object({
  workspaceName: z.string().trim().min(1, 'workspaceName is required (type the exact workspace name)'),
});

export const deleteAccountSchema = z.object({
  email: z.string().trim().toLowerCase().email('A valid email is required (type your exact account email)'),
});

export default { deleteWorkspaceSchema, deleteAccountSchema };
