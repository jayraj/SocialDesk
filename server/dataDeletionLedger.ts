import fs from 'fs';
import path from 'path';

export interface DataDeletionRecord {
  confirmationCode: string;
  status: 'completed';
  requestedAt: string;
  scopeSummary: string;
  channelDisconnected: boolean;
}

const LEDGER_PATH = path.resolve(process.cwd(), '.meta-data-deletions.json');
const MAX_RECORDS = 500;
const CODE_PATTERN = /^del_[a-f0-9]{12,32}$/i;

const records = new Map<string, DataDeletionRecord>();
let loaded = false;

function loadOnce(): void {
  if (loaded) return;
  loaded = true;
  try {
    if (!fs.existsSync(LEDGER_PATH)) return;
    const raw = fs.readFileSync(LEDGER_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as DataDeletionRecord).confirmationCode === 'string' &&
        CODE_PATTERN.test((item as DataDeletionRecord).confirmationCode)
      ) {
        const rec = item as DataDeletionRecord;
        records.set(rec.confirmationCode, {
          confirmationCode: rec.confirmationCode,
          status: 'completed',
          requestedAt:
            typeof rec.requestedAt === 'string' ? rec.requestedAt : new Date().toISOString(),
          scopeSummary:
            typeof rec.scopeSummary === 'string'
              ? rec.scopeSummary
              : 'Meta channel bindings, webhook queues & OAuth sessions purged.',
          channelDisconnected: Boolean(rec.channelDisconnected),
        });
      }
    }
  } catch {
    // Start cleanly if ledger is unreadable
  }
}

function persistAtomic(): void {
  try {
    const entries = Array.from(records.values())
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))
      .slice(0, MAX_RECORDS);
    const tmpPath = `${LEDGER_PATH}.tmp.${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(entries, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpPath, LEDGER_PATH);
  } catch {
    // Non-fatal in read-only test contexts
  }
}

export function isValidDeletionCode(code: string): boolean {
  return CODE_PATTERN.test(code.trim());
}

export function recordDataDeletion(entry: DataDeletionRecord): DataDeletionRecord {
  loadOnce();
  const normalized: DataDeletionRecord = {
    confirmationCode: entry.confirmationCode.trim(),
    status: 'completed',
    requestedAt: entry.requestedAt,
    scopeSummary: entry.scopeSummary,
    channelDisconnected: Boolean(entry.channelDisconnected),
  };
  records.set(normalized.confirmationCode, normalized);
  while (records.size > MAX_RECORDS) {
    const oldest = Array.from(records.values()).sort((a, b) =>
      a.requestedAt.localeCompare(b.requestedAt)
    )[0];
    if (!oldest) break;
    records.delete(oldest.confirmationCode);
  }
  persistAtomic();
  return normalized;
}

export function getDataDeletionRecord(code: string): DataDeletionRecord | null {
  loadOnce();
  const cleaned = code.trim();
  if (!CODE_PATTERN.test(cleaned)) return null;
  return records.get(cleaned) ?? null;
}
