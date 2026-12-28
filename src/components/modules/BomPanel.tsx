import { useMemo, useState } from 'react';
import {
  Calculator,
  DoorOpen,
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  LayoutPanelTop,
  Info,
  ShoppingBag,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { OpeningsSchedulePanel } from '@/components/modules/OpeningsSchedulePanel';
import { ShoppingListPanel } from '@/components/modules/ShoppingListPanel';
import { hasPopulatedShoppingInfo } from '@/engine/shoppingList';
import { LAYER_META, getActiveFloor } from '@/data/defaults';
import {
  BOM_CATEGORY_LABELS,
  BOM_CATEGORY_ORDER,
  buildBomCsv,
  computeBom,
  type BomCategory,
  type VatRate,
} from '@/engine/bom';
import { wallLength } from '@/engine/geometry';
import { sanitizeFileName, saveCsvFile } from '@/services/fileIO';
import {
  exportFloorPlanPng,
  exportWallElevationPng,
  type WallFace,
} from '@/services/elevationExport';

function formatEur(val: number): string {
  return val.toLocaleString('it-IT', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatQty(val: number, decimals = 2): string {
  return val.toLocaleString('it-IT', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function BomPanel() {
  const project = useProjectStore((s) => s.project);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const bomSubTab = useUiStore((s) => s.bomSubTab);
  const setBomSubTab = useUiStore((s) => s.setBomSubTab);
  const notify = useUiStore((s) => s.notify);

  const totalOpeningsCount = useMemo(
    () => project.floors.reduce((sum, fl) => sum + fl.openings.length, 0),
    [project.floors],
  );
  const shoppingItemsCount = useMemo(
    () =>
      project.floors.reduce(
        (sum, fl) =>
          sum + fl.furniture.filter((f) => hasPopulatedShoppingInfo(f.shopping)).length,
        0,
      ),
    [project.floors],
  );

  const activeFloor = getActiveFloor(project, activeFloorId);

  const [scopeFloorId, setScopeFloorId] = useState<'all' | string>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | BomCategory>('all');
  const [vatRate, setVatRate] = useState<VatRate>(10);
  const [selectedWallId, setSelectedWallId] = useState<string>(
    activeFloor.walls[0]?.id ?? '',
  );
  const [wallFace, setWallFace] = useState<WallFace>('A');

  const resolvedWallId = activeFloor.walls.some((w) => w.id === selectedWallId)
    ? selectedWallId
    : activeFloor.walls[0]?.id ?? '';

  const report = useMemo(
    () => computeBom(project, scopeFloorId, vatRate),
    [project, scopeFloorId, vatRate],
  );

  const visibleCategories = useMemo(
    () =>
      categoryFilter === 'all'
        ? report.categories
        : report.categories.filter((c) => c.category === categoryFilter),
    [report.categories, categoryFilter],
  );

  const handleExportCsv = async () => {
    try {
      const csv = buildBomCsv(project, report);
      const fileName = `${sanitizeFileName(project.meta.name)}_computo_metrico.csv`;
      const saved = await saveCsvFile(csv, fileName);
      if (saved) notify(`Computo metrico esportato in CSV (${fileName}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore export CSV.', 'error');
    }
  };

  const handleExportPlanPng = async () => {
    try {
      const saved = await exportFloorPlanPng(project, activeFloor);
      if (saved) notify(`Pianta 2D esportata in PNG (${activeFloor.name}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore export pianta PNG.', 'error');
    }
  };

  const handleExportElevationPng = async () => {
    const wall = activeFloor.walls.find((w) => w.id === resolvedWallId);
    if (!wall) {
      notify('Nessun muro disponibile sul piano attivo per generare il prospetto.', 'warn');
      return;
    }
    try {
      const saved = await exportWallElevationPng(project, activeFloor, wall, wallFace);
      if (saved) {
        notify(`Prospetto parete ${wall.id} (Faccia ${wallFace}) esportato in PNG.`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore export prospetto PNG.', 'error');
    }
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-canvas-bg">
      {/* Sub-module switch bar: Computo Metrico | Abaco Infissi */}
      <div className="kantier-no-print flex shrink-0 items-center gap-1 border-b border-canvas-border bg-canvas-panel px-6 py-1.5">
        <button
          type="button"
          onClick={() => setBomSubTab('bom')}
          className={`flex items-center gap-1.5 rounded-sm px-3 py-1 text-xs font-medium transition-colors ${
            bomSubTab === 'bom'
              ? 'bg-canvas-surface text-ink-primary shadow-sm border border-canvas-borderStrong'
              : 'text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <Calculator className="h-3.5 w-3.5" />
          <span>Computo Metrico</span>
        </button>
        <button
          type="button"
          onClick={() => setBomSubTab('openings')}
          className={`flex items-center gap-1.5 rounded-sm px-3 py-1 text-xs font-medium transition-colors ${
            bomSubTab === 'openings'
              ? 'bg-canvas-surface text-ink-primary shadow-sm border border-canvas-borderStrong'
              : 'text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <DoorOpen className="h-3.5 w-3.5" />
          <span>Abaco Infissi</span>
          <span className="rounded-[2px] bg-canvas-panel border border-canvas-border px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-secondary tabular-nums">
            {totalOpeningsCount}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setBomSubTab('shopping')}
          className={`flex items-center gap-1.5 rounded-sm px-3 py-1 text-xs font-medium transition-colors ${
            bomSubTab === 'shopping'
              ? 'bg-canvas-surface text-ink-primary shadow-sm border border-canvas-borderStrong'
              : 'text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <ShoppingBag className="h-3.5 w-3.5" />
          <span>Lista Acquisti</span>
          <span className="rounded-[2px] bg-canvas-panel border border-canvas-border px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-secondary tabular-nums">
            {shoppingItemsCount}
          </span>
        </button>
      </div>

      {bomSubTab === 'openings' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <OpeningsSchedulePanel />
        </div>
      ) : bomSubTab === 'shopping' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <ShoppingListPanel />
        </div>
      ) : (
        <>
          {/* Top KPI & Export Header */}
          <div className="shrink-0 border-b border-canvas-border bg-canvas-surface px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Calculator className="h-4 w-4 text-ink-primary" />
            <div>
              <h1 className="font-mono text-xs font-bold uppercase tracking-widest text-ink-primary">
                Computo Metrico Automatico (BOM)
              </h1>
              <p className="text-xs text-ink-secondary">
                Calcolo reattivo da geometria 2D/3D, sfridi di listino, pezzi speciali e curve a 90°.
              </p>
            </div>
          </div>

          {/* VAT Selector */}
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-ink-secondary">IVA:</span>
            <div className="flex items-center bg-canvas-panel p-0.5 rounded-sm border border-canvas-border">
              {(
                [
                  { rate: 0, label: 'Esclusa' },
                  { rate: 10, label: '10% agev.' },
                  { rate: 22, label: '22% ord.' },
                ] as { rate: VatRate; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.rate}
                  type="button"
                  onClick={() => setVatRate(opt.rate)}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded-sm transition-colors ${
                    vatRate === opt.rate
                      ? 'bg-ink-primary text-white font-semibold'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Compact Summary Metrics Strip */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          <div className="border border-canvas-border bg-canvas-bg px-3 py-2">
            <div className="font-mono text-[10px] uppercase text-ink-muted">Materiali</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-ink-primary tabular-nums">
              {formatEur(report.totalMaterial)}
            </div>
          </div>
          <div className="border border-canvas-border bg-canvas-bg px-3 py-2">
            <div className="font-mono text-[10px] uppercase text-ink-muted">Manodopera</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-ink-primary tabular-nums">
              {formatEur(report.totalLabor)}
            </div>
          </div>
          <div className="border border-canvas-border bg-canvas-bg px-3 py-2">
            <div className="font-mono text-[10px] uppercase text-ink-muted">Imponibile Netto</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-ink-primary tabular-nums">
              {formatEur(report.subtotalNet)}
            </div>
          </div>
          <div className="border border-ink-primary bg-ink-primary px-3 py-2 text-white">
            <div className="font-mono text-[10px] uppercase text-canvas-panel">
              Totale {vatRate > 0 ? `(IVA ${vatRate}%)` : '(IVA escl.)'}
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold tabular-nums">
              {formatEur(report.grandTotal)}
            </div>
          </div>
          <div className="border border-canvas-border bg-canvas-bg px-3 py-2">
            <div className="font-mono text-[10px] uppercase text-ink-muted">Superfici / MEP</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-ink-primary tabular-nums">
              {formatQty(report.metrics.usefulFloorAreaSqm, 1)} mq utili ·{' '}
              {formatQty(report.metrics.netWallAreaSqm, 1)} mq muri
            </div>
            <div className="font-mono text-[10px] text-ink-secondary tabular-nums">
              {formatQty(report.metrics.totalRouteLengthNetM, 1)} m tubi ·{' '}
              {formatQty(report.metrics.totalWallChaseM, 1)} m tracce muro
              {report.metrics.plumbingWallChaseM > 0.05
                ? ` (${formatQty(report.metrics.electricalWallChaseM, 1)}E + ${formatQty(report.metrics.plumbingWallChaseM, 1)}I)`
                : ''}{' '}
              · {report.metrics.totalElbows90} curve 90°
            </div>
          </div>
        </div>

        {/* Filter & Export Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Floor Scope Filter */}
            <select
              value={scopeFloorId}
              onChange={(e) => setScopeFloorId(e.target.value)}
              aria-label="Filtra per piano"
              className="rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2 py-1 text-xs font-medium text-ink-primary focus:border-ink-primary focus:outline-none"
            >
              <option value="all">
                Tutta la casa ({project.floors.length}{' '}
                {project.floors.length === 1 ? 'piano' : 'piani'})
              </option>
              {project.floors.map((fl) => (
                <option key={fl.id} value={fl.id}>
                  Solo {fl.name}
                </option>
              ))}
            </select>

            {/* Category Filter Chips */}
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`rounded-sm border px-2 py-1 text-xs transition-colors ${
                categoryFilter === 'all'
                  ? 'border-ink-primary bg-ink-primary text-white font-medium'
                  : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:text-ink-primary'
              }`}
            >
              Tutte
            </button>
            {BOM_CATEGORY_ORDER.filter(
              (cat) =>
                cat !== 'gas' ||
                project.meta.hasGas === true ||
                report.categories.some((c) => c.category === 'gas'),
            ).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`flex items-center gap-1.5 rounded-sm border px-2 py-1 text-xs transition-colors ${
                  categoryFilter === cat
                    ? 'border-ink-primary bg-canvas-panel font-semibold text-ink-primary'
                    : 'border-canvas-border bg-canvas-surface text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-[1px]"
                  style={{ backgroundColor: LAYER_META[cat].color }}
                />
                <span>{BOM_CATEGORY_LABELS[cat].split(' ')[0]}</span>
              </button>
            ))}
          </div>

          {/* Export Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 rounded-sm border border-ink-primary bg-ink-primary px-2.5 py-1 text-xs font-medium text-white hover:bg-layer-structure transition-colors"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Esporta CSV (Excel)</span>
            </button>

            <button
              type="button"
              onClick={handleExportPlanPng}
              title={`Esporta Pianta 2D quotata del piano attivo (${activeFloor.name})`}
              className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>Pianta 2D (PNG)</span>
            </button>

            <div className="flex items-center gap-1 rounded-sm border border-canvas-border bg-canvas-bg px-1.5 py-0.5">
              <LayoutPanelTop className="h-3.5 w-3.5 text-ink-secondary" />
              <select
                value={resolvedWallId}
                onChange={(e) => setSelectedWallId(e.target.value)}
                aria-label="Seleziona muro per prospetto"
                className="max-w-[150px] bg-transparent font-mono text-[11px] text-ink-primary focus:outline-none"
              >
                {activeFloor.walls.length === 0 ? (
                  <option value="">Nessun muro</option>
                ) : (
                  activeFloor.walls.map((w, idx) => (
                    <option key={w.id} value={w.id}>
                      M{idx + 1} · {Math.round(wallLength(w))}cm ({w.id})
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                onClick={() => setWallFace(wallFace === 'A' ? 'B' : 'A')}
                title="Inverti faccia parete (Faccia A / Faccia B)"
                className="rounded-sm border border-canvas-border bg-canvas-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-primary"
              >
                F.{wallFace}
              </button>
              <button
                type="button"
                onClick={handleExportElevationPng}
                disabled={!resolvedWallId}
                className="flex items-center gap-1 rounded-sm bg-canvas-surface border border-canvas-borderStrong px-2 py-0.5 text-[11px] font-medium text-ink-primary hover:bg-canvas-panel disabled:opacity-40"
              >
                <Download className="h-3 w-3" />
                <span>Prospetto PNG</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Technical BOM Table */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {visibleCategories.length === 0 ? (
          <div className="mx-auto mt-10 max-w-md border border-canvas-border bg-canvas-surface p-6 text-center text-xs text-ink-secondary">
            Nessuna voce calcolata per il filtro corrente. Disegna muri, stanze o impianti nella scheda Progetto.
          </div>
        ) : (
          <div className="mx-auto max-w-6xl space-y-5">
            {visibleCategories.map((cat) => (
              <section
                key={cat.category}
                className="border border-canvas-border bg-canvas-surface overflow-hidden"
              >
                <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-3.5 py-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-[1px]"
                      style={{ backgroundColor: LAYER_META[cat.category].color }}
                    />
                    <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-ink-primary">
                      {cat.label}
                    </h2>
                  </div>
                  <div className="font-mono text-xs font-semibold text-ink-primary tabular-nums">
                    Subtotale: {formatEur(cat.total)}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-canvas-border bg-canvas-bg font-mono text-[10px] uppercase text-ink-secondary">
                        <th className="px-3 py-2 font-semibold">Voce</th>
                        <th className="px-2 py-2 text-center font-semibold">U.M.</th>
                        <th className="px-2 py-2 text-right font-semibold">Q.tà Netta</th>
                        <th className="px-2 py-2 text-right font-semibold">Sfrido %</th>
                        <th className="px-2 py-2 text-right font-semibold">Q.tà Lorda</th>
                        <th className="px-2 py-2 text-right font-semibold">€/u Mat.</th>
                        <th className="px-2 py-2 text-right font-semibold">€/u Manod.</th>
                        <th className="px-3 py-2 text-right font-semibold">Totale</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-canvas-border">
                      {cat.items.map((item) => (
                        <tr key={item.id} className="hover:bg-canvas-bg/60">
                          <td className="px-3 py-2">
                            <div className="font-medium text-ink-primary">{item.label}</div>
                            {item.notes && (
                              <div className="font-mono text-[10px] text-ink-muted">
                                {item.notes}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-2 text-center font-mono text-[11px] text-ink-secondary">
                            {item.unit}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-primary">
                            {formatQty(item.qtyNet, item.unit === 'pz' ? 0 : 2)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-secondary">
                            {item.wastePercent > 0 ? `+${item.wastePercent}%` : '—'}
                          </td>
                          <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-ink-primary">
                            {formatQty(item.qtyGross, item.unit === 'pz' ? 1 : 2)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-secondary">
                            {formatQty(item.unitCostMaterial, 2)} €
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-secondary">
                            {formatQty(item.unitCostLabor, 2)} €
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-ink-primary">
                            {formatEur(item.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}

            {/* Preliminary Estimate Disclaimer */}
            <div className="flex items-start gap-2 rounded-sm border border-canvas-border bg-canvas-panel px-3.5 py-2.5 text-[11px] text-ink-secondary">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-primary" />
              <p>
                <strong className="font-semibold text-ink-primary">Nota estimativa:</strong> le quantità e gli importi esposti rappresentano stime preliminari calcolate automaticamente sul modello KANTIER e sul listino personalizzabile. Non sostituiscono un computo metrico estimativo definitivo né un preventivo vincolante d'impresa.
              </p>
            </div>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}
