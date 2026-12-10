// "Send to lupul": tumut hands a rendered break to the sampler (lupul) through the browser's own storage (IndexedDB,
// same origin), so the break opens in lupul's Slices mode cut at its sixteen eighths. Nothing leaves this machine.
export interface BreakHandoff { id: string; rate: number; channels: Float32Array[]; slices: number[]; bpm: number; made: string }

const DB = 'ozo-handoff', STORE = 'breaks', KEY = 'latest';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function sendBreak(h: BreakHandoff): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(h, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  try { new BroadcastChannel(DB).postMessage({ type: 'break', id: h.id }); } catch { /* no channel: the page reads on load */ }
}

export async function takeBreak(): Promise<BreakHandoff | null> {
  const db = await open();
  const h = await new Promise<BreakHandoff | null>((resolve, reject) => {
    const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
    r.onsuccess = () => resolve((r.result as BreakHandoff | undefined) ?? null);
    r.onerror = () => reject(r.error);
  });
  db.close();
  return h;
}

/** lupul's page for a handed-off break. */
export const LUPUL_URL = '/modules/synths/sampler/demo.html?from=tumut';
