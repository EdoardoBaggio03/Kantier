import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  FileUp,
  ImagePlus,
  Lock,
  RefreshCw,
  RotateCw,
  ScanLine,
  Scaling,
  Trash2,
  Unlock,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { getActiveFloor } from '@/data/defaults';
import {
  hasUnderlay,
  inspectPdfPageCount,
  isPdfFile,
  saveUnderlay,
} from '@/services/underlayStore';
import { computeUnderlayRotatedAroundCenter } from '@/engine/underlayMath';
import { NumericInput } from '@/components/ui/NumericInput';
import type { FloorLevel, FloorUnderlay } from '@/types/project';

function computeInitialUnderlayOrigin(
  floor: FloorLevel,
  widthCm: number,
  heightCm: number,
): { x: number; y: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const w of floor.walls) {
    minX = Math.min(minX, w.start.x, w.end.x);
    minY = Math.min(minY, w.start.y, w.end.y);
    maxX = Math.max(maxX, w.start.x, w.end.x);
    maxY = Math.max(maxY, w.start.y, w.end.y);
  }
  for (const r of floor.rooms) {
    for (const p of r.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0 };
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return {
    x: Math.round((cx - widthCm / 2) * 10) / 10,
    y: Math.round((cy - heightCm / 2) * 10) / 10,
  };
}

export function UnderlayPopover() {
  const floors = useProjectStore((s) => s.project.floors);
  const setFloorUnderlay = useProjectStore((s) => s.setFloorUnderlay);
  const updateFloorUnderlay = useProjectStore((s) => s.updateFloorUnderlay);
  const removeFloorUnderlay = useProjectStore((s) => s.removeFloorUnderlay);

  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const openAutoTrace = useUiStore((s) => s.openAutoTrace);
  const notify = useUiStore((s) => s.notify);

  const activeFloor = getActiveFloor(useProjectStore.getState().project, activeFloorId);
  // Subscribe reactively to activeFloor via floors selector
  const liveFloor = floors.find((f) => f.id === activeFloorId) ?? activeFloor;
  const underlay = liveFloor.underlay;

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [missingOnDisk, setMissingOnDisk] = useState(false);
  const [pendingPdf, setPendingPdf] = useState<{
    file: File;
    pageCount: number;
    selectedPage: number;
    preserveTransform: boolean;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceModeRef = useRef(false);
  const sliderDraggingRef = useRef(false);

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setPendingPdf(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setPendingPdf(null);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Verify local IndexedDB availability whenever underlay.imageId changes or popover opens
  useEffect(() => {
    let cancelled = false;
    if (!underlay?.imageId) {
      setMissingOnDisk(false);
      return;
    }
    void hasUnderlay(underlay.imageId).then((exists) => {
      if (!cancelled) setMissingOnDisk(!exists);
    });
    return () => {
      cancelled = true;
    };
  }, [underlay?.imageId, open]);

  const commitImportedFile = async (
    file: File,
    pdfPage: number | undefined,
    preserveTransform: boolean,
  ) => {
    setBusy(true);
    try {
      const meta = await saveUnderlay(file, pdfPage ? { pdfPage } : undefined);
      const existing = liveFloor.underlay;

      let nextUnderlay: FloorUnderlay;
      if (preserveTransform && existing) {
        // Re-link / replace keeping existing position, rotation & approximate real width
        const prevWidthCm = existing.widthPx * existing.cmPerPx;
        const cmPerPx =
          meta.widthPx > 0 && prevWidthCm > 10
            ? Math.round((prevWidthCm / meta.widthPx) * 100000) / 100000
            : Math.round((1200 / Math.max(meta.widthPx, 1)) * 100000) / 100000;
        nextUnderlay = {
          imageId: meta.id,
          name: meta.name,
          widthPx: meta.widthPx,
          heightPx: meta.heightPx,
          cmPerPx,
          x: existing.x,
          y: existing.y,
          rotation: existing.rotation,
          opacity: existing.opacity,
          visible: true,
          locked: true,
        };
      } else {
        const defaultWidthCm = 1200;
        const cmPerPx = Math.round((defaultWidthCm / Math.max(meta.widthPx, 1)) * 100000) / 100000;
        const widthCm = meta.widthPx * cmPerPx;
        const heightCm = meta.heightPx * cmPerPx;
        const origin = computeInitialUnderlayOrigin(liveFloor, widthCm, heightCm);
        nextUnderlay = {
          imageId: meta.id,
          name: meta.name,
          widthPx: meta.widthPx,
          heightPx: meta.heightPx,
          cmPerPx,
          x: origin.x,
          y: origin.y,
          rotation: 0,
          opacity: 0.45,
          visible: true,
          locked: true,
        };
      }

      setFloorUnderlay(nextUnderlay, liveFloor.id);
      setMissingOnDisk(false);
      setPendingPdf(null);
      notify(
        `Sottofondo "${meta.name}" importato (${meta.widthPx}×${meta.heightPx} px). Usa "Calibra a 2 punti" per impostare la scala reale.`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore importazione sottofondo.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChosen = async (file: File) => {
    const preserve = replaceModeRef.current;
    replaceModeRef.current = false;

    if (isPdfFile(file)) {
      setBusy(true);
      try {
        const count = await inspectPdfPageCount(file);
        if (count > 1) {
          setPendingPdf({
            file,
            pageCount: count,
            selectedPage: 1,
            preserveTransform: preserve,
          });
          setBusy(false);
          return;
        }
      } catch (err) {
        setBusy(false);
        notify(err instanceof Error ? err.message : 'Impossibile leggere il PDF.', 'error');
        return;
      }
      await commitImportedFile(file, 1, preserve);
      return;
    }

    await commitImportedFile(file, undefined, preserve);
  };

  const triggerPicker = (preserveTransform: boolean) => {
    replaceModeRef.current = preserveTransform;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleStartCalibration = () => {
    if (!underlay) return;
    if (!underlay.visible) {
      updateFloorUnderlay({ visible: true }, liveFloor.id);
    }
    setOpen(false);
    setActiveTool('calibrate');
    notify('Calibrazione a 2 punti: clicca il primo punto noto sul sottofondo.');
  };

  const handleOpenAutoTrace = () => {
    if (!underlay) return;
    if (!underlay.visible) {
      updateFloorUnderlay({ visible: true }, liveFloor.id);
    }
    setOpen(false);
    openAutoTrace();
  };

  const handleRotate90 = () => {
    if (!underlay) return;
    const rotated = computeUnderlayRotatedAroundCenter(underlay, 90);
    setFloorUnderlay(rotated, liveFloor.id);
  };

  const handleRemove = () => {
    removeFloorUnderlay(liveFloor.id);
    setMissingOnDisk(false);
    notify('Sottofondo rimosso dal piano corrente (Ctrl+Z per ripristinare).');
  };

  const widthM = underlay ? (underlay.widthPx * underlay.cmPerPx) / 100 : 0;
  const heightM = underlay ? (underlay.heightPx * underlay.cmPerPx) / 100 : 0;

  return (
    <div ref={containerRef} className="relative">
      <input
        ref={fileInputRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFileChosen(f);
        }}
      />

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Gestisci sottofondo rilievo (PDF / Immagine calibrabile a 2 punti)"
        className={`flex items-center gap-1 rounded-sm border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
          open
            ? 'border-ink-primary bg-ink-primary text-white'
            : underlay
              ? 'border-canvas-borderStrong bg-canvas-panel text-ink-primary hover:bg-canvas-bg'
              : 'border-canvas-border bg-canvas-bg text-ink-primary hover:bg-canvas-panel'
        }`}
      >
        <ImagePlus className="h-3.5 w-3.5" />
        <span className="hidden 2xl:inline">Sottofondo</span>
        {underlay && (
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              missingOnDisk
                ? 'bg-amber-500'
                : underlay.visible
                  ? open
                    ? 'bg-orange-400'
                    : 'bg-orange-600'
                  : 'bg-ink-muted'
            }`}
          />
        )}
      </button>

      {open && (
        <div className="absolute right-0 xl:left-0 xl:right-auto top-full z-50 mt-1 w-72 rounded-sm border border-canvas-borderStrong bg-canvas-surface shadow-lg">
          <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-3 py-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-primary">
              Sottofondo · {liveFloor.name}
            </span>
            {underlay && (
              <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                {widthM.toFixed(2)} × {heightM.toFixed(2)} m
              </span>
            )}
          </div>

          <div className="p-3 space-y-3">
            {/* Multi-page PDF inline page chooser */}
            {pendingPdf ? (
              <div className="space-y-2.5">
                <p className="text-xs text-ink-primary font-medium truncate" title={pendingPdf.file.name}>
                  {pendingPdf.file.name}
                </p>
                <p className="text-[11px] text-ink-secondary">
                  Il PDF contiene <strong className="font-mono text-ink-primary">{pendingPdf.pageCount}</strong> pagine. Scegli la pagina da importare:
                </p>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-ink-secondary shrink-0">Pagina</span>
                  <NumericInput
                    value={pendingPdf.selectedPage}
                    min={1}
                    max={pendingPdf.pageCount}
                    step={1}
                    precision={0}
                    selectOnFocus
                    autoFocus
                    onChange={(p) =>
                      setPendingPdf((prev) =>
                        prev ? { ...prev, selectedPage: Math.round(p) } : null,
                      )
                    }
                    className="flex-1 flex items-center border border-canvas-borderStrong bg-canvas-bg rounded-sm"
                  />
                  <span className="font-mono text-[11px] text-ink-muted shrink-0">
                    / {pendingPdf.pageCount}
                  </span>
                </div>
                <div className="flex items-center justify-end gap-1.5 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPendingPdf(null)}
                    className="rounded-sm border border-canvas-border px-2.5 py-1 text-xs text-ink-secondary hover:bg-canvas-panel"
                  >
                    Annulla
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void commitImportedFile(
                        pendingPdf.file,
                        pendingPdf.selectedPage,
                        pendingPdf.preserveTransform,
                      )
                    }
                    className="rounded-sm bg-ink-primary px-3 py-1 text-xs font-medium text-white hover:bg-layer-structure disabled:opacity-50"
                  >
                    {busy ? 'Rendering…' : 'Importa pagina'}
                  </button>
                </div>
              </div>
            ) : !underlay ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => triggerPicker(false)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-sm bg-ink-primary px-3 py-2 text-xs font-medium text-white hover:bg-layer-structure transition-colors disabled:opacity-50"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  <span>{busy ? 'Caricamento…' : 'Importa PDF / Immagine'}</span>
                </button>
                <p className="text-[10px] leading-relaxed text-ink-muted text-center">
                  PNG, JPG, WebP o PDF (max 35 MB). Salvato solo sul tuo PC in locale, mai nel file .kantier.json.
                </p>
              </div>
            ) : (
              <>
                {missingOnDisk && (
                  <div className="rounded-sm border border-amber-300 bg-amber-50 p-2 space-y-2 text-[11px] text-status-warn">
                    <div className="flex items-start gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>
                        File sottofondo non trovato in locale su questo PC. Ricarica il file o scollegalo.
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => triggerPicker(true)}
                        className="flex-1 rounded-sm border border-amber-400 bg-white px-2 py-1 text-[11px] font-medium text-ink-primary hover:bg-amber-100"
                      >
                        Ricarica file
                      </button>
                      <button
                        type="button"
                        onClick={handleRemove}
                        className="rounded-sm border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-status-error hover:bg-red-50"
                      >
                        Scollega
                      </button>
                    </div>
                  </div>
                )}

                {/* File metadata */}
                <div className="space-y-0.5">
                  <div
                    className="truncate text-xs font-semibold text-ink-primary"
                    title={underlay.name}
                  >
                    {underlay.name}
                  </div>
                  <div className="flex items-center justify-between font-mono text-[10px] text-ink-muted tabular-nums">
                    <span>
                      {underlay.widthPx}×{underlay.heightPx} px
                    </span>
                    <span>
                      {underlay.rotation}° · {underlay.cmPerPx.toFixed(3)} cm/px
                    </span>
                  </div>
                </div>

                {/* Visibility & Lock toggles */}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateFloorUnderlay({ visible: !underlay.visible }, liveFloor.id)
                    }
                    className={`flex items-center justify-center gap-1.5 rounded-sm border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                      underlay.visible
                        ? 'border-ink-primary bg-canvas-panel text-ink-primary'
                        : 'border-canvas-border bg-canvas-bg text-ink-muted'
                    }`}
                  >
                    {underlay.visible ? (
                      <Eye className="h-3.5 w-3.5" />
                    ) : (
                      <EyeOff className="h-3.5 w-3.5" />
                    )}
                    <span>{underlay.visible ? 'Visibile' : 'Nascosto'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      updateFloorUnderlay({ locked: !underlay.locked }, liveFloor.id)
                    }
                    title={
                      underlay.locked
                        ? 'Sblocca per spostare il sottofondo in 2D'
                        : 'Blocca posizione per disegnare sopra senza interferenze'
                    }
                    className={`flex items-center justify-center gap-1.5 rounded-sm border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                      underlay.locked
                        ? 'border-ink-primary bg-canvas-panel text-ink-primary'
                        : 'border-amber-400 bg-amber-50 text-status-warn'
                    }`}
                  >
                    {underlay.locked ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                    <span>{underlay.locked ? 'Bloccato' : 'Sbloccato'}</span>
                  </button>
                </div>

                {/* Opacity slider (10% - 90%) */}
                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px] text-ink-secondary">
                    <span>Opacità</span>
                    <span className="font-mono tabular-nums text-ink-primary">
                      {Math.round(underlay.opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    value={Math.max(0.1, Math.min(0.9, underlay.opacity))}
                    onPointerDown={() => {
                      sliderDraggingRef.current = true;
                      useProjectStore.temporal.getState().pause();
                    }}
                    onChange={(e) => {
                      const nextOp = Number(e.target.value);
                      updateFloorUnderlay({ opacity: nextOp }, liveFloor.id);
                    }}
                    onPointerUp={(e) => {
                      if (!sliderDraggingRef.current) return;
                      sliderDraggingRef.current = false;
                      useProjectStore.temporal.getState().resume();
                      const nextOp = Number((e.target as HTMLInputElement).value);
                      updateFloorUnderlay({ opacity: nextOp }, liveFloor.id);
                    }}
                    className="accent-ink-primary"
                  />
                </label>

                {/* Primary Calibration + Quick 90° Rotation */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={missingOnDisk || busy}
                    onClick={handleStartCalibration}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-sm bg-ink-primary px-2.5 py-1.5 text-xs font-medium text-white hover:bg-layer-structure transition-colors disabled:opacity-40"
                  >
                    <Scaling className="h-3.5 w-3.5" />
                    <span>Calibra a 2 punti</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRotate90}
                    title="Ruota sottofondo di +90°"
                    className="flex items-center gap-1 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2 py-1.5 font-mono text-[11px] font-medium text-ink-primary hover:bg-canvas-panel transition-colors"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span>90°</span>
                  </button>
                </div>

                {/* Offline Auto-Trace trigger (Beta) */}
                <button
                  type="button"
                  disabled={missingOnDisk || busy}
                  onClick={handleOpenAutoTrace}
                  className="flex w-full items-center justify-center gap-1.5 rounded-sm border border-orange-300 bg-orange-50 px-2.5 py-1.5 text-xs font-medium text-orange-800 hover:bg-orange-100 transition-colors disabled:opacity-40"
                >
                  <ScanLine className="h-3.5 w-3.5" />
                  <span>Ricalco automatico</span>
                  <span className="rounded-sm bg-orange-200/80 px-1 py-0.2 font-mono text-[9px] uppercase tracking-wider text-orange-900">
                    Beta
                  </span>
                </button>

                {/* Replace & Remove */}
                <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-canvas-border">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => triggerPicker(true)}
                    className="flex items-center gap-1 rounded-sm border border-canvas-border bg-canvas-bg px-2 py-1 text-[11px] text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary transition-colors"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>{busy ? 'Caricamento…' : 'Sostituisci'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRemove}
                    className="flex items-center gap-1 rounded-sm border border-red-200 bg-red-50/60 px-2 py-1 text-[11px] font-medium text-status-error hover:bg-red-100 transition-colors"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Rimuovi</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
