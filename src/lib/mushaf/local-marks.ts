import type { MarkPlan, MarkRow } from './plan';

export type LocalMarkChange = MarkPlan & {
  id: string;
  insertId: string | null;
  createdAt: number;
};

const DB_NAME = 'ghars-local';
const STORE_NAME = 'session-mark-changes';
const queues = new Map<string, Promise<void>>();

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function getSessionMarkChanges(sessionId: string): Promise<LocalMarkChange[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(sessionId);
    request.onsuccess = () => resolve((request.result as LocalMarkChange[] | undefined) ?? []);
    request.onerror = () => reject(request.error);
  });
}

export async function saveSessionMarkChange(sessionId: string, change: LocalMarkChange): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const previous = queues.get(sessionId) ?? Promise.resolve();
  const current = previous.then(async () => {
    const db = await openDatabase();
    const changes = await getSessionMarkChanges(sessionId);
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put([...changes, change], sessionId);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  });
  queues.set(sessionId, current);
  await current;
}

export async function clearSessionMarkChanges(sessionId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(sessionId);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function flushSessionMarkChanges(sessionId: string): Promise<void> {
  const current = queues.get(sessionId);
  if (current) await current;
}

export function mergeSessionMarkChanges(initial: MarkRow[], changes: LocalMarkChange[]): MarkRow[] {
  let rows = [...initial];
  for (const change of changes) {
    const removed = new Set(change.removeIds);
    rows = rows.filter((row) => !removed.has(row.id));
    if (change.insert) {
      rows.push({
        id: change.insertId ?? change.id,
        location: change.location,
        letterIndex: change.insert.letterIndex,
        typeId: change.insert.typeId,
        subtypeId: change.insert.subtypeId,
        readonly: false,
      });
    }
  }
  return rows;
}
