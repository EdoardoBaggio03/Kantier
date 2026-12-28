import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Loader2,
  ScanLine,
  Scaling,
  X,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { getUnderlayData } from '@/services/underlayStore';
import type { AutoTraceModePreference } from '@/engine/autoTrace';
import type {
  AutoTraceWorkerRequest,
  AutoTraceWorkerResponse,
} from '@/workers/autoTrace.worker';

async function decodeBlobToRgba(blob: Blob): Promise<{
  width: number;
  height: number;
  rgbaBuffer: ArrayBuffer;
}> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Contesto 2D non disponibile per decodifica immagine.');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return {
        width: canvas.width,
        height: canvas.height,
        rgbaBuffer: imageData.data.buffer,
      };
    } finally {
      bitmap.close();
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject(new Error('Contesto 2D non disponibile per decodifica immagine.'));
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      resolve({
        width: canvas.width,
        height: canvas.height,
        rgbaBuffer: imageData.data.buffer,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Impossibile leggere immagine sottofondo.'));
    };
    img.src = url;
  });
}

export function AutoTracePanel() {
  const autoTraceActive = useUiStore((s) => s.autoTraceActive);
  const params = useUiStore((s) => s.autoTraceParams);
  const result = useUiStore((s) => s.autoTraceResult);
  const busy = useUiStore((s) => s.autoTraceBusy);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const closeAutoTrace = useUiStore((s) => s.closeAutoTrace);
  const updateAutoTraceParams = useUiStore((s) => s.updateAutoTraceParams);
  const setAutoTraceResult = useUiStore((s) => s.setAutoTraceResult);
  const setAutoTraceBusy = useUiStore((s) => s.setAutoTraceBusy);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const triggerInvalidate3D = useUiStore((s) => s.triggerInvalidate3D);
  const notify = useUiStore((s) => s.notify);

  const floors = useProjectStore((s) => s.project.floors);
  const updateFloorUnderlay = useProjectStore((s) => s.updateFloorUnderlay);
  const applyAutoTraceResult = useProjectStore((s) => s.applyAutoTraceResult);

  const activeFloor = useMemo(
    () => floors.find((f) => f.id === activeFloorId) ?? floors[0]!,
    [floors, activeFloorId],
  );
  const underlay = activeFloor.underlay;

  const [strategy, setStrategy] = useState<'append' | 'replace'>('append');
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [readyImageId, setReadyImageId] = useState<string | null>(null);
  const [hasVectorData, setHasVectorData] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);
  const firstRunDoneRef = useRef(false);

  // Close cleanly if underlay disappears while panel is open
  useEffect(() => {
    if (autoTraceActive && !underlay) {
      closeAutoTrace();
    }
  }, [autoTraceActive, underlay, closeAutoTrace]);

  // Spawn worker when AutoTrace activates; terminate on close/unmount
  useEffect(() => {
    if (!autoTraceActive) {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      setReadyImageId(null);
      setHasVectorData(false);
      setWorkerError(null);
      firstRunDoneRef.current = false;
      return;
    }

    const worker = new Worker(
      new URL('../../workers/autoTrace.worker.ts', import.meta.url),
      { type: 'module' },
    );
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<AutoTraceWorkerResponse>) => {
      const msg = event.data;
      if (msg.type === 'ready') {
        setHasVectorData(msg.hasVectorData);
        setReadyImageId(msg.imageId);
        setWorkerError(null);
        return;
      }
      if (msg.requestId !== requestIdRef.current) {
        return; // Drop stale slider response
      }
      setAutoTraceBusy(false);
      if (msg.type === 'result') {
        setWorkerError(null);
        setAutoTraceResult(msg.result);
      } else {
        setWorkerError(msg.message);
      }
    };

    worker.onerror = () => {
      setAutoTraceBusy(false);
      setWorkerError('Errore nel Web Worker di ricalco automatico.');
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, [autoTraceActive, setAutoTraceBusy, setAutoTraceResult]);

  // Load underlay Blob + optional vectorPrimitives from IndexedDB and initialize worker
  const underlayImageId = underlay?.imageId ?? null;
  useEffect(() => {
    if (!autoTraceActive || !underlayImageId) return;
    let cancelled = false;
    setReadyImageId(null);
    setWorkerError(null);
    setAutoTraceBusy(true);
    firstRunDoneRef.current = false;

    void (async () => {
      try {
        const data = await getUnderlayData(underlayImageId);
        if (cancelled) return;
        if (!data) {
          setAutoTraceBusy(false);
          setWorkerError('Sottofondo non trovato in locale su questo PC.');
          return;
        }
        const decoded = await decodeBlobToRgba(data.blob);
        if (cancelled) return;
        const worker = workerRef.current;
        if (!worker) return;

        const initMsg: AutoTraceWorkerRequest = {
          type: 'init',
          imageId: underlayImageId,
          width: decoded.width,
          height: decoded.height,
          rgbaBuffer: decoded.rgbaBuffer,
          vectorPrimitives: data.vectorPrimitives,
        };
        worker.postMessage(initMsg, [decoded.rgbaBuffer]);
      } catch (err) {
        if (!cancelled) {
          setAutoTraceBusy(false);
          setWorkerError(
            err instanceof Error ? err.message : 'Errore caricamento sottofondo.',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [autoTraceActive, underlayImageId, setAutoTraceBusy]);

  // Trigger debounced (~180 ms) worker calculation on parameter or transform changes
  const underlayX = underlay?.x ?? 0;
  const underlayY = underlay?.y ?? 0;
  const underlayCmPerPx = underlay?.cmPerPx ?? 1;
  const underlayRot = underlay?.rotation ?? 0;

  useEffect(() => {
    if (!autoTraceActive || !underlayImageId || readyImageId !== underlayImageId) return;
    const worker = workerRef.current;
    if (!worker) return;

    const delayMs = firstRunDoneRef.current ? 180 : 0;
    const timer = window.setTimeout(() => {
      firstRunDoneRef.current = true;
      const nextId = ++requestIdRef.current;
      setAutoTraceBusy(true);
      const runMsg: AutoTraceWorkerRequest = {
        type: 'run',
        requestId: nextId,
        imageId: underlayImageId,
        params,
        underlay: {
          x: underlayX,
          y: underlayY,
          cmPerPx: underlayCmPerPx,
          rotation: underlayRot,
        },
      };
      worker.postMessage(runMsg);
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [
    autoTraceActive,
    underlayImageId,
    readyImageId,
    params,
    underlayX,
    underlayY,
    underlayCmPerPx,
    underlayRot,
    setAutoTraceBusy,
  ]);

  if (!autoTraceActive || !underlay) return null;

  // Detect default estimated cmPerPx (1200 cm / widthPx set at import before 2-point calibration)
  const estimatedCmPerPx =
    Math.round((1200 / Math.max(underlay.widthPx, 1)) * 100000) / 100000;
  const likelyUncalibrated = Math.abs(underlay.cmPerPx - estimatedCmPerPx) < 1e-4;

  const effectiveMode: 'vector' | 'raster' =
    result?.mode ?? (hasVectorData && params.mode !== 'raster' ? 'vector' : 'raster');
  const hasExistingWalls = activeFloor.walls.length > 0;
  const wallCount = result?.stats.wallCount ?? 0;
  const openingCount = result?.stats.openingCount ?? 0;
  const roomCount = result?.stats.roomCount ?? 0;

  const handleQuickCalibrate = () => {
    if (!underlay.visible) {
      updateFloorUnderlay({ visible: true }, activeFloor.id);
    }
    closeAutoTrace();
    setActiveTool('calibrate');
    notify('Calibrazione a 2 punti: clicca il primo punto noto sul sottofondo.');
  };

  const handleApply = () => {
    if (!result || result.stats.wallCount === 0 || busy) return;
    const appliedStrategy: 'append' | 'replace' = hasExistingWalls ? strategy : 'append';
    const counts = applyAutoTraceResult(activeFloor.id, result, appliedStrategy);
    closeAutoTrace();
    triggerInvalidate3D();
    notify(
      `Bozza generata: ${counts.walls} muri, ${counts.openings} varchi, ${counts.rooms} stanze — Ctrl+Z per annullare`,
    );
  };

  const handleModeSwitch = (nextMode: AutoTraceModePreference) => {
    updateAutoTraceParams({ mode: nextMode });
  };

  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="absolute left-3 top-3 z-30 flex max-h-[calc(100%-24px)] w-[292px] flex-col overflow-hidden rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 shadow-lg backdrop-blur-sm"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-canvas-border bg-canvas-panel px-3 py-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <ScanLine className="h-3.5 w-3.5 shrink-0 text-orange-600" />
          <span className="truncate text-xs font-semibold text-ink-primary">
            Ricalco automatico
          </span>
          <span className="rounded-sm bg-orange-100 px-1 py-0.2 font-mono text-[9px] font-semibold uppercase tracking-wider text-orange-800">
            Beta
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={`rounded-sm border px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
              effectiveMode === 'vector'
                ? 'border-sky-300 bg-sky-50 text-sky-800'
                : 'border-canvas-borderStrong bg-canvas-bg text-ink-secondary'
            }`}
          >
            {effectiveMode === 'vector' ? 'PDF Vettoriale' : 'Immagine CV'}
          </span>
          <button
            type="button"
            onClick={closeAutoTrace}
            title="Chiudi (Esc)"
            className="rounded-sm p-0.5 text-ink-muted hover:bg-canvas-border/60 hover:text-ink-primary"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
        {/* Track A/B comparison switch when PDF vector primitives are available */}
        {hasVectorData && (
          <div className="grid grid-cols-2 gap-1 rounded-sm border border-canvas-border bg-canvas-bg p-0.5">
            <button
              type="button"
              onClick={() => handleModeSwitch('vector')}
              className={`rounded-sm px-2 py-1 text-[11px] font-medium transition-colors ${
                effectiveMode === 'vector'
                  ? 'bg-ink-primary text-white shadow-xs'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              Vettoriale
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch('raster')}
              className={`rounded-sm px-2 py-1 text-[11px] font-medium transition-colors ${
                effectiveMode === 'raster'
                  ? 'bg-ink-primary text-white shadow-xs'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              Immagine
            </button>
          </div>
        )}

        {/* Discrete uncalibrated reminder */}
        {likelyUncalibrated && (
          <div className="flex items-start justify-between gap-2 rounded-sm border border-amber-300 bg-amber-50/90 px-2.5 py-2 text-[11px] text-amber-900">
            <div className="flex items-start gap-1.5 leading-snug">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span>
                Consiglio: calibra prima il sottofondo a 2 punti per risultati precisi.
              </span>
            </div>
            <button
              type="button"
              onClick={handleQuickCalibrate}
              className="flex shrink-0 items-center gap-1 rounded-sm border border-amber-400 bg-white px-2 py-1 text-[10px] font-semibold text-amber-900 hover:bg-amber-100"
            >
              <Scaling className="h-3 w-3" />
              <span>Calibra</span>
            </button>
          </div>
        )}

        {/* Sliders */}
        <div className="space-y-2.5">
          {effectiveMode === 'raster' && (
            <label className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-ink-secondary">Sensibilità nero</span>
                <span className="font-mono tabular-nums font-medium text-ink-primary">
                  {params.threshold}
                </span>
              </div>
              <input
                type="range"
                min={60}
                max={230}
                step={5}
                value={params.threshold}
                onChange={(e) =>
                  updateAutoTraceParams({ threshold: Number(e.target.value) })
                }
                className="accent-orange-600"
              />
            </label>
          )}

          <label className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-ink-secondary">Spessore min. muro</span>
              <span className="font-mono tabular-nums font-medium text-ink-primary">
                {params.minWallThicknessCm} cm
              </span>
            </div>
            <input
              type="range"
              min={4}
              max={25}
              step={1}
              value={params.minWallThicknessCm}
              onChange={(e) => {
                const nextMin = Number(e.target.value);
                updateAutoTraceParams({
                  minWallThicknessCm: nextMin,
                  maxWallThicknessCm: Math.max(params.maxWallThicknessCm, nextMin + 4),
                });
              }}
              className="accent-orange-600"
            />
          </label>

          <label className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-ink-secondary">Spessore max. muro</span>
              <span className="font-mono tabular-nums font-medium text-ink-primary">
                {params.maxWallThicknessCm} cm
              </span>
            </div>
            <input
              type="range"
              min={20}
              max={80}
              step={1}
              value={params.maxWallThicknessCm}
              onChange={(e) => {
                const nextMax = Number(e.target.value);
                updateAutoTraceParams({
                  maxWallThicknessCm: nextMax,
                  minWallThicknessCm: Math.min(params.minWallThicknessCm, nextMax - 4),
                });
              }}
              className="accent-orange-600"
            />
          </label>

          <label className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-ink-secondary">Semplificazione / Snap</span>
              <span className="font-mono tabular-nums font-medium text-ink-primary">
                {params.snapCm} cm
              </span>
            </div>
            <input
              type="range"
              min={2}
              max={25}
              step={1}
              value={params.snapCm}
              onChange={(e) => updateAutoTraceParams({ snapCm: Number(e.target.value) })}
              className="accent-orange-600"
            />
          </label>
        </div>

        {/* Compact toggles */}
        <div className="space-y-1.5 border-t border-canvas-border pt-2.5">
          <label className="flex cursor-pointer items-center justify-between text-[11px] text-ink-primary">
            <span>Rileva varchi</span>
            <input
              type="checkbox"
              checked={params.detectOpenings}
              onChange={(e) =>
                updateAutoTraceParams({ detectOpenings: e.target.checked })
              }
              className="h-3.5 w-3.5 accent-orange-600"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between text-[11px] text-ink-primary">
            <span>Genera stanze</span>
            <input
              type="checkbox"
              checked={params.detectRooms}
              onChange={(e) => updateAutoTraceParams({ detectRooms: e.target.checked })}
              className="h-3.5 w-3.5 accent-orange-600"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between text-[11px] text-ink-primary">
            <span>Solo ortogonali 90°</span>
            <input
              type="checkbox"
              checked={params.orthogonalOnly}
              onChange={(e) =>
                updateAutoTraceParams({ orthogonalOnly: e.target.checked })
              }
              className="h-3.5 w-3.5 accent-orange-600"
            />
          </label>
        </div>

        {/* Live detection summary */}
        <div className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-2">
          <div className="flex items-center justify-between font-mono text-[11px] text-ink-primary tabular-nums">
            <span>
              Muri: <strong>{wallCount}</strong> · Varchi: <strong>{openingCount}</strong> ·
              Stanze: <strong>{roomCount}</strong>
            </span>
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-orange-600" />
            ) : result ? (
              <span className="text-[10px] text-ink-muted">
                {result.stats.elapsedMs} ms
              </span>
            ) : null}
          </div>
          {workerError && (
            <p className="mt-1.5 text-[11px] text-status-error">{workerError}</p>
          )}
          {!workerError && result && result.warnings.length > 0 && (
            <p className="mt-1.5 text-[10px] leading-snug text-ink-muted">
              {result.warnings[0]}
            </p>
          )}
        </div>

        {/* Append / Replace strategy (shown only if current floor already has walls) */}
        {hasExistingWalls && (
          <div className="space-y-1.5 border-t border-canvas-border pt-2.5">
            <div className="grid grid-cols-2 gap-1 rounded-sm border border-canvas-border bg-canvas-bg p-0.5">
              <button
                type="button"
                onClick={() => setStrategy('append')}
                className={`rounded-sm px-2 py-1 text-[11px] font-medium transition-colors ${
                  strategy === 'append'
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                Aggiungi al piano
              </button>
              <button
                type="button"
                onClick={() => setStrategy('replace')}
                className={`rounded-sm px-2 py-1 text-[11px] font-medium transition-colors ${
                  strategy === 'replace'
                    ? 'bg-amber-600 text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                Sostituisci piano
              </button>
            </div>
            {strategy === 'replace' && (
              <p className="text-[10px] leading-snug text-amber-800">
                Rimuove muri, varchi e stanze del solo piano corrente lasciando il sottofondo
                intatto (annullabile con Ctrl+Z).
              </p>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-2 border-t border-canvas-border bg-canvas-panel px-3 py-2">
        <button
          type="button"
          onClick={closeAutoTrace}
          className="rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1.5 text-xs font-medium text-ink-secondary hover:bg-canvas-surface hover:text-ink-primary"
        >
          Annulla
        </button>
        <button
          type="button"
          disabled={busy || wallCount === 0}
          onClick={handleApply}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-sm bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-700 transition-colors disabled:opacity-45"
        >
          <Check className="h-3.5 w-3.5" />
          <span>Genera bozza</span>
        </button>
      </div>
    </div>
  );
}
