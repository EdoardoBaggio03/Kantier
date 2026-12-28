import { memo, useEffect, useMemo } from 'react';
import {
  Magnet,
  Grid,
  CornerDownRight,
  Ruler,
  ScanLine,
  MapPin,
  Tag,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { evaluateCompliance, summarizeCompliance } from '@/engine/compliance';
import { isTauriRuntime } from '@/services/fileIO';
import { useUpdaterStore } from '@/services/updater';
import type { SnapKind } from '@/types/tools';

const SNAP_KIND_LABELS: Record<SnapKind, string> = {
  corner: 'Spigolo',
  endpoint: 'Spigolo',
  perpendicular: '90° Perp.',
  intersection: 'Intersez.',
  midpoint: 'Centro',
  on_wall: 'Filo Muro',
  tracking: 'Allin.',
  ortho: 'Orto 90°/45°',
  grid: 'Griglia',
  wall: 'Muro',
  none: 'Libero',
};

/** Isolated readout so high-frequency 2D cursor updates never re-render StatusBar or compliance badges. */
const CursorCoordsReadout = memo(function CursorCoordsReadout({
  unit,
}: {
  unit: 'cm' | 'm';
}) {
  const cursorWorldCm = useUiStore((s) => s.cursorWorldCm);
  const formatCoord = (val: number) =>
    unit === 'm' ? `${(val / 100).toFixed(2)} m` : `${Math.round(val)} cm`;

  return (
    <div className="flex items-center gap-2 tabular-nums text-ink-primary">
      <span className="text-ink-muted">X</span>
      <span className="w-16 text-right">
        {cursorWorldCm ? formatCoord(cursorWorldCm.x) : '—'}
      </span>
      <span className="text-ink-muted">Y</span>
      <span className="w-16 text-right">
        {cursorWorldCm ? formatCoord(cursorWorldCm.y) : '—'}
      </span>
    </div>
  );
});

const SnapKindText = memo(function SnapKindText({ enabled }: { enabled: boolean }) {
  const activeSnapKind = useUiStore((s) => s.activeSnapKind);
  return <span>SNAP: {enabled ? SNAP_KIND_LABELS[activeSnapKind] : 'OFF'}</span>;
});

/** Desktop-only version badge & manual updater trigger (hidden in browser builds). */
const UpdateCheckButton = memo(function UpdateCheckButton() {
  const isDesktop = isTauriRuntime();
  const appVersion = useUpdaterStore((s) => s.appVersion);
  const checking = useUpdaterStore((s) => s.checking);
  const phase = useUpdaterStore((s) => s.phase);

  useEffect(() => {
    if (!isDesktop) return;
    void useUpdaterStore.getState().loadAppVersion();
  }, [isDesktop]);

  if (!isDesktop) return null;

  const busy = checking || phase === 'downloading' || phase === 'installing';
  const versionLabel = appVersion.startsWith('v') ? appVersion : `v${appVersion}`;

  return (
    <>
      <span className="text-canvas-borderStrong mx-1">|</span>
      <button
        type="button"
        disabled={busy}
        onClick={() => void useUpdaterStore.getState().checkForUpdates({ manual: true })}
        title="Controlla aggiornamenti"
        className={`flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[10px] transition-colors ${
          busy
            ? 'border-canvas-border bg-canvas-surface text-ink-muted cursor-wait'
            : 'border-canvas-border bg-canvas-surface text-ink-secondary hover:border-canvas-borderStrong hover:text-ink-primary'
        }`}
      >
        <RefreshCw className={`h-2.5 w-2.5 ${checking ? 'animate-spin text-layer-electrical' : ''}`} />
        <span className="tabular-nums">{checking ? 'Controllo…' : versionLabel}</span>
      </button>
    </>
  );
});

export function StatusBar() {
  // Atomic project selectors: avoid re-rendering or re-running compliance on layer/priceList edits
  const floors = useProjectStore((s) => s.project.floors);
  const unit = useProjectStore((s) => s.project.meta.unit);
  const hasGas = useProjectStore((s) => s.project.meta.hasGas === true);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const activeFloor = useMemo(
    () => floors.find((f) => f.id === activeFloorId) ?? floors[0]!,
    [floors, activeFloorId],
  );
  const zoomPercent = useUiStore((s) => s.zoomPercent);
  const snap = useUiStore((s) => s.snap);
  const updateSnap = useUiStore((s) => s.updateSnap);
  const showDynamicRulers = useUiStore((s) => s.showDynamicRulers);
  const toggleDynamicRulers = useUiStore((s) => s.toggleDynamicRulers);
  const showAutoDimensions = useUiStore((s) => s.showAutoDimensions);
  const toggleAutoDimensions = useUiStore((s) => s.toggleAutoDimensions);
  const showSiteNotes = useUiStore((s) => s.showSiteNotes);
  const toggleSiteNotes = useUiStore((s) => s.toggleSiteNotes);
  const showOpeningCodes = useUiStore((s) => s.showOpeningCodes);
  const toggleOpeningCodes = useUiStore((s) => s.toggleOpeningCodes);
  const setActiveTab = useUiStore((s) => s.setActiveTab);
  const checkFurnitureClashes = useUiStore((s) => s.checkFurnitureClashes);
  const activeTool = useUiStore((s) => s.activeTool);
  const placementRotation = useUiStore((s) => s.placementRotation);
  const notification = useUiStore((s) => s.notification);

  const complianceSummary = useMemo(() => {
    const projSnapshot = useProjectStore.getState().project;
    return summarizeCompliance(
      evaluateCompliance(projSnapshot, { includeFurnitureClashes: checkFurnitureClashes }),
    );
  }, [floors, hasGas, checkFurnitureClashes]);

  return (
    <footer className="flex h-7 shrink-0 items-center justify-between border-t border-canvas-border bg-canvas-panel px-3 font-mono text-[11px] text-ink-secondary select-none">
      {/* Left: Live Coordinates & Scale */}
      <div className="flex items-center gap-3 min-w-0">
        <CursorCoordsReadout unit={unit} />

        <span className="text-canvas-borderStrong">|</span>

        <span className="tabular-nums">Zoom {zoomPercent}%</span>

        <span className="text-canvas-borderStrong hidden md:inline">|</span>

        <span className="tabular-nums hidden md:inline">
          {activeFloor.name} (+{(activeFloor.elevationCm / 100).toFixed(2)} m) ·{' '}
          {activeFloor.floorplan.pixelsPerMeter.toFixed(1)} px/m
        </span>

        {activeTool === 'furniture' && (
          <>
            <span className="text-canvas-borderStrong">|</span>
            <span className="rounded-sm border border-sky-300 bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-800 tabular-nums">
              {placementRotation}° · R ruota · Esc annulla
            </span>
          </>
        )}

        {notification && (
          <>
            <span className="text-canvas-borderStrong">|</span>
            <span
              className={`truncate max-w-md font-sans text-[11px] ${
                notification.tone === 'error'
                  ? 'text-status-error font-medium'
                  : notification.tone === 'warn'
                    ? 'text-status-warn font-medium'
                    : 'text-ink-primary'
              }`}
            >
              {notification.text}
            </span>
          </>
        )}
      </div>

      {/* Right: Snap Toggles + Summary */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => updateSnap({ enabled: !snap.enabled })}
          title="Attiva/Disattiva Snap magnetico"
          className={`flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[10px] border transition-colors ${
            snap.enabled
              ? 'border-ink-primary bg-ink-primary text-white'
              : 'border-canvas-border bg-canvas-surface text-ink-muted'
          }`}
        >
          <Magnet className="h-3 w-3" />
          <SnapKindText enabled={snap.enabled} />
        </button>

        <button
          type="button"
          onClick={() => updateSnap({ grid: !snap.grid })}
          title="Snap Griglia (10 cm)"
          className={`flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[10px] border transition-colors ${
            snap.grid && snap.enabled
              ? 'border-canvas-borderStrong bg-canvas-surface text-ink-primary'
              : 'border-canvas-border bg-transparent text-ink-muted'
          }`}
        >
          <Grid className="h-3 w-3" />
          <span>{snap.gridSizeCm}cm</span>
        </button>

        <button
          type="button"
          onClick={() => updateSnap({ ortho: !snap.ortho })}
          title="Vincolo ortogonale 0°/45°/90°"
          className={`flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[10px] border transition-colors ${
            snap.ortho && snap.enabled
              ? 'border-canvas-borderStrong bg-canvas-surface text-ink-primary'
              : 'border-canvas-border bg-transparent text-ink-muted'
          }`}
        >
          <CornerDownRight className="h-3 w-3" />
          <span>ORTO</span>
        </button>

        <button
          type="button"
          onClick={toggleDynamicRulers}
          title="Mostra/nascondi righelli dinamici di distanza durante il trascinamento arredi in 2D"
          className={`flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[10px] border transition-colors ${
            showDynamicRulers
              ? 'border-canvas-borderStrong bg-canvas-surface text-ink-primary'
              : 'border-canvas-border bg-transparent text-ink-muted'
          }`}
        >
          <Ruler className="h-3 w-3" />
          <span>QUOTE</span>
        </button>

        <button
          type="button"
          onClick={toggleAutoDimensions}
          title="Mostra/nascondi catene di quote automatiche esterne e interne in pianta 2D"
          className={`flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[10px] border transition-colors ${
            showAutoDimensions
              ? 'border-ink-primary bg-ink-primary text-white'
              : 'border-canvas-border bg-transparent text-ink-muted hover:text-ink-primary'
          }`}
        >
          <ScanLine className="h-3 w-3" />
          <span>CATENE</span>
        </button>

        <button
          type="button"
          onClick={toggleSiteNotes}
          title="Mostra/nascondi spille e note di cantiere in pianta 2D"
          className={`flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[10px] border transition-colors ${
            showSiteNotes
              ? 'border-canvas-borderStrong bg-canvas-surface text-ink-primary'
              : 'border-canvas-border bg-transparent text-ink-muted'
          }`}
        >
          <MapPin className="h-3 w-3" />
          <span>NOTE</span>
        </button>

        <button
          type="button"
          onClick={toggleOpeningCodes}
          title="Mostra/nascondi codici abaco infissi (F1, P2, PF1) accanto alle aperture in 2D"
          className={`flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[10px] border transition-colors ${
            showOpeningCodes
              ? 'border-canvas-borderStrong bg-canvas-surface text-ink-primary'
              : 'border-canvas-border bg-transparent text-ink-muted'
          }`}
        >
          <Tag className="h-3 w-3" />
          <span>INFISSI</span>
        </button>

        <span className="text-canvas-borderStrong mx-1 hidden lg:inline">|</span>

        <div className="hidden lg:flex items-center gap-2 text-[10px] text-ink-secondary">
          <span>{activeFloor.walls.length} muri</span>
          <span>·</span>
          <span>{activeFloor.rooms.length} stanze</span>
          <span>·</span>
          <span>{activeFloor.mepNodes.length} nodi</span>
          <span>·</span>
          <span>{activeFloor.mepRoutes.length} tracce</span>

          <div className="flex items-center gap-1 ml-1">
            <button
              type="button"
              onClick={() => setActiveTab('compliance')}
              title="Apri pannello verifica normative (Errori)"
              className={`flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                complianceSummary.errors > 0
                  ? 'border-red-300 bg-red-50 text-status-error hover:bg-red-100'
                  : 'border-canvas-border bg-canvas-surface text-ink-muted hover:text-ink-primary'
              }`}
            >
              <AlertCircle className="h-3 w-3" />
              <span className="tabular-nums">{complianceSummary.errors} Err</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('compliance')}
              title="Apri pannello verifica normative (Avvisi)"
              className={`flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                complianceSummary.warnings > 0
                  ? 'border-amber-300 bg-amber-50 text-status-warn hover:bg-amber-100'
                  : 'border-canvas-border bg-canvas-surface text-ink-muted hover:text-ink-primary'
              }`}
            >
              <AlertTriangle className="h-3 w-3" />
              <span className="tabular-nums">{complianceSummary.warnings} Avv</span>
            </button>

            {complianceSummary.errors === 0 &&
              complianceSummary.warnings === 0 &&
              complianceSummary.ok > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('compliance')}
                  title="Tutte le verifiche preliminari sono conformi"
                  className="flex items-center gap-1 rounded-sm border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-status-ok"
                >
                  <CheckCircle2 className="h-3 w-3" />
                  <span>OK</span>
                </button>
              )}
          </div>
        </div>

        <UpdateCheckButton />
      </div>
    </footer>
  );
}
