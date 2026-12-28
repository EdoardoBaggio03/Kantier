import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Download,
  FileCode2,
  FileOutput,
  Layers,
  X,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import {
  BOOKLET_SHEET_DEFS,
  DEFAULT_PLAN_LAYERS,
  checkDrawingFits,
  computePlanDrawingBoundsCm,
  exportSinglePlanPdf,
  exportTradeBookletPdf,
  getDefaultBookletSheets,
  type BookletSheetId,
  type PdfOrientation,
  type PdfPaperFormat,
  type PdfScaleOption,
  type PlanLayerToggles,
} from '@/engine/planPdfExport';
import {
  DEFAULT_DXF_LAYERS,
  exportFloorDxf,
  type DxfLayerToggles,
  type DxfUnitMode,
} from '@/engine/dxfExport';
import {
  PHASE_VIEW_OPTIONS,
  hasRenovationPhases,
} from '@/engine/constructionPhase';
import {
  getCompanyLogoDataUrl,
  loadCompanyProfile,
} from '@/services/companyProfileStore';
import { NumericInput } from '@/components/ui/NumericInput';
import type { PhaseViewMode } from '@/types/project';

type ExportModalTab = 'single_pdf' | 'booklet_pdf' | 'dxf';

const SCALE_OPTIONS: { value: PdfScaleOption; label: string }[] = [
  { value: 50, label: '1:50' },
  { value: 100, label: '1:100' },
  { value: 200, label: '1:200' },
  { value: 'fit', label: 'Adatta' },
];

const ORIENTATION_OPTIONS: { value: PdfOrientation; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'landscape', label: 'Orizzontale' },
  { value: 'portrait', label: 'Verticale' },
];

const PLAN_LAYER_LABELS: { key: keyof PlanLayerToggles; label: string }[] = [
  { key: 'dimensions', label: 'Catene di quote' },
  { key: 'openingCodes', label: 'Codici infissi (F1/P1)' },
  { key: 'furniture', label: 'Arredi' },
  { key: 'electrical', label: 'Elettrico' },
  { key: 'tvData', label: 'TV / Dati' },
  { key: 'plumbing', label: 'Idrico / Scarichi / Termo' },
  { key: 'radiant', label: 'Radiante' },
  { key: 'siteNotes', label: 'Note di cantiere' },
];

const DXF_LAYER_LABELS: { key: keyof DxfLayerToggles; label: string }[] = [
  { key: 'rooms', label: 'Stanze e mq (0_STANZE)' },
  { key: 'walls', label: 'Muri per fase (1_MURI_*)' },
  { key: 'openings', label: 'Aperture (2_APERTURE)' },
  { key: 'openingCodes', label: 'Codici infissi (2_CODICI)' },
  { key: 'dimensions', label: 'Catene quote (3_QUOTE)' },
  { key: 'furniture', label: 'Arredi (4_ARREDI)' },
  { key: 'electrical', label: 'Elettrico (5_MEP_ELETTRICO)' },
  { key: 'plumbing', label: 'Idrico/Termo (5_MEP_IDRICO)' },
  { key: 'tvData', label: 'TV/Dati (5_MEP_TV_DATI)' },
  { key: 'siteNotes', label: 'Note cantiere (6_NOTE)' },
];

export function ExportDrawingsModal() {
  const open = useUiStore((s) => s.exportDrawingsModalOpen);
  const setOpen = useUiStore((s) => s.setExportDrawingsModalOpen);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const currentPhaseView = useUiStore((s) => s.phaseView);
  const setCompanyProfileModalOpen = useUiStore((s) => s.setCompanyProfileModalOpen);
  const notify = useUiStore((s) => s.notify);

  const project = useProjectStore((s) => s.project);
  const setNorthAngle = useProjectStore((s) => s.setNorthAngle);
  const updateTitleBlock = useProjectStore((s) => s.updateTitleBlock);

  const [tab, setTab] = useState<ExportModalTab>('single_pdf');
  const [floorId, setFloorId] = useState<string>(activeFloorId);
  const [phaseView, setPhaseView] = useState<PhaseViewMode>(currentPhaseView);
  const [paper, setPaper] = useState<PdfPaperFormat>('A3');
  const [orientation, setOrientation] = useState<PdfOrientation>('auto');
  const [scale, setScale] = useState<PdfScaleOption>(100);
  const [planLayers, setPlanLayers] = useState<PlanLayerToggles>({ ...DEFAULT_PLAN_LAYERS });

  const [bookletScope, setBookletScope] = useState<'active' | 'all'>('active');
  const [bookletSheets, setBookletSheets] = useState<BookletSheetId[]>([
    'architecture',
    'electrical',
    'plumbing',
    'radiant',
    'furniture',
  ]);

  const [dxfUnits, setDxfUnits] = useState<DxfUnitMode>('cm');
  const [dxfLayers, setDxfLayers] = useState<DxfLayerToggles>({ ...DEFAULT_DXF_LAYERS });

  const [titleBlockOpen, setTitleBlockOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const hasRenovation = useMemo(() => hasRenovationPhases(project.floors), [project.floors]);

  // Sync defaults each time modal opens
  useEffect(() => {
    if (!open) return;
    setFloorId(activeFloorId);
    setPhaseView(currentPhaseView);
    setBookletSheets(getDefaultBookletSheets(project));
  }, [open, activeFloorId, currentPhaseView, project]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  const targetFloor = useMemo(
    () => project.floors.find((f) => f.id === floorId) ?? project.floors[0],
    [project.floors, floorId],
  );

  const previewPhase: PhaseViewMode = tab === 'booklet_pdf' ? 'proposed' : phaseView;
  const previewIncludeDims =
    tab === 'single_pdf'
      ? planLayers.dimensions
      : tab === 'booklet_pdf'
        ? bookletSheets.includes('architecture') ||
          bookletSheets.includes('electrical') ||
          bookletSheets.includes('comparative')
        : dxfLayers.dimensions;

  const boundsCm = useMemo(() => {
    if (!targetFloor) return { minX: 0, minY: 0, maxX: 600, maxY: 400, width: 600, height: 400 };
    return computePlanDrawingBoundsCm(targetFloor, previewPhase, previewIncludeDims);
  }, [targetFloor, previewPhase, previewIncludeDims]);

  const fit = useMemo(
    () => checkDrawingFits(boundsCm, paper, orientation, scale),
    [boundsCm, paper, orientation, scale],
  );

  if (!open) return null;

  const titleBlock = project.titleBlock ?? {};
  const northAngle = project.northAngle ?? 0;

  const toggleBookletSheet = (id: BookletSheetId) => {
    setBookletSheets((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleExportSinglePdf = async () => {
    if (!targetFloor) return;
    setExporting(true);
    try {
      const company = loadCompanyProfile();
      const logo = await getCompanyLogoDataUrl().catch(() => null);
      const saved = await exportSinglePlanPdf({
        project,
        floorId: targetFloor.id,
        phaseView,
        paper,
        orientation,
        scale,
        layers: planLayers,
        company,
        logo,
      });
      if (saved) {
        notify(`Tavola PDF (${paper} ${fit.scaleLabel}) esportata.`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore esportazione PDF.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleExportBooklet = async () => {
    if (bookletSheets.length === 0) {
      notify('Seleziona almeno una tavola nel fascicolo.', 'warn');
      return;
    }
    setExporting(true);
    try {
      const company = loadCompanyProfile();
      const logo = await getCompanyLogoDataUrl().catch(() => null);
      const saved = await exportTradeBookletPdf({
        project,
        scope: bookletScope,
        activeFloorId: targetFloor?.id ?? activeFloorId,
        paper,
        orientation,
        scale,
        sheets: bookletSheets,
        company,
        logo,
      });
      if (saved) {
        const floorCount = bookletScope === 'all' ? project.floors.length : 1;
        notify(
          `Fascicolo PDF esportato (${bookletSheets.length * floorCount} tavole vettoriali).`,
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore esportazione fascicolo PDF.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleExportDxf = async () => {
    if (!targetFloor) return;
    setExporting(true);
    try {
      const saved = await exportFloorDxf({
        project,
        floorId: targetFloor.id,
        phaseView,
        units: dxfUnits,
        layers: dxfLayers,
      });
      if (saved) {
        notify(`File DXF R12 (${dxfUnits}) esportato.`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore esportazione DXF.', 'error');
    } finally {
      setExporting(false);
    }
  };

  // Schematic SVG sheet preview geometry (normalized to fit 220 x 165 viewBox)
  const svgW = 220;
  const svgH = 165;
  const sheetScale = Math.min((svgW - 20) / fit.pageW, (svgH - 20) / fit.pageH);
  const sheetDrawW = fit.pageW * sheetScale;
  const sheetDrawH = fit.pageH * sheetScale;
  const sx0 = (svgW - sheetDrawW) / 2;
  const sy0 = (svgH - sheetDrawH) / 2;
  const mPx = fit.marginMm * sheetScale;
  const footerPx = fit.footerBandH * sheetScale;
  const usableX = sx0 + mPx + 4 * sheetScale;
  const usableY = sy0 + mPx + 4 * sheetScale;
  const usableWpx = fit.usableW * sheetScale;
  const usableHpx = fit.usableH * sheetScale;
  const planWpx = fit.drawingW * sheetScale;
  const planHpx = fit.drawingH * sheetScale;
  const planX = usableX + (usableWpx - planWpx) / 2;
  const planY = usableY + (usableHpx - planHpx) / 2;
  const tbWpx =
    (paper === 'A3' ? 148 : Math.min(118, (fit.pageW - fit.marginMm * 2) * 0.62)) * sheetScale;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Esporta Tavole Ufficiali"
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-sm border border-canvas-borderStrong bg-canvas-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-4 py-2.5">
          <div className="flex items-center gap-2">
            <FileOutput className="h-4 w-4 text-ink-primary" />
            <div>
              <h2 className="text-sm font-semibold text-ink-primary">
                Esporta Tavole Ufficiali
              </h2>
              <p className="text-[11px] text-ink-secondary">
                PDF vettoriale in scala reale, Fascicolo per mestiere (5 tavole) e DXF AutoCAD R12 — 100% offline
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Chiudi modale Esporta Tavole"
            className="rounded-sm p-1 text-ink-secondary hover:bg-canvas-bg hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3 Mode Tabs */}
        <div className="flex items-center gap-1 border-b border-canvas-border bg-canvas-bg px-4 py-1.5">
          {(
            [
              { id: 'single_pdf', label: 'PDF in Scala', icon: FileOutput },
              { id: 'booklet_pdf', label: 'Fascicolo Mestieri', icon: Layers },
              { id: 'dxf', label: 'DXF (AutoCAD)', icon: FileCode2 },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-ink-primary text-white shadow-sm'
                    : 'text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-[1fr_270px]">
          {/* Left: Mode Configuration */}
          <div className="space-y-4">
            {/* TAB 1: SINGLE VECTOR PDF */}
            {tab === 'single_pdf' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-ink-secondary">Piano</span>
                    <select
                      value={floorId}
                      onChange={(e) => setFloorId(e.target.value)}
                      className="rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2 py-1.5 text-xs text-ink-primary"
                    >
                      {project.floors.map((fl) => (
                        <option key={fl.id} value={fl.id}>
                          {fl.name} (+{(fl.elevationCm / 100).toFixed(2)} m)
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-ink-secondary">Vista Fase</span>
                    <div className="grid grid-cols-3 gap-1">
                      {PHASE_VIEW_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPhaseView(opt.id)}
                          className={`rounded-sm border px-1.5 py-1.5 text-xs font-medium transition-colors ${
                            phaseView === opt.id
                              ? 'border-ink-primary bg-ink-primary text-white'
                              : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:text-ink-primary'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-ink-secondary">Scala reale</span>
                    <div className="grid grid-cols-2 gap-1">
                      {SCALE_OPTIONS.map((s) => (
                        <button
                          key={String(s.value)}
                          type="button"
                          onClick={() => setScale(s.value)}
                          className={`rounded-sm border px-1.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                            scale === s.value
                              ? 'border-ink-primary bg-ink-primary text-white'
                              : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:text-ink-primary'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-ink-secondary">Formato foglio</span>
                    <div className="grid grid-cols-2 gap-1">
                      {(['A4', 'A3'] as PdfPaperFormat[]).map((pFmt) => (
                        <button
                          key={pFmt}
                          type="button"
                          onClick={() => setPaper(pFmt)}
                          className={`rounded-sm border px-2 py-1 font-mono text-xs font-medium transition-colors ${
                            paper === pFmt
                              ? 'border-ink-primary bg-ink-primary text-white'
                              : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:text-ink-primary'
                          }`}
                        >
                          {pFmt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-ink-secondary">Orientamento</span>
                    <select
                      value={orientation}
                      onChange={(e) => setOrientation(e.target.value as PdfOrientation)}
                      className="rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2 py-1.5 text-xs text-ink-primary"
                    >
                      {ORIENTATION_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Layer checkboxes */}
                <div className="rounded-sm border border-canvas-border bg-canvas-bg p-3">
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                    Layer inclusi nella tavola
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {PLAN_LAYER_LABELS.map((item) => (
                      <label
                        key={item.key}
                        className="flex cursor-pointer items-center gap-2 text-xs text-ink-primary"
                      >
                        <input
                          type="checkbox"
                          checked={planLayers[item.key]}
                          onChange={(e) =>
                            setPlanLayers((prev) => ({
                              ...prev,
                              [item.key]: e.target.checked,
                            }))
                          }
                          className="accent-ink-primary"
                        />
                        <span>{item.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: TRADE BOOKLET (5 SHEETS + OPTIONAL COMPARATIVE) */}
            {tab === 'booklet_pdf' && (
              <>
                <div className="grid grid-cols-3 gap-3">
                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-ink-secondary">Piani</span>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => setBookletScope('active')}
                        className={`rounded-sm border px-2 py-1.5 text-xs font-medium ${
                          bookletScope === 'active'
                            ? 'border-ink-primary bg-ink-primary text-white'
                            : 'border-canvas-border bg-canvas-bg text-ink-secondary'
                        }`}
                      >
                        Attivo
                      </button>
                      <button
                        type="button"
                        onClick={() => setBookletScope('all')}
                        className={`rounded-sm border px-2 py-1.5 text-xs font-medium ${
                          bookletScope === 'all'
                            ? 'border-ink-primary bg-ink-primary text-white'
                            : 'border-canvas-border bg-canvas-bg text-ink-secondary'
                        }`}
                      >
                        Tutti ({project.floors.length})
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-ink-secondary">Formato</span>
                    <div className="grid grid-cols-2 gap-1">
                      {(['A4', 'A3'] as PdfPaperFormat[]).map((pFmt) => (
                        <button
                          key={pFmt}
                          type="button"
                          onClick={() => setPaper(pFmt)}
                          className={`rounded-sm border px-2 py-1.5 font-mono text-xs font-medium ${
                            paper === pFmt
                              ? 'border-ink-primary bg-ink-primary text-white'
                              : 'border-canvas-border bg-canvas-bg text-ink-secondary'
                          }`}
                        >
                          {pFmt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-ink-secondary">Scala</span>
                    <select
                      value={String(scale)}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setScale(raw === 'fit' ? 'fit' : (Number(raw) as 50 | 100 | 200));
                      }}
                      className="rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2 py-1.5 font-mono text-xs text-ink-primary"
                    >
                      {SCALE_OPTIONS.map((s) => (
                        <option key={String(s.value)} value={String(s.value)}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="rounded-sm border border-canvas-border bg-canvas-bg p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                      Tavole incluse nel fascicolo PDF
                    </span>
                    <span className="font-mono text-[11px] text-ink-muted">
                      {bookletSheets.length *
                        (bookletScope === 'all' ? project.floors.length : 1)}{' '}
                      pagine totali
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {BOOKLET_SHEET_DEFS.map((def) => {
                      const checked = bookletSheets.includes(def.id);
                      const isComp = def.id === 'comparative';
                      return (
                        <label
                          key={def.id}
                          className={`flex cursor-pointer items-start gap-2.5 rounded-sm border p-2 transition-colors ${
                            checked
                              ? 'border-canvas-borderStrong bg-canvas-surface'
                              : 'border-transparent hover:bg-canvas-panel/60'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleBookletSheet(def.id)}
                            className="mt-0.5 accent-ink-primary"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold text-ink-primary">
                                {def.shortTitle}
                              </span>
                              {isComp && hasRenovation && (
                                <span className="rounded-sm bg-amber-100 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-900">
                                  GIALLI/ROSSI ATTIVI
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-ink-secondary">
                              {def.description}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* TAB 3: DXF R12 (AUTOCAD) */}
            {tab === 'dxf' && (
              <>
                <div className="grid grid-cols-3 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-ink-secondary">Piano</span>
                    <select
                      value={floorId}
                      onChange={(e) => setFloorId(e.target.value)}
                      className="rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2 py-1.5 text-xs text-ink-primary"
                    >
                      {project.floors.map((fl) => (
                        <option key={fl.id} value={fl.id}>
                          {fl.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-ink-secondary">Vista Fase</span>
                    <div className="grid grid-cols-3 gap-1">
                      {PHASE_VIEW_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPhaseView(opt.id)}
                          className={`rounded-sm border px-1 py-1.5 text-[11px] font-medium ${
                            phaseView === opt.id
                              ? 'border-ink-primary bg-ink-primary text-white'
                              : 'border-canvas-border bg-canvas-bg text-ink-secondary'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-ink-secondary">Unità CAD</span>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => setDxfUnits('cm')}
                        className={`rounded-sm border px-2 py-1.5 font-mono text-xs font-medium ${
                          dxfUnits === 'cm'
                            ? 'border-ink-primary bg-ink-primary text-white'
                            : 'border-canvas-border bg-canvas-bg text-ink-secondary'
                        }`}
                      >
                        cm (1:1)
                      </button>
                      <button
                        type="button"
                        onClick={() => setDxfUnits('m')}
                        className={`rounded-sm border px-2 py-1.5 font-mono text-xs font-medium ${
                          dxfUnits === 'm'
                            ? 'border-ink-primary bg-ink-primary text-white'
                            : 'border-canvas-border bg-canvas-bg text-ink-secondary'
                        }`}
                      >
                        m (×0,01)
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rounded-sm border border-canvas-border bg-canvas-bg p-3">
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                    Layer DXF R12 (AutoCAD / LibreCAD / QCAD)
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {DXF_LAYER_LABELS.map((item) => (
                      <label
                        key={item.key}
                        className="flex cursor-pointer items-center gap-2 text-xs text-ink-primary"
                      >
                        <input
                          type="checkbox"
                          checked={dxfLayers[item.key]}
                          onChange={(e) =>
                            setDxfLayers((prev) => ({
                              ...prev,
                              [item.key]: e.target.checked,
                            }))
                          }
                          className="accent-ink-primary"
                        />
                        <span>{item.label}</span>
                      </label>
                    ))}
                  </div>
                  <p className="mt-2.5 text-[11px] text-ink-muted">
                    Formato ASCII DXF R12 con asse Y ribaltato per corretta visualizzazione in AutoCAD, colori ACI standard e testi normalizzati ASCII.
                  </p>
                </div>
              </>
            )}

            {/* Collapsible Title Block & North Section */}
            <div className="rounded-sm border border-canvas-border bg-canvas-bg">
              <button
                type="button"
                onClick={() => setTitleBlockOpen((o) => !o)}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-semibold text-ink-primary hover:bg-canvas-panel/60"
              >
                <span className="flex items-center gap-1.5">
                  {titleBlockOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  <Compass className="h-3.5 w-3.5 text-ink-secondary" />
                  <span>Dati Cartiglio &amp; Nord</span>
                </span>
                <span className="font-mono text-[10px] font-normal text-ink-muted">
                  Nord {Math.round(northAngle)}° · Rev. {titleBlock.revision || '00'}
                </span>
              </button>

              {titleBlockOpen && (
                <div className="border-t border-canvas-border p-3 space-y-2.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-ink-secondary">
                        Tecnico / Progettista
                      </span>
                      <input
                        type="text"
                        value={titleBlock.technician ?? ''}
                        placeholder="es. Geom. / Arch. / Ing."
                        onChange={(e) => updateTitleBlock({ technician: e.target.value })}
                        className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-ink-secondary">
                        Rif. Pratica (CILA / SCIA)
                      </span>
                      <input
                        type="text"
                        value={titleBlock.practiceRef ?? ''}
                        placeholder="es. CILA 2026/014"
                        onChange={(e) => updateTitleBlock({ practiceRef: e.target.value })}
                        className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-ink-secondary">Revisione</span>
                      <input
                        type="text"
                        value={titleBlock.revision ?? ''}
                        placeholder="00"
                        onChange={(e) => updateTitleBlock({ revision: e.target.value })}
                        className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 font-mono text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-ink-secondary">
                        Angolo Nord (° orario)
                      </span>
                      <NumericInput
                        value={northAngle}
                        min={0}
                        max={359}
                        step={5}
                        aria-label="Angolo Nord in gradi"
                        onChange={(val) => setNorthAngle(val)}
                      />
                    </label>
                  </div>

                  <div className="flex items-center justify-between rounded-sm border border-canvas-border bg-canvas-surface px-2.5 py-1.5 text-[11px] text-ink-secondary">
                    <span>
                      Logo, impresa, committente e indirizzo cantiere vengono ripresi automaticamente da{' '}
                      <strong className="text-ink-primary">Dati azienda</strong> (Computo).
                    </span>
                    <button
                      type="button"
                      onClick={() => setCompanyProfileModalOpen(true)}
                      className="ml-2 flex shrink-0 items-center gap-1 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2 py-1 text-[11px] font-medium text-ink-primary hover:bg-canvas-panel"
                    >
                      <Building2 className="h-3 w-3" />
                      <span>Modifica</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Schematic Sheet Preview + Scale Fit Status */}
          <div className="flex flex-col justify-between rounded-sm border border-canvas-border bg-canvas-bg p-3">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-secondary">
                  Anteprima foglio {tab === 'dxf' ? 'CAD' : paper}
                </span>
                <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                  {Math.round(boundsCm.width)} × {Math.round(boundsCm.height)} cm
                </span>
              </div>

              {/* Schematic SVG Preview */}
              <div className="flex items-center justify-center rounded-sm border border-canvas-border bg-[#EFECE4] p-2">
                <svg
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  className="h-44 w-full"
                  role="img"
                  aria-label="Anteprima schematica impaginazione foglio e cartiglio"
                >
                  {/* Paper sheet */}
                  <rect
                    x={sx0}
                    y={sy0}
                    width={sheetDrawW}
                    height={sheetDrawH}
                    fill="#FFFFFF"
                    stroke="#64748B"
                    strokeWidth="1"
                  />
                  {/* Technical border */}
                  <rect
                    x={sx0 + mPx}
                    y={sy0 + mPx}
                    width={sheetDrawW - mPx * 2}
                    height={sheetDrawH - mPx * 2}
                    fill="none"
                    stroke="#1E1F1D"
                    strokeWidth="0.8"
                  />
                  {/* Footer band & Title Block */}
                  <line
                    x1={sx0 + mPx}
                    y1={sy0 + sheetDrawH - mPx - footerPx}
                    x2={sx0 + sheetDrawW - mPx}
                    y2={sy0 + sheetDrawH - mPx - footerPx}
                    stroke="#1E1F1D"
                    strokeWidth="0.6"
                  />
                  <rect
                    x={sx0 + sheetDrawW - mPx - tbWpx}
                    y={sy0 + sheetDrawH - mPx - footerPx}
                    width={tbWpx}
                    height={footerPx}
                    fill="#F4F3EF"
                    stroke="#1E1F1D"
                    strokeWidth="0.6"
                  />
                  {/* North indicator dot */}
                  <g
                    transform={`translate(${sx0 + mPx + 10}, ${sy0 + sheetDrawH - mPx - footerPx / 2}) rotate(${northAngle})`}
                  >
                    <circle r="4.5" fill="none" stroke="#1E1F1D" strokeWidth="0.6" />
                    <polygon points="0,-4 2.2,2.5 0,1 -2.2,2.5" fill="#1E1F1D" />
                  </g>
                  {/* Scaled drawing bounding box */}
                  <rect
                    x={planX}
                    y={planY}
                    width={Math.max(4, planWpx)}
                    height={Math.max(4, planHpx)}
                    fill={fit.fits ? 'rgba(234, 88, 12, 0.14)' : 'rgba(220, 38, 38, 0.16)'}
                    stroke={fit.fits ? '#EA580C' : '#DC2626'}
                    strokeWidth="1.2"
                    strokeDasharray={fit.fits ? undefined : '3 2'}
                  />
                  <text
                    x={sx0 + sheetDrawW / 2}
                    y={usableY + usableHpx / 2 + 2}
                    textAnchor="middle"
                    fontSize="7.5"
                    fontFamily="JetBrains Mono, monospace"
                    fill={fit.fits ? '#9A3412' : '#991B1B'}
                  >
                    {tab === 'dxf' ? `DXF (${dxfUnits})` : fit.scaleLabel}
                  </text>
                </svg>
              </div>

              {/* Fit / Overflow Status Badge */}
              {tab !== 'dxf' && (
                fit.fits ? (
                  <div className="flex items-start gap-2 rounded-sm border border-emerald-300 bg-emerald-50 p-2 text-[11px] text-emerald-900">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    <div>
                      <div className="font-semibold">
                        Entra nel foglio {paper} ({fit.resolvedOrientation === 'landscape' ? 'Orizz.' : 'Vert.'})
                      </div>
                      <div className="font-mono text-[10px] text-emerald-800">
                        Disegno {Math.round(fit.drawingW)}×{Math.round(fit.drawingH)} mm / area utile{' '}
                        {Math.round(fit.usableW)}×{Math.round(fit.usableH)} mm
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5 rounded-sm border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-950">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                      <div>
                        <div className="font-semibold">
                          Fuori scala su {paper} ({fit.scaleLabel})
                        </div>
                        <div className="font-mono text-[10px] text-amber-900">
                          Ingombro {Math.round(fit.drawingW)}×{Math.round(fit.drawingH)} mm supera{' '}
                          {Math.round(fit.usableW)}×{Math.round(fit.usableH)} mm.
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {fit.recommendedPaper !== paper && (
                        <button
                          type="button"
                          onClick={() => setPaper(fit.recommendedPaper)}
                          className="rounded-sm border border-amber-400 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-900 hover:bg-amber-100"
                        >
                          Passa ad {fit.recommendedPaper}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setScale(fit.recommendedScale)}
                        className="rounded-sm border border-amber-400 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        Usa {fit.recommendedScale === 'fit' ? 'Adatta' : `1:${fit.recommendedScale}`}
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>

            {/* Primary Export Action */}
            <div className="mt-4 border-t border-canvas-border pt-3">
              {tab === 'single_pdf' && (
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExportSinglePdf()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-sm bg-ink-primary px-3 py-2 text-xs font-semibold text-white hover:bg-layer-structure disabled:opacity-50 transition-colors"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{exporting ? 'Generazione PDF…' : 'Esporta PDF'}</span>
                </button>
              )}
              {tab === 'booklet_pdf' && (
                <button
                  type="button"
                  disabled={exporting || bookletSheets.length === 0}
                  onClick={() => void handleExportBooklet()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-sm bg-ink-primary px-3 py-2 text-xs font-semibold text-white hover:bg-layer-structure disabled:opacity-50 transition-colors"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{exporting ? 'Generazione Fascicolo…' : 'Esporta Fascicolo PDF'}</span>
                </button>
              )}
              {tab === 'dxf' && (
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExportDxf()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-sm bg-ink-primary px-3 py-2 text-xs font-semibold text-white hover:bg-layer-structure disabled:opacity-50 transition-colors"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{exporting ? 'Generazione DXF…' : 'Esporta DXF'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
