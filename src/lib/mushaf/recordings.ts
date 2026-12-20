export type Draft = { request?: {target:string;id:string}; audio: Blob; pages: number[]; seconds: number };
export async function draftStore(key: string, value?: Draft | null): Promise<Draft | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('ghars-recitation', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('drafts', value === undefined ? 'readonly' : 'readwrite');
      const store = transaction.objectStore('drafts');
      const read = value === undefined ? store.get(key) : null;
      if (value === null) store.delete(key);
      else if (value) store.put(value, key);
      transaction.oncomplete = () => {
        db.close();
        resolve(read?.result);
      };
      transaction.onabort = () => {
        db.close();
        reject(transaction.error);
      };
    };
  });
}

export async function listSaved(owner: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('ghars-recitation', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('drafts', 'readonly');
      const keys = transaction
        .objectStore('drafts')
        .getAllKeys(IDBKeyRange.bound(owner + ':', owner + ':~'));
      transaction.oncomplete = () => {
        db.close();
        resolve(keys.result.map(String).sort().reverse());
      };
      transaction.onabort = () => {
        db.close();
        reject(transaction.error);
      };
    };
  });
}
