import type { KantierProject } from '@/types/project';
import { createId } from '@/engine/geometry';
import { migrateProject } from '@/data/defaults';

const DB_NAME = 'kantier_configs_v1';
const STORE_NAME = 'configurations';
const DB_VERSION = 1;

export const BUILTIN_DEMO_CONFIG_ID = 'cfg_demo_bilocale';
/** Kept as an alias so existing callers referencing the default preset remain compatible. */
export const BUILTIN_BASE_CONFIG_ID = BUILTIN_DEMO_CONFIG_ID;
const ACTIVE_CONFIG_KEY = 'kantier_active_config_id_v1';

export interface ProjectConfiguration {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  isBuiltIn?: boolean;
  projectData: KantierProject;
}

export interface ProjectConfigSummary {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  isBuiltIn?: boolean;
}

function openConfigDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('Impossibile aprire IndexedDB per le configurazioni.'));
  });
}

export function getSavedActiveConfigId(): string {
  try {
    return localStorage.getItem(ACTIVE_CONFIG_KEY) || BUILTIN_BASE_CONFIG_ID;
  } catch {
    return BUILTIN_BASE_CONFIG_ID;
  }
}

export function setSavedActiveConfigId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_CONFIG_KEY, id);
  } catch {
    // Ignore storage errors
  }
}

export async function listConfigurations(): Promise<ProjectConfigSummary[]> {
  const db = await openConfigDb();
  const records = await new Promise<ProjectConfiguration[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve((req.result as ProjectConfiguration[]) ?? []);
    req.onerror = () => reject(req.error);
  });
  db.close();

  return records
    .map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      isBuiltIn: r.isBuiltIn,
    }))
    .sort((a, b) => {
      // Built-in presets first (demo preset first if multiple built-ins exist locally), then newest updated
      if (a.isBuiltIn !== b.isBuiltIn) {
        return a.isBuiltIn ? -1 : 1;
      }
      if (a.id === BUILTIN_DEMO_CONFIG_ID && b.id !== BUILTIN_DEMO_CONFIG_ID) return -1;
      if (b.id === BUILTIN_DEMO_CONFIG_ID && a.id !== BUILTIN_DEMO_CONFIG_ID) return 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
}

export async function getConfigurationById(
  id: string,
): Promise<ProjectConfiguration | null> {
  const db = await openConfigDb();
  const record = await new Promise<ProjectConfiguration | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result as ProjectConfiguration | undefined);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return record ?? null;
}

async function putConfiguration(record: ProjectConfiguration): Promise<void> {
  const db = await openConfigDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error('Errore salvataggio configurazione in IndexedDB.'));
  });
  db.close();
}

export async function saveNewConfiguration(
  name: string,
  projectData: KantierProject,
  description?: string,
): Promise<ProjectConfiguration> {
  const now = new Date().toISOString();
  const cloned = structuredClone(projectData);
  cloned.meta = { ...cloned.meta, name: name.trim() || cloned.meta.name, updatedAt: now };

  const record: ProjectConfiguration = {
    id: createId('cfg'),
    name: name.trim() || 'Nuova Configurazione',
    description,
    createdAt: now,
    updatedAt: now,
    isBuiltIn: false,
    projectData: cloned,
  };
  await putConfiguration(record);
  return record;
}

export async function updateConfigurationData(
  id: string,
  projectData: KantierProject,
): Promise<ProjectConfiguration> {
  const existing = await getConfigurationById(id);
  if (!existing) {
    throw new Error('Configurazione non trovata.');
  }
  if (existing.isBuiltIn) {
    throw new Error('Questa configurazione di sistema è protetta. Salva come nuova configurazione.');
  }
  const now = new Date().toISOString();
  const updated: ProjectConfiguration = {
    ...existing,
    updatedAt: now,
    projectData: structuredClone(projectData),
  };
  await putConfiguration(updated);
  return updated;
}

export async function renameConfiguration(
  id: string,
  newName: string,
): Promise<ProjectConfiguration | null> {
  const existing = await getConfigurationById(id);
  if (!existing || existing.isBuiltIn) return null;
  const trimmed = newName.trim();
  if (!trimmed) return existing;
  const updated: ProjectConfiguration = {
    ...existing,
    name: trimmed,
    updatedAt: new Date().toISOString(),
    projectData: {
      ...existing.projectData,
      meta: { ...existing.projectData.meta, name: trimmed },
    },
  };
  await putConfiguration(updated);
  return updated;
}

export async function duplicateConfiguration(
  id: string,
  customName?: string,
): Promise<ProjectConfiguration | null> {
  const existing = await getConfigurationById(id);
  if (!existing) return null;
  const name = customName?.trim() || `${existing.name} (Copia)`;
  return saveNewConfiguration(name, existing.projectData, existing.description);
}

export async function deleteConfiguration(id: string): Promise<boolean> {
  const existing = await getConfigurationById(id);
  if (!existing || existing.isBuiltIn) return false;
  const db = await openConfigDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return true;
}

async function fetchBundledProject(url: string): Promise<KantierProject | null> {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const contentType = resp.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('application/json')) return null;
    const raw: unknown = await resp.json();
    return migrateProject(raw);
  } catch {
    return null;
  }
}

/** Returns true when a bundled project JSON is newer than the copy stored in IndexedDB. */
function isBundledNewer(
  bundled: KantierProject,
  existing: ProjectConfiguration,
): boolean {
  const bundledTs = bundled.meta?.updatedAt ?? '';
  const storedTs = existing.projectData?.meta?.updatedAt ?? '';
  return Boolean(bundledTs && (!storedTs || bundledTs > storedTs));
}

/**
 * Ensures the bundled welcome demo configuration (`Bilocale Demo`) is available in IndexedDB.
 * - Preserves all existing records in local IndexedDB untouched.
 * - Never overwrites user-created configurations.
 */
export async function ensureSeededConfigurations(): Promise<ProjectConfigSummary[]> {
  const now = new Date().toISOString();

  const existing = await getConfigurationById(BUILTIN_DEMO_CONFIG_ID);
  const isUnmodified = !existing || existing.isBuiltIn || existing.createdAt === existing.updatedAt;

  if (isUnmodified) {
    const bundled = await fetchBundledProject('./demo-bilocale.kantier.json');
    if (bundled && (!existing || isBundledNewer(bundled, existing))) {
      const stamp = existing ? existing.createdAt : now;
      await putConfiguration({
        id: BUILTIN_DEMO_CONFIG_ID,
        name: 'Bilocale Demo',
        description: 'Appartamento dimostrativo con soggiorno/cucina, camera matrimoniale, bagno, arredi e punti impianto.',
        createdAt: stamp,
        updatedAt: stamp,
        isBuiltIn: true,
        projectData: bundled,
      });
    }
  }

  return listConfigurations();
}
