import { createId } from '@/engine/geometry';

const DB_NAME = 'kantier_site_note_photos';
const STORE_NAME = 'photos';
const DB_VERSION = 1;

/** Max accepted local photo size (15 MB). */
export const MAX_SITE_NOTE_PHOTO_BYTES = 15 * 1024 * 1024;
const MAX_PHOTO_EDGE_PX = 2048;
const RESIZE_JPEG_QUALITY = 0.85;

export interface SiteNotePhotoMeta {
  id: string;
  name: string;
  sizeBytes: number;
  widthPx: number;
  heightPx: number;
  createdAt: string;
}

interface StoredSiteNotePhotoRecord extends SiteNotePhotoMeta {
  blob: Blob;
}

const objectUrlCache = new Map<string, string>();
const inFlightUrlLookups = new Map<string, Promise<string | null>>();

function openSiteNotePhotosDb(): Promise<IDBDatabase> {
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
      reject(req.error ?? new Error('Impossibile aprire il database locale delle foto di cantiere.'));
  });
}

function isSupportedPhotoFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    file.type === 'image/png' ||
    file.type === 'image/jpeg' ||
    file.type === 'image/webp' ||
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp')
  );
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const tmpUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(tmpUrl);
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        reject(new Error('Foto non valida o vuota.'));
        return;
      }
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(tmpUrl);
      reject(new Error('Impossibile decodificare l\'immagine selezionata.'));
    };
    img.src = tmpUrl;
  });
}

/**
 * Validates, optionally downscales (> 2048 px long edge -> JPEG 0.85), and stores a site note
 * photo strictly in local IndexedDB (`kantier_site_note_photos`). Never serialized into JSON.
 */
export async function saveSiteNotePhoto(file: File): Promise<SiteNotePhotoMeta> {
  if (file.size === 0) {
    throw new Error('Il file foto selezionato è vuoto.');
  }
  if (file.size > MAX_SITE_NOTE_PHOTO_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(`La foto pesa ${mb} MB (limite massimo 15 MB).`);
  }
  if (!isSupportedPhotoFile(file)) {
    throw new Error('Formato non supportato. Seleziona un\'immagine PNG, JPG o WebP.');
  }

  const rawMime =
    file.type && file.type.startsWith('image/')
      ? file.type
      : file.name.toLowerCase().endsWith('.webp')
        ? 'image/webp'
        : file.name.toLowerCase().endsWith('.png')
          ? 'image/png'
          : 'image/jpeg';

  let finalBlob: Blob = new Blob([await file.arrayBuffer()], { type: rawMime });
  const img = await loadImageFromBlob(finalBlob);
  let widthPx = img.naturalWidth;
  let heightPx = img.naturalHeight;

  const maxEdge = Math.max(widthPx, heightPx);
  if (maxEdge > MAX_PHOTO_EDGE_PX) {
    const ratio = MAX_PHOTO_EDGE_PX / maxEdge;
    const targetW = Math.max(1, Math.round(widthPx * ratio));
    const targetH = Math.max(1, Math.round(heightPx * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const resizedBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', RESIZE_JPEG_QUALITY),
      );
      if (resizedBlob) {
        finalBlob = resizedBlob;
        widthPx = targetW;
        heightPx = targetH;
      }
    }
  }

  const id = createId('sphoto');
  const createdAt = new Date().toISOString();
  const record: StoredSiteNotePhotoRecord = {
    id,
    name: file.name,
    sizeBytes: finalBlob.size,
    widthPx,
    heightPx,
    createdAt,
    blob: finalBlob,
  };

  const db = await openSiteNotePhotosDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('Errore nel salvataggio della foto in IndexedDB.'));
    });
  } finally {
    db.close();
  }

  const url = URL.createObjectURL(finalBlob);
  objectUrlCache.set(id, url);

  return {
    id,
    name: record.name,
    sizeBytes: record.sizeBytes,
    widthPx,
    heightPx,
    createdAt,
  };
}

/** Returns a cached ObjectURL for a local site note photo, or `null` if missing on this PC. */
export async function getSiteNotePhotoUrl(id: string): Promise<string | null> {
  const cached = objectUrlCache.get(id);
  if (cached) return cached;

  const existingPromise = inFlightUrlLookups.get(id);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    try {
      const db = await openSiteNotePhotosDb();
      let record: StoredSiteNotePhotoRecord | undefined;
      try {
        record = await new Promise<StoredSiteNotePhotoRecord | undefined>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(id);
          req.onsuccess = () => resolve(req.result as StoredSiteNotePhotoRecord | undefined);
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

/** Checks whether a photo ID exists locally in IndexedDB on this machine. */
export async function hasSiteNotePhoto(id: string): Promise<boolean> {
  if (objectUrlCache.has(id)) return true;
  try {
    const db = await openSiteNotePhotosDb();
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

/** Deletes a photo from local IndexedDB and revokes its cached ObjectURL. */
export async function deleteSiteNotePhoto(id: string): Promise<void> {
  const cached = objectUrlCache.get(id);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(id);
  }
  try {
    const db = await openSiteNotePhotosDb();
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

/** Revokes cached ObjectURLs for photos no longer referenced by the active project. */
export function releaseUnusedUrls(activeIds: Iterable<string>): void {
  const keep = new Set(activeIds);
  for (const [id, url] of objectUrlCache.entries()) {
    if (!keep.has(id)) {
      URL.revokeObjectURL(url);
      objectUrlCache.delete(id);
    }
  }
}
