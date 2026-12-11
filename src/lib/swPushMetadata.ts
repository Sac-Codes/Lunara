export interface SwPushMetadata {
  id: 'current';
  supabaseUrl: string;
  supabaseAnonKey: string;
  vapidPublicKey: string;
  endpoint: string;
  rotationToken: string;
}

const DB_NAME = 'lunara-push-sw';
const STORE_NAME = 'meta';
const RECORD_KEY = 'current';

function openPushMetaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open push metadata store'));
  });
}

export async function readSwPushMetadata(): Promise<SwPushMetadata | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openPushMetaDb();
    try {
      return await new Promise<SwPushMetadata | null>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
        req.onsuccess = () => resolve((req.result as SwPushMetadata | undefined) ?? null);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function writeSwPushMetadata(meta: Omit<SwPushMetadata, 'id'>): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openPushMetaDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({ id: RECORD_KEY, ...meta });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch {
    // Ignore storage unavailability (e.g. private browsing restrictions)
  }
}

export async function clearSwPushMetadata(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openPushMetaDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch {
    // Ignore
  }
}
