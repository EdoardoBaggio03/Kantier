import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Camera,
  Check,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { zipSync } from 'fflate';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import {
  dataUrlToUint8Array,
  sanitizeFileName,
  saveBinaryFile,
  savePngDataUrl,
} from '@/services/fileIO';
import type { SavedView3D } from '@/types/project';

export interface CameraBridgeApi {
  getCurrentView: () => {
    position: [number, number, number];
    target: [number, number, number];
    fov: number;
  };
  applyView: (
    view: {
      position: [number, number, number];
      target: [number, number, number];
      fov?: number;
    },
    options?: { instant?: boolean },
  ) => void;
  cancelTransition: () => void;
}

function waitFrames(count: number): Promise<void> {
  return new Promise((resolve) => {
    let remaining = Math.max(1, count);
    const step = () => {
      remaining -= 1;
      if (remaining <= 0) resolve();
      else window.requestAnimationFrame(step);
    };
    window.requestAnimationFrame(step);
  });
}

function slugifyViewName(name: string, index: number): string {
  const num = String(index + 1).padStart(2, '0');
  const slug = name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return `${num}-${slug || `vista-${index + 1}`}.png`;
}

export function SavedViewsPopover({
  cameraBridgeRef,
  captureRef,
  onApplySavedView,
}: {
  cameraBridgeRef: React.MutableRefObject<CameraBridgeApi | null>;
  captureRef: React.MutableRefObject<(() => string | null) | null>;
  onApplySavedView: (view: SavedView3D, options?: { instant?: boolean }) => void;
}) {
  const projectName = useProjectStore((s) => s.project.meta.name);
  const savedViews = useProjectStore((s) => s.project.savedViews);
  const addSavedView = useProjectStore((s) => s.addSavedView);
  const updateSavedView = useProjectStore((s) => s.updateSavedView);
  const deleteSavedView = useProjectStore((s) => s.deleteSavedView);

  const activeSavedViewId = useUiStore((s) => s.activeSavedViewId);
  const setActiveSavedViewId = useUiStore((s) => s.setActiveSavedViewId);
  const notify = useUiStore((s) => s.notify);

  const views = useMemo(() => savedViews ?? [], [savedViews]);

  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [batchProgress, setBatchProgress] = useState<{
    current: number;
    total: number;
    label: string;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const cancelBatchRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (batchProgress) return;
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setRenamingId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !batchProgress) {
        setOpen(false);
        setRenamingId(null);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, batchProgress]);

  const readCurrentViewSnapshot = () => {
    const cam = cameraBridgeRef.current?.getCurrentView();
    if (!cam) return null;
    const ui = useUiStore.getState();
    return {
      position: cam.position,
      target: cam.target,
      fov: cam.fov,
      floorId: (ui.showAllFloors3D ? 'all' : ui.activeFloorId) as string | 'all',
      renderQuality: ui.renderQuality,
      timeOfDay: ui.renderSunTimeHours,
      lightsOn: ui.renderIndoorLights,
    };
  };

  const handleSaveCurrent = () => {
    const snap = readCurrentViewSnapshot();
    if (!snap) {
      notify('Camera 3D non pronta.', 'warn');
      return;
    }
    const label = newName.trim() || `Vista ${views.length + 1}`;
    const id = addSavedView({
      name: label,
      ...snap,
    });
    setActiveSavedViewId(id);
    setNewName('');
    notify(`Vista 3D "${label}" salvata.`);
  };

  const handleOverwriteCamera = (view: SavedView3D) => {
    const snap = readCurrentViewSnapshot();
    if (!snap) return;
    updateSavedView(view.id, snap);
    setActiveSavedViewId(view.id);
    notify(`Inquadratura di "${view.name}" aggiornata.`);
  };

  const handleCommitRename = (id: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      updateSavedView(id, { name: trimmed });
      notify(`Vista rinominata in "${trimmed}".`);
    }
    setRenamingId(null);
  };

  const handleBatchSnapshot = async () => {
    if (views.length === 0 || batchProgress) return;
    const bridge = cameraBridgeRef.current;
    const capture = captureRef.current;
    if (!bridge || !capture) {
      notify('Motore 3D non pronto per lo scatto batch.', 'warn');
      return;
    }

    // Save full original user state to restore reliably in `finally`
    const origCam = bridge.getCurrentView();
    const origUi = useUiStore.getState();
    const origState = {
      position: origCam.position,
      target: origCam.target,
      fov: origCam.fov,
      showAllFloors3D: origUi.showAllFloors3D,
      activeFloorId: origUi.activeFloorId,
      renderQuality: origUi.renderQuality,
      renderSunTimeHours: origUi.renderSunTimeHours,
      renderIndoorLights: origUi.renderIndoorLights,
      activeSavedViewId: origUi.activeSavedViewId,
    };

    cancelBatchRef.current = false;
    const capturedPngs: { fileName: string; dataUrl: string }[] = [];

    try {
      for (let i = 0; i < views.length; i++) {
        if (cancelBatchRef.current) break;
        const v = views[i]!;
        setBatchProgress({ current: i + 1, total: views.length, label: v.name });

        onApplySavedView(v, { instant: true });
        useUiStore.getState().triggerInvalidate3D();
        // Wait 3 frames so R3F lighting, textures, and postprocessing settle cleanly
        await waitFrames(3);
        if (cancelBatchRef.current) break;

        const dataUrl = captureRef.current?.();
        if (dataUrl) {
          capturedPngs.push({
            fileName: slugifyViewName(v.name, i),
            dataUrl,
          });
        }
      }

      if (cancelBatchRef.current) {
        notify('Scatto batch annullato.', 'info');
      } else if (capturedPngs.length === 1) {
        const only = capturedPngs[0]!;
        const ok = await savePngDataUrl(
          only.dataUrl,
          `${sanitizeFileName(projectName)}_${only.fileName}`,
        );
        if (ok) notify(`Vista "${views[0]!.name}" esportata in PNG HD.`);
      } else if (capturedPngs.length >= 2) {
        const zipEntries: Record<string, Uint8Array> = {};
        for (const item of capturedPngs) {
          zipEntries[item.fileName] = dataUrlToUint8Array(item.dataUrl);
        }
        // PNGs are already compressed -> store level 0 for instant lossless bundling
        const zipped = zipSync(zipEntries, { level: 0 });
        const zipName = `${sanitizeFileName(projectName)}_viste_hd.zip`;
        const ok = await saveBinaryFile(
          zipped,
          zipName,
          'Archivio ZIP viste HD',
          ['zip'],
          'application/zip',
        );
        if (ok) {
          notify(`Esportate ${capturedPngs.length} viste HD in "${zipName}".`);
        }
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore durante lo scatto batch.', 'error');
    } finally {
      // Always restore original camera and rendering settings
      const ui = useUiStore.getState();
      ui.setShowAllFloors3D(origState.showAllFloors3D);
      if (ui.activeFloorId !== origState.activeFloorId) {
        ui.setActiveFloorId(origState.activeFloorId);
      }
      if (ui.renderQuality !== origState.renderQuality) {
        ui.setRenderQuality(origState.renderQuality);
      }
      ui.setRenderSunTimeHours(origState.renderSunTimeHours);
      ui.setRenderIndoorLights(origState.renderIndoorLights);
      ui.setActiveSavedViewId(origState.activeSavedViewId);
      bridge.applyView(
        {
          position: origState.position,
          target: origState.target,
          fov: origState.fov,
        },
        { instant: true },
      );
      ui.triggerInvalidate3D();
      setBatchProgress(null);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Gestisci viste 3D salvate e scatto batch HD"
        className={`flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
          open
            ? 'border-ink-primary bg-ink-primary text-white'
            : views.length > 0
              ? 'border-canvas-borderStrong bg-canvas-panel text-ink-primary hover:bg-canvas-bg'
              : 'border-canvas-borderStrong bg-canvas-bg text-ink-primary hover:bg-canvas-panel'
        }`}
      >
        <Bookmark className="h-3.5 w-3.5" />
        <span>Viste</span>
        {views.length > 0 && (
          <span
            className={`rounded-sm px-1 py-0.5 font-mono text-[9px] font-bold leading-none tabular-nums ${
              open ? 'bg-white/20 text-white' : 'bg-canvas-surface text-ink-secondary'
            }`}
          >
            {views.length}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1.5 w-80 rounded-sm border border-canvas-borderStrong bg-canvas-surface shadow-xl">
          <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-3 py-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-primary">
              Viste 3D Salvate ({views.length})
            </span>
            <button
              type="button"
              disabled={Boolean(batchProgress)}
              onClick={() => setOpen(false)}
              className="text-ink-muted hover:text-ink-primary disabled:opacity-40"
              aria-label="Chiudi viste"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Batch progress banner */}
          {batchProgress && (
            <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              <span className="truncate font-mono">
                Scatto {batchProgress.current} di {batchProgress.total}: {batchProgress.label}…
              </span>
              <button
                type="button"
                onClick={() => {
                  cancelBatchRef.current = true;
                }}
                className="shrink-0 rounded-sm border border-amber-400 bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100"
              >
                Annulla
              </button>
            </div>
          )}

          {/* Save new view input row */}
          <div className="flex items-center gap-1.5 border-b border-canvas-border bg-canvas-bg p-2">
            <input
              type="text"
              value={newName}
              disabled={Boolean(batchProgress)}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSaveCurrent();
                }
              }}
              placeholder={`Vista ${views.length + 1} (es. Zona giorno)`}
              aria-label="Nome nuova vista 3D"
              className="min-w-0 flex-1 rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
            />
            <button
              type="button"
              disabled={Boolean(batchProgress)}
              onClick={handleSaveCurrent}
              className="flex shrink-0 items-center gap-1 rounded-sm bg-ink-primary px-2.5 py-1 text-xs font-medium text-white hover:bg-layer-structure transition-colors disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Salva vista</span>
            </button>
          </div>

          {/* Views list */}
          <div className="max-h-60 overflow-y-auto divide-y divide-canvas-border">
            {views.length === 0 ? (
              <div className="p-4 text-center text-[11px] text-ink-muted">
                Inquadra una stanza in 3D e clicca <strong className="text-ink-primary">Salva vista</strong> per richiamarla in 1 click o esportare un pacchetto HD.
              </div>
            ) : (
              views.map((view) => {
                const isActive = activeSavedViewId === view.id;
                const isRenaming = renamingId === view.id;

                return (
                  <div
                    key={view.id}
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-2 ${
                      isActive ? 'bg-sky-50/70' : 'hover:bg-canvas-bg/70'
                    }`}
                  >
                    {isRenaming ? (
                      <div className="flex flex-1 items-center gap-1">
                        <input
                          type="text"
                          value={renameDraft}
                          autoFocus
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleCommitRename(view.id);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          className="min-w-0 flex-1 rounded-sm border border-ink-primary bg-canvas-surface px-1.5 py-0.5 text-xs text-ink-primary focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleCommitRename(view.id)}
                          aria-label="Conferma rinomina"
                          className="rounded-sm bg-ink-primary p-1 text-white"
                        >
                          <Check className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(batchProgress)}
                        onClick={() => onApplySavedView(view, { instant: false })}
                        className="flex flex-1 flex-col text-left min-w-0"
                      >
                        <span
                          className={`truncate text-xs ${
                            isActive ? 'font-semibold text-sky-900' : 'font-medium text-ink-primary'
                          }`}
                        >
                          {view.name}
                        </span>
                        <span className="font-mono text-[9px] text-ink-muted">
                          {view.renderQuality === 'realistic' ? 'Realistico' : 'Semplice'}
                          {view.floorId && view.floorId !== 'all' ? ' · Piano singolo' : ' · Casa intera'}
                        </span>
                      </button>
                    )}

                    {!isRenaming && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={Boolean(batchProgress)}
                          onClick={() => {
                            setRenamingId(view.id);
                            setRenameDraft(view.name);
                          }}
                          title="Rinomina vista"
                          className="rounded-sm p-1 text-ink-muted hover:bg-canvas-panel hover:text-ink-primary"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(batchProgress)}
                          onClick={() => handleOverwriteCamera(view)}
                          title="Aggiorna inquadratura con la camera attuale"
                          className="rounded-sm p-1 text-ink-muted hover:bg-canvas-panel hover:text-ink-primary"
                        >
                          <RefreshCw className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(batchProgress)}
                          onClick={() => {
                            deleteSavedView(view.id);
                            if (activeSavedViewId === view.id) setActiveSavedViewId(null);
                            notify(`Vista "${view.name}" eliminata.`);
                          }}
                          title="Elimina vista"
                          className="rounded-sm p-1 text-ink-muted hover:bg-red-50 hover:text-status-error"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Batch HD Snapshot footer */}
          {views.length > 0 && (
            <div className="border-t border-canvas-border bg-canvas-bg p-2">
              <button
                type="button"
                disabled={Boolean(batchProgress)}
                onClick={() => void handleBatchSnapshot()}
                className="flex w-full items-center justify-center gap-1.5 rounded-sm bg-ink-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-layer-structure transition-colors disabled:opacity-50"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>
                  Scatta tutte ({views.length}){views.length >= 2 ? ' · ZIP HD' : ' · PNG HD'}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
