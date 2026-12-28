import { useState, useEffect } from 'react';
import { Scaling, X } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { getActiveFloor } from '@/data/defaults';
import { NumericInput } from '@/components/ui/NumericInput';

export function CalibrationModal() {
  const pendingCalibration = useUiStore((s) => s.pendingCalibration);
  const setPendingCalibration = useUiStore((s) => s.setPendingCalibration);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const notify = useUiStore((s) => s.notify);

  const calibrateFloorUnderlay = useProjectStore((s) => s.calibrateFloorUnderlay);
  const calibrateFloorplan = useProjectStore((s) => s.calibrateFloorplan);
  const [cmValue, setCmValue] = useState<number>(400);

  useEffect(() => {
    if (pendingCalibration) {
      const initialCm = Math.max(5, Math.round(pendingCalibration.distanceCm * 10) / 10);
      setCmValue(initialCm);
    }
  }, [pendingCalibration]);

  useEffect(() => {
    if (!pendingCalibration) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingCalibration(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingCalibration, setPendingCalibration]);

  if (!pendingCalibration) return null;

  const applyCalibration = (realCm: number) => {
    if (!Number.isFinite(realCm) || realCm < 5 || realCm > 50_000) {
      notify('Inserisci una distanza reale valida in cm (es. 420).', 'warn');
      return;
    }

    const activeFloor = getActiveFloor(useProjectStore.getState().project, activeFloorId);
    if (activeFloor.underlay) {
      calibrateFloorUnderlay(pendingCalibration.start, pendingCalibration.end, realCm, activeFloor.id);
      setPendingCalibration(null);
      setActiveTool('select');
      notify(`Sottofondo calibrato (${Math.round(realCm)} cm · posizione bloccata).`);
      return;
    }

    // Backwards-compatible legacy FloorplanBackground calibration
    calibrateFloorplan(pendingCalibration.start, pendingCalibration.end, realCm / 100, activeFloor.id);
    const updated = getActiveFloor(useProjectStore.getState().project, activeFloorId);
    setPendingCalibration(null);
    setActiveTool('select');
    notify(
      `Scala calibrata su ${(realCm / 100).toFixed(2)} m (${updated.floorplan.pixelsPerMeter.toFixed(1)} px/m).`,
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    applyCalibration(cmValue);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/35 backdrop-blur-[1px]"
      onClick={() => setPendingCalibration(null)}
    >
      <div
        className="w-full max-w-sm rounded-sm border border-canvas-borderStrong bg-canvas-surface shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Scaling className="h-4 w-4 text-ink-primary" />
            <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-ink-primary">
              Calibrazione a 2 Punti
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
            Distanza attuale tra <strong className="font-mono text-ink-primary">A</strong> e{' '}
            <strong className="font-mono text-ink-primary">B</strong>:{' '}
            <span className="font-mono font-semibold text-ink-primary tabular-nums">
              {Math.round(pendingCalibration.distanceCm)} cm
            </span>{' '}
            ({(pendingCalibration.distanceCm / 100).toFixed(2)} m). Inserisci la distanza reale:
          </p>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-ink-primary">
              Distanza reale (cm)
            </span>
            <NumericInput
              value={cmValue}
              onChange={setCmValue}
              onSubmit={applyCalibration}
              min={5}
              max={50000}
              step={1}
              precision={1}
              unit="cm"
              placeholder="es. 420"
              selectOnFocus
              autoFocus
              aria-label="Distanza reale in cm"
              className="flex items-center border border-ink-primary bg-canvas-bg rounded-sm"
              inputClassName="w-full bg-transparent px-3 py-2 font-mono text-sm font-semibold text-ink-primary focus:outline-none tabular-nums"
            />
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
              Calibra
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
