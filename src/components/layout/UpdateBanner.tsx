import { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import type { Update } from '@tauri-apps/plugin-updater';
import { isTauriRuntime } from '@/services/fileIO';

type UpdatePhase = 'available' | 'downloading' | 'installing' | 'error';

export function UpdateBanner() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [phase, setPhase] = useState<UpdatePhase>('available');
  const [progressPercent, setProgressPercent] = useState<number | null>(null);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const updateRef = useRef<Update | null>(null);
  const installingRef = useRef(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;

    let cancelled = false;
    (async () => {
      try {
        const { check } = await import('@tauri-apps/plugin-updater');
        const found = await check();
        if (cancelled) {
          if (found) void found.close().catch(() => {});
          return;
        }
        if (found?.available) {
          updateRef.current = found;
          setUpdate(found);
        }
      } catch {
        // Silent when offline, endpoint unreachable, or updater unconfigured
      }
    })();

    return () => {
      cancelled = true;
      if (updateRef.current && !installingRef.current) {
        void updateRef.current.close().catch(() => {});
        updateRef.current = null;
      }
    };
  }, []);

  if (!update || dismissed) return null;

  const versionLabel = update.version.startsWith('v')
    ? update.version
    : `v${update.version}`;

  const handleDismiss = () => {
    setDismissed(true);
    if (updateRef.current && !installingRef.current) {
      void updateRef.current.close().catch(() => {});
      updateRef.current = null;
    }
  };

  const handleInstall = async () => {
    if (installingRef.current) return;
    installingRef.current = true;
    setPhase('downloading');
    setErrorMessage(null);
    setProgressPercent(0);
    setDownloadedBytes(0);

    let totalBytes = 0;
    let receivedBytes = 0;

    try {
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          totalBytes = event.data.contentLength ?? 0;
          receivedBytes = 0;
          setDownloadedBytes(0);
          setProgressPercent(totalBytes > 0 ? 0 : null);
        } else if (event.event === 'Progress') {
          receivedBytes += event.data.chunkLength;
          setDownloadedBytes(receivedBytes);
          if (totalBytes > 0) {
            const pct = Math.min(100, Math.round((receivedBytes / totalBytes) * 100));
            setProgressPercent(pct);
          }
        } else if (event.event === 'Finished') {
          setProgressPercent(100);
          setPhase('installing');
        }
      });

      setPhase('installing');
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (err) {
      installingRef.current = false;
      setPhase('error');
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Errore durante il download o l’installazione dell’aggiornamento.',
      );
    }
  };

  const downloadedMb = (downloadedBytes / (1024 * 1024)).toFixed(1);
  const busy = phase === 'downloading' || phase === 'installing';

  return (
    <aside
      role="status"
      aria-live="polite"
      className="fixed bottom-9 right-4 z-50 w-80 rounded-md border border-canvas-borderStrong bg-canvas-surface shadow-lg"
    >
      <div className="flex items-start justify-between gap-2 border-b border-canvas-border bg-canvas-panel px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <Download className="h-3.5 w-3.5 shrink-0 text-layer-electrical" />
          <span className="truncate font-mono text-xs font-semibold text-ink-primary">
            Aggiornamento disponibile: {versionLabel}
          </span>
        </div>
        {!busy && (
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Chiudi notifica aggiornamento"
            className="rounded p-0.5 text-ink-muted transition-colors hover:bg-canvas-border/50 hover:text-ink-primary"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="space-y-2.5 px-3 py-2.5 text-xs text-ink-secondary">
        {update.body && (
          <p className="max-h-20 overflow-y-auto whitespace-pre-line text-[11px] leading-relaxed text-ink-secondary">
            {update.body.trim()}
          </p>
        )}

        {phase === 'downloading' && (
          <div className="space-y-1">
            <div className="flex items-center justify-between font-mono text-[11px] text-ink-primary">
              <span>Download in corso…</span>
              <span className="tabular-nums">
                {progressPercent !== null ? `${progressPercent}%` : `${downloadedMb} MB`}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas-panel">
              <div
                className="h-full bg-layer-electrical transition-all duration-150"
                style={{ width: `${progressPercent ?? 100}%` }}
              />
            </div>
          </div>
        )}

        {phase === 'installing' && (
          <div className="flex items-center gap-2 font-mono text-[11px] text-ink-primary">
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-layer-electrical" />
            <span>Installazione e riavvio di KANTIER…</span>
          </div>
        )}

        {phase === 'error' && errorMessage && (
          <p className="rounded border border-status-error/30 bg-status-error/5 px-2 py-1.5 text-[11px] text-status-error">
            {errorMessage}
          </p>
        )}

        {!busy && (
          <div className="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              onClick={handleDismiss}
              className="rounded border border-canvas-border bg-canvas-surface px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-canvas-panel hover:text-ink-primary"
            >
              Più tardi
            </button>
            <button
              type="button"
              onClick={handleInstall}
              className="inline-flex items-center gap-1.5 rounded bg-ink-primary px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-ink-secondary"
            >
              <Download className="h-3 w-3" />
              <span>{phase === 'error' ? 'Riprova' : 'Scarica e installa'}</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
