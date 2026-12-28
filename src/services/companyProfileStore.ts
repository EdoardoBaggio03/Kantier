const DB_NAME = 'kantier_company_assets';
const STORE_NAME = 'assets';
const DB_VERSION = 1;
const LOGO_KEY = 'logo';

export const COMPANY_PROFILE_STORAGE_KEY = 'kantier.companyProfile';
/** Max accepted company logo size (5 MB). */
export const MAX_COMPANY_LOGO_BYTES = 5 * 1024 * 1024;
const MAX_LOGO_EDGE_PX = 1024;

export interface CompanyProfile {
  name: string;
  tagline: string;
  vatNumber: string;
  fiscalCode: string;
  address: string;
  city: string;
  email: string;
  phone: string;
  website: string;
  iban: string;
  defaultValidDays: number;
  paymentTerms: string;
  footerNotes: string;
}

export interface CompanyLogoMeta {
  id: 'logo';
  name: string;
  mimeType: string;
  sizeBytes: number;
  widthPx: number;
  heightPx: number;
  updatedAt: string;
}

export interface CompanyLogoDataUrl {
  dataUrl: string;
  widthPx: number;
  heightPx: number;
  format: 'PNG' | 'JPEG';
}

interface StoredCompanyLogoRecord extends CompanyLogoMeta {
  blob: Blob;
}

export const EMPTY_COMPANY_PROFILE: CompanyProfile = {
  name: '',
  tagline: '',
  vatNumber: '',
  fiscalCode: '',
  address: '',
  city: '',
  email: '',
  phone: '',
  website: '',
  iban: '',
  defaultValidDays: 30,
  paymentTerms: '30% acconto alla conferma, 40% stato avanzamento lavori, 30% a fine lavori.',
  footerNotes:
    'I prezzi esposti si intendono al netto di IVA secondo le aliquote indicate. Eventuali varianti in corso d\'opera saranno quantificate a parte.',
};

let cachedLogoObjectUrl: string | null = null;

/**
 * Reads the local-only company profile from `localStorage`.
 * Never embedded into `.kantier.json` project files.
 */
export function loadCompanyProfile(): CompanyProfile {
  try {
    if (typeof localStorage === 'undefined') return { ...EMPTY_COMPANY_PROFILE };
    const raw = localStorage.getItem(COMPANY_PROFILE_STORAGE_KEY);
    if (!raw) return { ...EMPTY_COMPANY_PROFILE };
    const parsed = JSON.parse(raw) as Partial<CompanyProfile>;
    return {
      ...EMPTY_COMPANY_PROFILE,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
      defaultValidDays:
        typeof parsed?.defaultValidDays === 'number' &&
        Number.isFinite(parsed.defaultValidDays) &&
        parsed.defaultValidDays > 0
          ? Math.round(parsed.defaultValidDays)
          : EMPTY_COMPANY_PROFILE.defaultValidDays,
    };
  } catch {
    return { ...EMPTY_COMPANY_PROFILE };
  }
}

/** Saves the local-only company profile in `localStorage`. */
export function saveCompanyProfile(profile: CompanyProfile): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(COMPANY_PROFILE_STORAGE_KEY, JSON.stringify(profile));
}

function openCompanyAssetsDb(): Promise<IDBDatabase> {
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
      reject(req.error ?? new Error('Impossibile aprire il database locale del logo aziendale.'));
  });
}

function isSupportedLogoFile(file: File): boolean {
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
        reject(new Error('Logo non valido o vuoto.'));
        return;
      }
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(tmpUrl);
      reject(new Error('Impossibile decodificare il logo selezionato.'));
    };
    img.src = tmpUrl;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Errore nella conversione del logo.'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Errore nella lettura del logo.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Validates (PNG/JPG/WebP, max 5 MB), auto-resizes to max 1024 px long edge,
 * and persists the company logo strictly in local IndexedDB (`kantier_company_assets`).
 */
export async function saveCompanyLogo(file: File): Promise<CompanyLogoMeta> {
  if (file.size === 0) {
    throw new Error('Il file logo selezionato è vuoto.');
  }
  if (file.size > MAX_COMPANY_LOGO_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(`Il logo pesa ${mb} MB (limite massimo 5 MB).`);
  }
  if (!isSupportedLogoFile(file)) {
    throw new Error('Formato non supportato. Seleziona un\'immagine PNG, JPG o WebP.');
  }

  const lower = file.name.toLowerCase();
  const rawMime =
    file.type && file.type.startsWith('image/')
      ? file.type
      : lower.endsWith('.webp')
        ? 'image/webp'
        : lower.endsWith('.png')
          ? 'image/png'
          : 'image/jpeg';

  let finalBlob: Blob = new Blob([await file.arrayBuffer()], { type: rawMime });
  const img = await loadImageFromBlob(finalBlob);
  let widthPx = img.naturalWidth;
  let heightPx = img.naturalHeight;

  const maxEdge = Math.max(widthPx, heightPx);
  const needsCanvasConversion = maxEdge > MAX_LOGO_EDGE_PX || rawMime === 'image/webp';
  if (needsCanvasConversion) {
    const ratio = maxEdge > MAX_LOGO_EDGE_PX ? MAX_LOGO_EDGE_PX / maxEdge : 1;
    const targetW = Math.max(1, Math.round(widthPx * ratio));
    const targetH = Math.max(1, Math.round(heightPx * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const targetMime = rawMime === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      if (targetMime === 'image/jpeg') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const resizedBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, targetMime, targetMime === 'image/jpeg' ? 0.9 : undefined),
      );
      if (resizedBlob) {
        finalBlob = resizedBlob;
        widthPx = targetW;
        heightPx = targetH;
      }
    }
  }

  const record: StoredCompanyLogoRecord = {
    id: LOGO_KEY,
    name: file.name,
    mimeType: finalBlob.type || 'image/png',
    sizeBytes: finalBlob.size,
    widthPx,
    heightPx,
    updatedAt: new Date().toISOString(),
    blob: finalBlob,
  };

  const db = await openCompanyAssetsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('Errore nel salvataggio del logo in IndexedDB.'));
    });
  } finally {
    db.close();
  }

  if (cachedLogoObjectUrl) {
    URL.revokeObjectURL(cachedLogoObjectUrl);
  }
  cachedLogoObjectUrl = URL.createObjectURL(finalBlob);

  return {
    id: LOGO_KEY,
    name: record.name,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    widthPx: record.widthPx,
    heightPx: record.heightPx,
    updatedAt: record.updatedAt,
  };
}

async function readLogoRecord(): Promise<StoredCompanyLogoRecord | null> {
  try {
    const db = await openCompanyAssetsDb();
    try {
      const rec = await new Promise<StoredCompanyLogoRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(LOGO_KEY);
        req.onsuccess = () => resolve(req.result as StoredCompanyLogoRecord | undefined);
        req.onerror = () => reject(req.error);
      });
      return rec?.blob ? rec : null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/** Returns a cached ObjectURL for displaying the company logo in the UI, or `null`. */
export async function getCompanyLogoUrl(): Promise<string | null> {
  if (cachedLogoObjectUrl) return cachedLogoObjectUrl;
  const rec = await readLogoRecord();
  if (!rec) return null;
  cachedLogoObjectUrl = URL.createObjectURL(rec.blob);
  return cachedLogoObjectUrl;
}

/** Returns PNG/JPEG DataURL + dimensions ready for jsPDF embedding, or `null`. */
export async function getCompanyLogoDataUrl(): Promise<CompanyLogoDataUrl | null> {
  const rec = await readLogoRecord();
  if (!rec) return null;

  let blob = rec.blob;
  let format: 'PNG' | 'JPEG' = rec.mimeType === 'image/jpeg' ? 'JPEG' : 'PNG';

  // Ensure jsPDF always receives PNG or JPEG even if an older WebP blob was stored
  if (rec.mimeType !== 'image/png' && rec.mimeType !== 'image/jpeg') {
    const img = await loadImageFromBlob(rec.blob);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0);
      const pngBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
      );
      if (pngBlob) {
        blob = pngBlob;
        format = 'PNG';
      }
    }
  }

  const dataUrl = await blobToDataUrl(blob);
  return {
    dataUrl,
    widthPx: rec.widthPx,
    heightPx: rec.heightPx,
    format,
  };
}

/** Deletes the locally stored company logo from IndexedDB and revokes its ObjectURL. */
export async function deleteCompanyLogo(): Promise<void> {
  if (cachedLogoObjectUrl) {
    URL.revokeObjectURL(cachedLogoObjectUrl);
    cachedLogoObjectUrl = null;
  }
  try {
    const db = await openCompanyAssetsDb();
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(LOGO_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } finally {
      db.close();
    }
  } catch {
    // Ignore cleanup errors
  }
}
