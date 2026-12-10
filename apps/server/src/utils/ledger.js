// Ledger writer — DATABASE_SCHEMA.md §18.1. Append-only, idempotent.
// Never throws: a failed ledger write must not roll back the operation it
// records (same rule as utils/audit.js). A duplicate idempotencyKey is not
// an error — it is the guard that stops the KDP double-counting failure
// (re-import / re-finalisation creating a second entry).
import LedgerEntry from '../models/LedgerEntry.js';
import logger from './logger.js';

export async function writeLedgerEntry({
  workspaceId,
  orderId = null,
  expenseId = null,
  payoutId = null,
  type,
  amountMinor,
  currency = 'MAD',
  date = new Date(),
  status = 'posted',
  reversesEntryId = null,
  idempotencyKey = null,
  source = null,
  reference = null,
  note = '',
  createdBy = null,
}) {
  try {
    if (!Number.isInteger(amountMinor)) throw new Error('Ledger amount must be integer minor units');
    if (idempotencyKey) {
      const existing = await LedgerEntry.findOne({ workspaceId, idempotencyKey }).select('_id').lean();
      if (existing) return existing;
    }
    const entry = await LedgerEntry.create({
      workspaceId,
      orderId,
      expenseId,
      payoutId,
      type,
      amountMinor,
      currency,
      date,
      status,
      reversesEntryId,
      idempotencyKey,
      direction: amountMinor >= 0 ? 'credit' : 'debit',
      source,
      reference,
      note,
      createdBy,
    });
    return entry;
  } catch (err) {
    // Duplicate-key race on the idempotency index: another write already won.
    if (err && err.code === 11000 && idempotencyKey) {
      return LedgerEntry.findOne({ workspaceId, idempotencyKey }).select('_id').lean();
    }
    logger.error('Failed to write ledger entry', { type, message: err.message });
    return null;
  }
}

export default { writeLedgerEntry };
