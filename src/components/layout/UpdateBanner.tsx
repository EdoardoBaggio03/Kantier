import { useEffect } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import { isTauriRuntime } from '@/services/fileIO';
import { useUpdaterStore } from '@/services/updater';

export function UpdateBanner() {
  const update = useUpdaterStore((s) => s.update);
  const bannerVisible = useUpdaterStore((s) => s.bannerVisible);
  const phase = useUpdaterStore((s) => s.phase);
  const progressPercent = useUpdaterStore((s) => s.progressPercent);
  const downloadedBytes = useUpdaterStore((s) => s.downloadedBytes);
  const errorMessage = useUpdaterStore((s) => s.errorMessage);
  const dismissBanner = useUpdaterStore((s) => s.dismissBanner);
  const installUpdate = useUpdaterStore((s) => s.installUpdate);

  // Silent startup check (only inside Tauri runtime; silent when offline or up-to-date)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    void useUpdaterStore.getState().checkForUpdates({ manual: false });
  }, []);

  if (!update || !bannerVisible) return null;

  const versionLabel = update.version.startsWith('v')
    ? update.version
    : `v${update.version}`;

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
            onClick={dismissBanner}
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
              onClick={dismissBanner}
              className="rounded border border-canvas-border bg-canvas-surface px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-canvas-panel hover:text-ink-primary"
            >
              Più tardi
            </button>
            <button
              type="button"
              onClick={() => void installUpdate()}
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
