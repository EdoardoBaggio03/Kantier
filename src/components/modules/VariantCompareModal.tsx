import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  CopyPlus,
  FolderOpen,
  GitCompareArrows,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import {
  getConfigurationById,
  listConfigurations,
  saveNewConfiguration,
} from '@/services/configStore';
import { migrateProject, LAYER_META } from '@/data/defaults';
import { BOM_CATEGORY_LABELS } from '@/engine/bom';
import { getWallPolygon, wallAngleRad } from '@/engine/geometry';
import { getFurnitureCorners2D } from '@/engine/ergonomics';
import {
  compareVariants,
  computeSharedBounds,
  type SharedBounds2D,
} from '@/engine/variantCompare';
import type { FloorLevel, KantierProject } from '@/types/project';

const ROOM_FILL: Record<string, string> = {
  living: '#F2EFE6',
  kitchen: '#F4ECDC',
  bedroom: '#ECEAE3',
  bathroom: '#E5EFF6',
  hallway: '#EDECE7',
  utility: '#E7E9EB',
};

function formatEur(val: number): string {
  return val.toLocaleString('it-IT', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

function formatSigned(val: number, suffix: string, decimals = 1): string {
  if (Math.abs(val) < 1e-4) return `0${suffix}`;
  const sign = val > 0 ? '+' : '−';
  const abs = Math.abs(val).toLocaleString('it-IT', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${sign}${abs}${suffix}`;
}

function formatSignedEur(val: number): string {
  if (Math.abs(val) < 0.5) return '0 €';
  const sign = val > 0 ? '+' : '−';
  return `${sign}${Math.round(Math.abs(val)).toLocaleString('it-IT')} €`;
}

/** Lightweight shared 2D vector floor renderer (zero duplicate WebGL context). */
function FloorPlanSvg2D({
  floor,
  bounds,
  showMep,
  accentColor,
}: {
  floor: FloorLevel | undefined;
  bounds: SharedBounds2D;
  showMep: boolean;
  accentColor: string;
}) {
  if (!floor) {
    return (
      <svg viewBox="0 0 400 300" className="h-full w-full bg-[#FAF9F5]">
        <text
          x={200}
          y={150}
          textAnchor="middle"
          fontSize={13}
          fill="#78716C"
          fontFamily="Inter, Segoe UI, sans-serif"
        >
          Piano non presente in questa variante
        </text>
      </svg>
    );
  }

  const wallById = new Map(floor.walls.map((w) => [w.id, w]));
  const vb = `${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`;

  return (
    <svg
      viewBox={vb}
      preserveAspectRatio="xMidYMid meet"
      className="block h-full w-full bg-[#FAF9F5] select-none"
    >
      {/* Rooms */}
      {floor.rooms.map((room) => {
        const pts = room.points.map((p) => `${p.x},${p.y}`).join(' ');
        const cx = room.points.reduce((s, p) => s + p.x, 0) / Math.max(1, room.points.length);
        const cy = room.points.reduce((s, p) => s + p.y, 0) / Math.max(1, room.points.length);
        return (
          <g key={room.id}>
            <polygon
              points={pts}
              fill={ROOM_FILL[room.type] ?? '#EFEDE7'}
              stroke="#C9C5B8"
              strokeWidth={1.6}
            />
            <text
              x={cx}
              y={cy}
              textAnchor="middle"
              fontSize={Math.max(11, bounds.width * 0.015)}
              fontFamily="Inter, Segoe UI, sans-serif"
              fontWeight={600}
              fill="#64655F"
            >
              {room.name}
            </text>
          </g>
        );
      })}

      {/* Furniture footprints */}
      {floor.furniture.map((item) => {
        const corners = getFurnitureCorners2D(item);
        const pts = corners.map((p) => `${p.x},${p.y}`).join(' ');
        return (
          <polygon
            key={item.id}
            points={pts}
            fill={accentColor}
            fillOpacity={item.presetKey === 'rug' ? 0.08 : 0.22}
            stroke={accentColor}
            strokeWidth={1.6}
          />
        );
      })}

      {/* Walls */}
      {floor.walls.map((wall) => {
        const pts = getWallPolygon(wall)
          .map((p) => `${p.x},${p.y}`)
          .join(' ');
        return (
          <polygon
            key={wall.id}
            points={pts}
            fill={wall.type === 'load_bearing' ? '#2D2E2B' : '#575853'}
            stroke="#1E1F1D"
            strokeWidth={1}
          />
        );
      })}

      {/* Openings cut cleanly across walls */}
      {floor.openings.map((op) => {
        const wall = wallById.get(op.wallId);
        if (!wall) return null;
        const rad = wallAngleRad(wall);
        const deg = (rad * 180) / Math.PI;
        const cx = wall.start.x + Math.cos(rad) * op.offsetFromStart;
        const cy = wall.start.y + Math.sin(rad) * op.offsetFromStart;
        return (
          <g key={op.id} transform={`translate(${cx} ${cy}) rotate(${deg})`}>
            <rect
              x={-op.width / 2}
              y={-wall.thickness / 2 - 1}
              width={op.width}
              height={wall.thickness + 2}
              fill={op.type === 'window' || op.type === 'french_door' ? '#BAE6FD' : '#FAF9F5'}
              stroke="#0284C7"
              strokeWidth={1.4}
            />
          </g>
        );
      })}

      {/* Optional MEP nodes */}
      {showMep &&
        floor.mepNodes.map((node) => (
          <circle
            key={node.id}
            cx={node.position.x}
            cy={node.position.y}
            r={6}
            fill={LAYER_META[node.layer].color}
            stroke="#FFFFFF"
            strokeWidth={1.5}
          />
        ))}
    </svg>
  );
}

export function VariantCompareModal() {
  const open = useUiStore((s) => s.variantCompareOpen);
  const setOpen = useUiStore((s) => s.setVariantCompareOpen);
  const configurations = useUiStore((s) => s.configurations);
  const setConfigurations = useUiStore((s) => s.setConfigurations);
  const activeConfigId = useUiStore((s) => s.activeConfigId);
  const notify = useUiStore((s) => s.notify);

  const projectA = useProjectStore((s) => s.project);

  const [selectedConfigIdB, setSelectedConfigIdB] = useState<string>('');
  const [projectB, setProjectB] = useState<KantierProject | null>(null);
  const [labelB, setLabelB] = useState<string>('');
  const [viewMode, setViewMode] = useState<'side_by_side' | 'curtain'>('side_by_side');
  const [curtainPct, setCurtainPct] = useState<number>(50);
  const [showMep, setShowMep] = useState<boolean>(false);
  const [floorIndex, setFloorIndex] = useState<number>(0);
  const [zoom, setZoom] = useState<number>(1);
  const [detailsOpen, setDetailsOpen] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const curtainContainerRef = useRef<HTMLDivElement | null>(null);
  const draggingCurtainRef = useRef(false);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, setOpen]);

  // Auto-select a default Variant B when opening modal
  useEffect(() => {
    if (!open) return;
    setFloorIndex(0);
    setZoom(1);
    const otherConfig =
      configurations.find((c) => c.id !== activeConfigId) ?? configurations[0];
    if (otherConfig && !selectedConfigIdB) {
      setSelectedConfigIdB(otherConfig.id);
      void getConfigurationById(otherConfig.id).then((rec) => {
        if (rec) {
          setProjectB(migrateProject(rec.projectData));
          setLabelB(rec.name);
        }
      });
    } else if (!projectB) {
      setProjectB(structuredClone(projectA));
      setLabelB(`${projectA.meta.name} (Copia)`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Curtain drag pointer handlers (mouse + touch)
  useEffect(() => {
    if (!open) return;
    const updateFromClientX = (clientX: number) => {
      const el = curtainContainerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      setCurtainPct(Math.max(0, Math.min(100, Math.round(pct * 10) / 10)));
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!draggingCurtainRef.current) return;
      updateFromClientX(e.clientX);
    };
    const onPointerUp = () => {
      draggingCurtainRef.current = false;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [open]);

  const resolvedB = projectB ?? projectA;
  const comparison = useMemo(
    () => (open ? compareVariants(projectA, resolvedB) : null),
    [open, projectA, resolvedB],
  );

  const maxFloors = Math.max(projectA.floors.length, resolvedB.floors.length);
  const floorA = projectA.floors[floorIndex];
  const floorB = resolvedB.floors[floorIndex];

  const sharedBounds = useMemo(
    () => computeSharedBounds(floorA, floorB, 55),
    [floorA, floorB],
  );

  if (!open || !comparison) return null;

  const handleSelectConfigB = async (cfgId: string) => {
    setSelectedConfigIdB(cfgId);
    const rec = await getConfigurationById(cfgId);
    if (rec) {
      setProjectB(migrateProject(rec.projectData));
      setLabelB(rec.name);
    }
  };

  const handleLoadJsonFileB = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = migrateProject(JSON.parse(text));
      setSelectedConfigIdB('__file__');
      setProjectB(parsed);
      setLabelB(parsed.meta.name || file.name);
      notify(`Variante B "${parsed.meta.name}" caricata in memoria per il confronto.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'File .kantier.json non valido.', 'error');
    }
  };

  const handleDuplicateCurrentCopy = async () => {
    try {
      const copyName = `${projectA.meta.name} (Variante B)`;
      const created = await saveNewConfiguration(copyName, projectA);
      setConfigurations(await listConfigurations());
      setSelectedConfigIdB(created.id);
      setProjectB(migrateProject(created.projectData));
      setLabelB(created.name);
      notify(`Copia "${created.name}" salvata nelle configurazioni e impostata come Variante B.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore creazione copia.', 'error');
    }
  };

  const labelA = `${projectA.meta.name} (Corrente)`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/45 p-3 backdrop-blur-[1px]"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Confronto Varianti A/B"
        className="flex h-[92vh] w-[96vw] max-w-[1380px] flex-col overflow-hidden rounded-sm border border-canvas-borderStrong bg-canvas-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-canvas-panel px-4 py-2.5">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-ink-primary" />
            <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-ink-primary">
              Confronto Varianti A / B · Delta Superfici & Budget
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Chiudi confronto A/B"
            title="Chiudi (Esc)"
            className="rounded-sm p-1 text-ink-secondary hover:bg-canvas-bg hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Variant Selectors & View Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-canvas-bg px-4 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-sm border border-sky-300 bg-sky-50 px-2 py-1 text-xs font-semibold text-sky-900">
              <span className="h-2 w-2 rounded-full bg-sky-600" />
              A: {labelA}
            </span>

            <span className="font-mono text-xs text-ink-muted">vs</span>

            <div className="flex items-center gap-1.5">
              <span className="inline-flex h-2 w-2 rounded-full bg-orange-600" />
              <select
                value={selectedConfigIdB}
                onChange={(e) => {
                  if (e.target.value !== '__file__') {
                    void handleSelectConfigB(e.target.value);
                  }
                }}
                aria-label="Seleziona Variante B"
                className="max-w-[210px] rounded-sm border border-orange-300 bg-canvas-surface px-2 py-1 text-xs font-medium text-ink-primary focus:border-ink-primary focus:outline-none"
              >
                {selectedConfigIdB === '__file__' && (
                  <option value="__file__">File: {labelB}</option>
                )}
                {configurations.map((cfg) => (
                  <option key={cfg.id} value={cfg.id}>
                    B: {cfg.name}
                  </option>
                ))}
              </select>

              <input
                ref={fileInputRef}
                type="file"
                accept=".kantier.json,.json,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleLoadJsonFileB(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1 rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2 py-1 text-[11px] font-medium text-ink-primary hover:bg-canvas-panel"
              >
                <FolderOpen className="h-3 w-3" />
                <span>Carica .kantier.json…</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDuplicateCurrentCopy()}
                title="Salva una copia del progetto corrente in IndexedDB come Variante B"
                className="flex items-center gap-1 rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-[11px] text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary"
              >
                <CopyPlus className="h-3 w-3" />
                <span className="hidden lg:inline">Duplica corrente come copia</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Side-by-side vs Curtain slider */}
            <div className="flex items-center rounded-sm border border-canvas-borderStrong bg-canvas-panel p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('side_by_side')}
                className={`flex items-center gap-1 rounded-sm px-2 py-1 text-[11px] font-medium transition-colors ${
                  viewMode === 'side_by_side'
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <Columns2 className="h-3 w-3" />
                <span>Affiancate</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('curtain')}
                className={`flex items-center gap-1 rounded-sm px-2 py-1 text-[11px] font-medium transition-colors ${
                  viewMode === 'curtain'
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>Slider a tendina</span>
              </button>
            </div>

            {maxFloors > 1 && (
              <select
                value={floorIndex}
                onChange={(e) => setFloorIndex(Number(e.target.value))}
                aria-label="Seleziona piano confronto"
                className="rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2 py-1 text-[11px] font-medium text-ink-primary"
              >
                {Array.from({ length: maxFloors }).map((_, i) => (
                  <option key={i} value={i}>
                    {projectA.floors[i]?.name ?? resolvedB.floors[i]?.name ?? `Piano ${i}`}
                  </option>
                ))}
              </select>
            )}

            <label className="flex items-center gap-1 text-[11px] text-ink-secondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showMep}
                onChange={(e) => setShowMep(e.target.checked)}
                className="accent-ink-primary"
              />
              <span>Impianti</span>
            </label>

            <div className="flex items-center gap-0.5 rounded-sm border border-canvas-border bg-canvas-surface p-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.7, Math.round((z - 0.15) * 100) / 100))}
                className="rounded-sm p-1 text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary"
                aria-label="Zoom out"
              >
                <ZoomOut className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="px-1.5 font-mono text-[10px] text-ink-primary tabular-nums"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.15) * 100) / 100))}
                className="rounded-sm p-1 text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary"
                aria-label="Zoom in"
              >
                <ZoomIn className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Delta KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 border-b border-canvas-border bg-canvas-surface px-4 py-2.5">
          <div className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5">
            <div className="font-mono text-[9px] uppercase text-ink-muted">Mq liberi</div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-ink-primary tabular-nums">
                {comparison.freeAreaMq.a} → {comparison.freeAreaMq.b} mq
              </span>
              <span
                className={`font-mono text-[11px] font-bold tabular-nums ${
                  comparison.freeAreaMq.delta > 0
                    ? 'text-emerald-700'
                    : comparison.freeAreaMq.delta < 0
                      ? 'text-amber-700'
                      : 'text-ink-muted'
                }`}
              >
                {formatSigned(comparison.freeAreaMq.delta, ' mq', 2)}
              </span>
            </div>
          </div>

          <div className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5">
            <div className="font-mono text-[9px] uppercase text-ink-muted">
              Superficie calpestabile
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-ink-primary tabular-nums">
                {comparison.floorAreaMq.a} → {comparison.floorAreaMq.b} mq
              </span>
              <span className="font-mono text-[11px] font-bold text-ink-primary tabular-nums">
                {formatSigned(comparison.floorAreaMq.delta, ' mq', 2)}
              </span>
            </div>
          </div>

          <div className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5">
            <div className="font-mono text-[9px] uppercase text-ink-muted">
              Computo lavori (IVA 10%)
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-ink-primary tabular-nums">
                {formatEur(comparison.bomGrossTotal.b)}
              </span>
              <span
                className={`font-mono text-[11px] font-bold tabular-nums ${
                  comparison.bomGrossTotal.delta < 0
                    ? 'text-emerald-700'
                    : comparison.bomGrossTotal.delta > 0
                      ? 'text-status-error'
                      : 'text-ink-muted'
                }`}
              >
                {formatSignedEur(comparison.bomGrossTotal.delta)}
              </span>
            </div>
          </div>

          <div className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5">
            <div className="font-mono text-[9px] uppercase text-ink-muted">
              Lista acquisti arredi
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-ink-primary tabular-nums">
                {formatEur(comparison.shoppingTotal.b)}
              </span>
              <span
                className={`font-mono text-[11px] font-bold tabular-nums ${
                  comparison.shoppingTotal.delta < 0
                    ? 'text-emerald-700'
                    : comparison.shoppingTotal.delta > 0
                      ? 'text-status-warn'
                      : 'text-ink-muted'
                }`}
              >
                {formatSignedEur(comparison.shoppingTotal.delta)}
              </span>
            </div>
          </div>

          <div className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5">
            <div className="font-mono text-[9px] uppercase text-ink-muted">
              Arredi / MEP / Avvisi
            </div>
            <div className="font-mono text-[11px] text-ink-primary tabular-nums">
              Arr {formatSigned(comparison.furniture.delta, '', 0)} · MEP{' '}
              {formatSigned(comparison.mepNodes.delta, '', 0)} · Avv{' '}
              {formatSigned(comparison.complianceWarnings.delta, '', 0)}
            </div>
          </div>
        </div>

        {/* Main 2D SVG Comparison Viewport */}
        <div className="flex-1 min-h-0 overflow-auto bg-[#EFECE4] p-3">
          {viewMode === 'side_by_side' ? (
            <div className="grid h-full min-h-[340px] grid-cols-1 md:grid-cols-2 gap-3">
              <div className="relative flex flex-col overflow-hidden rounded-sm border border-sky-300 bg-[#FAF9F5]">
                <div className="flex items-center justify-between border-b border-sky-200 bg-sky-50/80 px-3 py-1 font-mono text-[10px] font-bold text-sky-900">
                  <span>VARIANTE A · {labelA}</span>
                  <span>{comparison.freeAreaMq.a} mq liberi</span>
                </div>
                <div className="flex-1 overflow-auto p-2 flex items-center justify-center">
                  <div style={{ width: `${Math.round(100 * zoom)}%`, height: `${Math.round(100 * zoom)}%` }}>
                    <FloorPlanSvg2D
                      floor={floorA}
                      bounds={sharedBounds}
                      showMep={showMep}
                      accentColor="#0284C7"
                    />
                  </div>
                </div>
              </div>

              <div className="relative flex flex-col overflow-hidden rounded-sm border border-orange-300 bg-[#FAF9F5]">
                <div className="flex items-center justify-between border-b border-orange-200 bg-orange-50/80 px-3 py-1 font-mono text-[10px] font-bold text-orange-900">
                  <span>VARIANTE B · {labelB}</span>
                  <span>{comparison.freeAreaMq.b} mq liberi</span>
                </div>
                <div className="flex-1 overflow-auto p-2 flex items-center justify-center">
                  <div style={{ width: `${Math.round(100 * zoom)}%`, height: `${Math.round(100 * zoom)}%` }}>
                    <FloorPlanSvg2D
                      floor={floorB}
                      bounds={sharedBounds}
                      showMep={showMep}
                      accentColor="#EA580C"
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Curtain Overlay Slider Mode */
            <div className="flex h-full min-h-[360px] flex-col overflow-hidden rounded-sm border border-canvas-borderStrong bg-[#FAF9F5]">
              <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-3 py-1 font-mono text-[10px]">
                <span className="font-bold text-sky-900">◄ A: {labelA}</span>
                <span className="text-ink-muted">Trascina il cursore centrale ({Math.round(curtainPct)}%)</span>
                <span className="font-bold text-orange-900">B: {labelB} ►</span>
              </div>

              <div
                ref={curtainContainerRef}
                className="relative flex-1 overflow-hidden select-none touch-none"
                onPointerDown={(e) => {
                  draggingCurtainRef.current = true;
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width > 0) {
                    setCurtainPct(
                      Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)),
                    );
                  }
                }}
              >
                {/* Bottom layer: Variant B (right side) */}
                <div className="absolute inset-0 flex items-center justify-center p-2">
                  <div style={{ width: `${Math.round(100 * zoom)}%`, height: `${Math.round(100 * zoom)}%` }}>
                    <FloorPlanSvg2D
                      floor={floorB}
                      bounds={sharedBounds}
                      showMep={showMep}
                      accentColor="#EA580C"
                    />
                  </div>
                </div>

                {/* Top clipped layer: Variant A (left side up to curtainPct%) */}
                <div
                  className="absolute inset-0 flex items-center justify-center p-2"
                  style={{ clipPath: `inset(0 ${100 - curtainPct}% 0 0)` }}
                >
                  <div style={{ width: `${Math.round(100 * zoom)}%`, height: `${Math.round(100 * zoom)}%` }}>
                    <FloorPlanSvg2D
                      floor={floorA}
                      bounds={sharedBounds}
                      showMep={showMep}
                      accentColor="#0284C7"
                    />
                  </div>
                </div>

                {/* Vertical draggable curtain handle */}
                <div
                  style={{ left: `${curtainPct}%` }}
                  className="pointer-events-none absolute top-0 bottom-0 z-20 -ml-0.5 w-1 bg-ink-primary shadow-md"
                >
                  <div className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-ink-primary text-white shadow-lg font-mono text-[10px] font-bold">
                    ◄►
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Collapsible Room & BOM Detail Tables */}
        <div className="shrink-0 border-t border-canvas-border bg-canvas-surface">
          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-2 text-left text-xs font-semibold text-ink-primary hover:bg-canvas-bg"
          >
            <span className="flex items-center gap-1.5">
              {detailsOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>
                Dettaglio per stanza ({comparison.roomRows.length}) e categoria computo ({comparison.bomRows.length})
              </span>
            </span>
            <span className="font-mono text-[10px] text-ink-muted">
              {detailsOpen ? 'Nascondi' : 'Espandi'}
            </span>
          </button>

          {detailsOpen && (
            <div className="grid max-h-56 grid-cols-1 md:grid-cols-2 gap-4 overflow-y-auto border-t border-canvas-border bg-canvas-bg px-4 py-3 text-xs">
              {/* Per-room table */}
              <div>
                <h3 className="mb-1.5 font-mono text-[10px] font-bold uppercase text-ink-secondary">
                  Dettaglio per stanza
                </h3>
                <table className="w-full border-collapse border border-canvas-border bg-canvas-surface text-[11px]">
                  <thead>
                    <tr className="border-b border-canvas-border bg-canvas-panel font-mono text-[9px] uppercase text-ink-muted">
                      <th className="px-2 py-1 text-left">Locale</th>
                      <th className="px-2 py-1 text-right">A (mq)</th>
                      <th className="px-2 py-1 text-right">B (mq)</th>
                      <th className="px-2 py-1 text-right">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-canvas-border">
                    {comparison.roomRows.map((row) => (
                      <tr key={row.key}>
                        <td className="px-2 py-1 font-medium text-ink-primary">
                          {row.roomName}
                          {row.status === 'onlyA' && (
                            <span className="ml-1 text-[9px] text-sky-700">(solo A)</span>
                          )}
                          {row.status === 'onlyB' && (
                            <span className="ml-1 text-[9px] text-orange-700">(solo B)</span>
                          )}
                        </td>
                        <td className="px-2 py-1 text-right font-mono tabular-nums">
                          {row.areaA !== null ? row.areaA.toFixed(2) : '—'}
                        </td>
                        <td className="px-2 py-1 text-right font-mono tabular-nums">
                          {row.areaB !== null ? row.areaB.toFixed(2) : '—'}
                        </td>
                        <td className="px-2 py-1 text-right font-mono font-semibold tabular-nums">
                          {formatSigned(row.deltaArea, '', 2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Per-BOM category table */}
              <div>
                <h3 className="mb-1.5 font-mono text-[10px] font-bold uppercase text-ink-secondary">
                  Dettaglio per categoria computo (netto)
                </h3>
                <table className="w-full border-collapse border border-canvas-border bg-canvas-surface text-[11px]">
                  <thead>
                    <tr className="border-b border-canvas-border bg-canvas-panel font-mono text-[9px] uppercase text-ink-muted">
                      <th className="px-2 py-1 text-left">Categoria</th>
                      <th className="px-2 py-1 text-right">A (€)</th>
                      <th className="px-2 py-1 text-right">B (€)</th>
                      <th className="px-2 py-1 text-right">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-canvas-border">
                    {comparison.bomRows.map((row) => (
                      <tr key={row.category}>
                        <td className="px-2 py-1 font-medium text-ink-primary">
                          {BOM_CATEGORY_LABELS[row.category]}
                        </td>
                        <td className="px-2 py-1 text-right font-mono tabular-nums">
                          {formatEur(row.totalA)}
                        </td>
                        <td className="px-2 py-1 text-right font-mono tabular-nums">
                          {formatEur(row.totalB)}
                        </td>
                        <td className="px-2 py-1 text-right font-mono font-semibold tabular-nums">
                          {formatSignedEur(row.delta)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
