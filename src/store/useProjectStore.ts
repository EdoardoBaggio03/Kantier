import { create } from 'zustand';
import { temporal } from 'zundo';
import type {
  FloorLevel,
  FloorplanBackground,
  FloorUnderlay,
  FurnitureItem,
  KantierProject,
  LayerId,
  MepNode,
  MepRoute,
  Opening,
  Point2D,
  PriceListEntry,
  PriceListItem,
  ProjectPricingConfig,
  QuoteMetadata,
  Room,
  SavedView3D,
  SiteNote,
  TitleBlockMeta,
  UnitMode,
  VatRate,
  Wall,
  WarehouseConfig,
} from '@/types/project';
import {
  createDefaultPriceList,
  createEmptyFloorplan,
  createEmptyProject,
  migrateProject,
} from '@/data/defaults';
import { loadSavedDefaultPricing } from '@/engine/pricing';
import { createId, distance2D, wallLength } from '@/engine/geometry';
import { computeUnderlayCalibration } from '@/engine/underlayMath';
import type { NeighborWallEndpointAdjustment } from '@/engine/wallSnap';
import type { AutoTraceResult } from '@/engine/autoTrace';
import { useUiStore } from '@/store/useUiStore';

export const STORAGE_KEY_V2 = 'kantier_autosave_v2';

export function hasSavedV2Project(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_V2);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<KantierProject>;
    return Boolean(parsed && Array.isArray(parsed.floors) && parsed.floors.length > 0);
  } catch {
    return false;
  }
}

function loadInitialProject(): KantierProject {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_V2);
    if (raw) {
      return migrateProject(JSON.parse(raw));
    }
  } catch {
    // Fall back to empty project while default house loads asynchronously
  }
  return createEmptyProject();
}

function touch(project: KantierProject): KantierProject {
  return {
    ...project,
    meta: {
      ...project.meta,
      schemaVersion: 2,
      updatedAt: new Date().toISOString(),
    },
  };
}

function updateFloor(
  project: KantierProject,
  floorId: string | undefined,
  updater: (floor: FloorLevel) => FloorLevel,
): KantierProject {
  const targetId = floorId ?? useUiStore.getState().activeFloorId;
  const exists = project.floors.some((f) => f.id === targetId);
  const resolvedId = exists ? targetId : project.floors[0]?.id;
  return touch({
    ...project,
    floors: project.floors.map((f) => (f.id === resolvedId ? updater(f) : f)),
  });
}

export interface ProjectStore {
  project: KantierProject;

  // Project-level actions
  newProject: (name?: string) => void;
  loadProject: (project: unknown) => KantierProject;
  setProjectName: (name: string) => void;
  setUnit: (unit: UnitMode) => void;
  setHasGas: (hasGas: boolean) => void;
  setNorthAngle: (angleDeg: number) => void;
  updateTitleBlock: (patch: Partial<TitleBlockMeta>) => void;

  // Floorplan actions (on active floor)
  setFloorplan: (patch: Partial<FloorplanBackground>, floorId?: string) => void;
  clearFloorplan: (floorId?: string) => void;
  calibrateFloorplan: (p1: Point2D, p2: Point2D, realMeters: number, floorId?: string) => void;

  // Local IndexedDB Underlay actions (each atomic = 1 zundo Undo/Redo step)
  setFloorUnderlay: (underlay: FloorUnderlay, floorId?: string) => void;
  updateFloorUnderlay: (patch: Partial<FloorUnderlay>, floorId?: string) => void;
  removeFloorUnderlay: (floorId?: string) => void;
  calibrateFloorUnderlay: (p1: Point2D, p2: Point2D, realCm: number, floorId?: string) => void;
  /** Atomic single-undo action inserting auto-traced walls, openings, and rooms on one floor */
  applyAutoTraceResult: (
    floorId: string,
    result: AutoTraceResult,
    strategy: 'append' | 'replace',
  ) => { walls: number; openings: number; rooms: number };

  // Layer actions (shared across project)
  toggleLayerVisibility: (layerId: LayerId) => void;
  setLayerOpacity: (layerId: LayerId, opacity: number) => void;

  // Wall actions
  addWall: (wall: Omit<Wall, 'id'>, floorId?: string) => string;
  /** Atomic single-undo wall creation that also applies opening-safe corner trims to adjacent walls */
  addWallWithJoins: (
    wall: Omit<Wall, 'id'>,
    neighborAdjustments: NeighborWallEndpointAdjustment[],
    floorId?: string,
  ) => string;
  updateWall: (id: string, patch: Partial<Omit<Wall, 'id'>>, floorId?: string) => void;
  deleteWall: (id: string, floorId?: string) => void;

  // Opening actions
  addOpening: (opening: Omit<Opening, 'id'>, floorId?: string) => string;
  updateOpening: (id: string, patch: Partial<Omit<Opening, 'id'>>, floorId?: string) => void;
  deleteOpening: (id: string, floorId?: string) => void;

  // Room actions
  addRoom: (room: Omit<Room, 'id'>, floorId?: string) => string;
  updateRoom: (id: string, patch: Partial<Omit<Room, 'id'>>, floorId?: string) => void;
  deleteRoom: (id: string, floorId?: string) => void;
  /** Atomic single-undo action merging two rooms on the same floor (optionally removing thin dividing partitions) */
  mergeRooms: (
    primaryId: string,
    secondaryId: string,
    mergedPoints: Point2D[],
    options?: { removeWallIds?: string[]; floorId?: string },
  ) => void;

  // MEP actions
  addMepNode: (node: Omit<MepNode, 'id'>, floorId?: string) => string;
  addMepNodesBatch: (nodes: Omit<MepNode, 'id'>[], floorId?: string) => string[];
  /** Atomic single-undo action applying furniture-driven auto-MEP additions/removals across floors */
  applyAutoMepPlan: (
    floorChanges: {
      floorId: string;
      removeIds: string[];
      addNodes: Omit<MepNode, 'id'>[];
    }[],
  ) => void;
  updateMepNode: (id: string, patch: Partial<Omit<MepNode, 'id'>>, floorId?: string) => void;
  deleteMepNode: (id: string, floorId?: string) => void;
  addMepRoute: (route: Omit<MepRoute, 'id'>, floorId?: string) => string;
  updateMepRoute: (id: string, patch: Partial<Omit<MepRoute, 'id'>>, floorId?: string) => void;
  deleteMepRoute: (id: string, floorId?: string) => void;
  /** Atomic single-undo action replacing autoGenerated electrical nodes/routes on a floor */
  applyElectricalAutoRouting: (
    payload: {
      newNodes: MepNode[];
      newRoutes: MepRoute[];
      updatedNodeCircuits?: Record<string, string>;
    },
    floorId?: string,
  ) => void;
  clearAutoGeneratedElectrical: (floorId?: string) => void;
  /** Atomic single-undo action replacing autoGenerated plumbing routes on a floor */
  applyPlumbingAutoRouting: (
    payload: { newRoutes: MepRoute[] },
    floorId?: string,
  ) => void;
  clearAutoGeneratedPlumbing: (floorId?: string) => void;
  /** Atomic single-undo action replacing autoGenerated heating/radiant routes on a floor */
  applyHeatingAutoRouting: (
    payload: { newRoutes: MepRoute[] },
    floorId?: string,
  ) => void;
  clearAllAutoGenerated: (floorId?: string) => void;

  // Furniture actions
  addFurniture: (item: Omit<FurnitureItem, 'id'>, floorId?: string) => string;
  updateFurniture: (id: string, patch: Partial<Omit<FurnitureItem, 'id'>>, floorId?: string) => void;
  deleteFurniture: (id: string, floorId?: string) => void;

  // Price list & Pro pricing actions (atomic single-undo actions)
  updatePriceListItem: (id: string, patch: Partial<Omit<PriceListItem, 'id'>>) => void;
  addPriceListItem: (item: Omit<PriceListItem, 'id'>) => string;
  deletePriceListItem: (id: string) => void;
  resetPriceList: () => void;
  updateProjectPricing: (patch: Partial<ProjectPricingConfig>) => void;
  setProjectDefaultVat: (vatRate: VatRate) => void;
  setProjectDefaultMarkup: (markupPct: number, applyToAll?: boolean) => void;
  setCategoryVatRate: (category: string, vatRate: VatRate | null) => void;
  upsertPriceOverride: (code: string, patch: Partial<PriceListEntry>) => void;
  resetPriceOverride: (code: string) => void;
  applyPriceListOverrides: (
    overrides: Record<string, Partial<PriceListEntry>>,
    configPatch?: Partial<Omit<ProjectPricingConfig, 'overrides'>>,
  ) => void;
  resetProjectPricing: () => void;

  // Quote metadata & warehouse ordering config (atomic single-undo actions)
  updateQuoteMeta: (patch: Partial<QuoteMetadata>) => void;
  updateWarehouseConfig: (patch: Partial<WarehouseConfig>) => void;
  resetWarehouseConfig: () => void;

  // Site notes / inspection pins (atomic single-undo actions; photos stored locally in IndexedDB)
  addSiteNote: (note: Omit<SiteNote, 'id' | 'createdAt' | 'updatedAt'>) => string;
  updateSiteNote: (
    id: string,
    patch: Partial<Omit<SiteNote, 'id' | 'createdAt'>>,
  ) => void;
  deleteSiteNote: (id: string) => void;
  toggleSiteNoteStatus: (id: string) => void;

  // Saved 3D Views (atomic single-undo actions)
  addSavedView: (view: Omit<SavedView3D, 'id' | 'createdAt'>) => string;
  updateSavedView: (
    id: string,
    patch: Partial<Omit<SavedView3D, 'id' | 'createdAt'>>,
  ) => void;
  deleteSavedView: (id: string) => void;
}

export const useProjectStore = create<ProjectStore>()(
  temporal(
    (set) => ({
      project: loadInitialProject(),

      newProject: (name) => {
        const savedDefaultPricing = loadSavedDefaultPricing();
        const next = createEmptyProject(name ?? 'Nuovo Progetto Grezzo');
        if (savedDefaultPricing) {
          next.pricing = savedDefaultPricing;
        }
        set({ project: next });
        useUiStore.getState().setActiveFloorId(next.floors[0]!.id);
      },

      loadProject: (incoming) => {
        const migrated = touch(migrateProject(incoming));
        set({ project: migrated });
        useUiStore.getState().setActiveFloorId(migrated.floors[0]!.id);
        return migrated;
      },

      setProjectName: (name) =>
        set((state) => ({
          project: touch({
            ...state.project,
            meta: { ...state.project.meta, name },
          }),
        })),

      setUnit: (unit) =>
        set((state) => ({
          project: touch({
            ...state.project,
            meta: { ...state.project.meta, unit },
          }),
        })),

      setHasGas: (hasGas) =>
        set((state) => ({
          project: touch({
            ...state.project,
            meta: { ...state.project.meta, hasGas },
          }),
        })),

      setNorthAngle: (angleDeg) =>
        set((state) => {
          const normalized = Number.isFinite(angleDeg)
            ? ((Math.round(angleDeg * 10) / 10) % 360 + 360) % 360
            : 0;
          return {
            project: touch({
              ...state.project,
              northAngle: normalized,
            }),
          };
        }),

      updateTitleBlock: (patch) =>
        set((state) => ({
          project: touch({
            ...state.project,
            titleBlock: {
              ...(state.project.titleBlock ?? {}),
              ...patch,
            },
          }),
        })),

      setFloorplan: (patch, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            floorplan: { ...fl.floorplan, ...patch },
          })),
        })),

      clearFloorplan: (floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            floorplan: createEmptyFloorplan(),
          })),
        })),

      calibrateFloorplan: (p1, p2, realMeters, floorId) =>
        set((state) => {
          if (realMeters <= 0) return state;
          const distCm = distance2D(p1, p2);
          if (distCm < 1) return state;

          return {
            project: updateFloor(state.project, floorId, (fl) => {
              const fp = fl.floorplan;
              const currentCmPerPx = 100 / fp.pixelsPerMeter;
              const distImagePx = distCm / currentCmPerPx;
              const nextPixelsPerMeter = Math.max(5, Math.min(20_000, distImagePx / realMeters));
              const scaleFactor = fp.pixelsPerMeter / nextPixelsPerMeter;
              const nextOffsetX = p1.x - (p1.x - fp.offsetX) * scaleFactor;
              const nextOffsetY = p1.y - (p1.y - fp.offsetY) * scaleFactor;
              return {
                ...fl,
                floorplan: {
                  ...fp,
                  pixelsPerMeter: Math.round(nextPixelsPerMeter * 100) / 100,
                  offsetX: Math.round(nextOffsetX * 10) / 10,
                  offsetY: Math.round(nextOffsetY * 10) / 10,
                },
              };
            }),
          };
        }),

      setFloorUnderlay: (underlay, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            underlay,
          })),
        })),

      updateFloorUnderlay: (patch, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => {
            if (!fl.underlay) return fl;
            return {
              ...fl,
              underlay: { ...fl.underlay, ...patch },
            };
          }),
        })),

      removeFloorUnderlay: (floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => {
            if (!fl.underlay) return fl;
            const nextFloor: FloorLevel = { ...fl };
            delete nextFloor.underlay;
            return nextFloor;
          }),
        })),

      calibrateFloorUnderlay: (p1, p2, realCm, floorId) =>
        set((state) => {
          const targetId = floorId ?? useUiStore.getState().activeFloorId;
          const floor =
            state.project.floors.find((f) => f.id === targetId) ?? state.project.floors[0];
          if (!floor?.underlay) return state;
          const calibrated = computeUnderlayCalibration(floor.underlay, p1, p2, realCm);
          if (!calibrated) return state;
          return {
            project: updateFloor(state.project, floorId, (fl) => ({
              ...fl,
              underlay: calibrated,
            })),
          };
        }),

      applyAutoTraceResult: (floorId, result, strategy) => {
        const wallIdMap = new Map<string, string>();
        const newWalls: Wall[] = result.walls.map((w) => {
          const id = createId('wall');
          wallIdMap.set(w.tempId, id);
          return {
            id,
            start: { x: w.start.x, y: w.start.y },
            end: { x: w.end.x, y: w.end.y },
            thickness: w.thickness,
            height: w.height,
            type: w.type,
            phase: 'existing',
            material: 'white_plaster',
          };
        });

        const newOpenings: Opening[] = [];
        for (const op of result.openings) {
          const wallId = wallIdMap.get(op.wallTempId);
          if (!wallId) continue;
          newOpenings.push({
            id: createId('opn'),
            wallId,
            offsetFromStart: op.offsetFromStart,
            width: op.width,
            height: op.height,
            sillHeight: op.sillHeight,
            type: op.type,
            swingDirection: op.swingDirection,
            phase: 'existing',
          });
        }

        const newRooms: Room[] = result.rooms.map((r) => ({
          id: createId('room'),
          name: r.name,
          type: r.type,
          points: r.points.map((pt) => ({ x: pt.x, y: pt.y })),
          ceilingHeight: r.ceilingHeight,
        }));

        if (newWalls.length === 0 && newRooms.length === 0) {
          return { walls: 0, openings: 0, rooms: 0 };
        }

        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => {
            if (strategy === 'replace') {
              return {
                ...fl,
                walls: newWalls,
                openings: newOpenings,
                rooms: newRooms,
                mepNodes: fl.mepNodes.map((n) =>
                  n.wallId ? { ...n, wallId: undefined, normal: undefined } : n,
                ),
              };
            }
            return {
              ...fl,
              walls: [...fl.walls, ...newWalls],
              openings: [...fl.openings, ...newOpenings],
              rooms: [...fl.rooms, ...newRooms],
            };
          }),
        }));

        return {
          walls: newWalls.length,
          openings: newOpenings.length,
          rooms: newRooms.length,
        };
      },

      toggleLayerVisibility: (layerId) =>
        set((state) => ({
          project: {
            ...state.project,
            layers: {
              ...state.project.layers,
              [layerId]: {
                ...state.project.layers[layerId],
                visible: !state.project.layers[layerId].visible,
              },
            },
          },
        })),

      setLayerOpacity: (layerId, opacity) =>
        set((state) => ({
          project: {
            ...state.project,
            layers: {
              ...state.project.layers,
              [layerId]: {
                ...state.project.layers[layerId],
                opacity: Math.max(0.05, Math.min(1, opacity)),
              },
            },
          },
        })),

      addWall: (wallData, floorId) => {
        const id = createId('wall');
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            walls: [...fl.walls, { ...wallData, id }],
          })),
        }));
        return id;
      },

      addWallWithJoins: (wallData, neighborAdjustments, floorId) => {
        const id = createId('wall');
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => {
            if (neighborAdjustments.length === 0) {
              return {
                ...fl,
                walls: [...fl.walls, { ...wallData, id }],
              };
            }
            const adjByWall = new Map<string, NeighborWallEndpointAdjustment>();
            for (const adj of neighborAdjustments) {
              adjByWall.set(adj.wallId, adj);
            }
            const nextWalls = fl.walls.map((w) => {
              const adj = adjByWall.get(w.id);
              if (!adj) return w;
              return { ...w, [adj.endpoint]: adj.newPoint };
            });
            const wallById = new Map(nextWalls.map((w) => [w.id, w]));
            const nextOpenings = fl.openings.map((op) => {
              const adj = adjByWall.get(op.wallId);
              if (!adj) return op;
              const host = wallById.get(op.wallId);
              if (!host) return op;
              const wLen = wallLength(host);
              const halfW = op.width / 2;
              const shifted = op.offsetFromStart + adj.openingOffsetDelta;
              const clampedOffset = Math.max(
                halfW,
                Math.min(Math.max(halfW, wLen - halfW), shifted),
              );
              return { ...op, offsetFromStart: Math.round(clampedOffset * 10) / 10 };
            });
            return {
              ...fl,
              walls: [...nextWalls, { ...wallData, id }],
              openings: nextOpenings,
            };
          }),
        }));
        return id;
      },

      updateWall: (id, patch, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => {
            const nextWalls = fl.walls.map((w) => (w.id === id ? { ...w, ...patch } : w));
            const updatedWall = nextWalls.find((w) => w.id === id);
            const nextOpenings = updatedWall
              ? fl.openings.map((op) => {
                  if (op.wallId !== id) return op;
                  const wLen = wallLength(updatedWall);
                  const halfW = op.width / 2;
                  const clampedOffset = Math.max(
                    halfW,
                    Math.min(Math.max(halfW, wLen - halfW), op.offsetFromStart),
                  );
                  return { ...op, offsetFromStart: Math.round(clampedOffset * 10) / 10 };
                })
              : fl.openings;
            return { ...fl, walls: nextWalls, openings: nextOpenings };
          }),
        })),

      deleteWall: (id, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            walls: fl.walls.filter((w) => w.id !== id),
            openings: fl.openings.filter((o) => o.wallId !== id),
            mepNodes: fl.mepNodes.map((n) =>
              n.wallId === id ? { ...n, wallId: undefined, normal: undefined } : n,
            ),
          })),
        })),

      addOpening: (openingData, floorId) => {
        const id = createId('opn');
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            openings: [...fl.openings, { ...openingData, id }],
          })),
        }));
        return id;
      },

      updateOpening: (id, patch, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            openings: fl.openings.map((o) => (o.id === id ? { ...o, ...patch } : o)),
          })),
        })),

      deleteOpening: (id, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            openings: fl.openings.filter((o) => o.id !== id),
          })),
        })),

      addRoom: (roomData, floorId) => {
        const id = createId('room');
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            rooms: [...fl.rooms, { ...roomData, id }],
          })),
        }));
        return id;
      },

      updateRoom: (id, patch, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            rooms: fl.rooms.map((r) => (r.id === id ? { ...r, ...patch } : r)),
          })),
        })),

      deleteRoom: (id, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            rooms: fl.rooms.filter((r) => r.id !== id),
          })),
        })),

      mergeRooms: (primaryId, secondaryId, mergedPoints, options) =>
        set((state) => ({
          project: updateFloor(state.project, options?.floorId, (fl) => {
            if (primaryId === secondaryId) return fl;
            if (!fl.rooms.some((r) => r.id === primaryId) || !fl.rooms.some((r) => r.id === secondaryId)) {
              return fl;
            }

            // Safety guard: never remove load-bearing or structural walls (>= 25 cm)
            const requestedWallIds = new Set(options?.removeWallIds ?? []);
            const safeRemovedWallIds = new Set(
              fl.walls
                .filter(
                  (w) =>
                    requestedWallIds.has(w.id) &&
                    w.type !== 'load_bearing' &&
                    w.thickness <= 15,
                )
                .map((w) => w.id),
            );

            const nextRooms = fl.rooms
              .filter((r) => r.id !== secondaryId)
              .map((r) => (r.id === primaryId ? { ...r, points: mergedPoints } : r));

            const nextWalls =
              safeRemovedWallIds.size > 0
                ? fl.walls.filter((w) => !safeRemovedWallIds.has(w.id))
                : fl.walls;

            const nextOpenings =
              safeRemovedWallIds.size > 0
                ? fl.openings.filter((o) => !safeRemovedWallIds.has(o.wallId))
                : fl.openings;

            const nextMepNodes = fl.mepNodes.map((node) => {
              const remapRoom = node.roomId === secondaryId;
              const detachWall =
                node.wallId !== undefined && safeRemovedWallIds.has(node.wallId);
              if (!remapRoom && !detachWall) return node;
              return {
                ...node,
                ...(remapRoom ? { roomId: primaryId } : {}),
                ...(detachWall ? { wallId: undefined, normal: undefined } : {}),
              };
            });

            return {
              ...fl,
              rooms: nextRooms,
              walls: nextWalls,
              openings: nextOpenings,
              mepNodes: nextMepNodes,
            };
          }),
        })),

      addMepNode: (nodeData, floorId) => {
        const id = createId('mep');
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            mepNodes: [...fl.mepNodes, { ...nodeData, id }],
          })),
        }));
        return id;
      },

      addMepNodesBatch: (nodesData, floorId) => {
        if (nodesData.length === 0) return [];
        const withIds: MepNode[] = nodesData.map((n) => ({ ...n, id: createId('mep') }));
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            mepNodes: [...fl.mepNodes, ...withIds],
          })),
        }));
        return withIds.map((n) => n.id);
      },

      applyAutoMepPlan: (floorChanges) => {
        const nonEmpty = floorChanges.filter(
          (fc) => fc.removeIds.length > 0 || fc.addNodes.length > 0,
        );
        if (nonEmpty.length === 0) return;
        const changeMap = new Map(nonEmpty.map((fc) => [fc.floorId, fc]));
        set((state) => ({
          project: touch({
            ...state.project,
            floors: state.project.floors.map((fl) => {
              const change = changeMap.get(fl.id);
              if (!change) return fl;
              const removeSet = new Set(change.removeIds);
              const kept =
                removeSet.size > 0
                  ? fl.mepNodes.filter((n) => !removeSet.has(n.id))
                  : fl.mepNodes;
              const added: MepNode[] = change.addNodes.map((n) => ({
                ...n,
                id: createId('mep'),
              }));
              return {
                ...fl,
                mepNodes: [...kept, ...added],
              };
            }),
          }),
        }));
      },

      updateMepNode: (id, patch, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            mepNodes: fl.mepNodes.map((n) => {
              if (n.id !== id) return n;
              // Any manual user edit promotes an auto-generated node to a protected manual node
              const shouldPromoteToManual =
                n.autoGenerated && !('autoGenerated' in patch);
              if (shouldPromoteToManual) {
                const { autoGenerated: _ag, sourceFurnitureId: _sf, ...rest } = n;
                return { ...rest, ...patch };
              }
              return { ...n, ...patch };
            }),
          })),
        })),

      deleteMepNode: (id, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            mepNodes: fl.mepNodes.filter((n) => n.id !== id),
          })),
        })),

      addMepRoute: (routeData, floorId) => {
        const id = createId('rte');
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            mepRoutes: [...fl.mepRoutes, { ...routeData, id }],
          })),
        }));
        return id;
      },

      updateMepRoute: (id, patch, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            mepRoutes: fl.mepRoutes.map((r) => (r.id === id ? { ...r, ...patch } : r)),
          })),
        })),

      deleteMepRoute: (id, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            mepRoutes: fl.mepRoutes.filter((r) => r.id !== id),
          })),
        })),

      applyElectricalAutoRouting: (payload, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => {
            const preservedNodes = fl.mepNodes
              .filter(
                (n) => !(n.layer === 'electrical' && n.autoGenerated && !n.sourceFurnitureId),
              )
              .map((n) => {
                const autoCircuit = payload.updatedNodeCircuits?.[n.id];
                return autoCircuit && !n.circuit ? { ...n, circuit: autoCircuit } : n;
              });
            const preservedRoutes = fl.mepRoutes.filter(
              (r) => !(r.layer === 'electrical' && r.autoGenerated),
            );
            return {
              ...fl,
              mepNodes: [...preservedNodes, ...payload.newNodes],
              mepRoutes: [...preservedRoutes, ...payload.newRoutes],
            };
          }),
        })),

      clearAutoGeneratedElectrical: (floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            mepNodes: fl.mepNodes.filter(
              (n) => !(n.layer === 'electrical' && n.autoGenerated && !n.sourceFurnitureId),
            ),
            mepRoutes: fl.mepRoutes.filter((r) => !(r.layer === 'electrical' && r.autoGenerated)),
          })),
        })),

      applyPlumbingAutoRouting: (payload, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => {
            const preservedRoutes = fl.mepRoutes.filter(
              (r) => !(r.layer === 'plumbing' && r.autoGenerated),
            );
            return {
              ...fl,
              mepRoutes: [...preservedRoutes, ...payload.newRoutes],
            };
          }),
        })),

      clearAutoGeneratedPlumbing: (floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            mepNodes: fl.mepNodes.filter((n) => !(n.layer === 'plumbing' && n.autoGenerated)),
            mepRoutes: fl.mepRoutes.filter((r) => !(r.layer === 'plumbing' && r.autoGenerated)),
          })),
        })),

      applyHeatingAutoRouting: (payload, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => {
            const preservedRoutes = fl.mepRoutes.filter(
              (r) => !(r.layer === 'heating' && r.autoGenerated),
            );
            return {
              ...fl,
              mepRoutes: [...preservedRoutes, ...payload.newRoutes],
            };
          }),
        })),

      clearAllAutoGenerated: (floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            mepNodes: fl.mepNodes.filter((n) => !n.autoGenerated),
            mepRoutes: fl.mepRoutes.filter((r) => !r.autoGenerated),
          })),
        })),

      addFurniture: (itemData, floorId) => {
        const id = createId('frn');
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            furniture: [...fl.furniture, { ...itemData, id }],
          })),
        }));
        return id;
      },

      updateFurniture: (id, patch, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            furniture: fl.furniture.map((f) => (f.id === id ? { ...f, ...patch } : f)),
          })),
        })),

      deleteFurniture: (id, floorId) =>
        set((state) => ({
          project: updateFloor(state.project, floorId, (fl) => ({
            ...fl,
            furniture: fl.furniture.filter((f) => f.id !== id),
          })),
        })),

      updatePriceListItem: (id, patch) =>
        set((state) => ({
          project: touch({
            ...state.project,
            priceList: state.project.priceList.map((p) =>
              p.id === id ? { ...p, ...patch } : p,
            ),
          }),
        })),

      addPriceListItem: (item) => {
        const id = createId('pl');
        set((state) => ({
          project: touch({
            ...state.project,
            priceList: [...state.project.priceList, { ...item, id }],
          }),
        }));
        return id;
      },

      deletePriceListItem: (id) =>
        set((state) => ({
          project: touch({
            ...state.project,
            priceList: state.project.priceList.filter((p) => p.id !== id),
          }),
        })),

      resetPriceList: () =>
        set((state) => ({
          project: touch({
            ...state.project,
            priceList: createDefaultPriceList(),
            pricing: undefined,
          }),
        })),

      updateProjectPricing: (patch) =>
        set((state) => ({
          project: touch({
            ...state.project,
            pricing: {
              ...(state.project.pricing ?? {}),
              ...patch,
            },
          }),
        })),

      setProjectDefaultVat: (vatRate) =>
        set((state) => ({
          project: touch({
            ...state.project,
            pricing: {
              ...(state.project.pricing ?? {}),
              defaultVatRate: vatRate,
            },
          }),
        })),

      setProjectDefaultMarkup: (markupPct, applyToAll = false) =>
        set((state) => {
          const prev = state.project.pricing ?? {};
          let nextOverrides = prev.overrides;
          if (applyToAll && prev.overrides) {
            const cleaned: Record<string, Partial<PriceListEntry>> = {};
            for (const [code, ov] of Object.entries(prev.overrides)) {
              const { markupPct: _drop, ...rest } = ov;
              if (Object.keys(rest).length > 0) {
                cleaned[code] = rest;
              }
            }
            nextOverrides = Object.keys(cleaned).length > 0 ? cleaned : undefined;
          }
          return {
            project: touch({
              ...state.project,
              pricing: {
                ...prev,
                defaultMarkupPct: Math.max(0, markupPct),
                overrides: nextOverrides,
              },
            }),
          };
        }),

      setCategoryVatRate: (category, vatRate) =>
        set((state) => {
          const prev = state.project.pricing ?? {};
          const nextCatVat = { ...(prev.categoryVatRates ?? {}) };
          if (vatRate === null) {
            delete nextCatVat[category];
          } else {
            nextCatVat[category] = vatRate;
          }
          return {
            project: touch({
              ...state.project,
              pricing: {
                ...prev,
                categoryVatRates:
                  Object.keys(nextCatVat).length > 0 ? nextCatVat : undefined,
              },
            }),
          };
        }),

      upsertPriceOverride: (code, patch) =>
        set((state) => {
          const prev = state.project.pricing ?? {};
          const prevOv = prev.overrides?.[code] ?? {};
          const merged: Partial<PriceListEntry> = { ...prevOv, ...patch, code };
          return {
            project: touch({
              ...state.project,
              pricing: {
                ...prev,
                overrides: {
                  ...(prev.overrides ?? {}),
                  [code]: merged,
                },
              },
            }),
          };
        }),

      resetPriceOverride: (code) =>
        set((state) => {
          const prev = state.project.pricing;
          const nextOverrides = { ...(prev?.overrides ?? {}) };
          delete nextOverrides[code];
          const builtin = createDefaultPriceList().find((p) => p.key === code);
          const nextPriceList = builtin
            ? state.project.priceList.map((p) => (p.key === code ? { ...builtin, id: p.id } : p))
            : state.project.priceList;
          const nextPricing: ProjectPricingConfig | undefined = prev
            ? {
                ...prev,
                overrides:
                  Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
              }
            : undefined;
          return {
            project: touch({
              ...state.project,
              priceList: nextPriceList,
              pricing: nextPricing,
            }),
          };
        }),

      applyPriceListOverrides: (overrides, configPatch) =>
        set((state) => {
          const prev = state.project.pricing ?? {};
          const mergedOverrides: Record<string, Partial<PriceListEntry>> = {
            ...(prev.overrides ?? {}),
          };
          for (const [code, ov] of Object.entries(overrides)) {
            mergedOverrides[code] = {
              ...(mergedOverrides[code] ?? {}),
              ...ov,
              code,
            };
          }
          return {
            project: touch({
              ...state.project,
              pricing: {
                ...prev,
                ...(configPatch ?? {}),
                overrides: mergedOverrides,
              },
            }),
          };
        }),

      resetProjectPricing: () =>
        set((state) => ({
          project: touch({
            ...state.project,
            priceList: createDefaultPriceList(),
            pricing: undefined,
          }),
        })),

      updateQuoteMeta: (patch) =>
        set((state) => ({
          project: touch({
            ...state.project,
            quoteMeta: {
              ...(state.project.quoteMeta ?? {}),
              ...patch,
            },
          }),
        })),

      updateWarehouseConfig: (patch) =>
        set((state) => ({
          project: touch({
            ...state.project,
            warehouseConfig: {
              ...(state.project.warehouseConfig ?? {}),
              ...patch,
            },
          }),
        })),

      resetWarehouseConfig: () =>
        set((state) => ({
          project: touch({
            ...state.project,
            warehouseConfig: undefined,
          }),
        })),

      addSiteNote: (note) => {
        const id = createId('snote');
        const now = new Date().toISOString();
        const created: SiteNote = {
          ...note,
          id,
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({
          project: touch({
            ...state.project,
            siteNotes: [...(state.project.siteNotes ?? []), created],
          }),
        }));
        return id;
      },

      updateSiteNote: (id, patch) =>
        set((state) => {
          const existing = state.project.siteNotes ?? [];
          if (!existing.some((n) => n.id === id)) return state;
          const now = new Date().toISOString();
          return {
            project: touch({
              ...state.project,
              siteNotes: existing.map((n) =>
                n.id === id ? { ...n, ...patch, updatedAt: now } : n,
              ),
            }),
          };
        }),

      deleteSiteNote: (id) =>
        set((state) => {
          const existing = state.project.siteNotes ?? [];
          if (!existing.some((n) => n.id === id)) return state;
          return {
            project: touch({
              ...state.project,
              siteNotes: existing.filter((n) => n.id !== id),
            }),
          };
        }),

      toggleSiteNoteStatus: (id) =>
        set((state) => {
          const existing = state.project.siteNotes ?? [];
          if (!existing.some((n) => n.id === id)) return state;
          const now = new Date().toISOString();
          return {
            project: touch({
              ...state.project,
              siteNotes: existing.map((n) =>
                n.id === id
                  ? {
                      ...n,
                      status: n.status === 'open' ? 'resolved' : 'open',
                      updatedAt: now,
                    }
                  : n,
              ),
            }),
          };
        }),

      addSavedView: (view) => {
        const id = createId('view3d');
        const created: SavedView3D = {
          ...view,
          id,
          createdAt: new Date().toISOString(),
        };
        set((state) => ({
          project: touch({
            ...state.project,
            savedViews: [...(state.project.savedViews ?? []), created],
          }),
        }));
        return id;
      },

      updateSavedView: (id, patch) =>
        set((state) => {
          const existing = state.project.savedViews ?? [];
          if (!existing.some((v) => v.id === id)) return state;
          return {
            project: touch({
              ...state.project,
              savedViews: existing.map((v) => (v.id === id ? { ...v, ...patch } : v)),
            }),
          };
        }),

      deleteSavedView: (id) =>
        set((state) => {
          const existing = state.project.savedViews ?? [];
          if (!existing.some((v) => v.id === id)) return state;
          return {
            project: touch({
              ...state.project,
              savedViews: existing.filter((v) => v.id !== id),
            }),
          };
        }),
    }),
    {
      limit: 100,
      partialize: (state) => ({ project: state.project }),
      equality: (pastState, currentState) => pastState.project === currentState.project,
    },
  ),
);

/**
 * Loads the bundled welcome demo project (`public/demo-bilocale.kantier.json`)
 * and auto-centers both 2D and 3D cameras.
 */
export async function loadDefaultHouseProject(): Promise<boolean> {
  try {
    const resp = await fetch('./demo-bilocale.kantier.json');
    if (!resp.ok) return false;
    const contentType = resp.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('application/json')) return false;
    const raw: unknown = await resp.json();
    useProjectStore.getState().loadProject(raw);
    useProjectStore.temporal.getState().clear();
    const ui = useUiStore.getState();
    ui.setSelection(null);
    ui.triggerResetView();
    ui.triggerResetCamera3D();
    return true;
  } catch {
    return false;
  }
}

// Debounced localStorage autosave (v2 multi-floor)
let saveTimer: number | null = null;
useProjectStore.subscribe((state) => {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
  }
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(state.project));
    } catch {
      try {
        const slim: KantierProject = {
          ...state.project,
          floors: state.project.floors.map((fl) => ({
            ...fl,
            floorplan: { ...fl.floorplan, dataUrl: null },
          })),
        };
        localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(slim));
      } catch {
        // Ignore storage errors in restricted environments
      }
    }
  }, 350);
});
