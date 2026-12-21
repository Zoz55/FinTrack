import { emptyLedger, localDateTime, validateLedger, type Ledger } from './finance';

export type Snapshot = { revision: number; document: Ledger };
export function snapshot(data: unknown, validate = validateLedger): Snapshot {
  if (data && typeof data === 'object' && 'revision' in data && 'document' in data) {
    const { revision, document } = data;
    if (revision === 0 && document === null) return { revision, document: emptyLedger() };
    if (typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0) {
      return { revision, document: validate(document) };
    }
  }
  throw new Error('Invalid cloud response. Your ledger was not replaced.');
}

export type Rpc = (name: string, params: Record<string, unknown>) =>
  PromiseLike<{ data: unknown; error: { code: string } | null }>;

// Each open view holds its own revision. Never retry a stale transform
// against a document the user hasn't reviewed.
export class CloudLedger {
  private current?: Snapshot;
  constructor(private rpc: Rpc) {}

  async read() {
    const { data, error } = await this.rpc('fintrack_read', {});
    if (error) throw new Error('Could not load your Supabase ledger. Check your connection and sign in again.');
    return snapshot(data);
  }

  async open() {
    this.current = await this.read();
    return this.current.document;
  }

  async update(transform: (ledger: Ledger) => Ledger) {
    if (!this.current) throw new Error('Open your ledger first.');
    const { revision, document } = this.current;
    const next = validateLedger(transform(structuredClone(document)));
    if (new Blob([JSON.stringify(next)]).size > 20 * 1024 * 1024) throw new Error('This ledger exceeds the 20 MB limit.');
    const { data, error } = await this.rpc('fintrack_save', { expected_revision: revision, next_document: next });
    if (error?.code === 'PT409') throw new Error('Your ledger changed elsewhere. Reload and review the latest records before trying again.');
    if (error || data !== revision + 1) throw new Error('Save unconfirmed. Check your connection and reload to verify before retrying.');
    this.current = { revision: data, document: next };
    return next;
  }
}

export function downloadBackup(ledger: Ledger) {
  const blob = new Blob([JSON.stringify({ ...ledger, exportedAt: new Date().toISOString() })], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'fintrack-backup-' + localDateTime().slice(0, 10) + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Explicit, read-only recovery from the pre-cloud PWA on this origin.
export async function readLegacyLedger(): Promise<Ledger> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('fintrack');
    request.onupgradeneeded = () => request.transaction?.abort();
    request.onerror = () => reject(new Error('No readable FinTrack data in this browser. Try a JSON backup.'));
    request.onsuccess = () => {
      const db = request.result;
      try {
        const read = db.transaction('ledger', 'readonly').objectStore('ledger').get('current');
        read.onerror = () => reject(new Error('Could not read the old ledger.'));
        read.onsuccess = () => {
          try { resolve(validateLedger(read.result)); } catch (e) { reject(e); }
        };
      } catch (e) { reject(e); } finally { db.close(); }
    };
  });
}
