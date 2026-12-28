import { useMemo, useState } from 'react';
import {
  Building2,
  Calculator,
  DoorOpen,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Info,
  LayoutPanelTop,
  ListOrdered,
  Package,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { OpeningsSchedulePanel } from '@/components/modules/OpeningsSchedulePanel';
import { ShoppingListPanel } from '@/components/modules/ShoppingListPanel';
import { WarehousePanel } from '@/components/modules/WarehousePanel';
import { PriceListPanel } from '@/components/modules/PriceListPanel';
import { hasPopulatedShoppingInfo } from '@/engine/shoppingList';
import { getActiveFloor } from '@/data/defaults';
import {
  BOM_CATEGORY_COLORS,
  BOM_CATEGORY_LABELS,
  BOM_CATEGORY_ORDER,
  buildBomCsv,
  computeBom,
  type BomCategory,
} from '@/engine/bom';
import { DEFAULT_VAT_RATE, VALID_VAT_RATES } from '@/engine/pricing';
import { wallLength } from '@/engine/geometry';
import { sanitizeFileName, saveCsvFile } from '@/services/fileIO';
import {
  exportFloorPlanPng,
  exportWallElevationPng,
  type WallFace,
} from '@/services/elevationExport';
import {
  getCompanyLogoDataUrl,
  loadCompanyProfile,
} from '@/services/companyProfileStore';
import { exportQuotePdf } from '@/engine/quotePdfExport';
import { exportXpweFile } from '@/engine/xpweExport';
import type { VatRate } from '@/types/project';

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
  const setCategoryVatRate = useProjectStore((s) => s.setCategoryVatRate);
  const upsertPriceOverride = useProjectStore((s) => s.upsertPriceOverride);
  const setProjectDefaultVat = useProjectStore((s) => s.setProjectDefaultVat);

  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const bomSubTab = useUiStore((s) => s.bomSubTab);
  const setBomSubTab = useUiStore((s) => s.setBomSubTab);
  const bomViewMode = useUiStore((s) => s.bomViewMode);
  const setBomViewMode = useUiStore((s) => s.setBomViewMode);
  const setCompanyProfileModalOpen = useUiStore((s) => s.setCompanyProfileModalOpen);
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
  const [selectedWallId, setSelectedWallId] = useState<string>(
    activeFloor.walls[0]?.id ?? '',
  );
  const [wallFace, setWallFace] = useState<WallFace>('A');
  const [pdfBusy, setPdfBusy] = useState(false);

  const resolvedWallId = activeFloor.walls.some((w) => w.id === selectedWallId)
    ? selectedWallId
    : activeFloor.walls[0]?.id ?? '';

  const defaultVatRate: VatRate = project.pricing?.defaultVatRate ?? DEFAULT_VAT_RATE;

  const report = useMemo(
    () => computeBom(project, scopeFloorId, defaultVatRate),
    [project, scopeFloorId, defaultVatRate],
  );

  const visibleCategories = useMemo(
    () =>
      categoryFilter === 'all'
        ? report.categories
        : report.categories.filter((c) => c.category === categoryFilter),
    [report.categories, categoryFilter],
  );

  const isClientView = bomViewMode === 'client';

  const handleExportCsv = async () => {
    try {
      const csv = buildBomCsv(project, report, bomViewMode);
      const suffix = isClientView ? 'preventivo_cliente' : 'computo_metrico';
      const fileName = `${sanitizeFileName(project.meta.name)}_${suffix}.csv`;
      const saved = await saveCsvFile(csv, fileName);
      if (saved) notify(`Computo metrico esportato in CSV (${fileName}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore export CSV.', 'error');
    }
  };

  const handleExportPdf = async () => {
    setPdfBusy(true);
    try {
      const company = loadCompanyProfile();
      const logo = await getCompanyLogoDataUrl();
      const saved = await exportQuotePdf({
        project,
        report,
        company,
        logo,
      });
      if (saved) notify('Preventivo PDF generato ed esportato (solo prezzi di vendita).');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Errore generazione Preventivo PDF.',
        'error',
      );
    } finally {
      setPdfBusy(false);
    }
  };

  const handleExportXpwe = async () => {
    try {
      const company = loadCompanyProfile();
      const saved = await exportXpweFile(project, report, company);
      if (saved) notify('Computo esportato in formato .xpwe (compatibile ACCA PriMus).');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore export .xpwe.', 'error');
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
      {/* Sub-module switch bar */}
      <div className="kantier-no-print flex shrink-0 items-center gap-1 overflow-x-auto border-b border-canvas-border bg-canvas-panel px-6 py-1.5">
        <button
          type="button"
          onClick={() => setBomSubTab('bom')}
          className={`flex shrink-0 items-center gap-1.5 rounded-sm px-3 py-1 text-xs font-medium transition-colors ${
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
          onClick={() => setBomSubTab('warehouse')}
          className={`flex shrink-0 items-center gap-1.5 rounded-sm px-3 py-1 text-xs font-medium transition-colors ${
            bomSubTab === 'warehouse'
              ? 'bg-canvas-surface text-ink-primary shadow-sm border border-canvas-borderStrong'
              : 'text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <Package className="h-3.5 w-3.5" />
          <span>Magazzino</span>
        </button>

        <button
          type="button"
          onClick={() => setBomSubTab('pricelist')}
          className={`flex shrink-0 items-center gap-1.5 rounded-sm px-3 py-1 text-xs font-medium transition-colors ${
            bomSubTab === 'pricelist'
              ? 'bg-canvas-surface text-ink-primary shadow-sm border border-canvas-borderStrong'
              : 'text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <ListOrdered className="h-3.5 w-3.5" />
          <span>Listino</span>
        </button>

        <button
          type="button"
          onClick={() => setBomSubTab('openings')}
          className={`flex shrink-0 items-center gap-1.5 rounded-sm px-3 py-1 text-xs font-medium transition-colors ${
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
          className={`flex shrink-0 items-center gap-1.5 rounded-sm px-3 py-1 text-xs font-medium transition-colors ${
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

      {bomSubTab === 'warehouse' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <WarehousePanel />
        </div>
      ) : bomSubTab === 'pricelist' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <PriceListPanel />
        </div>
      ) : bomSubTab === 'openings' ? (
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
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Calculator className="h-4 w-4 text-ink-primary" />
                <div>
                  <h1 className="font-mono text-xs font-bold uppercase tracking-widest text-ink-primary">
                    {isClientView
                      ? 'Preventivo Lavori — Vista Cliente'
                      : 'Computo Metrico Pro — Vista Interna'}
                  </h1>
                  <p className="text-xs text-ink-secondary">
                    {isClientView
                      ? 'Riepilogo economico pulito pronto per il committente (solo prezzi di vendita e castelletto IVA).'
                      : 'Calcolo reattivo con costi interni, ricarichi, margini e IVA differenziata (4% / 10% / 22%).'}
                  </p>
                </div>
              </div>

              {/* View Mode Switch + Default VAT */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div
                  role="group"
                  aria-label="Modalità visualizzazione computo"
                  className="flex items-center rounded-sm border border-canvas-borderStrong bg-canvas-panel p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => setBomViewMode('internal')}
                    className={`flex items-center gap-1 rounded-sm px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      !isClientView
                        ? 'bg-ink-primary text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    <TrendingUp className="h-3 w-3" />
                    <span>Vista Interna (Margini)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBomViewMode('client')}
                    className={`flex items-center gap-1 rounded-sm px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      isClientView
                        ? 'bg-ink-primary text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    <Eye className="h-3 w-3" />
                    <span>Vista Cliente</span>
                  </button>
                </div>

                {!isClientView && (
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] text-ink-secondary">IVA base:</span>
                    <div className="flex items-center rounded-sm border border-canvas-border bg-canvas-panel p-0.5">
                      {VALID_VAT_RATES.map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => setProjectDefaultVat(rate)}
                          className={`px-2 py-0.5 text-[11px] font-mono rounded-sm transition-colors ${
                            defaultVatRate === rate
                              ? 'bg-ink-primary text-white font-semibold'
                              : 'text-ink-secondary hover:text-ink-primary'
                          }`}
                        >
                          {rate}%
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* KPI Strip — strictly separates Internal (4 KPI + metrics) vs Client (3 KPI) */}
            {isClientView ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="border border-canvas-border bg-canvas-bg px-3 py-2">
                  <div className="font-mono text-[10px] uppercase text-ink-muted">
                    Imponibile Netto
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-ink-primary tabular-nums">
                    {formatEur(report.totalSaleNet)}
                  </div>
                </div>
                <div className="border border-canvas-border bg-canvas-bg px-3 py-2">
                  <div className="font-mono text-[10px] uppercase text-ink-muted">
                    IVA Totale
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-ink-primary tabular-nums">
                    {formatEur(report.totalVat)}
                  </div>
                </div>
                <div className="border border-ink-primary bg-ink-primary px-3 py-2 text-white">
                  <div className="font-mono text-[10px] uppercase text-canvas-panel">
                    Totale Lordo
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums">
                    {formatEur(report.totalGross)}
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                <div className="border border-canvas-border bg-canvas-bg px-3 py-2">
                  <div className="font-mono text-[10px] uppercase text-ink-muted">
                    Costo Interno
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-ink-primary tabular-nums">
                    {formatEur(report.totalCost)}
                  </div>
                  <div className="font-mono text-[10px] text-ink-secondary tabular-nums">
                    Mat. {formatEur(report.totalMaterial)} · Man. {formatEur(report.totalLabor)}
                  </div>
                </div>
                <div className="border border-canvas-border bg-canvas-bg px-3 py-2">
                  <div className="font-mono text-[10px] uppercase text-ink-muted">
                    Vendita Netto
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-ink-primary tabular-nums">
                    {formatEur(report.totalSaleNet)}
                  </div>
                </div>
                <div className="border border-emerald-200 bg-emerald-50/60 px-3 py-2">
                  <div className="font-mono text-[10px] uppercase text-emerald-800">
                    Margine € / %
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-emerald-900 tabular-nums">
                    {formatEur(report.totalMargin)}{' '}
                    <span className="text-xs font-semibold">
                      ({formatQty(report.totalMarginPct, 1)}%)
                    </span>
                  </div>
                </div>
                <div className="border border-ink-primary bg-ink-primary px-3 py-2 text-white">
                  <div className="font-mono text-[10px] uppercase text-canvas-panel">
                    Totale IVA Incl.
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums">
                    {formatEur(report.totalGross)}
                  </div>
                  <div className="font-mono text-[10px] text-canvas-panel/80 tabular-nums">
                    IVA: {formatEur(report.totalVat)}
                  </div>
                </div>
                <div className="border border-canvas-border bg-canvas-bg px-3 py-2">
                  <div className="font-mono text-[10px] uppercase text-ink-muted">
                    Superfici / MEP
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-ink-primary tabular-nums">
                    {formatQty(report.metrics.usefulFloorAreaSqm, 1)} mq utili ·{' '}
                    {formatQty(report.metrics.netWallAreaSqm, 1)} mq muri
                  </div>
                  <div className="font-mono text-[10px] text-ink-secondary tabular-nums">
                    {formatQty(report.metrics.totalRouteLengthNetM, 1)} m tubi ·{' '}
                    {formatQty(report.metrics.totalWallChaseM, 1)} m tracce ·{' '}
                    {report.metrics.totalElbows90} curve 90°
                  </div>
                </div>
              </div>
            )}

            {/* Filter & Export Controls Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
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
                    (cat !== 'gas' ||
                      project.meta.hasGas === true ||
                      report.categories.some((c) => c.category === 'gas')) &&
                    (cat !== 'demolition' ||
                      report.categories.some((c) => c.category === 'demolition')),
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
                      style={{ backgroundColor: BOM_CATEGORY_COLORS[cat] }}
                    />
                    <span>{BOM_CATEGORY_LABELS[cat].split(' ')[0]}</span>
                  </button>
                ))}
              </div>

              {/* Pro Export & Company Buttons */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCompanyProfileModalOpen(true)}
                  className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors"
                >
                  <Building2 className="h-3.5 w-3.5" />
                  <span>Dati azienda</span>
                </button>

                <button
                  type="button"
                  disabled={pdfBusy || report.allItems.length === 0}
                  onClick={() => void handleExportPdf()}
                  className="flex items-center gap-1.5 rounded-sm border border-orange-600 bg-orange-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-orange-700 transition-colors disabled:opacity-40"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>{pdfBusy ? 'Generazione…' : 'Preventivo PDF'}</span>
                </button>

                <button
                  type="button"
                  disabled={report.allItems.length === 0}
                  onClick={() => void handleExportXpwe()}
                  title="Formato XML compatibile con importazione standard in ACCA PriMus (solo prezzi di vendita)."
                  className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors disabled:opacity-40"
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>Esporta .xpwe</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleExportCsv()}
                  className="flex items-center gap-1.5 rounded-sm border border-ink-primary bg-ink-primary px-2.5 py-1 text-xs font-medium text-white hover:bg-layer-structure transition-colors"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>CSV</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleExportPlanPng()}
                  title={`Esporta Pianta 2D quotata del piano attivo (${activeFloor.name})`}
                  className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>Pianta</span>
                </button>

                <div className="flex items-center gap-1 rounded-sm border border-canvas-border bg-canvas-bg px-1.5 py-0.5">
                  <LayoutPanelTop className="h-3.5 w-3.5 text-ink-secondary" />
                  <select
                    value={resolvedWallId}
                    onChange={(e) => setSelectedWallId(e.target.value)}
                    aria-label="Seleziona muro per prospetto"
                    className="max-w-[125px] bg-transparent font-mono text-[11px] text-ink-primary focus:outline-none"
                  >
                    {activeFloor.walls.length === 0 ? (
                      <option value="">Nessun muro</option>
                    ) : (
                      activeFloor.walls.map((w, idx) => (
                        <option key={w.id} value={w.id}>
                          M{idx + 1} · {Math.round(wallLength(w))}cm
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
                    onClick={() => void handleExportElevationPng()}
                    disabled={!resolvedWallId}
                    className="flex items-center gap-1 rounded-sm bg-canvas-surface border border-canvas-borderStrong px-1.5 py-0.5 text-[11px] font-medium text-ink-primary hover:bg-canvas-panel disabled:opacity-40"
                  >
                    <Download className="h-3 w-3" />
                    <span>PNG</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Main Technical BOM Table + Castelletto IVA */}
          <div className="flex-1 overflow-y-auto px-6 py-4">
            {visibleCategories.length === 0 ? (
              <div className="mx-auto mt-10 max-w-md border border-canvas-border bg-canvas-surface p-6 text-center text-xs text-ink-secondary">
                Nessuna voce calcolata per il filtro corrente. Disegna muri, stanze o impianti nella scheda Progetto.
              </div>
            ) : (
              <div className="mx-auto max-w-6xl space-y-5">
                {visibleCategories.map((cat) => {
                  const catVatOverride = project.pricing?.categoryVatRates?.[cat.category];
                  return (
                    <section
                      key={cat.category}
                      className="border border-canvas-border bg-canvas-surface overflow-hidden"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-canvas-panel px-3.5 py-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-[1px]"
                            style={{ backgroundColor: BOM_CATEGORY_COLORS[cat.category] }}
                          />
                          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-ink-primary">
                            {cat.label}
                          </h2>
                        </div>

                        <div className="flex items-center gap-3">
                          {!isClientView && (
                            <label className="flex items-center gap-1.5 text-[11px] text-ink-secondary">
                              <span className="font-mono text-[10px]">IVA cat.:</span>
                              <select
                                value={catVatOverride ?? ''}
                                aria-label={`IVA categoria ${cat.label}`}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setCategoryVatRate(
                                    cat.category,
                                    raw === '' ? null : (Number(raw) as VatRate),
                                  );
                                }}
                                className="rounded-sm border border-canvas-borderStrong bg-canvas-surface px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-primary focus:border-ink-primary focus:outline-none"
                              >
                                <option value="">Default ({defaultVatRate}%)</option>
                                {VALID_VAT_RATES.map((rate) => (
                                  <option key={rate} value={rate}>
                                    {rate}%
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                          <div className="font-mono text-xs font-semibold text-ink-primary tabular-nums">
                            Subtotale: {formatEur(cat.totalSaleNet)}
                          </div>
                        </div>
                      </div>

                      <div className="overflow-x-auto">
                        {isClientView ? (
                          <table className="w-full border-collapse text-left text-xs">
                            <thead>
                              <tr className="border-b border-canvas-border bg-canvas-bg font-mono text-[10px] uppercase text-ink-secondary">
                                <th className="px-3 py-2 font-semibold">Codice</th>
                                <th className="px-3 py-2 font-semibold">Descrizione</th>
                                <th className="px-2 py-2 text-center font-semibold">U.M.</th>
                                <th className="px-2 py-2 text-right font-semibold">Quantità</th>
                                <th className="px-2 py-2 text-right font-semibold">Prezzo unit.</th>
                                <th className="px-2 py-2 text-center font-semibold">IVA</th>
                                <th className="px-3 py-2 text-right font-semibold">
                                  Importo netto
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-canvas-border">
                              {cat.items.map((item) => (
                                <tr key={item.id} className="hover:bg-canvas-bg/60">
                                  <td className="px-3 py-2 font-mono text-[10px] text-ink-muted whitespace-nowrap">
                                    {item.code}
                                  </td>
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
                                  <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-ink-primary">
                                    {formatQty(item.qtyGross, item.unit === 'pz' ? 1 : 2)}
                                  </td>
                                  <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-primary">
                                    {formatEur(item.unitSalePrice)}
                                  </td>
                                  <td className="px-2 py-2 text-center font-mono text-[11px] text-ink-secondary tabular-nums">
                                    {item.vatRate}%
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-ink-primary">
                                    {formatEur(item.lineSaleNet)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        ) : (
                          <table className="w-full border-collapse text-left text-xs">
                            <thead>
                              <tr className="border-b border-canvas-border bg-canvas-bg font-mono text-[10px] uppercase text-ink-secondary">
                                <th className="px-3 py-2 font-semibold">Voce</th>
                                <th className="px-2 py-2 text-center font-semibold">U.M.</th>
                                <th className="px-2 py-2 text-right font-semibold">Q.tà Lorda</th>
                                <th className="px-2 py-2 text-right font-semibold">Costo u.</th>
                                <th className="px-2 py-2 text-right font-semibold">Ricarico %</th>
                                <th className="px-2 py-2 text-right font-semibold">Vendita u.</th>
                                <th className="px-2 py-2 text-center font-semibold">IVA</th>
                                <th className="px-3 py-2 text-right font-semibold">Totale netto</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-canvas-border">
                              {cat.items.map((item) => (
                                <tr key={item.id} className="hover:bg-canvas-bg/60">
                                  <td className="px-3 py-2">
                                    <div className="font-medium text-ink-primary">{item.label}</div>
                                    <div className="font-mono text-[10px] text-ink-muted">
                                      {item.code} · Netta:{' '}
                                      {formatQty(item.qtyNet, item.unit === 'pz' ? 0 : 2)}
                                      {item.wastePercent > 0 ? ` (+${item.wastePercent}%)` : ''}
                                      {item.notes ? ` · ${item.notes}` : ''}
                                    </div>
                                  </td>
                                  <td className="px-2 py-2 text-center font-mono text-[11px] text-ink-secondary">
                                    {item.unit}
                                  </td>
                                  <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-ink-primary">
                                    {formatQty(item.qtyGross, item.unit === 'pz' ? 1 : 2)}
                                  </td>
                                  <td
                                    title={`Materiale ${formatQty(item.unitCostMaterial, 2)} € + Manodopera ${formatQty(item.unitCostLabor, 2)} €`}
                                    className="px-2 py-2 text-right font-mono tabular-nums text-ink-secondary"
                                  >
                                    {formatQty(item.unitCost, 2)} €
                                  </td>
                                  <td className="px-2 py-2 text-right font-mono tabular-nums text-emerald-700">
                                    {item.markupPct > 0
                                      ? `+${formatQty(item.markupPct, 1)}%`
                                      : '0%'}
                                  </td>
                                  <td className="px-2 py-2 text-right font-mono font-medium tabular-nums text-ink-primary">
                                    {formatQty(item.unitSalePrice, 2)} €
                                  </td>
                                  <td className="px-2 py-2 text-center">
                                    <select
                                      value={item.vatRate}
                                      aria-label={`IVA voce ${item.code}`}
                                      onChange={(e) =>
                                        upsertPriceOverride(item.code, {
                                          vatRate: Number(e.target.value) as VatRate,
                                        })
                                      }
                                      className="rounded-sm border border-canvas-border bg-canvas-bg px-1.5 py-0.5 font-mono text-[11px] text-ink-primary focus:border-ink-primary focus:outline-none"
                                    >
                                      {VALID_VAT_RATES.map((rate) => (
                                        <option key={rate} value={rate}>
                                          {rate}%
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-ink-primary">
                                    {formatEur(item.lineSaleNet)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </section>
                  );
                })}

                {/* Castelletto IVA */}
                <section className="border border-canvas-borderStrong bg-canvas-surface overflow-hidden">
                  <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-3.5 py-2">
                    <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-ink-primary">
                      Castelletto IVA & Riepilogo Economico
                    </h2>
                    <span className="font-mono text-[10px] text-ink-muted">
                      Aliquote applicate: {report.vatBreakdown.map((r) => `${r.rate}%`).join(' · ') || '—'}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-canvas-border bg-canvas-bg font-mono text-[10px] uppercase text-ink-secondary">
                          <th className="px-3.5 py-2 font-semibold">Aliquota IVA</th>
                          <th className="px-3.5 py-2 text-right font-semibold">Imponibile</th>
                          <th className="px-3.5 py-2 text-right font-semibold">Imposta IVA</th>
                          <th className="px-3.5 py-2 text-right font-semibold">Totale Lordo</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-canvas-border">
                        {report.vatBreakdown.map((row) => (
                          <tr key={row.rate}>
                            <td className="px-3.5 py-2 font-mono font-semibold text-ink-primary">
                              IVA {row.rate}%
                            </td>
                            <td className="px-3.5 py-2 text-right font-mono tabular-nums text-ink-primary">
                              {formatEur(row.taxable)}
                            </td>
                            <td className="px-3.5 py-2 text-right font-mono tabular-nums text-ink-secondary">
                              {formatEur(row.vat)}
                            </td>
                            <td className="px-3.5 py-2 text-right font-mono font-semibold tabular-nums text-ink-primary">
                              {formatEur(row.gross)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-canvas-borderStrong bg-canvas-panel font-mono text-xs font-bold text-ink-primary">
                          <td className="px-3.5 py-2.5 uppercase">Totale Complessivo</td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums">
                            {formatEur(report.totalSaleNet)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums">
                            {formatEur(report.totalVat)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums text-sm">
                            {formatEur(report.totalGross)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </section>

                {/* Preliminary Estimate Disclaimer */}
                <div className="flex items-start gap-2 rounded-sm border border-canvas-border bg-canvas-panel px-3.5 py-2.5 text-[11px] text-ink-secondary">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-primary" />
                  <p>
                    <strong className="font-semibold text-ink-primary">Nota estimativa:</strong> le quantità e gli importi esposti rappresentano stime preliminari calcolate automaticamente sul modello KANTIER e sul listino personalizzabile. Il pulsante <span className="font-mono">Esporta .xpwe</span> genera un file XML compatibile con importazione standard in ACCA PriMus (esclusivamente con prezzi di vendita).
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
