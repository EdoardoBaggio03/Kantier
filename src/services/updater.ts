import { create } from 'zustand';
import type { Update } from '@tauri-apps/plugin-updater';
import { isTauriRuntime } from '@/services/fileIO';
import { useUiStore } from '@/store/useUiStore';
import pkg from '../../package.json';

export type UpdatePhase = 'idle' | 'available' | 'downloading' | 'installing' | 'error';
export type UpdateCheckOutcome = 'available' | 'up-to-date' | 'error' | 'skipped';

interface UpdaterStore {
  appVersion: string;
  checking: boolean;
  update: Update | null;
  bannerVisible: boolean;
  phase: UpdatePhase;
  progressPercent: number | null;
  downloadedBytes: number;
  errorMessage: string | null;

  loadAppVersion: () => Promise<string>;
  checkForUpdates: (options?: { manual?: boolean }) => Promise<UpdateCheckOutcome>;
  dismissBanner: () => void;
  installUpdate: () => Promise<void>;
}

const FALLBACK_VERSION = typeof pkg.version === 'string' ? pkg.version : '0.1.0';

function normalizeVersionTag(version: string): string {
  return version.startsWith('v') ? version : `v${version}`;
}

export const useUpdaterStore = create<UpdaterStore>((set, get) => ({
  appVersion: FALLBACK_VERSION,
  checking: false,
  update: null,
  bannerVisible: false,
  phase: 'idle',
  progressPercent: null,
  downloadedBytes: 0,
  errorMessage: null,

  loadAppVersion: async () => {
    if (!isTauriRuntime()) {
      return get().appVersion;
    }
    try {
      const { getVersion } = await import('@tauri-apps/api/app');
      const v = await getVersion();
      if (v) {
        set({ appVersion: v });
        return v;
      }
    } catch {
      // Keep fallback version from package.json
    }
    return get().appVersion;
  },

  checkForUpdates: async (options) => {
    const manual = options?.manual === true;
    if (!isTauriRuntime()) return 'skipped';

    const state = get();
    if (state.checking || state.phase === 'downloading' || state.phase === 'installing') {
      return 'skipped';
    }

    set({ checking: true });

    try {
      const [{ check }, currentVersion] = await Promise.all([
        import('@tauri-apps/plugin-updater'),
        get().loadAppVersion(),
      ]);

      const found = await check();
      const prevUpdate = get().update;

      if (found?.available) {
        if (prevUpdate && prevUpdate !== found) {
          void prevUpdate.close().catch(() => {});
        }
        set({
          checking: false,
          update: found,
          bannerVisible: true,
          phase: 'available',
          progressPercent: null,
          downloadedBytes: 0,
          errorMessage: null,
        });
        return 'available';
      }

      if (found) {
        void found.close().catch(() => {});
      }
      if (prevUpdate) {
        void prevUpdate.close().catch(() => {});
      }

      set({
        checking: false,
        update: null,
        bannerVisible: false,
        phase: 'idle',
        errorMessage: null,
      });

      if (manual) {
        useUiStore
          .getState()
          .notify(`KANTIER è già aggiornato (${normalizeVersionTag(currentVersion)})`, 'info');
      }
      return 'up-to-date';
    } catch {
      set({ checking: false });
      if (manual) {
        useUiStore
          .getState()
          .notify('Impossibile verificare gli aggiornamenti', 'warn');
      }
      return 'error';
    }
  },

  dismissBanner: () => {
    const { phase, update } = get();
    if (phase === 'downloading' || phase === 'installing') return;
    if (update) {
      void update.close().catch(() => {});
    }
    set({
      update: null,
      bannerVisible: false,
      phase: 'idle',
      errorMessage: null,
    });
  },

  installUpdate: async () => {
    const { update, phase } = get();
    if (!update || phase === 'downloading' || phase === 'installing') return;

    set({
      phase: 'downloading',
      errorMessage: null,
      progressPercent: 0,
      downloadedBytes: 0,
    });

    let totalBytes = 0;
    let receivedBytes = 0;

    try {
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          totalBytes = event.data.contentLength ?? 0;
          receivedBytes = 0;
          set({
            downloadedBytes: 0,
            progressPercent: totalBytes > 0 ? 0 : null,
          });
        } else if (event.event === 'Progress') {
          receivedBytes += event.data.chunkLength;
          set({
            downloadedBytes: receivedBytes,
            progressPercent:
              totalBytes > 0
                ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100))
                : null,
          });
        } else if (event.event === 'Finished') {
          set({ progressPercent: 100, phase: 'installing' });
        }
      });

      set({ phase: 'installing' });
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (err) {
      set({
        phase: 'error',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Errore durante il download o l’installazione dell’aggiornamento.',
      });
    }
  },
}));
