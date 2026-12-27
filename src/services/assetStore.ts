import { createId } from '@/engine/geometry';

const DB_NAME = 'kantier_assets_v1';
const STORE_NAME = 'glb_assets';
const DB_VERSION = 1;

interface StoredAssetRecord {
  id: string;
  fileName: string;
  mimeType: string;
  buffer: ArrayBuffer;
  savedAt: string;
}

function openAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Impossibile aprire IndexedDB locale.'));
  });
}

/**
 * Stores a local .glb / .gltf file binary safely inside IndexedDB
 * (avoiding localStorage 5MB quota crashes).
 */
export async function saveGlbAsset(
  file: File,
): Promise<{ assetId: string; fileName: string; byteLength: number }> {
  const buffer = await file.arrayBuffer();
  const assetId = createId('glb');
  const db = await openAssetDb();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const record: StoredAssetRecord = {
      id: assetId,
      fileName: file.name,
      mimeType: file.type || 'model/gltf-binary',
      buffer,
      savedAt: new Date().toISOString(),
    };
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Errore salvataggio asset 3D in IndexedDB.'));
  });

  db.close();
  return { assetId, fileName: file.name, byteLength: buffer.byteLength };
}

/**
 * Retrieves a previously saved .glb / .gltf binary as an object URL.
 * Caller MUST call URL.revokeObjectURL(url) when unmounting.
 */
export async function loadGlbAssetUrl(assetId: string): Promise<string | null> {
  try {
    const db = await openAssetDb();
    const record = await new Promise<StoredAssetRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(assetId);
      req.onsuccess = () => resolve(req.result as StoredAssetRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!record) return null;
    const blob = new Blob([record.buffer], { type: record.mimeType || 'model/gltf-binary' });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export async function deleteGlbAsset(assetId: string): Promise<void> {
  try {
    const db = await openAssetDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(assetId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore cleanup errors
  }
}
