import { useEffect, useRef, useState } from 'react';
import { TopBar } from '@/components/layout/TopBar';
import { LeftToolbar } from '@/components/layout/LeftToolbar';
import { RightInspector } from '@/components/layout/RightInspector';
import { StatusBar } from '@/components/layout/StatusBar';
import { ShortcutsModal } from '@/components/layout/ShortcutsModal';
import { AutoMepModal } from '@/components/layout/AutoMepModal';
import { UpdateBanner } from '@/components/layout/UpdateBanner';
import { Canvas2D } from '@/components/viewport2d/Canvas2D';
import { CalibrationModal } from '@/components/viewport2d/CalibrationModal';
import { Scene3D } from '@/components/viewport3d/Scene3D';
import { CompliancePanel } from '@/components/modules/CompliancePanel';
import { BomPanel } from '@/components/modules/BomPanel';
import { PriceListPanel } from '@/components/modules/PriceListPanel';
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
import { getActiveFloor } from '@/data/defaults';
import type { EditorTool } from '@/types/tools';

const TOOL_SHORTCUTS: Record<string, EditorTool> = {
  v: 'select',
  k: 'calibrate',
  w: 'wall',
  d: 'door',
  f: 'window',
  r: 'room',
  n: 'mep_node',
  p: 'mep_route',
  a: 'furniture',
  m: 'measure',
};

export function App() {
  const activeTab = useUiStore((s) => s.activeTab);
  const viewMode = useUiStore((s) => s.viewMode);
  const activeTool = useUiStore((s) => s.activeTool);
  const selection = useUiStore((s) => s.selection);
  const setSelection = useUiStore((s) => s.setSelection);
  const setActiveTool = useUiStore((s) => s.setActiveTool);

  const deleteWall = useProjectStore((s) => s.deleteWall);
  const deleteOpening = useProjectStore((s) => s.deleteOpening);
  const deleteRoom = useProjectStore((s) => s.deleteRoom);
  const deleteMepNode = useProjectStore((s) => s.deleteMepNode);
  const deleteMepRoute = useProjectStore((s) => s.deleteMepRoute);
  const addFurniture = useProjectStore((s) => s.addFurniture);
  const updateFurniture = useProjectStore((s) => s.updateFurniture);
  const deleteFurniture = useProjectStore((s) => s.deleteFurniture);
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

  // Global CAD keyboard shortcuts (Undo, Redo, Delete selection, tool hotkeys)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (useUiStore.getState().walkMode3D) return;
      const target = e.target;
      const inInput =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (inInput) return;
        e.preventDefault();
        if (e.shiftKey) {
          useProjectStore.temporal.getState().redo();
        } else {
          useProjectStore.temporal.getState().undo();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        if (inInput) return;
        e.preventDefault();
        useProjectStore.temporal.getState().redo();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        if (inInput) return;
        if (selection?.kind === 'furniture') {
          e.preventDefault();
          const proj = useProjectStore.getState().project;
          const floor = getActiveFloor(proj, useUiStore.getState().activeFloorId);
          const item = floor.furniture.find((f) => f.id === selection.id);
          if (item) {
            const newId = addFurniture({
              ...item,
              position: {
                x: item.position.x + 25,
                y: item.position.y + 25,
                z: item.position.z,
              },
            });
            setSelection({ kind: 'furniture', id: newId });
            notify(`Arredo "${item.name}" duplicato.`);
          }
        }
        return;
      }

      if (inInput) return;

      // Rotate selected furniture by +90° with R key
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'r' &&
        activeTool === 'select' &&
        selection?.kind === 'furniture'
      ) {
        e.preventDefault();
        const proj = useProjectStore.getState().project;
        const floor = getActiveFloor(proj, useUiStore.getState().activeFloorId);
        const item = floor.furniture.find((f) => f.id === selection.id);
        if (item) {
          updateFurniture(item.id, {
            rotation: { ...item.rotation, z: (item.rotation.z + 90) % 360 },
          });
        }
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selection && activeTool === 'select') {
        if (selection.kind === 'wall') {
          e.preventDefault();
          deleteWall(selection.id);
          setSelection(null);
          return;
        }
        if (selection.kind === 'opening') {
          e.preventDefault();
          deleteOpening(selection.id);
          setSelection(null);
          return;
        }
        if (selection.kind === 'room') {
          e.preventDefault();
          deleteRoom(selection.id);
          setSelection(null);
          return;
        }
        if (selection.kind === 'mep_node') {
          e.preventDefault();
          deleteMepNode(selection.id);
          setSelection(null);
          return;
        }
        if (selection.kind === 'mep_route') {
          e.preventDefault();
          deleteMepRoute(selection.id);
          setSelection(null);
          return;
        }
        if (selection.kind === 'furniture') {
          e.preventDefault();
          deleteFurniture(selection.id);
          setSelection(null);
          return;
        }
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const mappedTool = TOOL_SHORTCUTS[e.key.toLowerCase()];
        if (mappedTool) {
          setActiveTool(mappedTool);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTool,
    selection,
    deleteWall,
    deleteOpening,
    deleteRoom,
    deleteMepNode,
    deleteMepRoute,
    addFurniture,
    updateFurniture,
    deleteFurniture,
    setSelection,
    setActiveTool,
    notify,
  ]);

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
      <CalibrationModal />
      <ShortcutsModal />
      <AutoMepModal />
      <UpdateBanner />
    </div>
  );
}
