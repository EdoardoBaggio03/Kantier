import { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Footprints,
  Lightbulb,
  Maximize2,
  Minimize2,
  Moon,
  Orbit,
  Sun,
  X,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import type { SavedView3D } from '@/types/project';

function formatSunHour(hours: number): string {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function PresentationHud({
  onApplySavedView,
}: {
  onApplySavedView: (view: SavedView3D, options?: { instant?: boolean }) => void;
}) {
  const projectName = useProjectStore((s) => s.project.meta.name);
  const floors = useProjectStore((s) => s.project.floors);
  const savedViews = useProjectStore((s) => s.project.savedViews);

  const activeSavedViewId = useUiStore((s) => s.activeSavedViewId);
  const walkMode3D = useUiStore((s) => s.walkMode3D);
  const enterWalkMode3D = useUiStore((s) => s.enterWalkMode3D);
  const exitWalkMode3D = useUiStore((s) => s.exitWalkMode3D);
  const renderQuality = useUiStore((s) => s.renderQuality);
  const setRenderQuality = useUiStore((s) => s.setRenderQuality);
  const renderSunTimeHours = useUiStore((s) => s.renderSunTimeHours);
  const setRenderSunTimeHours = useUiStore((s) => s.setRenderSunTimeHours);
  const renderIndoorLights = useUiStore((s) => s.renderIndoorLights);
  const setRenderIndoorLights = useUiStore((s) => s.setRenderIndoorLights);
  const showAllFloors3D = useUiStore((s) => s.showAllFloors3D);
  const setShowAllFloors3D = useUiStore((s) => s.setShowAllFloors3D);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const setActiveFloorId = useUiStore((s) => s.setActiveFloorId);
  const exitPresentationMode = useUiStore((s) => s.exitPresentationMode);

  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement),
  );

  const views = useMemo(() => savedViews ?? [], [savedViews]);
  const activeViewIndex = views.findIndex((v) => v.id === activeSavedViewId);
  const activeView = activeViewIndex >= 0 ? views[activeViewIndex] : null;
  const isRealistic = renderQuality === 'realistic';

  const handleToggleFullscreen = () => {
    try {
      if (!document.fullscreenElement) {
        void document.documentElement
          .requestFullscreen()
          .then(() => setIsFullscreen(true))
          .catch(() => {});
      } else {
        void document
          .exitFullscreen()
          .then(() => setIsFullscreen(false))
          .catch(() => {});
      }
    } catch {
      // Ignore fullscreen API restrictions
    }
  };

  const handleStepView = (dir: -1 | 1) => {
    if (views.length === 0) return;
    const baseIdx = activeViewIndex >= 0 ? activeViewIndex : dir > 0 ? -1 : 0;
    const nextIdx = (baseIdx + dir + views.length) % views.length;
    const next = views[nextIdx];
    if (next) {
      if (walkMode3D) exitWalkMode3D();
      onApplySavedView(next, { instant: false });
    }
  };

  return (
    <>
      {/* Top-Left: Sober Project & Active View Pill */}
      <div className="pointer-events-none absolute left-4 top-4 z-30 flex items-center gap-2 rounded-full border border-canvas-borderStrong/80 bg-[#FCFBF8]/88 px-4 py-1.5 shadow-sm backdrop-blur-md">
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-ink-muted">
          KANTIER
        </span>
        <span className="h-3 w-px bg-canvas-borderStrong" />
        <span className="text-xs font-semibold text-ink-primary">{projectName}</span>
        {activeView && (
          <>
            <span className="text-ink-muted">·</span>
            <span className="text-xs font-medium text-sky-800">{activeView.name}</span>
          </>
        )}
      </div>

      {/* Top-Right: Fullscreen & Exit Presentation */}
      <div className="absolute right-4 top-4 z-30 flex items-center gap-2">
        <button
          type="button"
          onClick={handleToggleFullscreen}
          title={isFullscreen ? 'Esci da schermo intero' : 'Schermo intero'}
          className="flex items-center gap-1.5 rounded-full border border-canvas-borderStrong/80 bg-[#FCFBF8]/90 px-3 py-1.5 text-xs font-medium text-ink-primary shadow-sm backdrop-blur-md hover:bg-white transition-colors"
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
          <span className="hidden sm:inline">Schermo intero</span>
        </button>

        <button
          type="button"
          onClick={exitPresentationMode}
          title="Esci dalla modalità Presentazione (Esc)"
          className="flex items-center gap-1.5 rounded-full border border-ink-primary bg-ink-primary/92 px-3.5 py-1.5 text-xs font-medium text-white shadow-sm backdrop-blur-md hover:bg-ink-primary transition-colors"
        >
          <X className="h-3.5 w-3.5" />
          <span>Esci</span>
        </button>
      </div>

      {/* Bottom-Center: Floating Minimalist Glass Pill Bar */}
      <div className="absolute bottom-5 left-1/2 z-30 flex max-w-[94vw] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-2xl border border-canvas-borderStrong/85 bg-[#FCFBF8]/92 px-3.5 py-2 shadow-lg backdrop-blur-md">
        {/* Saved Views Selector */}
        {views.length > 0 && (
          <>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleStepView(-1)}
                title="Vista precedente"
                className="rounded-full p-1 text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <div className="flex max-w-[300px] items-center gap-1 overflow-x-auto">
                {views.map((v) => {
                  const active = v.id === activeSavedViewId;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        if (walkMode3D) exitWalkMode3D();
                        onApplySavedView(v, { instant: false });
                      }}
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-ink-primary text-white'
                          : 'bg-canvas-panel/80 text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {v.name}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => handleStepView(1)}
                title="Vista successiva"
                className="rounded-full p-1 text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <span className="h-4 w-px bg-canvas-borderStrong/70" />
          </>
        )}

        {/* Orbit | Walk Switch */}
        <div className="flex items-center rounded-full border border-canvas-border bg-canvas-panel p-0.5">
          <button
            type="button"
            onClick={() => {
              if (walkMode3D) exitWalkMode3D();
            }}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              !walkMode3D ? 'bg-ink-primary text-white' : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            <Orbit className="h-3 w-3" />
            <span>Orbita</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!walkMode3D) enterWalkMode3D();
            }}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              walkMode3D ? 'bg-ink-primary text-white' : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            <Footprints className="h-3 w-3" />
            <span>Cammina</span>
          </button>
        </div>

        {/* Semplice | Realistico Switch */}
        <div className="flex items-center rounded-full border border-canvas-border bg-canvas-panel p-0.5">
          <button
            type="button"
            onClick={() => setRenderQuality('simple')}
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              !isRealistic ? 'bg-ink-primary text-white' : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Semplice
          </button>
          <button
            type="button"
            onClick={() => setRenderQuality('realistic')}
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              isRealistic ? 'bg-ink-primary text-white' : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Realistico
          </button>
        </div>

        {/* Time of day + Indoor lights (Realistic only) */}
        {isRealistic && (
          <>
            <div className="flex items-center gap-1.5 rounded-full border border-canvas-border bg-canvas-panel px-2.5 py-1">
              {renderSunTimeHours >= 20 ? (
                <Moon className="h-3.5 w-3.5 text-indigo-600" />
              ) : (
                <Sun className="h-3.5 w-3.5 text-amber-600" />
              )}
              <input
                type="range"
                min={6}
                max={21.5}
                step={0.25}
                value={renderSunTimeHours}
                onChange={(e) => setRenderSunTimeHours(Number(e.target.value))}
                aria-label="Ora del giorno"
                className="w-20 accent-amber-600"
              />
              <span className="w-9 text-right font-mono text-[10px] font-semibold text-ink-primary tabular-nums">
                {formatSunHour(renderSunTimeHours)}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setRenderIndoorLights(!renderIndoorLights)}
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                renderIndoorLights
                  ? 'border-amber-400 bg-amber-50 text-amber-800'
                  : 'border-canvas-border bg-canvas-surface text-ink-muted hover:text-ink-primary'
              }`}
            >
              <Lightbulb className="h-3.5 w-3.5" />
              <span>Luci</span>
            </button>
          </>
        )}

        {/* Multi-floor switcher */}
        {floors.length > 1 && !walkMode3D && (
          <div className="flex items-center rounded-full border border-canvas-border bg-canvas-panel p-0.5">
            <button
              type="button"
              onClick={() => setShowAllFloors3D(true)}
              className={`rounded-full px-2 py-1 text-[11px] font-medium transition-colors ${
                showAllFloors3D ? 'bg-ink-primary text-white' : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              Tutti
            </button>
            {floors.map((fl) => (
              <button
                key={fl.id}
                type="button"
                onClick={() => {
                  setShowAllFloors3D(false);
                  setActiveFloorId(fl.id);
                }}
                className={`rounded-full px-2 py-1 text-[11px] font-medium transition-colors ${
                  !showAllFloors3D && activeFloorId === fl.id
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {fl.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
