import type { KantierProject } from '@/types/project';
import { migrateProject } from '@/data/defaults';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Safely opens an external HTTP/HTTPS URL in a new tab/window.
 * Uses `window.open(..., '_blank', 'noopener,noreferrer')` without requiring extra Rust plugins.
 */
export function openExternalUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
    return true;
  } catch {
    return false;
  }
}

export function sanitizeFileName(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\-_]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'progetto_kantier'
  );
}

export async function saveTextFile(
  content: string,
  defaultName: string,
  filterLabel: string,
  extensions: string[],
  mimeType = 'application/json;charset=utf-8',
): Promise<boolean> {
  if (isTauriRuntime()) {
    const [{ save }, { writeTextFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: filterLabel, extensions }],
    });
    if (!path) return false;
    await writeTextFile(path, content);
    return true;
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}

export async function saveCsvFile(csvContent: string, defaultName: string): Promise<boolean> {
  return saveTextFile(
    csvContent,
    defaultName.endsWith('.csv') ? defaultName : `${defaultName}.csv`,
    'Foglio CSV (Excel)',
    ['csv'],
    'text/csv;charset=utf-8',
  );
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function saveBinaryFile(
  bytes: Uint8Array,
  defaultName: string,
  filterLabel: string,
  extensions: string[],
  mimeType = 'application/octet-stream',
): Promise<boolean> {
  if (isTauriRuntime()) {
    const [{ save }, { writeFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: filterLabel, extensions }],
    });
    if (!path) return false;
    await writeFile(path, bytes);
    return true;
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}

export async function savePngDataUrl(dataUrl: string, defaultName: string): Promise<boolean> {
  const safeName = defaultName.endsWith('.png') ? defaultName : `${defaultName}.png`;

  if (isTauriRuntime()) {
    const [{ save }, { writeFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);
    const path = await save({
      defaultPath: safeName,
      filters: [{ name: 'Immagine PNG', extensions: ['png'] }],
    });
    if (!path) return false;
    await writeFile(path, dataUrlToUint8Array(dataUrl));
    return true;
  }

  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}

export function buildRenderSnapshotFileName(configName?: string, now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const timeStr = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const slug = configName
    ? configName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32)
    : '';
  return slug
    ? `kantier-render-${slug}-${dateStr}_${timeStr}.png`
    : `kantier-render-${dateStr}_${timeStr}.png`;
}

export async function saveProjectToFile(project: KantierProject): Promise<boolean> {
  const fileName = `${sanitizeFileName(project.meta.name)}.kantier.json`;
  const payload = JSON.stringify(project, null, 2);
  return saveTextFile(payload, fileName, 'Progetto KANTIER', ['kantier.json', 'json']);
}

export async function openProjectFromFile(): Promise<KantierProject | null> {
  if (isTauriRuntime()) {
    const [{ open }, { readTextFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);
    const selected = await open({
      multiple: false,
      filters: [{ name: 'Progetto KANTIER', extensions: ['json'] }],
    });
    if (!selected || Array.isArray(selected)) return null;
    const raw = await readTextFile(selected);
    return migrateProject(JSON.parse(raw));
  }

  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.kantier.json,.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      try {
        const text = await file.text();
        resolve(migrateProject(JSON.parse(text)));
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Errore nel caricamento del progetto.'));
      }
    };
    input.click();
  });
}

export function triggerFloorplanPicker(onFileSelected: (file: File) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf';
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) onFileSelected(file);
  };
  input.click();
}

export function triggerGlbPicker(onFileSelected: (file: File) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.glb,.gltf,model/gltf-binary,model/gltf+json';
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) onFileSelected(file);
  };
  input.click();
}

/**
 * Inspects a local .glb / .gltf file with Three.js GLTFLoader to extract its real-world
 * bounding box dimensions in cm (normalizing mm/cm/m models sensibly) and disposes temp meshes.
 */
export async function measureGlbDimensionsCm(
  file: File,
): Promise<{ w: number; d: number; h: number }> {
  const [{ Box3, Vector3, Mesh, Texture }, { GLTFLoader }] = await Promise.all([
    import('three'),
    import('three/examples/jsm/loaders/GLTFLoader.js'),
  ]);
  const url = URL.createObjectURL(file);
  try {
    const gltf = await new Promise<{ scene: import('three').Group }>((resolve, reject) => {
      new GLTFLoader().load(url, resolve, undefined, reject);
    });
    const box = new Box3().setFromObject(gltf.scene);
    const size = new Vector3();
    box.getSize(size);

    const pbrTextureKeys = [
      'map',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'emissiveMap',
      'aoMap',
      'alphaMap',
    ] as const;

    gltf.scene.traverse((c) => {
      if (c instanceof Mesh) {
        c.geometry?.dispose();
        const mats = Array.isArray(c.material) ? c.material : [c.material];
        for (const m of mats) {
          if (!m) continue;
          const rec = m as unknown as Record<string, unknown>;
          for (const key of pbrTextureKeys) {
            const tex = rec[key];
            if (tex instanceof Texture) tex.dispose();
          }
          m.dispose();
        }
      }
    });

    // Standard glTF units are meters -> convert to cm, with safe fallback for non-metric models
    let w = Math.round(size.x * 100);
    let h = Math.round(size.y * 100);
    let d = Math.round(size.z * 100);
    if (Math.max(w, h, d) < 5) {
      w = 80;
      d = 80;
      h = 80;
    } else if (Math.max(w, h, d) > 2000) {
      // Likely exported in millimeters instead of meters
      w = Math.round(w / 10);
      h = Math.round(h / 10);
      d = Math.round(d / 10);
    }
    return {
      w: Math.max(10, Math.min(800, w)),
      d: Math.max(10, Math.min(800, d)),
      h: Math.max(10, Math.min(400, h)),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
