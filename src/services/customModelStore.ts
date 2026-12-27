import { createId } from '@/engine/geometry';

const DB_NAME = 'kantier_custom_models';
const STORE_NAME = 'models';
const DB_VERSION = 1;

/** Max accepted local .glb file size (~35 MB). */
export const MAX_CUSTOM_MODEL_BYTES = 35 * 1024 * 1024;

export interface CustomModelMeta {
  id: string;
  name: string;
  sizeBytes: number;
  createdAt: string;
}

interface StoredCustomModelRecord extends CustomModelMeta {
  blob: Blob;
}

/** In-memory cache of active ObjectURLs keyed by model id (avoid recreating blobs on re-renders). */
const objectUrlCache = new Map<string, string>();
const inFlightUrlLookups = new Map<string, Promise<string | null>>();

function openCustomModelsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB non disponibile in questo ambiente.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('Impossibile aprire il database locale dei modelli 3D.'));
  });
}

/** Validates GLB binary magic header (`glTF` = 0x67 0x6C 0x54 0x46) and version (2). */
async function validateGlbFile(file: File): Promise<void> {
  if (file.size === 0) {
    throw new Error('Il file selezionato è vuoto.');
  }
  if (file.size > MAX_CUSTOM_MODEL_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Il modello pesa ${mb} MB (limite massimo 35 MB). Comprimilo in .glb Draco prima di importarlo.`,
    );
  }
  const headerBuf = await file.slice(0, 12).arrayBuffer();
  if (headerBuf.byteLength < 12) {
    throw new Error('File .glb non valido (intestazione incompleta).');
  }
  const view = new DataView(headerBuf);
  const magic = view.getUint32(0, true);
  // Little-endian 'glTF' = 0x46546C67
  if (magic !== 0x46546c67) {
    throw new Error('Il file selezionato non è un modello .glb binario valido (header glTF mancante).');
  }
  const version = view.getUint32(4, true);
  if (version !== 2) {
    throw new Error(`Versione glTF non supportata (v${version}). Esporta il modello in glTF 2.0 (.glb).`);
  }
}

/** Validates and stores a user-imported `.glb` model in local IndexedDB (never serialized into .kantier.json). */
export async function saveCustomModel(file: File): Promise<CustomModelMeta> {
  await validateGlbFile(file);

  const id = createId('cmod');
  const createdAt = new Date().toISOString();
  const blob = new Blob([await file.arrayBuffer()], { type: 'model/gltf-binary' });
  const record: StoredCustomModelRecord = {
    id,
    name: file.name,
    sizeBytes: file.size,
    createdAt,
    blob,
  };

  const db = await openCustomModelsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('Errore nel salvataggio del modello .glb in IndexedDB.'));
    });
  } finally {
    db.close();
  }

  // Prime in-memory URL cache immediately so the 3D scene renders without an extra DB roundtrip
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(id, url);

  return {
    id,
    name: record.name,
    sizeBytes: record.sizeBytes,
    createdAt: record.createdAt,
  };
}

/** Returns a cached ObjectURL for a stored local custom `.glb` model, or `null` if missing on this PC. */
export async function getCustomModelUrl(id: string): Promise<string | null> {
  const cached = objectUrlCache.get(id);
  if (cached) return cached;

  const existingPromise = inFlightUrlLookups.get(id);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    try {
      const db = await openCustomModelsDb();
      let record: StoredCustomModelRecord | undefined;
      try {
        record = await new Promise<StoredCustomModelRecord | undefined>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(id);
          req.onsuccess = () => resolve(req.result as StoredCustomModelRecord | undefined);
          req.onerror = () => reject(req.error);
        });
      } finally {
        db.close();
      }
      if (!record?.blob) return null;
      const url = URL.createObjectURL(record.blob);
      objectUrlCache.set(id, url);
      return url;
    } catch {
      return null;
    } finally {
      inFlightUrlLookups.delete(id);
    }
  })();

  inFlightUrlLookups.set(id, promise);
  return promise;
}

/** Lists metadata of all custom `.glb` models saved locally in IndexedDB. */
export async function listCustomModels(): Promise<CustomModelMeta[]> {
  try {
    const db = await openCustomModelsDb();
    try {
      const records = await new Promise<StoredCustomModelRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result as StoredCustomModelRecord[]) ?? []);
        req.onerror = () => reject(req.error);
      });
      return records.map(({ id, name, sizeBytes, createdAt }) => ({
        id,
        name,
        sizeBytes,
        createdAt,
      }));
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

/** Checks whether a custom model ID exists in local IndexedDB on this machine. */
export async function hasCustomModel(id: string): Promise<boolean> {
  if (objectUrlCache.has(id)) return true;
  try {
    const db = await openCustomModelsDb();
    try {
      const count = await new Promise<number>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).count(id);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return count > 0;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

/** Removes a custom `.glb` model from local IndexedDB and revokes its cached ObjectURL. */
export async function deleteCustomModel(id: string): Promise<void> {
  const cached = objectUrlCache.get(id);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(id);
  }
  try {
    const db = await openCustomModelsDb();
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } finally {
      db.close();
    }
  } catch {
    // Ignore DB cleanup errors
  }
}

/** Revokes cached ObjectURLs for any custom models no longer referenced by the current project. */
export function releaseUnusedUrls(activeIds: Iterable<string>): void {
  const keep = new Set(activeIds);
  for (const [id, url] of objectUrlCache.entries()) {
    if (!keep.has(id)) {
      URL.revokeObjectURL(url);
      objectUrlCache.delete(id);
    }
  }
}

/** Revokes all cached ObjectURLs (e.g. when unmounting the 3D canvas). */
export function releaseAllCustomModelUrls(): void {
  for (const url of objectUrlCache.values()) {
    URL.revokeObjectURL(url);
  }
  objectUrlCache.clear();
}
