import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileCode2,
  FlipHorizontal2,
  PanelTop,
  Printer,
  X,
  ZoomIn,
  ZoomOut,
  Maximize2,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import {
  buildWallElevation,
  type WallElevationFilter,
  type WallElevationMepNode,
  type WallElevationSide,
} from '@/engine/wallElevation';
import {
  sanitizeFileName,
  savePngDataUrl,
  saveTextFile,
} from '@/services/fileIO';

const FILTER_OPTIONS: { id: WallElevationFilter; label: string }[] = [
  { id: 'all', label: 'Tutti' },
  { id: 'electrical', label: 'Elettrico' },
  { id: 'plumbing', label: 'Idrico / Termo' },
  { id: 'tv_data', label: 'TV / Dati' },
];

function renderMepSymbolSvg(
  node: WallElevationMepNode,
  cx: number,
  cy: number,
  dashed: boolean,
  selected: boolean,
) {
  const stroke = dashed ? '#94A3B8' : node.color;
  const fill = dashed ? '#F8FAFC' : '#FFFFFF';
  const dashAttr = dashed ? '3 2.5' : undefined;
  const sw = selected ? 2.4 : 1.7;

  return (
    <g key={node.id}>
      {selected && (
        <circle
          cx={cx}
          cy={cy}
          r={15}
          fill="rgba(2, 132, 199, 0.14)"
          stroke="#0284C7"
          strokeWidth={1.6}
        />
      )}
      {node.subtype === 'panel' || node.subtype === 'floor_manifold' || node.subtype === 'manifold' ? (
        <g>
          <rect
            x={cx - 11}
            y={cy - 14}
            width={22}
            height={28}
            rx={2}
            fill={fill}
            stroke={stroke}
            strokeWidth={sw}
            strokeDasharray={dashAttr}
          />
          <line x1={cx - 11} y1={cy - 14} x2={cx + 11} y2={cy + 14} stroke={stroke} strokeWidth={1.1} strokeDasharray={dashAttr} />
        </g>
      ) : node.subtype === 'junction_box' ? (
        <g>
          <rect
            x={cx - 8}
            y={cy - 8}
            width={16}
            height={16}
            fill={fill}
            stroke={stroke}
            strokeWidth={sw}
            strokeDasharray={dashAttr}
          />
          <line x1={cx - 8} y1={cy - 8} x2={cx + 8} y2={cy + 8} stroke={stroke} strokeWidth={1} strokeDasharray={dashAttr} />
          <line x1={cx - 8} y1={cy + 8} x2={cx + 8} y2={cy - 8} stroke={stroke} strokeWidth={1} strokeDasharray={dashAttr} />
        </g>
      ) : node.subtype === 'light_point' ? (
        <g>
          <circle cx={cx} cy={cy} r={8.5} fill={fill} stroke={stroke} strokeWidth={sw} strokeDasharray={dashAttr} />
          <line x1={cx - 5.5} y1={cy - 5.5} x2={cx + 5.5} y2={cy + 5.5} stroke={stroke} strokeWidth={1.3} strokeDasharray={dashAttr} />
          <line x1={cx - 5.5} y1={cy + 5.5} x2={cx + 5.5} y2={cy - 5.5} stroke={stroke} strokeWidth={1.3} strokeDasharray={dashAttr} />
        </g>
      ) : node.subtype === 'socket_503' || node.subtype === 'appliance_point' || node.subtype === 'induction_hob' ? (
        <g>
          <rect
            x={cx - 9}
            y={cy - 6}
            width={18}
            height={12}
            rx={2}
            fill={fill}
            stroke={stroke}
            strokeWidth={sw}
            strokeDasharray={dashAttr}
          />
          <circle cx={cx - 3.5} cy={cy} r={1.4} fill={stroke} />
          <circle cx={cx + 3.5} cy={cy} r={1.4} fill={stroke} />
        </g>
      ) : (
        <g>
          <circle
            cx={cx}
            cy={cy}
            r={8}
            fill={fill}
            stroke={stroke}
            strokeWidth={sw}
            strokeDasharray={dashAttr}
          />
          <circle cx={cx} cy={cy} r={2.5} fill={stroke} />
        </g>
      )}
    </g>
  );
}

export function WallElevationModal() {
  const target = useUiStore((s) => s.wallElevationTarget);
  const closeWallElevation = useUiStore((s) => s.closeWallElevation);
  const notify = useUiStore((s) => s.notify);
  const project = useProjectStore((s) => s.project);

  const [side, setSide] = useState<WallElevationSide>('A');
  const [filter, setFilter] = useState<WallElevationFilter>('all');
  const [showFurniture, setShowFurniture] = useState(true);
  const [showOppositeFace, setShowOppositeFace] = useState(false);
  const [showDimensions, setShowDimensions] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!target) return;
    setSide(target.side ?? 'A');
    setSelectedNodeId(null);
    setZoom(1);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeWallElevation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [target, closeWallElevation]);

  const floor = target
    ? project.floors.find((f) => f.id === target.floorId) ?? project.floors[0]
    : null;
  const wall = floor && target ? floor.walls.find((w) => w.id === target.wallId) ?? null : null;

  const data = useMemo(() => {
    if (!floor || !wall) return null;
    return buildWallElevation(project, floor, wall, { side, filter });
  }, [project, floor, wall, side, filter]);

  if (!target || !floor || !wall || !data) return null;

  const selectedNode =
    data.mepNodes.find((n) => n.id === selectedNodeId) ?? null;

  // Responsive architectural SVG coordinate space (fixed crisp px/cm ratio capped cleanly)
  const scale = Math.max(1.25, Math.min(2.6, 860 / Math.max(220, data.lengthCm)));
  const wallW = data.lengthCm * scale;
  const wallH = data.heightCm * scale;

  const padLeft = 105;
  const padRight = 95;
  const padTop = 96;
  const laneCount = showDimensions ? Math.max(1, data.maxXLane + 1) : 0;
  const padBottom = showDimensions ? 66 + laneCount * 26 : 56;
  const titleBlockH = 54;

  const svgW = Math.max(760, Math.round(padLeft + wallW + padRight));
  const svgH = Math.round(padTop + wallH + padBottom + titleBlockH);
  const originX = Math.round((svgW - wallW) / 2);
  const floorY = padTop + wallH;
  const topY = padTop;

  const xPx = (cm: number) => originX + cm * scale;
  const yPx = (zCm: number) => floorY - zCm * scale;

  const todayStr = new Date().toLocaleDateString('it-IT');
  const sheetSubtitle = `${project.meta.name} · ${data.floorName} · Lato ${data.side} (${data.activeSideName}) · L ${Math.round(data.lengthCm)} × H ${Math.round(data.heightCm)} × sp. ${Math.round(data.thicknessCm)} cm · ${todayStr}`;

  const serializeStandaloneSvg = (): string => {
    const svgEl = svgRef.current;
    if (!svgEl) return '';
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(svgW));
    clone.setAttribute('height', String(svgH));
    return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`;
  };

  const handleExportSvg = async () => {
    const svgText = serializeStandaloneSvg();
    if (!svgText) return;
    const fileName = `${sanitizeFileName(project.meta.name)}_sviluppo_${sanitizeFileName(wall.id)}_lato${side}.svg`;
    const ok = await saveTextFile(
      svgText,
      fileName,
      'Tavola vettoriale SVG',
      ['svg'],
      'image/svg+xml;charset=utf-8',
    );
    if (ok) notify(`Sviluppo parete esportato in SVG (${fileName}).`);
  };

  const handleExportPng = async () => {
    const svgText = serializeStandaloneSvg();
    if (!svgText) return;
    try {
      const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Impossibile rasterizzare la tavola SVG.'));
          el.src = url;
        });
        const dpr = 2;
        const canvas = document.createElement('canvas');
        canvas.width = svgW * dpr;
        canvas.height = svgH * dpr;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Contesto Canvas 2D non disponibile.');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(dpr, dpr);
        ctx.drawImage(img, 0, 0, svgW, svgH);

        const dataUrl = canvas.toDataURL('image/png');
        const fileName = `${sanitizeFileName(project.meta.name)}_sviluppo_${sanitizeFileName(wall.id)}_lato${side}.png`;
        const ok = await savePngDataUrl(dataUrl, fileName);
        if (ok) notify(`Sviluppo parete esportato in PNG 2x (${fileName}).`);
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore export PNG.', 'error');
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
    // Fallback cleanup in case WebView2/headless skips afterprint
    window.setTimeout(cleanup, 1500);
  };

  // Metric background grid ticks (every 50 cm)
  const gridVerticals: number[] = [];
  for (let u = 50; u < data.lengthCm; u += 50) gridVerticals.push(u);
  const gridHorizontals: number[] = [];
  for (let z = 50; z < data.heightCm; z += 50) gridHorizontals.push(z);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/45 backdrop-blur-[1px] p-3"
      onClick={closeWallElevation}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sviluppo parete quotato"
        className="kantier-print-sheet flex h-[90vh] w-[95vw] max-w-[1320px] flex-col overflow-hidden rounded-sm border border-canvas-borderStrong bg-canvas-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Bar */}
        <div className="kantier-no-print flex flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-canvas-panel px-4 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <PanelTop className="h-4 w-4 shrink-0 text-ink-primary" />
            <div className="min-w-0">
              <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-ink-primary truncate">
                Sviluppo Parete Quotato · {data.floorName}
              </h2>
              <p className="font-mono text-[10px] text-ink-secondary truncate tabular-nums">
                {data.wallType === 'load_bearing' ? 'Portante' : 'Tramezzo'} · L {Math.round(data.lengthCm)} × H {Math.round(data.heightCm)} × sp. {Math.round(data.thicknessCm)} cm
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleExportPng()}
              className="flex items-center gap-1 rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-bg transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Esporta PNG</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportSvg()}
              className="flex items-center gap-1 rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-bg transition-colors"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              <span>Esporta SVG</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="flex items-center gap-1 rounded-sm bg-ink-primary px-2.5 py-1 text-xs font-medium text-white hover:bg-layer-structure transition-colors"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Stampa</span>
            </button>
            <button
              type="button"
              onClick={closeWallElevation}
              aria-label="Chiudi sviluppo parete"
              title="Chiudi (Esc)"
              className="ml-1 rounded-sm p-1 text-ink-secondary hover:bg-canvas-bg hover:text-ink-primary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Controls Bar: Side switch, Category filters, Toggles, Zoom */}
        <div className="kantier-no-print flex flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-canvas-bg px-4 py-2">
          {/* Side A / B Switch */}
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-sm border border-canvas-borderStrong bg-canvas-panel p-0.5">
              <button
                type="button"
                onClick={() => {
                  setSide('A');
                  setSelectedNodeId(null);
                }}
                className={`flex items-center gap-1 rounded-sm px-2.5 py-1 text-xs font-medium transition-colors ${
                  side === 'A'
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <span>Lato A ({data.sideAName})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSide('B');
                  setSelectedNodeId(null);
                }}
                className={`flex items-center gap-1 rounded-sm px-2.5 py-1 text-xs font-medium transition-colors ${
                  side === 'B'
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <FlipHorizontal2 className="h-3 w-3" />
                <span>Lato B ({data.sideBName})</span>
              </button>
            </div>

            {/* Category filter chips */}
            <div className="flex items-center gap-1">
              {FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilter(opt.id)}
                  className={`rounded-sm border px-2 py-1 text-[11px] font-medium transition-colors ${
                    filter === opt.id
                      ? 'border-ink-primary bg-canvas-surface font-semibold text-ink-primary'
                      : 'border-canvas-border bg-transparent text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Toggles + Zoom */}
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-[11px] text-ink-secondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showFurniture}
                onChange={(e) => setShowFurniture(e.target.checked)}
                className="accent-ink-primary"
              />
              <span>Sagoma arredi</span>
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-ink-secondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showOppositeFace}
                onChange={(e) => setShowOppositeFace(e.target.checked)}
                className="accent-ink-primary"
              />
              <span>Faccia opposta</span>
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-ink-secondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showDimensions}
                onChange={(e) => setShowDimensions(e.target.checked)}
                className="accent-ink-primary"
              />
              <span>Quote</span>
            </label>

            <div className="flex items-center gap-0.5 rounded-sm border border-canvas-border bg-canvas-surface p-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.15) * 100) / 100))}
                title="Riduci zoom"
                className="rounded-sm p-1 text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                title="Adatta vista"
                className="px-1.5 font-mono text-[10px] text-ink-primary tabular-nums hover:bg-canvas-panel rounded-sm"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.15) * 100) / 100))}
                title="Aumenta zoom"
                className="rounded-sm p-1 text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                title="Fit"
                className="rounded-sm p-1 text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary"
              >
                <Maximize2 className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Main Vector SVG Viewport */}
        <div className="flex-1 overflow-auto bg-[#F7F6F2] p-4 flex items-start justify-center">
          <div
            style={{
              width: `${Math.round(svgW * zoom)}px`,
              minWidth: `${Math.round(svgW * zoom)}px`,
            }}
            className="border border-canvas-borderStrong bg-white shadow-sm"
          >
            <svg
              ref={svgRef}
              viewBox={`0 0 ${svgW} ${svgH}`}
              className="block h-auto w-full select-none"
              onClick={() => setSelectedNodeId(null)}
            >
              {/* Pure white drafting sheet background */}
              <rect x={0} y={0} width={svgW} height={svgH} fill="#FFFFFF" />
              <rect
                x={10}
                y={10}
                width={svgW - 20}
                height={svgH - 20}
                fill="none"
                stroke="#D4D1C7"
                strokeWidth={1}
              />

              {/* Subtle 50 cm technical wall grid */}
              <g stroke="#EFECE4" strokeWidth={0.8}>
                {gridVerticals.map((u) => (
                  <line key={`gv_${u}`} x1={xPx(u)} y1={topY} x2={xPx(u)} y2={floorY} />
                ))}
                {gridHorizontals.map((z) => (
                  <line key={`gh_${z}`} x1={originX} y1={yPx(z)} x2={originX + wallW} y2={yPx(z)} />
                ))}
              </g>

              {/* Wall Silhouette */}
              <rect
                x={originX}
                y={topY}
                width={wallW}
                height={wallH}
                fill={data.wallType === 'load_bearing' ? '#F5F4EF' : '#FAF9F6'}
                stroke="#1E1F1D"
                strokeWidth={2}
              />

              {/* Floor datum baseline (±0.00) & Ceiling line (+H) */}
              <line
                x1={originX - 28}
                y1={floorY}
                x2={originX + wallW + 28}
                y2={floorY}
                stroke="#1E1F1D"
                strokeWidth={2.2}
              />
              <text
                x={originX - 32}
                y={floorY + 3}
                textAnchor="end"
                fontSize={10}
                fontFamily="JetBrains Mono, Consolas, monospace"
                fontWeight={600}
                fill="#52544F"
              >
                ±0
              </text>
              <text
                x={originX - 32}
                y={topY + 4}
                textAnchor="end"
                fontSize={10}
                fontFamily="JetBrains Mono, Consolas, monospace"
                fontWeight={600}
                fill="#52544F"
              >
                +{Math.round(data.heightCm)}
              </text>

              {/* Left total height dimension line */}
              {showDimensions && (
                <g>
                  <line
                    x1={originX - 58}
                    y1={topY}
                    x2={originX - 58}
                    y2={floorY}
                    stroke="#52544F"
                    strokeWidth={1}
                  />
                  <line x1={originX - 63} y1={topY} x2={originX - 53} y2={topY} stroke="#52544F" strokeWidth={1.2} />
                  <line x1={originX - 63} y1={floorY} x2={originX - 53} y2={floorY} stroke="#52544F" strokeWidth={1.2} />
                  <text
                    x={originX - 64}
                    y={(topY + floorY) / 2}
                    textAnchor="middle"
                    fontSize={10.5}
                    fontFamily="JetBrains Mono, Consolas, monospace"
                    fontWeight={700}
                    fill="#1E1F1D"
                    transform={`rotate(-90 ${originX - 64} ${(topY + floorY) / 2})`}
                  >
                    H {Math.round(data.heightCm)} cm
                  </text>
                </g>
              )}

              {/* Upper dimension chain: total length + wall/opening breakdown */}
              {showDimensions && (
                <g>
                  {/* Total length bar */}
                  <line
                    x1={originX}
                    y1={topY - 52}
                    x2={originX + wallW}
                    y2={topY - 52}
                    stroke="#1E1F1D"
                    strokeWidth={1.1}
                  />
                  <line x1={originX} y1={topY - 58} x2={originX} y2={topY - 8} stroke="#B8B4A8" strokeWidth={0.8} strokeDasharray="3 3" />
                  <line x1={originX + wallW} y1={topY - 58} x2={originX + wallW} y2={topY - 8} stroke="#B8B4A8" strokeWidth={0.8} strokeDasharray="3 3" />
                  <rect
                    x={originX + wallW / 2 - 44}
                    y={topY - 62}
                    width={88}
                    height={16}
                    fill="#FFFFFF"
                  />
                  <text
                    x={originX + wallW / 2}
                    y={topY - 50}
                    textAnchor="middle"
                    fontSize={11}
                    fontFamily="JetBrains Mono, Consolas, monospace"
                    fontWeight={700}
                    fill="#1E1F1D"
                  >
                    L = {Math.round(data.lengthCm)} cm
                  </text>

                  {/* Sub-chain segments */}
                  <line
                    x1={originX}
                    y1={topY - 24}
                    x2={originX + wallW}
                    y2={topY - 24}
                    stroke="#52544F"
                    strokeWidth={1}
                  />
                  {data.topChain.map((seg, i) => {
                    const sx = xPx(seg.xStartCm);
                    const ex = xPx(seg.xEndCm);
                    const mx = (sx + ex) / 2;
                    return (
                      <g key={`tc_${i}`}>
                        <line x1={sx} y1={topY - 29} x2={sx} y2={topY - 19} stroke="#52544F" strokeWidth={1.2} />
                        <line x1={ex} y1={topY - 29} x2={ex} y2={topY - 19} stroke="#52544F" strokeWidth={1.2} />
                        {ex - sx >= 28 && (
                          <text
                            x={mx}
                            y={topY - 29}
                            textAnchor="middle"
                            fontSize={10}
                            fontFamily="JetBrains Mono, Consolas, monospace"
                            fontWeight={seg.kind === 'opening' ? 700 : 600}
                            fill={seg.kind === 'opening' ? '#0284C7' : '#52544F'}
                          >
                            {seg.label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              )}

              {/* Adjacent Furniture Silhouettes (dashed) */}
              {showFurniture &&
                data.furniture.map((furn) => {
                  const fx = xPx(furn.xLeftCm);
                  const fw = Math.max(4, (furn.xRightCm - furn.xLeftCm) * scale);
                  const fy = yPx(furn.zTopCm);
                  const fh = Math.max(4, (furn.zTopCm - furn.zBottomCm) * scale);
                  return (
                    <g key={`furn_${furn.id}`}>
                      <rect
                        x={fx}
                        y={fy}
                        width={fw}
                        height={fh}
                        fill="rgba(120, 113, 108, 0.08)"
                        stroke="#78716C"
                        strokeWidth={1.2}
                        strokeDasharray="5 4"
                      />
                      {fw >= 38 && fh >= 18 && (
                        <text
                          x={fx + fw / 2}
                          y={fy + Math.min(16, fh / 2 + 4)}
                          textAnchor="middle"
                          fontSize={9.5}
                          fontFamily="Inter, Segoe UI, sans-serif"
                          fill="#78716C"
                        >
                          {furn.name.length > 18 ? `${furn.name.slice(0, 17)}…` : furn.name}
                        </text>
                      )}
                    </g>
                  );
                })}

              {/* Openings (Doors, Windows, French Doors) */}
              {data.openings.map((op) => {
                const ox = xPx(op.xLeftCm);
                const ow = Math.max(6, (op.xRightCm - op.xLeftCm) * scale);
                const oy = yPx(op.lintelHeightCm);
                const oh = op.heightCm * scale;
                const isGlazed = op.type === 'window' || op.type === 'french_door';
                const midX = ox + ow / 2;

                return (
                  <g key={`op_${op.openingId}`}>
                    <rect
                      x={ox}
                      y={oy}
                      width={ow}
                      height={oh}
                      fill={isGlazed ? '#E0F2FE' : '#EAE8E1'}
                      stroke="#1E1F1D"
                      strokeWidth={1.8}
                    />
                    {/* Inner frame */}
                    <rect
                      x={ox + 4}
                      y={oy + 4}
                      width={Math.max(2, ow - 8)}
                      height={Math.max(2, oh - 8)}
                      fill="none"
                      stroke="#52544F"
                      strokeWidth={0.9}
                    />
                    {/* Subtle leaf / glazing schematic lines */}
                    {op.leaves === 2 ? (
                      <>
                        <line x1={midX} y1={oy + 4} x2={midX} y2={oy + oh - 4} stroke="#52544F" strokeWidth={1.1} />
                        <line x1={ox + 4} y1={oy + 4} x2={midX} y2={oy + oh / 2} stroke="#94A3B8" strokeWidth={0.8} strokeDasharray="4 3" />
                        <line x1={ox + 4} y1={oy + oh - 4} x2={midX} y2={oy + oh / 2} stroke="#94A3B8" strokeWidth={0.8} strokeDasharray="4 3" />
                        <line x1={ox + ow - 4} y1={oy + 4} x2={midX} y2={oy + oh / 2} stroke="#94A3B8" strokeWidth={0.8} strokeDasharray="4 3" />
                        <line x1={ox + ow - 4} y1={oy + oh - 4} x2={midX} y2={oy + oh / 2} stroke="#94A3B8" strokeWidth={0.8} strokeDasharray="4 3" />
                      </>
                    ) : (
                      <>
                        <line x1={ox + 4} y1={oy + 4} x2={ox + ow - 4} y2={oy + oh / 2} stroke="#94A3B8" strokeWidth={0.8} strokeDasharray="4 3" />
                        <line x1={ox + 4} y1={oy + oh - 4} x2={ox + ow - 4} y2={oy + oh / 2} stroke="#94A3B8" strokeWidth={0.8} strokeDasharray="4 3" />
                      </>
                    )}

                    {/* Opening Code Badge */}
                    <rect
                      x={midX - 18}
                      y={oy + 10}
                      width={36}
                      height={18}
                      rx={2}
                      fill="#1E1F1D"
                    />
                    <text
                      x={midX}
                      y={oy + 22.5}
                      textAnchor="middle"
                      fontSize={10.5}
                      fontFamily="JetBrains Mono, Consolas, monospace"
                      fontWeight={700}
                      fill="#FFFFFF"
                    >
                      {op.code}
                    </text>

                    {/* Dimensions & Sill info inside opening */}
                    {ow >= 56 && oh >= 60 && (
                      <g>
                        <text
                          x={midX}
                          y={oy + oh / 2 + 4}
                          textAnchor="middle"
                          fontSize={10}
                          fontFamily="JetBrains Mono, Consolas, monospace"
                          fontWeight={600}
                          fill="#1E1F1D"
                        >
                          {op.widthCm}×{op.heightCm}
                        </text>
                        {op.sillHeightCm > 0 && (
                          <text
                            x={midX}
                            y={oy + oh / 2 + 18}
                            textAnchor="middle"
                            fontSize={9.5}
                            fontFamily="JetBrains Mono, Consolas, monospace"
                            fill="#0369A1"
                          >
                            par. {op.sillHeightCm}
                          </text>
                        )}
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Opposite-face MEP nodes (dashed grey, behind active nodes) */}
              {showOppositeFace &&
                data.oppositeMepNodes.map((node) => {
                  const nx = xPx(node.xFromLeftCm);
                  const ny = yPx(node.zCm);
                  const isSelected = selectedNodeId === node.id;
                  return (
                    <g
                      key={`opp_${node.id}`}
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedNodeId(node.id);
                      }}
                    >
                      {renderMepSymbolSvg(node, nx, ny, true, isSelected)}
                    </g>
                  );
                })}

              {/* Active-face MEP nodes + Z callouts + stacked X-lane dimensions */}
              {data.activeMepNodes.map((node) => {
                const nx = xPx(node.xFromLeftCm);
                const ny = yPx(node.zCm);
                const isSelected = selectedNodeId === node.id;
                const laneY = floorY + 24 + node.xLane * 26;
                const zLabelY = Math.max(
                  topY + 12,
                  Math.min(floorY - 8, ny - node.zCalloutOffsetCm * scale),
                );
                const zLabelX = node.zCalloutSide === 'right' ? nx + 14 : nx - 14;

                return (
                  <g
                    key={`act_${node.id}`}
                    className="cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedNodeId(node.id);
                    }}
                  >
                    {/* Vertical extension line down to floor datum & X-lane */}
                    {showDimensions && (
                      <>
                        <line
                          x1={nx}
                          y1={ny + 9}
                          x2={nx}
                          y2={laneY + 4}
                          stroke={isSelected ? '#0284C7' : node.color}
                          strokeOpacity={isSelected ? 0.9 : 0.4}
                          strokeWidth={isSelected ? 1.3 : 0.9}
                          strokeDasharray="3 3"
                        />
                        {/* Horizontal dimension bar from left edge (x = 0) to node X in its non-overlapping lane */}
                        <line
                          x1={originX}
                          y1={laneY}
                          x2={nx}
                          y2={laneY}
                          stroke={isSelected ? '#0284C7' : '#52544F'}
                          strokeWidth={isSelected ? 1.5 : 1}
                        />
                        <line
                          x1={originX}
                          y1={laneY - 4}
                          x2={originX}
                          y2={laneY + 4}
                          stroke="#52544F"
                          strokeWidth={1.2}
                        />
                        <line
                          x1={nx}
                          y1={laneY - 4}
                          x2={nx}
                          y2={laneY + 4}
                          stroke={isSelected ? '#0284C7' : node.color}
                          strokeWidth={1.5}
                        />
                        <rect
                          x={nx - 21}
                          y={laneY - 9}
                          width={42}
                          height={16}
                          rx={2}
                          fill={isSelected ? '#E0F2FE' : '#FFFFFF'}
                          stroke={isSelected ? '#0284C7' : '#D4D1C7'}
                          strokeWidth={0.9}
                        />
                        <text
                          x={nx}
                          y={laneY + 2.5}
                          textAnchor="middle"
                          fontSize={10}
                          fontFamily="JetBrains Mono, Consolas, monospace"
                          fontWeight={700}
                          fill={isSelected ? '#0369A1' : '#1E1F1D'}
                        >
                          {Math.round(node.xFromLeftCm)}
                        </text>
                      </>
                    )}

                    {/* Symbol */}
                    {renderMepSymbolSvg(node, nx, ny, false, isSelected)}

                    {/* Z elevation badge (+30 / +115) */}
                    {showDimensions && (
                      <g>
                        <rect
                          x={node.zCalloutSide === 'right' ? zLabelX - 2 : zLabelX - 34}
                          y={zLabelY - 8}
                          width={36}
                          height={15}
                          rx={2}
                          fill="#FFFFFF"
                          fillOpacity={0.92}
                          stroke={node.color}
                          strokeWidth={0.8}
                        />
                        <text
                          x={node.zCalloutSide === 'right' ? zLabelX + 16 : zLabelX - 16}
                          y={zLabelY + 3}
                          textAnchor="middle"
                          fontSize={9.5}
                          fontFamily="JetBrains Mono, Consolas, monospace"
                          fontWeight={700}
                          fill={node.color}
                        >
                          +{Math.round(node.zCm)}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Compact Technical Title Block (Cartiglio) at bottom of SVG sheet */}
              <g transform={`translate(10, ${svgH - titleBlockH - 10})`}>
                <rect
                  x={0}
                  y={0}
                  width={svgW - 20}
                  height={titleBlockH}
                  fill="#FAF9F5"
                  stroke="#1E1F1D"
                  strokeWidth={1.2}
                />
                <rect x={0} y={0} width={160} height={titleBlockH} fill="#1E1F1D" />
                <text
                  x={14}
                  y={22}
                  fontSize={11}
                  fontFamily="JetBrains Mono, Consolas, monospace"
                  fontWeight={700}
                  fill="#FFFFFF"
                >
                  KANTIER
                </text>
                <text
                  x={14}
                  y={39}
                  fontSize={9}
                  fontFamily="JetBrains Mono, Consolas, monospace"
                  fill="#D4D1C7"
                >
                  SVILUPPO PARETE 2D
                </text>
                <text
                  x={176}
                  y={22}
                  fontSize={11.5}
                  fontFamily="Inter, Segoe UI, sans-serif"
                  fontWeight={700}
                  fill="#1E1F1D"
                >
                  {sheetSubtitle}
                </text>
                <text
                  x={176}
                  y={40}
                  fontSize={10}
                  fontFamily="JetBrains Mono, Consolas, monospace"
                  fill="#52544F"
                >
                  Nodi faccia attiva: {data.activeMepNodes.length} · Faccia opposta: {data.oppositeMepNodes.length} · Aperture: {data.openings.length} · Quote in cm da spigolo SX e pavimento (±0)
                </text>
              </g>
            </svg>
          </div>
        </div>

        {/* Bottom Selected Node Detail + Legend Strip */}
        <div className="kantier-no-print flex flex-wrap items-center justify-between gap-3 border-t border-canvas-border bg-canvas-surface px-4 py-2 text-xs">
          {/* Selected MEP node details */}
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            {selectedNode ? (
              <>
                <span
                  className="inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 font-mono text-[11px] font-semibold"
                  style={{
                    borderColor: selectedNode.isOppositeFace ? '#94A3B8' : selectedNode.color,
                    color: selectedNode.isOppositeFace ? '#475569' : selectedNode.color,
                    backgroundColor: '#FAF9F5',
                  }}
                >
                  {selectedNode.typeLabel}
                  {selectedNode.isOppositeFace ? ' (Faccia opposta)' : ''}
                </span>
                <span className="font-mono text-[11px] text-ink-primary tabular-nums">
                  X sx: <strong>{Math.round(selectedNode.xFromLeftCm)} cm</strong> · X dx:{' '}
                  <strong>{Math.round(selectedNode.xFromRightCm)} cm</strong> · Z:{' '}
                  <strong>+{Math.round(selectedNode.zCm)} cm</strong>
                </span>
                {selectedNode.circuit && (
                  <span className="rounded-sm border border-canvas-border bg-canvas-bg px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                    Circuito: {selectedNode.circuit}
                  </span>
                )}
                {selectedNode.label !== selectedNode.typeLabel && (
                  <span className="truncate text-[11px] text-ink-secondary">
                    Note: {selectedNode.label}
                  </span>
                )}
              </>
            ) : (
              <span className="text-[11px] text-ink-muted">
                Clicca un nodo MEP sullo sviluppo per ispezionarne le quote esatte (X sx, X dx, Z).
              </span>
            )}
          </div>

          {/* Compact Legend */}
          <div className="flex flex-wrap items-center gap-2">
            {data.legend.length === 0 ? (
              <span className="font-mono text-[10px] text-ink-muted">
                Nessun nodo MEP su Lato {data.side}
              </span>
            ) : (
              data.legend.map((item) => (
                <span
                  key={item.subtype}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-canvas-border bg-canvas-bg px-2 py-0.5 font-mono text-[10px] text-ink-primary"
                >
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: item.color }}
                  />
                  <span>{item.label}</span>
                  <strong className="tabular-nums text-ink-secondary">×{item.count}</strong>
                </span>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
