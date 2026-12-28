import { create } from 'zustand';
import type {
  FurnitureItem,
  MepNode,
  PhaseViewMode,
  Point2D,
  SwingDirection,
  Wall,
} from '@/types/project';
import {
  DEFAULT_AUTO_TRACE_PARAMS,
  type AutoTraceParams,
  type AutoTraceResult,
} from '@/engine/autoTrace';
import type { ProjectConfigSummary } from '@/services/configStore';
import { getSavedActiveConfigId } from '@/services/configStore';
import type {
  AppModuleTab,
  DraftToolSettings,
  EditorTool,
  OpeningPlacementMode,
  RenderQuality3D,
  RenderStyle3D,
  RoofMode3D,
  SelectionTarget,
  SnapKind,
  SnapSettings,
  ViewMode,
  WallDrawAlignment,
} from '@/types/tools';

export interface CalibrationSegment {
  start: Point2D;
  end: Point2D;
  distanceCm: number;
}

export type ClipboardPayload =
  | {
      kind: 'furniture';
      data: Omit<FurnitureItem, 'id'>;
      sourceFloorId: string;
      pasteCount: number;
      lastAnchorKey: string | null;
    }
  | {
      kind: 'mep_node';
      data: Omit<MepNode, 'id'>;
      sourceFloorId: string;
      pasteCount: number;
      lastAnchorKey: string | null;
    }
  | {
      kind: 'wall';
      data: Omit<Wall, 'id'>;
      sourceFloorId: string;
      pasteCount: number;
      lastAnchorKey: string | null;
    };

export type BomSubTab = 'bom' | 'warehouse' | 'pricelist' | 'openings' | 'shopping';
export type BomViewMode = 'internal' | 'client';

const BOM_VIEW_MODE_STORAGE_KEY = 'kantier.bomViewMode';

function readSavedBomViewMode(): BomViewMode {
  try {
    if (typeof localStorage === 'undefined') return 'internal';
    const raw = localStorage.getItem(BOM_VIEW_MODE_STORAGE_KEY);
    return raw === 'client' ? 'client' : 'internal';
  } catch {
    return 'internal';
  }
}

export interface ContextMenuState {
  x: number;
  y: number;
  target: SelectionTarget | null;
  worldPoint2D?: Point2D | null;
  source: '2d' | '3d';
}

export interface UiStore {
  activeTool: EditorTool;
  viewMode: ViewMode;
  activeTab: AppModuleTab;
  activeFloorId: string;
  selection: SelectionTarget | null;

  snap: SnapSettings;
  draft: DraftToolSettings;
  wallDrawAlignment: WallDrawAlignment;
  openingPlacementMode: OpeningPlacementMode;
  openingSwingDirection: SwingDirection;

  // Live 2D viewport feedback
  cursorWorldCm: Point2D | null;
  cursorInCanvas2D: boolean;
  activeSnapKind: SnapKind;
  zoomPercent: number;
  resetViewCounter: number;
  showGhostFloor2D: boolean;
  showDynamicRulers: boolean;
  showAutoDimensions: boolean;
  showSiteNotes: boolean;
  showOpeningCodes: boolean;
  phaseView: PhaseViewMode;
  exportDrawingsModalOpen: boolean;
  focusTargetRequest: { floorId?: string; target: SelectionTarget; seq: number } | null;
  wallElevationTarget: { floorId: string; wallId: string; side?: 'A' | 'B' } | null;
  bomSubTab: BomSubTab;
  bomViewMode: BomViewMode;
  companyProfileModalOpen: boolean;
  variantCompareOpen: boolean;

  // Read-only Client Presentation Mode (strictly session-only, never persisted)
  presentationMode: boolean;
  activeSavedViewId: string | null;
  prePresentationSnapshot: {
    viewMode: ViewMode;
    activeTab: AppModuleTab;
    showFloorplan3D: boolean;
    showMepLabels3D: boolean;
    xrayEnabled: boolean;
  } | null;

  // Placement rotation, clipboard, context menu & inspector focus
  placementRotation: number;
  isDraggingFurniture2D: boolean;
  clipboard: ClipboardPayload | null;
  contextMenu: ContextMenuState | null;
  inspectorFocusCounter: number;

  // 2-point floorplan calibration modal state
  pendingCalibration: CalibrationSegment | null;

  // Offline auto-trace preview session (transient, never persisted)
  autoTraceActive: boolean;
  autoTraceParams: AutoTraceParams;
  autoTraceResult: AutoTraceResult | null;
  autoTraceBusy: boolean;

  // 3D X-Ray & viewport state
  xrayEnabled: boolean;
  xrayOpacity: number;
  xrayWireframe: boolean;
  showFloorplan3D: boolean;
  showAllFloors3D: boolean;
  transformMode3D: 'translate' | 'rotate';
  checkFurnitureClashes: boolean;
  showMepLabels3D: boolean;
  highlightWallChases: boolean;
  showRadiant3D: boolean;
  renderQuality: RenderStyle3D;
  renderQuality3D: RenderQuality3D;
  roofMode3D: RoofMode3D;
  renderMode3D: boolean;
  renderSunTimeHours: number;
  renderIndoorLights: boolean;
  preRenderSnapshot: {
    renderQuality?: RenderStyle3D;
    roofMode3D: RoofMode3D;
    xrayEnabled: boolean;
    highlightWallChases: boolean;
    showRadiant3D: boolean;
    showFloorplan3D: boolean;
    showAllFloors3D: boolean;
    showMepLabels3D: boolean;
  } | null;
  walkMode3D: boolean;
  preWalkSnapshot: { showAllFloors3D: boolean; xrayEnabled: boolean } | null;
  openDoorIds: Record<string, boolean>;
  hoveredDoorId: string | null;
  shortcutsModalOpen: boolean;
  autoMepModalOpen: boolean;
  resetCamera3DCounter: number;
  invalidate3DCounter: number;

  // Configuration / Variant Manager state
  configurations: ProjectConfigSummary[];
  activeConfigId: string;
  lastSavedProjectUpdatedAt: string | null;

  // Status banner notification
  notification: { text: string; tone: 'info' | 'warn' | 'error' } | null;

  setActiveTool: (tool: EditorTool) => void;
  setViewMode: (mode: ViewMode) => void;
  setActiveTab: (tab: AppModuleTab) => void;
  setActiveFloorId: (floorId: string) => void;
  setSelection: (selection: SelectionTarget | null) => void;

  updateSnap: (patch: Partial<SnapSettings>) => void;
  updateDraft: (patch: Partial<DraftToolSettings>) => void;
  setWallDrawAlignment: (alignment: WallDrawAlignment) => void;
  cycleWallDrawAlignment: () => void;
  setOpeningPlacementMode: (mode: OpeningPlacementMode) => void;
  toggleOpeningPlacementMode: () => void;
  setOpeningSwingDirection: (swing: SwingDirection) => void;
  cycleOpeningSwingDirection: () => void;

  setCursorFeedback: (point: Point2D | null, snapKind: SnapKind) => void;
  setCursorInCanvas2D: (inside: boolean) => void;
  setZoomPercent: (zoomPercent: number) => void;
  triggerResetView: () => void;
  setShowGhostFloor2D: (show: boolean) => void;
  setShowDynamicRulers: (show: boolean) => void;
  toggleDynamicRulers: () => void;
  setShowAutoDimensions: (show: boolean) => void;
  toggleAutoDimensions: () => void;
  setShowSiteNotes: (show: boolean) => void;
  toggleSiteNotes: () => void;
  setShowOpeningCodes: (show: boolean) => void;
  toggleOpeningCodes: () => void;
  setPhaseView: (mode: PhaseViewMode) => void;
  setExportDrawingsModalOpen: (open: boolean) => void;
  requestFocusTarget: (target: SelectionTarget, floorId?: string) => void;
  openWallElevation: (floorId: string, wallId: string, side?: 'A' | 'B') => void;
  closeWallElevation: () => void;
  setBomSubTab: (tab: BomSubTab) => void;
  setBomViewMode: (mode: BomViewMode) => void;
  setCompanyProfileModalOpen: (open: boolean) => void;
  setVariantCompareOpen: (open: boolean) => void;
  enterPresentationMode: () => void;
  exitPresentationMode: () => void;
  setActiveSavedViewId: (id: string | null) => void;

  setPlacementRotation: (deg: number) => void;
  rotatePlacement: (deltaDeg: number) => void;
  setDraggingFurniture2D: (dragging: boolean) => void;
  setClipboard: (payload: ClipboardPayload | null) => void;
  openContextMenu: (menu: ContextMenuState) => void;
  closeContextMenu: () => void;
  triggerInspectorFocus: () => void;

  setPendingCalibration: (seg: CalibrationSegment | null) => void;

  openAutoTrace: () => void;
  closeAutoTrace: () => void;
  updateAutoTraceParams: (patch: Partial<AutoTraceParams>) => void;
  setAutoTraceResult: (result: AutoTraceResult | null) => void;
  setAutoTraceBusy: (busy: boolean) => void;

  setXrayEnabled: (enabled: boolean) => void;
  setXrayOpacity: (opacity: number) => void;
  setXrayWireframe: (wireframe: boolean) => void;
  setShowFloorplan3D: (show: boolean) => void;
  setShowAllFloors3D: (show: boolean) => void;
  setTransformMode3D: (mode: 'translate' | 'rotate') => void;
  setCheckFurnitureClashes: (enabled: boolean) => void;
  setShowMepLabels3D: (show: boolean) => void;
  setHighlightWallChases: (highlight: boolean) => void;
  setShowRadiant3D: (show: boolean) => void;
  setRenderQuality: (quality: RenderStyle3D) => void;
  toggleRenderQuality: () => void;
  setRenderQuality3D: (quality: RenderQuality3D) => void;
  setRoofMode3D: (mode: RoofMode3D) => void;
  setRenderMode3D: (enabled: boolean) => void;
  setRenderSunTimeHours: (hours: number) => void;
  setRenderIndoorLights: (enabled: boolean) => void;
  enterWalkMode3D: () => void;
  exitWalkMode3D: () => void;
  toggleWalkDoor: (openingId: string) => void;
  setHoveredDoorId: (id: string | null) => void;
  resetWalkDoors: () => void;
  setShortcutsModalOpen: (open: boolean) => void;
  setAutoMepModalOpen: (open: boolean) => void;
  triggerResetCamera3D: () => void;
  triggerInvalidate3D: () => void;

  setConfigurations: (configs: ProjectConfigSummary[]) => void;
  setActiveConfigId: (id: string) => void;
  setLastSavedProjectUpdatedAt: (ts: string | null) => void;

  notify: (text: string, tone?: 'info' | 'warn' | 'error') => void;
  clearNotification: () => void;
}

let notifyTimer: number | null = null;

const RENDER_QUALITY_STORAGE_KEY = 'kantier.renderQuality3d';
const DYNAMIC_RULERS_STORAGE_KEY = 'kantier.showDynamicRulers';
const AUTO_DIMENSIONS_STORAGE_KEY = 'kantier.showAutoDimensions';
const SITE_NOTES_STORAGE_KEY = 'kantier.showSiteNotes';
const OPENING_CODES_STORAGE_KEY = 'kantier.showOpeningCodes';
const WALL_DRAW_ALIGNMENT_STORAGE_KEY = 'kantier.wallDrawAlignment';
const OPENING_PLACEMENT_MODE_STORAGE_KEY = 'kantier.openingPlacementMode';

const OPENING_SWING_CYCLE: readonly SwingDirection[] = [
  'left_in',
  'right_in',
  'right_out',
  'left_out',
];

function readSavedOpeningPlacementMode(): OpeningPlacementMode {
  if (typeof window === 'undefined') return 'two-point';
  try {
    const raw = window.localStorage.getItem(OPENING_PLACEMENT_MODE_STORAGE_KEY);
    return raw === 'fixed' ? 'fixed' : 'two-point';
  } catch {
    return 'two-point';
  }
}

function persistOpeningPlacementMode(mode: OpeningPlacementMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(OPENING_PLACEMENT_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function readSavedWallDrawAlignment(): WallDrawAlignment {
  if (typeof window === 'undefined') return 'center';
  try {
    const raw = window.localStorage.getItem(WALL_DRAW_ALIGNMENT_STORAGE_KEY);
    if (raw === 'left' || raw === 'center' || raw === 'right') return raw;
    return 'center';
  } catch {
    return 'center';
  }
}

function persistWallDrawAlignment(alignment: WallDrawAlignment): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WALL_DRAW_ALIGNMENT_STORAGE_KEY, alignment);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function readSavedBool(key: string, defaultVal: boolean): boolean {
  if (typeof window === 'undefined') return defaultVal;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return defaultVal;
    return raw === 'true';
  } catch {
    return defaultVal;
  }
}

function persistBool(key: string, val: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, val ? 'true' : 'false');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function readSavedRenderQuality(): RenderStyle3D {
  if (typeof window === 'undefined') return 'simple';
  try {
    const raw = window.localStorage.getItem(RENDER_QUALITY_STORAGE_KEY);
    return raw === 'realistic' ? 'realistic' : 'simple';
  } catch {
    return 'simple';
  }
}

function persistRenderQuality(quality: RenderStyle3D): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RENDER_QUALITY_STORAGE_KEY, quality);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export const useUiStore = create<UiStore>((set) => ({
  activeTool: 'select',
  viewMode: 'split',
  activeTab: 'project',
  activeFloorId: 'floor_pt',
  selection: null,

  snap: {
    enabled: true,
    grid: true,
    gridSizeCm: 10,
    ortho: true,
    endpoints: true,
    midpoints: true,
  },

  draft: {
    wallType: 'load_bearing',
    wallThicknessCm: 30,
    wallHeightCm: 270,
    openingType: 'door',
    openingWidthCm: 80,
    openingHeightCm: 210,
    openingSillCm: 0,
    roomType: 'living',
    roomCeilingCm: 270,
    mepNodeLayer: 'electrical',
    mepNodeSubtype: 'socket_503',
    mepNodeZCm: 30,
    mepNodeCircuit: 'P1 Prese',
    mepRouteMode: 'node_to_node',
    mepRouteProfile: 'floor',
    mepRouteLayer: 'electrical',
    mepRouteMaterial: 'corrugated_pvc_20',
    mepRouteDiameterMm: 20,
    mepRouteZCm: 5,
    mepRouteCircuit: 'P1 Prese',
    furniturePresetKey: 'sofa_linear',
    furnitureVariantIndex: 1,
    furnitureWidthCm: 210,
    furnitureDepthCm: 95,
    furnitureHeightCm: 82,
    furnitureZCm: 0,
  },

  wallDrawAlignment: readSavedWallDrawAlignment(),
  openingPlacementMode: readSavedOpeningPlacementMode(),
  openingSwingDirection: 'left_in',

  cursorWorldCm: null,
  cursorInCanvas2D: false,
  activeSnapKind: 'none',
  zoomPercent: 100,
  resetViewCounter: 0,
  showGhostFloor2D: false,
  showDynamicRulers: readSavedBool(DYNAMIC_RULERS_STORAGE_KEY, true),
  showAutoDimensions: readSavedBool(AUTO_DIMENSIONS_STORAGE_KEY, false),
  showSiteNotes: readSavedBool(SITE_NOTES_STORAGE_KEY, true),
  showOpeningCodes: readSavedBool(OPENING_CODES_STORAGE_KEY, false),
  phaseView: 'proposed',
  exportDrawingsModalOpen: false,
  focusTargetRequest: null,
  wallElevationTarget: null,
  bomSubTab: 'bom',
  bomViewMode: readSavedBomViewMode(),
  companyProfileModalOpen: false,
  variantCompareOpen: false,
  presentationMode: false,
  activeSavedViewId: null,
  prePresentationSnapshot: null,

  placementRotation: 0,
  isDraggingFurniture2D: false,
  clipboard: null,
  contextMenu: null,
  inspectorFocusCounter: 0,

  pendingCalibration: null,

  autoTraceActive: false,
  autoTraceParams: { ...DEFAULT_AUTO_TRACE_PARAMS },
  autoTraceResult: null,
  autoTraceBusy: false,

  xrayEnabled: false,
  xrayOpacity: 0.25,
  xrayWireframe: false,
  showFloorplan3D: true,
  showAllFloors3D: true,
  transformMode3D: 'translate',
  checkFurnitureClashes: true,
  showMepLabels3D: true,
  highlightWallChases: false,
  showRadiant3D: false,
  renderQuality: readSavedRenderQuality(),
  renderQuality3D: 'normal',
  roofMode3D: 'auto',
  renderMode3D: false,
  renderSunTimeHours: 15.5,
  renderIndoorLights: true,
  preRenderSnapshot: null,
  walkMode3D: false,
  preWalkSnapshot: null,
  openDoorIds: {},
  hoveredDoorId: null,
  shortcutsModalOpen: false,
  autoMepModalOpen: false,
  resetCamera3DCounter: 0,
  invalidate3DCounter: 0,

  configurations: [],
  activeConfigId: getSavedActiveConfigId(),
  lastSavedProjectUpdatedAt: null,

  notification: null,

  setActiveTool: (tool) =>
    set((state) => {
      const nextPlacementRot = tool === 'furniture' ? state.placementRotation : 0;
      // Automatically synchronize opening draft presets when switching between door and window tools
      if (tool === 'door') {
        return {
          activeTool: tool,
          placementRotation: 0,
          draft: {
            ...state.draft,
            openingType: 'door',
            openingWidthCm: 80,
            openingHeightCm: 210,
            openingSillCm: 0,
          },
        };
      }
      if (tool === 'window') {
        return {
          activeTool: tool,
          placementRotation: 0,
          draft: {
            ...state.draft,
            openingType: 'window',
            openingWidthCm: 120,
            openingHeightCm: 130,
            openingSillCm: 100,
          },
        };
      }
      return { activeTool: tool, placementRotation: nextPlacementRot };
    }),

  setViewMode: (viewMode) => set({ viewMode, contextMenu: null }),
  setActiveTab: (activeTab) => set({ activeTab, contextMenu: null }),
  setActiveFloorId: (activeFloorId) =>
    set({ activeFloorId, selection: null, contextMenu: null }),
  setSelection: (selection) =>
    set((state) => (state.presentationMode && selection !== null ? state : { selection })),

  updateSnap: (patch) =>
    set((state) => ({
      snap: { ...state.snap, ...patch },
    })),

  updateDraft: (patch) =>
    set((state) => {
      const presetChanged =
        patch.furniturePresetKey !== undefined &&
        patch.furniturePresetKey !== state.draft.furniturePresetKey;
      return {
        draft: { ...state.draft, ...patch },
        ...(presetChanged ? { placementRotation: 0 } : {}),
      };
    }),

  setWallDrawAlignment: (wallDrawAlignment) => {
    persistWallDrawAlignment(wallDrawAlignment);
    set({ wallDrawAlignment });
  },

  cycleWallDrawAlignment: () =>
    set((state) => {
      // Filo SX -> Centro -> Filo DX -> Filo SX
      const next: WallDrawAlignment =
        state.wallDrawAlignment === 'left'
          ? 'center'
          : state.wallDrawAlignment === 'center'
            ? 'right'
            : 'left';
      persistWallDrawAlignment(next);
      return { wallDrawAlignment: next };
    }),

  setOpeningPlacementMode: (openingPlacementMode) => {
    persistOpeningPlacementMode(openingPlacementMode);
    set({ openingPlacementMode });
  },

  toggleOpeningPlacementMode: () =>
    set((state) => {
      const next: OpeningPlacementMode =
        state.openingPlacementMode === 'two-point' ? 'fixed' : 'two-point';
      persistOpeningPlacementMode(next);
      return { openingPlacementMode: next };
    }),

  setOpeningSwingDirection: (openingSwingDirection) => set({ openingSwingDirection }),

  cycleOpeningSwingDirection: () =>
    set((state) => {
      const idx = OPENING_SWING_CYCLE.indexOf(state.openingSwingDirection);
      const next = OPENING_SWING_CYCLE[(idx + 1) % OPENING_SWING_CYCLE.length] ?? 'left_in';
      return { openingSwingDirection: next };
    }),

  setCursorFeedback: (cursorWorldCm, activeSnapKind) =>
    set({ cursorWorldCm, activeSnapKind }),
  setCursorInCanvas2D: (cursorInCanvas2D) =>
    set((state) => (state.cursorInCanvas2D === cursorInCanvas2D ? state : { cursorInCanvas2D })),

  setZoomPercent: (zoomPercent) => set({ zoomPercent }),
  triggerResetView: () => set((state) => ({ resetViewCounter: state.resetViewCounter + 1 })),
  setShowGhostFloor2D: (showGhostFloor2D) => set({ showGhostFloor2D }),
  setShowDynamicRulers: (showDynamicRulers) => {
    persistBool(DYNAMIC_RULERS_STORAGE_KEY, showDynamicRulers);
    set({ showDynamicRulers });
  },
  toggleDynamicRulers: () =>
    set((state) => {
      const next = !state.showDynamicRulers;
      persistBool(DYNAMIC_RULERS_STORAGE_KEY, next);
      return { showDynamicRulers: next };
    }),
  setShowAutoDimensions: (showAutoDimensions) => {
    persistBool(AUTO_DIMENSIONS_STORAGE_KEY, showAutoDimensions);
    set({ showAutoDimensions });
  },
  toggleAutoDimensions: () =>
    set((state) => {
      const next = !state.showAutoDimensions;
      persistBool(AUTO_DIMENSIONS_STORAGE_KEY, next);
      return { showAutoDimensions: next };
    }),
  setPhaseView: (phaseView) =>
    set((state) => ({
      phaseView,
      invalidate3DCounter: state.invalidate3DCounter + 1,
    })),
  setExportDrawingsModalOpen: (exportDrawingsModalOpen) =>
    set({ exportDrawingsModalOpen }),
  setShowSiteNotes: (showSiteNotes) => {
    persistBool(SITE_NOTES_STORAGE_KEY, showSiteNotes);
    set({ showSiteNotes });
  },
  toggleSiteNotes: () =>
    set((state) => {
      const next = !state.showSiteNotes;
      persistBool(SITE_NOTES_STORAGE_KEY, next);
      return { showSiteNotes: next };
    }),
  setShowOpeningCodes: (showOpeningCodes) => {
    persistBool(OPENING_CODES_STORAGE_KEY, showOpeningCodes);
    set({ showOpeningCodes });
  },
  toggleOpeningCodes: () =>
    set((state) => {
      const next = !state.showOpeningCodes;
      persistBool(OPENING_CODES_STORAGE_KEY, next);
      return { showOpeningCodes: next };
    }),
  requestFocusTarget: (target, floorId) =>
    set((state) => ({
      focusTargetRequest: {
        target,
        floorId,
        seq: (state.focusTargetRequest?.seq ?? 0) + 1,
      },
    })),
  openWallElevation: (floorId, wallId, side) =>
    set({ wallElevationTarget: { floorId, wallId, side }, contextMenu: null }),
  closeWallElevation: () => set({ wallElevationTarget: null }),
  setBomSubTab: (bomSubTab) => set({ bomSubTab }),
  setBomViewMode: (bomViewMode) => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(BOM_VIEW_MODE_STORAGE_KEY, bomViewMode);
      }
    } catch {
      // Ignore storage errors
    }
    set({ bomViewMode });
  },
  setCompanyProfileModalOpen: (companyProfileModalOpen) =>
    set({ companyProfileModalOpen }),
  setVariantCompareOpen: (variantCompareOpen) => set({ variantCompareOpen }),
  enterPresentationMode: () =>
    set((state) => {
      if (state.presentationMode) return {};
      return {
        presentationMode: true,
        prePresentationSnapshot: {
          viewMode: state.viewMode,
          activeTab: state.activeTab,
          showFloorplan3D: state.showFloorplan3D,
          showMepLabels3D: state.showMepLabels3D,
          xrayEnabled: state.xrayEnabled,
        },
        viewMode: '3d',
        activeTab: 'project',
        activeTool: 'select',
        selection: null,
        contextMenu: null,
        wallElevationTarget: null,
        variantCompareOpen: false,
        shortcutsModalOpen: false,
        autoMepModalOpen: false,
        showFloorplan3D: false,
        showMepLabels3D: false,
        xrayEnabled: false,
      };
    }),
  exitPresentationMode: () => {
    try {
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    } catch {
      // Ignore fullscreen exit errors in restricted webviews
    }
    set((state) => {
      if (!state.presentationMode) return {};
      const snap = state.prePresentationSnapshot;
      return {
        presentationMode: false,
        walkMode3D: false,
        viewMode: snap?.viewMode ?? 'split',
        activeTab: snap?.activeTab ?? 'project',
        showFloorplan3D: snap?.showFloorplan3D ?? state.showFloorplan3D,
        showMepLabels3D: snap?.showMepLabels3D ?? state.showMepLabels3D,
        xrayEnabled: snap?.xrayEnabled ?? state.xrayEnabled,
        prePresentationSnapshot: null,
        openDoorIds: {},
        hoveredDoorId: null,
      };
    });
  },
  setActiveSavedViewId: (activeSavedViewId) => set({ activeSavedViewId }),

  setPlacementRotation: (deg) =>
    set({ placementRotation: ((Math.round(deg) % 360) + 360) % 360 }),
  rotatePlacement: (deltaDeg) =>
    set((state) => ({
      placementRotation: ((Math.round(state.placementRotation + deltaDeg) % 360) + 360) % 360,
    })),
  setDraggingFurniture2D: (isDraggingFurniture2D) => set({ isDraggingFurniture2D }),
  setClipboard: (clipboard) => set({ clipboard }),
  openContextMenu: (contextMenu) =>
    set((state) => (state.presentationMode ? state : { contextMenu })),
  closeContextMenu: () =>
    set((state) => (state.contextMenu === null ? state : { contextMenu: null })),
  triggerInspectorFocus: () =>
    set((state) => ({ inspectorFocusCounter: state.inspectorFocusCounter + 1 })),

  setPendingCalibration: (pendingCalibration) => set({ pendingCalibration }),

  setXrayEnabled: (xrayEnabled) => set({ xrayEnabled }),
  setXrayOpacity: (xrayOpacity) => set({ xrayOpacity: Math.max(0, Math.min(1, xrayOpacity)) }),
  setXrayWireframe: (xrayWireframe) => set({ xrayWireframe }),
  setShowFloorplan3D: (showFloorplan3D) => set({ showFloorplan3D }),
  setShowAllFloors3D: (showAllFloors3D) => set({ showAllFloors3D }),
  setTransformMode3D: (transformMode3D) => set({ transformMode3D }),
  setCheckFurnitureClashes: (checkFurnitureClashes) => set({ checkFurnitureClashes }),
  setShowMepLabels3D: (showMepLabels3D) => set({ showMepLabels3D }),
  setHighlightWallChases: (highlightWallChases) => set({ highlightWallChases }),
  setShowRadiant3D: (showRadiant3D) => set({ showRadiant3D }),
  setRenderQuality: (renderQuality) => {
    persistRenderQuality(renderQuality);
    set((state) => ({
      renderQuality,
      // Explicit user toggle overrides any automatic Render-mode revert
      preRenderSnapshot: state.preRenderSnapshot
        ? { ...state.preRenderSnapshot, renderQuality: undefined }
        : null,
    }));
  },
  toggleRenderQuality: () =>
    set((state) => {
      const next: RenderStyle3D = state.renderQuality === 'realistic' ? 'simple' : 'realistic';
      persistRenderQuality(next);
      return {
        renderQuality: next,
        preRenderSnapshot: state.preRenderSnapshot
          ? { ...state.preRenderSnapshot, renderQuality: undefined }
          : null,
      };
    }),
  setRenderQuality3D: (renderQuality3D) => set({ renderQuality3D }),
  setRoofMode3D: (roofMode3D) => set({ roofMode3D }),
  setRenderMode3D: (enabled) =>
    set((state) => {
      if (enabled === state.renderMode3D) return {};
      if (enabled) {
        return {
          renderMode3D: true,
          preRenderSnapshot: {
            renderQuality: state.renderQuality,
            roofMode3D: state.roofMode3D,
            xrayEnabled: state.xrayEnabled,
            highlightWallChases: state.highlightWallChases,
            showRadiant3D: state.showRadiant3D,
            showFloorplan3D: state.showFloorplan3D,
            showAllFloors3D: state.showAllFloors3D,
            showMepLabels3D: state.showMepLabels3D,
          },
          renderQuality: 'realistic',
          roofMode3D: 'on',
          showAllFloors3D: true,
          xrayEnabled: false,
          highlightWallChases: false,
          showRadiant3D: false,
          showFloorplan3D: false,
          showMepLabels3D: false,
        };
      }
      const snap = state.preRenderSnapshot;
      return {
        renderMode3D: false,
        renderQuality: snap?.renderQuality ?? state.renderQuality,
        roofMode3D: snap?.roofMode3D ?? state.roofMode3D,
        xrayEnabled: snap?.xrayEnabled ?? state.xrayEnabled,
        highlightWallChases: snap?.highlightWallChases ?? state.highlightWallChases,
        showRadiant3D: snap?.showRadiant3D ?? state.showRadiant3D,
        showFloorplan3D: snap?.showFloorplan3D ?? state.showFloorplan3D,
        showAllFloors3D: snap?.showAllFloors3D ?? state.showAllFloors3D,
        showMepLabels3D: snap?.showMepLabels3D ?? state.showMepLabels3D,
        preRenderSnapshot: null,
      };
    }),
  setRenderSunTimeHours: (hours) =>
    set({ renderSunTimeHours: Math.max(6, Math.min(21.5, hours)) }),
  setRenderIndoorLights: (renderIndoorLights) => set({ renderIndoorLights }),
  enterWalkMode3D: () =>
    set((state) => {
      if (state.walkMode3D) return {};
      return {
        walkMode3D: true,
        preWalkSnapshot: {
          showAllFloors3D: state.showAllFloors3D,
          xrayEnabled: state.xrayEnabled,
        },
        showAllFloors3D: true,
        xrayEnabled: false,
        selection: null,
        contextMenu: null,
        openDoorIds: {},
        hoveredDoorId: null,
      };
    }),
  exitWalkMode3D: () =>
    set((state) => {
      if (!state.walkMode3D) return {};
      return {
        walkMode3D: false,
        showAllFloors3D: state.preWalkSnapshot?.showAllFloors3D ?? state.showAllFloors3D,
        xrayEnabled: state.preWalkSnapshot?.xrayEnabled ?? state.xrayEnabled,
        preWalkSnapshot: null,
        openDoorIds: {},
        hoveredDoorId: null,
      };
    }),
  toggleWalkDoor: (openingId) =>
    set((state) => {
      const next = { ...state.openDoorIds };
      if (next[openingId]) {
        delete next[openingId];
      } else {
        next[openingId] = true;
      }
      return { openDoorIds: next };
    }),
  setHoveredDoorId: (hoveredDoorId) =>
    set((state) => (state.hoveredDoorId === hoveredDoorId ? state : { hoveredDoorId })),
  resetWalkDoors: () =>
    set((state) =>
      Object.keys(state.openDoorIds).length === 0 && state.hoveredDoorId === null
        ? state
        : { openDoorIds: {}, hoveredDoorId: null },
    ),
  setShortcutsModalOpen: (shortcutsModalOpen) => set({ shortcutsModalOpen }),
  setAutoMepModalOpen: (autoMepModalOpen) => set({ autoMepModalOpen }),
  triggerResetCamera3D: () =>
    set((state) => ({ resetCamera3DCounter: state.resetCamera3DCounter + 1 })),
  triggerInvalidate3D: () =>
    set((state) => ({ invalidate3DCounter: state.invalidate3DCounter + 1 })),

  openAutoTrace: () =>
    set((state) => ({
      autoTraceActive: true,
      autoTraceResult: null,
      autoTraceBusy: false,
      activeTab: 'project',
      viewMode: state.viewMode === '3d' ? '2d' : state.viewMode,
      activeTool: 'select',
      selection: null,
      contextMenu: null,
    })),
  closeAutoTrace: () =>
    set({
      autoTraceActive: false,
      autoTraceResult: null,
      autoTraceBusy: false,
    }),
  updateAutoTraceParams: (patch) =>
    set((state) => ({
      autoTraceParams: { ...state.autoTraceParams, ...patch },
    })),
  setAutoTraceResult: (autoTraceResult) => set({ autoTraceResult }),
  setAutoTraceBusy: (autoTraceBusy) => set({ autoTraceBusy }),

  setConfigurations: (configurations) => set({ configurations }),
  setActiveConfigId: (activeConfigId) => set({ activeConfigId }),
  setLastSavedProjectUpdatedAt: (lastSavedProjectUpdatedAt) =>
    set({ lastSavedProjectUpdatedAt }),

  notify: (text, tone = 'info') => {
    if (notifyTimer !== null) {
      window.clearTimeout(notifyTimer);
    }
    set({ notification: { text, tone } });
    notifyTimer = window.setTimeout(() => {
      set({ notification: null });
    }, 4000);
  },

  clearNotification: () => set({ notification: null }),
}));
