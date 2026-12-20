import type { MarkPlan, MarkRow } from './plan';

export type LocalMarkChange = MarkPlan & {
  id: string;
  insertId: string | null;
  createdAt: number;
};

const DB_NAME = 'ghars-local';
const STORE_NAME = 'session-mark-changes';
const queues = new Map<string, Promise<void>>();

// Keep the previous device-only audio key so existing corrections remain playable.
export type LocalWordClip = {audio: Blob; seconds:number};
export async function localWordClip(key:string,location:string,value?:LocalWordClip|null):Promise<LocalWordClip|undefined>{
  const db=await openDatabase();
  const id='flag:'+key+':'+location;
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE_NAME,value===undefined?'readonly':'readwrite');
    const store=tx.objectStore(STORE_NAME);
    const request=value===undefined?store.get(id):value===null?store.delete(id):store.put(value,id);
    tx.oncomplete=()=>{db.close();resolve(value===undefined?request.result:value??undefined)};
    tx.onabort=()=>{db.close();reject(tx.error)};
  });
}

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
    transaction.oncomplete = () => db.close();
    request.onsuccess = () => resolve((request.result as LocalMarkChange[] | undefined) ?? []);
    request.onerror = () => reject(request.error);
  });
}

export async function saveSessionMarkChange(sessionId: string, change: LocalMarkChange): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  return updateChanges(sessionId, changes => [...changes, change]);
}

export function acknowledgeChanges(key:string,ids:string[]){
  const saved=new Set(ids);
  return updateChanges(key,rows=>rows.filter(row=>!saved.has(row.id)));
}

async function updateChanges(sessionId: string, update: (rows: LocalMarkChange[]) => LocalMarkChange[]) {
  const previous = queues.get(sessionId) ?? Promise.resolve();
  const current = previous.then(async () => {
    const db = await openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const read = store.get(sessionId);
        read.onsuccess = () => {
          try { store.put(update(read.result ?? []), sessionId); }
          catch (error) { tx.abort(); reject(error); }
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });
  queues.set(sessionId, current);
  try { await current; }
  finally { if (queues.get(sessionId) === current) queues.delete(sessionId); }
}

export async function clearSessionMarkChanges(sessionId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(sessionId);
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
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
    rows = rows.filter((row) => !removed.has(row.id) && row.id !== change.insertId);
    if (change.insert) {
      rows.push({
        id: change.insertId ?? change.id,
        location: change.location,
        letterIndex: change.insert.letterIndex,
        gapIndex: change.insert.gapIndex,
        note: change.insert.note,
        date: new Date(change.createdAt).toISOString(),
        typeId: change.insert.typeId,
        subtypeId: change.insert.subtypeId,
        readonly: false,
      });
    }
  }
  return rows;
}
