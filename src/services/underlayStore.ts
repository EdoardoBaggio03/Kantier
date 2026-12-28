import { createId } from '@/engine/geometry';
import type { VectorPrimitives } from '@/engine/autoTrace';
import {
  extractPdfVectorPrimitives,
  MAX_STORED_VECTOR_PRIMITIVES,
} from '@/engine/autoTraceVector';

const DB_NAME = 'kantier_underlays';
const STORE_NAME = 'underlays';
const DB_VERSION = 1;

/** Max accepted local underlay file size (35 MB). */
export const MAX_UNDERLAY_BYTES = 35 * 1024 * 1024;

/** Cap rendered PDF long edge to keep Konva texture sharp and memory bounded. */
const MAX_PDF_RENDER_PX = 4096;
const TARGET_PDF_SCALE = 2.5;

export interface UnderlayMeta {
  id: string;
  name: string;
  widthPx: number;
  heightPx: number;
  sizeBytes: number;
  createdAt: string;
  pageNumber?: number;
  pageCount?: number;
}

interface StoredUnderlayRecord {
  id: string;
  name: string;
  widthPx: number;
  heightPx: number;
  sizeBytes: number;
  createdAt: string;
  blob: Blob;
  /** Optional local-only PDF vector cache for offline Track A auto-trace (never saved in .kantier.json) */
  vectorPrimitives?: VectorPrimitives;
}

export interface UnderlaySourceData {
  blob: Blob;
  widthPx: number;
  heightPx: number;
  vectorPrimitives?: VectorPrimitives;
}

/** In-memory cache of active ObjectURLs keyed by underlay imageId. */
const objectUrlCache = new Map<string, string>();
const inFlightUrlLookups = new Map<string, Promise<string | null>>();

let pdfWorkerInitialized = false;

async function loadOfflinePdfJs() {
  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  if (!pdfWorkerInitialized) {
    // 100% local Vite-bundled worker URL — zero external CDN requests at runtime
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
    pdfWorkerInitialized = true;
  }
  return pdfjsLib;
}

function openUnderlaysDb(): Promise<IDBDatabase> {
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
      reject(req.error ?? new Error('Impossibile aprire il database locale dei sottofondi.'));
  });
}

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

function isSupportedImageFile(file: File): boolean {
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

function validateFileSize(file: File): void {
  if (file.size === 0) {
    throw new Error('Il file selezionato è vuoto.');
  }
  if (file.size > MAX_UNDERLAY_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Il file pesa ${mb} MB (limite massimo 35 MB). Riduci la risoluzione prima di importarlo.`,
    );
  }
}

function loadImageDimensionsFromBlob(blob: Blob): Promise<{ widthPx: number; heightPx: number }> {
  return new Promise((resolve, reject) => {
    const tmpUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(tmpUrl);
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        reject(new Error('Immagine sottofondo non valida o vuota.'));
        return;
      }
      resolve({ widthPx: img.naturalWidth, heightPx: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(tmpUrl);
      reject(new Error('Immagine sottofondo non valida o corrotta.'));
    };
    img.src = tmpUrl;
  });
}

/** Lazy-loads pdfjs-dist offline to inspect page count of a local PDF file. */
export async function inspectPdfPageCount(file: File): Promise<number> {
  validateFileSize(file);
  const pdfjsLib = await loadOfflinePdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  let pdf: Awaited<typeof loadingTask.promise> | null = null;
  try {
    pdf = await loadingTask.promise;
    return pdf.numPages;
  } finally {
    if (pdf) {
      await pdf.destroy();
    } else {
      await loadingTask.destroy().catch(() => {});
    }
  }
}

async function renderPdfPageToPngBlob(
  file: File,
  pageNumber = 1,
): Promise<{
  blob: Blob;
  widthPx: number;
  heightPx: number;
  pageNumber: number;
  pageCount: number;
  vectorPrimitives?: VectorPrimitives;
}> {
  const pdfjsLib = await loadOfflinePdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  let pdf: Awaited<typeof loadingTask.promise> | null = null;
  let page: Awaited<ReturnType<Awaited<typeof loadingTask.promise>['getPage']>> | null = null;

  try {
    pdf = await loadingTask.promise;
    const pageCount = pdf.numPages;
    const clampedPage = Math.max(1, Math.min(pageCount, Math.floor(pageNumber)));
    page = await pdf.getPage(clampedPage);

    const baseViewport = page.getViewport({ scale: 1 });
    const maxEdge = Math.max(baseViewport.width, baseViewport.height, 1);
    const targetScale = Math.min(TARGET_PDF_SCALE, MAX_PDF_RENDER_PX / maxEdge);
    const viewport = page.getViewport({ scale: Math.max(1, targetScale) });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Impossibile inizializzare il contesto Canvas 2D per il PDF.');
    }

    // Pure white drafting backdrop so transparent CAD/vector PDFs stay legible
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;

    // Extract lightweight vector primitives into rasterized pixel coordinates (strictly local IndexedDB cache)
    let vectorPrimitives: VectorPrimitives | undefined;
    try {
      const opList = await page.getOperatorList();
      const extracted = extractPdfVectorPrimitives(
        opList,
        viewport.transform,
        pdfjsLib.OPS,
        MAX_STORED_VECTOR_PRIMITIVES,
      );
      if (extracted.segments.length + extracted.filledRects.length > 0) {
        vectorPrimitives = extracted;
      }
    } catch {
      // Silent fallback to Track B (raster CV) if operator list inspection fails on exotic PDFs
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Errore nella conversione della pagina PDF in immagine.'));
        },
        'image/png',
      );
    });

    return {
      blob,
      widthPx: canvas.width,
      heightPx: canvas.height,
      pageNumber: clampedPage,
      pageCount,
      vectorPrimitives,
    };
  } finally {
    page?.cleanup();
    if (pdf) {
      await pdf.destroy();
    } else {
      await loadingTask.destroy().catch(() => {});
    }
  }
}

/**
 * Validates and saves a PNG, JPG, WebP, or PDF underlay strictly in local IndexedDB
 * (never serialized as base64 in `.kantier.json`).
 */
export async function saveUnderlay(
  file: File,
  options?: { pdfPage?: number },
): Promise<UnderlayMeta> {
  validateFileSize(file);

  let blob: Blob;
  let widthPx: number;
  let heightPx: number;
  let pageNumber: number | undefined;
  let pageCount: number | undefined;
  let vectorPrimitives: VectorPrimitives | undefined;

  if (isPdfFile(file)) {
    const rendered = await renderPdfPageToPngBlob(file, options?.pdfPage ?? 1);
    blob = rendered.blob;
    widthPx = rendered.widthPx;
    heightPx = rendered.heightPx;
    pageNumber = rendered.pageNumber;
    pageCount = rendered.pageCount;
    vectorPrimitives = rendered.vectorPrimitives;
  } else if (isSupportedImageFile(file)) {
    const mime =
      file.type && file.type.startsWith('image/')
        ? file.type
        : file.name.toLowerCase().endsWith('.webp')
          ? 'image/webp'
          : file.name.toLowerCase().endsWith('.png')
            ? 'image/png'
            : 'image/jpeg';
    blob = new Blob([await file.arrayBuffer()], { type: mime });
    const dims = await loadImageDimensionsFromBlob(blob);
    widthPx = dims.widthPx;
    heightPx = dims.heightPx;
  } else {
    throw new Error('Formato non supportato. Seleziona un file PNG, JPG, WebP o PDF.');
  }

  const id = createId('und');
  const createdAt = new Date().toISOString();
  const displayName =
    pageCount && pageCount > 1 && pageNumber
      ? `${file.name} (p.${pageNumber}/${pageCount})`
      : file.name;

  const record: StoredUnderlayRecord = {
    id,
    name: displayName,
    widthPx,
    heightPx,
    sizeBytes: blob.size,
    createdAt,
    blob,
    ...(vectorPrimitives ? { vectorPrimitives } : {}),
  };

  const db = await openUnderlaysDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('Errore nel salvataggio del sottofondo in IndexedDB.'));
    });
  } finally {
    db.close();
  }

  // Prime ObjectURL cache immediately so Canvas2D renders without an extra DB read
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(id, url);

  return {
    id,
    name: displayName,
    widthPx,
    heightPx,
    sizeBytes: blob.size,
    createdAt,
    pageNumber,
    pageCount,
  };
}

/** Returns a cached ObjectURL for a stored local underlay, or `null` if missing on this PC. */
export async function getUnderlayUrl(id: string): Promise<string | null> {
  const cached = objectUrlCache.get(id);
  if (cached) return cached;

  const existingPromise = inFlightUrlLookups.get(id);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    try {
      const db = await openUnderlaysDb();
      let record: StoredUnderlayRecord | undefined;
      try {
        record = await new Promise<StoredUnderlayRecord | undefined>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(id);
          req.onsuccess = () => resolve(req.result as StoredUnderlayRecord | undefined);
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

/**
 * Loads the raw stored image Blob and optional PDF vector cache from local IndexedDB
 * for offline auto-trace processing. Pre-v1.1.0 records simply have `vectorPrimitives: undefined`.
 */
export async function getUnderlayData(id: string): Promise<UnderlaySourceData | null> {
  try {
    const db = await openUnderlaysDb();
    let record: StoredUnderlayRecord | undefined;
    try {
      record = await new Promise<StoredUnderlayRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => resolve(req.result as StoredUnderlayRecord | undefined);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
    if (!record?.blob) return null;
    return {
      blob: record.blob,
      widthPx: record.widthPx,
      heightPx: record.heightPx,
      vectorPrimitives: record.vectorPrimitives,
    };
  } catch {
    return null;
  }
}

/** Checks whether an underlay image ID exists in local IndexedDB on this machine. */
export async function hasUnderlay(id: string): Promise<boolean> {
  if (objectUrlCache.has(id)) return true;
  try {
    const db = await openUnderlaysDb();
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

/** Deletes an underlay record from local IndexedDB and revokes its cached ObjectURL. */
export async function deleteUnderlay(id: string): Promise<void> {
  const cached = objectUrlCache.get(id);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(id);
  }
  try {
    const db = await openUnderlaysDb();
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

/** Revokes cached ObjectURLs for any underlays no longer referenced by active floors. */
export function releaseUnusedUrls(activeIds: Iterable<string>): void {
  const keep = new Set(activeIds);
  for (const [id, url] of objectUrlCache.entries()) {
    if (!keep.has(id)) {
      URL.revokeObjectURL(url);
      objectUrlCache.delete(id);
    }
  }
}

/** Revokes all cached ObjectURLs (e.g. on app teardown). */
export function releaseAllUnderlayUrls(): void {
  for (const url of objectUrlCache.values()) {
    URL.revokeObjectURL(url);
  }
  objectUrlCache.clear();
}
