import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Info,
  Package,
  Printer,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { NumericInput } from '@/components/ui/NumericInput';
import { computeBom } from '@/engine/bom';
import {
  computeWarehouseOrders,
  exportWarehouseCsv,
} from '@/engine/warehouse';
import { sanitizeFileName, saveCsvFile } from '@/services/fileIO';

function formatNum(val: number, decimals = 2): string {
  return val.toLocaleString('it-IT', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function WarehousePanel() {
  const project = useProjectStore((s) => s.project);
  const updateWarehouseConfig = useProjectStore((s) => s.updateWarehouseConfig);
  const resetWarehouseConfig = useProjectStore((s) => s.resetWarehouseConfig);
  const notify = useUiStore((s) => s.notify);

  const [scopeFloorId, setScopeFloorId] = useState<'all' | string>('all');
  const [paramsOpen, setParamsOpen] = useState(true);

  const bom = useMemo(
    () => computeBom(project, scopeFloorId),
    [project, scopeFloorId],
  );
  const report = useMemo(
    () => computeWarehouseOrders(project, bom, scopeFloorId),
    [project, bom, scopeFloorId],
  );
  const cfg = report.config;

  const handleExportCsv = async () => {
    try {
      const csv = exportWarehouseCsv(report);
      const fileName = `${sanitizeFileName(project.meta.name)}_magazzino_materiali.csv`;
      const saved = await saveCsvFile(csv, fileName);
      if (saved) notify(`Distinta magazzino esportata in CSV (${fileName}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore export CSV magazzino.', 'error');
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
      {/* Header & Controls */}
      <div className="shrink-0 border-b border-canvas-border bg-canvas-surface px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Package className="h-4 w-4 text-ink-primary" />
            <div>
              <h1 className="font-mono text-xs font-bold uppercase tracking-widest text-ink-primary">
                Quantità da Magazzino & Sfridi Fornitore
              </h1>
              <p className="text-xs text-ink-secondary">
                Calcolo pratico di scatole, latte, aste battiscopa e sacchi colla/stucco pronto per l'ordine al magazzino edile.
              </p>
            </div>
          </div>

          <div className="kantier-no-print flex flex-wrap items-center gap-1.5">
            {project.floors.length > 1 && (
              <select
                value={scopeFloorId}
                onChange={(e) => setScopeFloorId(e.target.value)}
                aria-label="Filtra magazzino per piano"
                className="rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2 py-1 text-xs font-medium text-ink-primary focus:border-ink-primary focus:outline-none"
              >
                <option value="all">Tutta la casa ({project.floors.length} piani)</option>
                {project.floors.map((fl) => (
                  <option key={fl.id} value={fl.id}>
                    Solo {fl.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setParamsOpen((v) => !v)}
              className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-canvas-panel"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Parametri</span>
              {paramsOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-ink-muted" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-ink-muted" />
              )}
            </button>

            <button
              type="button"
              disabled={report.lines.length === 0}
              onClick={() => void handleExportCsv()}
              className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-canvas-panel disabled:opacity-40"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Esporta CSV</span>
            </button>

            <button
              type="button"
              disabled={report.lines.length === 0}
              onClick={handlePrint}
              className="flex items-center gap-1.5 rounded-sm bg-ink-primary px-2.5 py-1.5 text-xs font-medium text-white hover:bg-layer-structure disabled:opacity-40"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Stampa</span>
            </button>
          </div>
        </div>

        {/* Collapsible Parameter Bar */}
        {paramsOpen && (
          <div className="kantier-no-print rounded-sm border border-canvas-border bg-canvas-bg p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-secondary">
                  Posa pavimenti:
                </span>
                <div className="flex items-center rounded-sm border border-canvas-border bg-canvas-surface p-0.5">
                  <button
                    type="button"
                    onClick={() => updateWarehouseConfig({ tileWastePct: 10 })}
                    className={`rounded-sm px-2 py-0.5 font-mono text-[11px] transition-colors ${
                      cfg.tileWastePct === 10
                        ? 'bg-ink-primary text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    10% Dritta
                  </button>
                  <button
                    type="button"
                    onClick={() => updateWarehouseConfig({ tileWastePct: 15 })}
                    className={`rounded-sm px-2 py-0.5 font-mono text-[11px] transition-colors ${
                      cfg.tileWastePct === 15
                        ? 'bg-ink-primary text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    15% Diagonale
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  resetWarehouseConfig();
                  notify('Parametri magazzino ripristinati ai valori predefiniti.');
                }}
                className="flex items-center gap-1 rounded-sm border border-canvas-border bg-canvas-surface px-2 py-0.5 text-[11px] text-ink-secondary hover:text-ink-primary"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Default</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Sfrido pav.</span>
                <NumericInput
                  value={cfg.tileWastePct}
                  min={0}
                  max={50}
                  step={1}
                  precision={1}
                  unit="%"
                  aria-label="Sfrido pavimenti %"
                  onChange={(v) => updateWarehouseConfig({ tileWastePct: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Scatola pav.</span>
                <NumericInput
                  value={cfg.tileBoxMq}
                  min={0.1}
                  max={10}
                  step={0.04}
                  precision={2}
                  unit="mq"
                  aria-label="Mq per scatola pavimento"
                  onChange={(v) => updateWarehouseConfig({ tileBoxMq: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Mani pittura</span>
                <NumericInput
                  value={cfg.paintCoats}
                  min={1}
                  max={5}
                  step={1}
                  precision={0}
                  aria-label="Mani pittura"
                  onChange={(v) => updateWarehouseConfig({ paintCoats: Math.max(1, Math.round(v)) })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Resa pittura</span>
                <NumericInput
                  value={cfg.paintCoverageMqPerL}
                  min={2}
                  max={30}
                  step={0.5}
                  precision={1}
                  unit="mq/L"
                  aria-label="Resa pittura mq per litro"
                  onChange={(v) => updateWarehouseConfig({ paintCoverageMqPerL: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Latta pittura</span>
                <NumericInput
                  value={cfg.paintBucketL}
                  min={1}
                  max={50}
                  step={1}
                  precision={1}
                  unit="L"
                  aria-label="Litri per latta pittura"
                  onChange={(v) => updateWarehouseConfig({ paintBucketL: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Asta battiscopa</span>
                <NumericInput
                  value={cfg.skirtingBarM}
                  min={0.5}
                  max={6}
                  step={0.1}
                  precision={2}
                  unit="m"
                  aria-label="Lunghezza asta battiscopa"
                  onChange={(v) => updateWarehouseConfig({ skirtingBarM: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Sfrido battisc.</span>
                <NumericInput
                  value={cfg.skirtingWastePct}
                  min={0}
                  max={40}
                  step={1}
                  precision={1}
                  unit="%"
                  aria-label="Sfrido battiscopa %"
                  onChange={(v) => updateWarehouseConfig({ skirtingWastePct: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Colla kg/mq</span>
                <NumericInput
                  value={cfg.adhesiveKgPerMq}
                  min={0}
                  max={20}
                  step={0.5}
                  precision={1}
                  unit="kg"
                  aria-label="Consumo colla kg per mq"
                  onChange={(v) => updateWarehouseConfig({ adhesiveKgPerMq: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Sacco colla</span>
                <NumericInput
                  value={cfg.adhesiveBagKg}
                  min={1}
                  max={50}
                  step={5}
                  precision={0}
                  unit="kg"
                  aria-label="Peso sacco colla"
                  onChange={(v) => updateWarehouseConfig({ adhesiveBagKg: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Stucco kg/mq</span>
                <NumericInput
                  value={cfg.groutKgPerMq}
                  min={0}
                  max={5}
                  step={0.1}
                  precision={2}
                  unit="kg"
                  aria-label="Consumo stucco kg per mq"
                  onChange={(v) => updateWarehouseConfig({ groutKgPerMq: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Sacco stucco</span>
                <NumericInput
                  value={cfg.groutBagKg}
                  min={1}
                  max={25}
                  step={1}
                  precision={0}
                  unit="kg"
                  aria-label="Peso sacco stucco"
                  onChange={(v) => updateWarehouseConfig({ groutBagKg: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Sfrido pittura</span>
                <NumericInput
                  value={cfg.paintWastePct}
                  min={0}
                  max={30}
                  step={1}
                  precision={1}
                  unit="%"
                  aria-label="Sfrido pittura %"
                  onChange={(v) => updateWarehouseConfig({ paintWastePct: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Sfrido rivest.</span>
                <NumericInput
                  value={cfg.wallTileWastePct}
                  min={0}
                  max={40}
                  step={1}
                  precision={1}
                  unit="%"
                  aria-label="Sfrido rivestimenti %"
                  onChange={(v) => updateWarehouseConfig({ wallTileWastePct: v })}
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] font-medium text-ink-secondary">Scatola rivest.</span>
                <NumericInput
                  value={cfg.wallTileBoxMq}
                  min={0.1}
                  max={10}
                  step={0.05}
                  precision={2}
                  unit="mq"
                  aria-label="Mq per scatola rivestimento"
                  onChange={(v) => updateWarehouseConfig({ wallTileBoxMq: v })}
                />
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Main Warehouse Table */}
      <div className="kantier-print-scroll flex-1 overflow-y-auto px-6 py-4 space-y-4">
        {report.lines.length === 0 ? (
          <div className="mx-auto mt-10 max-w-md border border-canvas-border bg-canvas-surface p-6 text-center text-xs text-ink-secondary">
            Nessun locale disegnato per calcolare i fabbisogni di magazzino. Disegna almeno una stanza nella scheda{' '}
            <strong className="font-mono text-ink-primary">Progetto</strong>.
          </div>
        ) : (
          <div className="mx-auto max-w-6xl space-y-4">
            <div className="overflow-x-auto border border-canvas-border bg-canvas-surface">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-canvas-borderStrong bg-canvas-panel font-mono text-[10px] uppercase tracking-wider text-ink-secondary">
                    <th className="px-3 py-2.5">Materiale</th>
                    <th className="px-3 py-2.5 text-right">Quantità netta</th>
                    <th className="px-3 py-2.5 text-right">Sfrido %</th>
                    <th className="px-3 py-2.5 text-right">Da ordinare</th>
                    <th className="px-3 py-2.5 text-right">Confezioni</th>
                    <th className="px-3 py-2.5">Nota calcolo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-canvas-border">
                  {report.lines.map((line) => {
                    const packLabel =
                      line.packs === 1 ? line.packUnitSingular : line.packUnitPlural;
                    const netUnitLabel =
                      line.category === 'paint' || line.category === 'adhesives'
                        ? 'mq'
                        : line.unit;
                    return (
                      <tr key={line.id} className="hover:bg-canvas-bg/60">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-ink-primary">{line.material}</div>
                          <div className="font-mono text-[10px] text-ink-muted">
                            Confezione: {line.packSizeLabel}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-secondary">
                          {formatNum(line.netQty, 2)} {netUnitLabel}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-secondary">
                          {line.wastePct > 0 ? `+${formatNum(line.wastePct, 1)}%` : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-ink-primary">
                          {formatNum(line.orderQty, 2)} {line.unit}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <span className="inline-flex items-center rounded-sm border border-ink-primary/25 bg-canvas-panel px-2 py-0.5 font-mono text-xs font-bold text-ink-primary tabular-nums">
                            {line.packs} {packLabel}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-ink-secondary">
                          {line.calcNote}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-start gap-2 rounded-sm border border-canvas-border bg-canvas-panel px-3.5 py-2.5 text-[11px] text-ink-secondary">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-primary" />
              <p>
                Le confezioni sono sempre arrotondate per eccesso (<span className="font-mono">ceil</span>). Il battiscopa sottrae automaticamente le aperture a pavimento (porte/portefinestre con parapetto 0 cm) mantenendo invariati i tratti sotto le finestre.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
