import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  DoorOpen,
  FileSpreadsheet,
  Layers,
  Printer,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import {
  buildOpeningsSchedule,
  exportOpeningsCsv,
  groupOpeningsSchedule,
  type OpeningScheduleEntry,
} from '@/engine/openingsSchedule';
import { sanitizeFileName, saveCsvFile } from '@/services/fileIO';
import type { OpeningType } from '@/types/project';

function formatMq(val: number): string {
  return val.toLocaleString('it-IT', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Crisp proportional mini-elevation SVG schematic for each opening row. */
function OpeningMiniSvg({
  type,
  isEntryDoor,
  widthCm,
  heightCm,
  sillHeightCm,
  leaves,
}: {
  type: OpeningType;
  isEntryDoor: boolean;
  widthCm: number;
  heightCm: number;
  sillHeightCm: number;
  leaves: number;
}) {
  const boxW = 46;
  const boxH = 38;
  const maxRef = 230;
  const drawW = Math.max(12, Math.min(38, (widthCm / maxRef) * 38));
  const drawH = Math.max(12, Math.min(30, (heightCm / maxRef) * 30));
  const x = (boxW - drawW) / 2;
  const floorY = boxH - 4;
  const sillOffset = sillHeightCm > 0 ? Math.min(10, (sillHeightCm / maxRef) * 14) : 0;
  const y = Math.max(3, floorY - drawH - sillOffset);
  const isGlazed = type === 'window' || type === 'french_door';
  const midX = x + drawW / 2;

  return (
    <svg
      width={boxW}
      height={boxH}
      viewBox={`0 0 ${boxW} ${boxH}`}
      className="shrink-0"
      aria-hidden="true"
    >
      {/* Floor baseline */}
      <line x1={3} y1={floorY} x2={boxW - 3} y2={floorY} stroke="#B8B4A8" strokeWidth={1} />
      {/* Main frame */}
      <rect
        x={x}
        y={y}
        width={drawW}
        height={drawH}
        fill={isGlazed ? '#E0F2FE' : isEntryDoor ? '#D6D3CB' : '#EAE8E1'}
        stroke="#1E1F1D"
        strokeWidth={1.3}
      />
      {/* Inner sash */}
      <rect
        x={x + 2.2}
        y={y + 2.2}
        width={Math.max(2, drawW - 4.4)}
        height={Math.max(2, drawH - 4.4)}
        fill="none"
        stroke="#52544F"
        strokeWidth={0.7}
      />
      {leaves === 2 ? (
        <>
          <line x1={midX} y1={y + 2} x2={midX} y2={y + drawH - 2} stroke="#52544F" strokeWidth={0.9} />
          <line x1={x + 2} y1={y + 2} x2={midX} y2={y + drawH / 2} stroke="#94A3B8" strokeWidth={0.7} strokeDasharray="2 1.5" />
          <line x1={x + drawW - 2} y1={y + 2} x2={midX} y2={y + drawH / 2} stroke="#94A3B8" strokeWidth={0.7} strokeDasharray="2 1.5" />
        </>
      ) : isGlazed ? (
        <>
          <line x1={x + 2} y1={y + 2} x2={x + drawW - 2} y2={y + drawH / 2} stroke="#0284C7" strokeWidth={0.7} strokeDasharray="2 1.5" />
          <line x1={x + 2} y1={y + drawH - 2} x2={x + drawW - 2} y2={y + drawH / 2} stroke="#0284C7" strokeWidth={0.7} strokeDasharray="2 1.5" />
        </>
      ) : (
        <circle cx={x + drawW - 5} cy={y + drawH * 0.54} r={1.3} fill="#1E1F1D" />
      )}
    </svg>
  );
}

export function OpeningsSchedulePanel() {
  const project = useProjectStore((s) => s.project);
  const setActiveFloorId = useUiStore((s) => s.setActiveFloorId);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const setSelection = useUiStore((s) => s.setSelection);
  const setActiveTab = useUiStore((s) => s.setActiveTab);
  const requestFocusTarget = useUiStore((s) => s.requestFocusTarget);
  const notify = useUiStore((s) => s.notify);

  const [floorFilter, setFloorFilter] = useState<'all' | string>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | OpeningType>('all');
  const [grouped, setGrouped] = useState(false);

  const allEntries = useMemo(() => buildOpeningsSchedule(project), [project]);

  const filteredEntries = useMemo(
    () =>
      allEntries.filter((e) => {
        if (floorFilter !== 'all' && e.floorId !== floorFilter) return false;
        if (typeFilter !== 'all' && e.type !== typeFilter) return false;
        return true;
      }),
    [allEntries, floorFilter, typeFilter],
  );

  const groupedEntries = useMemo(
    () => (grouped ? groupOpeningsSchedule(filteredEntries) : []),
    [grouped, filteredEntries],
  );

  const totals = useMemo(() => {
    let doors = 0;
    let windows = 0;
    let frenchDoors = 0;
    let totalGrossMq = 0;
    let totalGlazedMq = 0;
    for (const e of filteredEntries) {
      if (e.type === 'door') doors += 1;
      else if (e.type === 'window') windows += 1;
      else if (e.type === 'french_door') frenchDoors += 1;
      totalGrossMq += e.grossAreaMq;
      totalGlazedMq += e.glazedAreaMq;
    }
    return {
      total: filteredEntries.length,
      doors,
      windows,
      frenchDoors,
      totalGrossMq: Math.round(totalGrossMq * 100) / 100,
      totalGlazedMq: Math.round(totalGlazedMq * 100) / 100,
    };
  }, [filteredEntries]);

  const handleInspectEntry = (entry: OpeningScheduleEntry) => {
    setActiveFloorId(entry.floorId);
    setActiveTool('select');
    setSelection({ kind: 'opening', id: entry.openingId });
    requestFocusTarget({ kind: 'opening', id: entry.openingId }, entry.floorId);
    setActiveTab('project');
  };

  const handleExportCsv = async () => {
    try {
      const csv = exportOpeningsCsv(filteredEntries, grouped);
      const suffix = grouped ? 'abaco_infissi_raggruppato' : 'abaco_infissi';
      const fileName = `${sanitizeFileName(project.meta.name)}_${suffix}.csv`;
      const saved = await saveCsvFile(csv, fileName);
      if (saved) notify(`Abaco infissi esportato in CSV (${fileName}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore export CSV abaco infissi.', 'error');
    }
  };

  const handlePrint = () => {
    document.body.classList.add('kantier-printing-sheet');
    const cleanup = () => {
      document.body.classList.remove('kantier-printing-sheet');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 1500);
  };

  return (
    <div className="kantier-print-sheet flex h-full w-full flex-col overflow-hidden bg-canvas-bg">
      {/* Header & Filters */}
      <div className="shrink-0 border-b border-canvas-border bg-canvas-surface px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <DoorOpen className="h-4 w-4 text-ink-primary" />
            <div>
              <h1 className="font-mono text-xs font-bold uppercase tracking-widest text-ink-primary">
                Abaco Infissi & Serramenti Automatico
              </h1>
              <p className="text-xs text-ink-secondary">
                Codifica deterministica ({project.meta.name}), quote vano, parapetti, ante e superfici vetrate pronti per serramentista.
              </p>
            </div>
          </div>

          <div className="kantier-no-print flex items-center gap-1.5">
            <button
              type="button"
              disabled={filteredEntries.length === 0}
              onClick={() => void handleExportCsv()}
              className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors disabled:opacity-40"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Esporta CSV</span>
            </button>
            <button
              type="button"
              disabled={filteredEntries.length === 0}
              onClick={handlePrint}
              className="flex items-center gap-1.5 rounded-sm bg-ink-primary px-2.5 py-1.5 text-xs font-medium text-white hover:bg-layer-structure transition-colors disabled:opacity-40"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Stampa</span>
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="kantier-no-print flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {project.floors.length > 1 && (
              <select
                value={floorFilter}
                onChange={(e) => setFloorFilter(e.target.value)}
                aria-label="Filtra infissi per piano"
                className="rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2 py-1 text-xs font-medium text-ink-primary focus:border-ink-primary focus:outline-none"
              >
                <option value="all">Tutti i piani ({project.floors.length})</option>
                {project.floors.map((fl) => (
                  <option key={fl.id} value={fl.id}>
                    {fl.name}
                  </option>
                ))}
              </select>
            )}

            {(
              [
                { id: 'all', label: `Tutti (${allEntries.length})` },
                { id: 'door', label: 'Porte' },
                { id: 'window', label: 'Finestre' },
                { id: 'french_door', label: 'Portefinestre' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTypeFilter(opt.id)}
                className={`rounded-sm border px-2.5 py-1 text-xs transition-colors ${
                  typeFilter === opt.id
                    ? 'border-ink-primary bg-ink-primary text-white font-medium'
                    : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1 text-xs font-medium text-ink-primary cursor-pointer select-none">
            <input
              type="checkbox"
              checked={grouped}
              onChange={(e) => setGrouped(e.target.checked)}
              className="accent-ink-primary"
            />
            <Layers className="h-3.5 w-3.5 text-ink-secondary" />
            <span>Raggruppa uguali</span>
          </label>
        </div>
      </div>

      {/* Table */}
      <div className="kantier-print-scroll flex-1 overflow-y-auto px-6 py-4">
        {filteredEntries.length === 0 ? (
          <div className="mx-auto mt-10 max-w-md border border-canvas-border bg-canvas-surface p-6 text-center text-xs text-ink-secondary">
            Nessuna apertura presente per i filtri selezionati. Inserisci porte o finestre sui muri nella scheda{' '}
            <strong className="font-mono text-ink-primary">Progetto</strong>.
          </div>
        ) : (
          <div className="mx-auto max-w-6xl overflow-hidden border border-canvas-border bg-canvas-surface">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-canvas-borderStrong bg-canvas-panel font-mono text-[10px] uppercase tracking-wider text-ink-secondary">
                  <th className="px-3 py-2 w-14">Schema</th>
                  <th className="px-3 py-2">Codice</th>
                  {grouped && <th className="px-3 py-2 text-center">Q.tà</th>}
                  <th className="px-3 py-2">Tipologia</th>
                  <th className="px-3 py-2">Piano / Locali</th>
                  <th className="px-3 py-2 text-right">L × H (cm)</th>
                  <th className="px-3 py-2 text-right">Parapetto</th>
                  <th className="px-3 py-2">Verso / Ante</th>
                  <th className="px-3 py-2 text-right">Sup. (mq)</th>
                  {!grouped && <th className="kantier-no-print px-2 py-2 w-10" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-canvas-border">
                {grouped
                  ? groupedEntries.map((g) => (
                      <tr key={g.groupKey} className="hover:bg-canvas-bg/70 transition-colors">
                        <td className="px-3 py-2">
                          <OpeningMiniSvg
                            type={g.type}
                            isEntryDoor={g.isEntryDoor}
                            widthCm={g.widthCm}
                            heightCm={g.heightCm}
                            sillHeightCm={g.sillHeightCm}
                            leaves={g.leaves}
                          />
                        </td>
                        <td className="px-3 py-2 font-mono font-bold text-ink-primary">
                          {g.codesLabel}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <span className="inline-flex rounded-sm border border-canvas-borderStrong bg-canvas-panel px-2 py-0.5 font-mono text-xs font-bold text-ink-primary tabular-nums">
                            {g.count}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-medium text-ink-primary">{g.typeLabel}</td>
                        <td className="px-3 py-2 text-ink-secondary">
                          <div className="font-mono text-[10px] text-ink-muted">{g.floorsLabel}</div>
                          <div className="truncate max-w-[230px]" title={g.roomsLabel}>
                            {g.roomsLabel}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-ink-primary tabular-nums">
                          {g.widthCm} × {g.heightCm}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-ink-secondary tabular-nums">
                          {g.sillHeightCm > 0 ? `${g.sillHeightCm} cm` : '0'}
                        </td>
                        <td className="px-3 py-2 text-ink-secondary">{g.openingDirection}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-ink-primary tabular-nums">
                          {formatMq(g.totalGrossAreaMq)}
                        </td>
                      </tr>
                    ))
                  : filteredEntries.map((e) => (
                      <tr
                        key={e.openingId}
                        onClick={() => handleInspectEntry(e)}
                        className="cursor-pointer hover:bg-canvas-bg transition-colors"
                      >
                        <td className="px-3 py-2">
                          <OpeningMiniSvg
                            type={e.type}
                            isEntryDoor={e.isEntryDoor}
                            widthCm={e.widthCm}
                            heightCm={e.heightCm}
                            sillHeightCm={e.sillHeightCm}
                            leaves={e.leaves}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <span className="inline-flex rounded-sm bg-ink-primary px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                            {e.code}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-medium text-ink-primary">{e.typeLabel}</td>
                        <td className="px-3 py-2 text-ink-secondary">
                          <div className="font-mono text-[10px] text-ink-muted">{e.floorName}</div>
                          <div>{e.roomsLabel}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-ink-primary tabular-nums">
                          {e.widthCm} × {e.heightCm}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-ink-secondary tabular-nums">
                          {e.sillHeightCm > 0 ? `${e.sillHeightCm} cm` : '0'}
                        </td>
                        <td className="px-3 py-2 text-ink-secondary">{e.openingDirection}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-ink-primary tabular-nums">
                          {formatMq(e.grossAreaMq)}
                        </td>
                        <td className="kantier-no-print px-2 py-2 text-right text-ink-muted">
                          <ArrowUpRight className="inline h-3.5 w-3.5" />
                        </td>
                      </tr>
                    ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-canvas-borderStrong bg-canvas-panel font-mono text-[11px] font-semibold text-ink-primary">
                  <td colSpan={grouped ? 4 : 3} className="px-3 py-2.5">
                    TOTALE: {totals.total} aperture
                  </td>
                  <td colSpan={grouped ? 4 : 4} className="px-3 py-2.5 text-ink-secondary font-normal">
                    {totals.doors} porte · {totals.windows} finestre · {totals.frenchDoors} portefinestre · Vetrata:{' '}
                    <strong className="text-ink-primary">{formatMq(totals.totalGlazedMq)} mq</strong>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatMq(totals.totalGrossMq)} mq
                  </td>
                  {!grouped && <td className="kantier-no-print" />}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
