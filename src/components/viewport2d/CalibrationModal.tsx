import { useState, useEffect, useRef } from 'react';
import { Scaling, X } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { getActiveFloor } from '@/data/defaults';

export function CalibrationModal() {
  const pendingCalibration = useUiStore((s) => s.pendingCalibration);
  const setPendingCalibration = useUiStore((s) => s.setPendingCalibration);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const notify = useUiStore((s) => s.notify);

  const calibrateFloorplan = useProjectStore((s) => s.calibrateFloorplan);
  const [metersInput, setMetersInput] = useState('4.00');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (pendingCalibration) {
      const currentM = (pendingCalibration.distanceCm / 100).toFixed(2);
      setMetersInput(currentM);
      window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 20);
    }
  }, [pendingCalibration]);

  if (!pendingCalibration) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = metersInput.replace(',', '.').trim();
    const realMeters = Number(normalized);
    if (!Number.isFinite(realMeters) || realMeters <= 0.05 || realMeters > 500) {
      notify('Inserisci una misura reale valida in metri (es. 4.20).', 'warn');
      return;
    }

    calibrateFloorplan(pendingCalibration.start, pendingCalibration.end, realMeters);
    const activeFloor = getActiveFloor(
      useProjectStore.getState().project,
      useUiStore.getState().activeFloorId,
    );
    const updatedScale = activeFloor.floorplan.pixelsPerMeter;
    setPendingCalibration(null);
    setActiveTool('wall');
    notify(
      `Scala calibrata su ${realMeters.toFixed(2)} m (${updatedScale.toFixed(1)} px/m). Strumento Muro attivo.`,
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/35 backdrop-blur-[1px]">
      <div className="w-full max-w-sm border border-canvas-borderStrong bg-canvas-surface shadow-lg">
        <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Scaling className="h-4 w-4 text-ink-primary" />
            <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-ink-primary">
              Calibrazione Scala Planimetria
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setPendingCalibration(null)}
            className="text-ink-secondary hover:text-ink-primary"
            aria-label="Chiudi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <p className="text-xs leading-relaxed text-ink-secondary">
            Hai tracciato un segmento di riferimento pari a{' '}
            <span className="font-mono font-semibold text-ink-primary">
              {(pendingCalibration.distanceCm / 100).toFixed(2)} m
            </span>{' '}
            nella scala attuale. Inserisci la lunghezza reale della parete:
          </p>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-ink-primary">
              Misura reale (metri)
            </span>
            <div className="flex items-center border border-ink-primary bg-canvas-bg rounded-sm">
              <input
                ref={inputRef}
                type="text"
                inputMode="decimal"
                value={metersInput}
                onChange={(e) => setMetersInput(e.target.value)}
                placeholder="es. 4.20"
                className="w-full bg-transparent px-3 py-2 font-mono text-sm font-semibold text-ink-primary focus:outline-none tabular-nums"
              />
              <span className="pr-3 font-mono text-xs text-ink-muted">m</span>
            </div>
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPendingCalibration(null)}
              className="rounded-sm border border-canvas-border px-3 py-1.5 text-xs font-medium text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="rounded-sm bg-ink-primary px-3.5 py-1.5 text-xs font-medium text-white hover:bg-layer-structure"
            >
              Applica Scala
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
