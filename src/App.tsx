import { useEffect, useRef, useState } from 'react';
import { TopBar } from '@/components/layout/TopBar';
import { LeftToolbar } from '@/components/layout/LeftToolbar';
import { RightInspector } from '@/components/layout/RightInspector';
import { StatusBar } from '@/components/layout/StatusBar';
import { ShortcutsModal } from '@/components/layout/ShortcutsModal';
import { ContextMenu } from '@/components/layout/ContextMenu';
import { AutoMepModal } from '@/components/layout/AutoMepModal';
import { UpdateBanner } from '@/components/layout/UpdateBanner';
import { Canvas2D } from '@/components/viewport2d/Canvas2D';
import { CalibrationModal } from '@/components/viewport2d/CalibrationModal';
import { Scene3D } from '@/components/viewport3d/Scene3D';
import { CompliancePanel } from '@/components/modules/CompliancePanel';
import { BomPanel } from '@/components/modules/BomPanel';
import { PriceListPanel } from '@/components/modules/PriceListPanel';
import { WallElevationModal } from '@/components/modules/WallElevationModal';
import { VariantCompareModal } from '@/components/modules/VariantCompareModal';
import { CompanyProfileModal } from '@/components/modules/CompanyProfileModal';
import { ExportDrawingsModal } from '@/components/modules/ExportDrawingsModal';
import {
  hasSavedV2Project,
  loadDefaultHouseProject,
  useProjectStore,
} from '@/store/useProjectStore';
import {
  BUILTIN_DEMO_CONFIG_ID,
  ensureSeededConfigurations,
  getSavedActiveConfigId,
} from '@/services/configStore';
import { useUiStore } from '@/store/useUiStore';
import {
  copySelection,
  cutSelection,
  deleteSelection,
  duplicateSelection,
  isEditingText,
  nudgeSelection,
  pasteFromClipboard,
  redoProject,
  rotateSelectedFurniture,
  undoProject,
} from '@/services/editorActions';
import type { EditorTool } from '@/types/tools';

const TOOL_SHORTCUTS: Record<string, EditorTool> = {
  v: 'select',
  k: 'calibrate',
  w: 'wall',
  d: 'door',
  i: 'window',
  r: 'room',
  n: 'mep_node',
  p: 'mep_route',
  a: 'furniture',
  m: 'measure',
  c: 'site_note',
};

export function App() {
  const activeTab = useUiStore((s) => s.activeTab);
  const viewMode = useUiStore((s) => s.viewMode);
  const presentationMode = useUiStore((s) => s.presentationMode);
  const notify = useUiStore((s) => s.notify);

  // Seed IndexedDB with the bundled welcome demo & smart auto-load
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await ensureSeededConfigurations();
        if (cancelled) return;
        const ui = useUiStore.getState();
        ui.setConfigurations(list);
        const savedActiveId = getSavedActiveConfigId();
        const validActiveId = list.some((c) => c.id === savedActiveId)
          ? savedActiveId
          : (list[0]?.id ?? BUILTIN_DEMO_CONFIG_ID);
        ui.setActiveConfigId(validActiveId);
      } catch {
        // Ignore IndexedDB seed errors in restricted environments
      }

      if (cancelled) return;

      if (hasSavedV2Project()) {
        const proj = useProjectStore.getState().project;
        if (proj.floors[0]) {
          useUiStore.getState().setActiveFloorId(proj.floors[0].id);
        }
        useUiStore.getState().setLastSavedProjectUpdatedAt(proj.meta.updatedAt);
        return;
      }

      const ok = await loadDefaultHouseProject();
      if (ok && !cancelled) {
        const proj = useProjectStore.getState().project;
        useUiStore.getState().setLastSavedProjectUpdatedAt(proj.meta.updatedAt);
        notify('Progetto dimostrativo "Bilocale Demo" caricato.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [notify]);

  // Draggable Split View divider state (percentage for left 2D pane)
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const [splitPercent, setSplitPercent] = useState(50);
  const [draggingSplit, setDraggingSplit] = useState(false);

  useEffect(() => {
    if (!draggingSplit) return;

    const onMouseMove = (e: MouseEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rawPct = ((e.clientX - rect.left) / rect.width) * 100;
      setSplitPercent(Math.max(25, Math.min(75, rawPct)));
    };

    const onMouseUp = () => {
      setDraggingSplit(false);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [draggingSplit]);

  // Centralized global CAD keyboard shortcuts (clipboard, undo/redo, delete, rotate, nudge, view & tool hotkeys)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ui = useUiStore.getState();
      if (ui.walkMode3D) return;

      // Read-only Presentation Mode: block ALL editing hotkeys; Esc exits cleanly
      if (ui.presentationMode) {
        if (e.key === 'Escape') {
          e.preventDefault();
          ui.exitPresentationMode();
        }
        return;
      }

      // Escape always works to close overlays/modals (NumericInput stops propagation when canceling edits)
      if (e.key === 'Escape') {
        if (ui.contextMenu) {
          e.preventDefault();
          ui.closeContextMenu();
          return;
        }
        if (ui.autoTraceActive) {
          e.preventDefault();
          ui.closeAutoTrace();
          return;
        }
        if (ui.exportDrawingsModalOpen) {
          e.preventDefault();
          ui.setExportDrawingsModalOpen(false);
          return;
        }
        if (ui.shortcutsModalOpen) {
          e.preventDefault();
          ui.setShortcutsModalOpen(false);
          return;
        }
        // In 3D-only mode (no Canvas2D mounted), Escape also cancels tool or clears selection
        if (ui.viewMode === '3d' && !isEditingText(e)) {
          if (ui.activeTool !== 'select') {
            ui.setActiveTool('select');
          } else if (ui.selection) {
            ui.setSelection(null);
          }
        }
        return;
      }

      // Guardrail: never hijack shortcuts when editing text/numeric inputs
      if (isEditingText(e)) return;

      const mod = e.ctrlKey || e.metaKey;
      const lower = e.key.toLowerCase();

      // ? toggles ShortcutsModal
      if (!mod && !e.altKey && e.key === '?') {
        e.preventDefault();
        ui.setShortcutsModalOpen(!ui.shortcutsModalOpen);
        return;
      }

      if (mod && lower === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redoProject();
        } else {
          undoProject();
        }
        return;
      }

      if (mod && lower === 'y') {
        e.preventDefault();
        redoProject();
        return;
      }

      if (ui.activeTab !== 'project') return;

      if (mod && lower === 'c') {
        if (copySelection()) {
          e.preventDefault();
        }
        return;
      }

      if (mod && lower === 'x') {
        if (cutSelection()) {
          e.preventDefault();
        }
        return;
      }

      if (mod && lower === 'v') {
        const targetPt = ui.cursorInCanvas2D ? ui.cursorWorldCm : null;
        if (pasteFromClipboard(targetPt)) {
          e.preventDefault();
        }
        return;
      }

      if (mod && lower === 'd') {
        e.preventDefault();
        duplicateSelection();
        return;
      }

      // Rotation (R = +90°, Shift+R = -90°, Alt+R = +15°, Alt+Shift+R = -15°)
      if (!mod && lower === 'r') {
        // Active 2D drag rotation is handled directly inside Canvas2D so position+rotation commit atomically
        if (ui.isDraggingFurniture2D) return;

        const delta = e.altKey ? (e.shiftKey ? -15 : 15) : e.shiftKey ? -90 : 90;

        if (ui.activeTool === 'furniture') {
          e.preventDefault();
          ui.rotatePlacement(delta);
          return;
        }

        if (
          (ui.activeTool === 'door' || ui.activeTool === 'window') &&
          ui.draft.openingType !== 'window' &&
          !e.shiftKey &&
          !e.altKey
        ) {
          e.preventDefault();
          ui.cycleOpeningSwingDirection();
          return;
        }

        if (
          ui.selection?.kind === 'furniture' &&
          (ui.activeTool === 'select' || ui.viewMode === '3d')
        ) {
          e.preventDefault();
          rotateSelectedFurniture(delta);
          return;
        }

        // Plain R with no furniture active switches to Room tool
        if (!e.shiftKey && !e.altKey) {
          ui.setActiveTool('room');
        }
        return;
      }

      // Delete / Backspace removes selected element in Select mode (or 3D view)
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        ui.selection &&
        (ui.activeTool === 'select' || ui.viewMode === '3d')
      ) {
        if (deleteSelection()) {
          e.preventDefault();
        }
        return;
      }

      // Arrow keys: fine nudge (5 cm, or 1 cm with Shift) with Undo grouping
      if (
        !mod &&
        !e.altKey &&
        ui.selection &&
        (ui.activeTool === 'select' || ui.viewMode === '3d') &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        const step = e.shiftKey ? 1 : 5;
        const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
        const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
        if (nudgeSelection(dx, dy)) {
          e.preventDefault();
        }
        return;
      }

      // F: Fit view to model (2D + 3D)
      if (!mod && !e.altKey && !e.shiftKey && lower === 'f') {
        e.preventDefault();
        ui.triggerResetView();
        return;
      }

      // Single-letter tool hotkeys
      if (!mod && !e.altKey && !e.shiftKey) {
        const mappedTool = TOOL_SHORTCUTS[lower];
        if (mappedTool) {
          ui.setActiveTool(mappedTool);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (presentationMode) {
    return (
      <div className="relative h-screen w-screen overflow-hidden bg-canvas-bg text-ink-primary">
        <Scene3D />
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-canvas-bg text-ink-primary">
      <TopBar />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {activeTab === 'project' && <LeftToolbar />}

        <main className="relative flex flex-1 min-w-0 min-h-0 overflow-hidden">
          {activeTab === 'project' && (
            <>
              {viewMode === '2d' && <Canvas2D />}
              {viewMode === '3d' && <Scene3D />}
              {viewMode === 'split' && (
                <div
                  ref={splitContainerRef}
                  className={`flex h-full w-full ${draggingSplit ? 'select-none cursor-col-resize' : ''}`}
                >
                  <div
                    style={{ width: `${splitPercent}%` }}
                    className={`h-full min-w-0 ${draggingSplit ? 'pointer-events-none' : ''}`}
                  >
                    <Canvas2D />
                  </div>

                  {/* Draggable CAD vertical splitter */}
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Ridimensiona pannelli 2D e 3D"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setDraggingSplit(true);
                    }}
                    onDoubleClick={() => setSplitPercent(50)}
                    title="Trascina per ridimensionare (doppio click per 50/50)"
                    className={`group relative z-30 flex w-1.5 shrink-0 cursor-col-resize items-center justify-center border-x border-canvas-border bg-canvas-panel transition-colors hover:bg-canvas-borderStrong ${
                      draggingSplit ? 'bg-ink-primary border-ink-primary' : ''
                    }`}
                  >
                    <div
                      className={`h-8 w-0.5 rounded-full transition-colors ${
                        draggingSplit
                          ? 'bg-white'
                          : 'bg-ink-muted group-hover:bg-ink-primary'
                      }`}
                    />
                  </div>

                  <div
                    style={{ width: `${100 - splitPercent}%` }}
                    className={`h-full min-w-0 ${draggingSplit ? 'pointer-events-none' : ''}`}
                  >
                    <Scene3D />
                  </div>
                </div>
              )}
            </>
          )}

          {activeTab === 'bom' && <BomPanel />}

          {activeTab === 'compliance' && <CompliancePanel />}

          {activeTab === 'pricelist' && <PriceListPanel />}
        </main>

        {activeTab === 'project' && <RightInspector />}
      </div>

      <StatusBar />
      <ContextMenu />
      <CalibrationModal />
      <ShortcutsModal />
      <AutoMepModal />
      <WallElevationModal />
      <VariantCompareModal />
      <CompanyProfileModal />
      <ExportDrawingsModal />
      <UpdateBanner />
    </div>
  );
}
