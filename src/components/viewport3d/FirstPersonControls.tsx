import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { ComponentRef, MutableRefObject } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { PointerLockControls } from '@react-three/drei';
import {
  CM_TO_M,
  computeStairArrivalCutouts,
  isInteractiveDoorOpening,
} from '@/engine/wallExtrusion';
import {
  computePolygonCentroid,
  projectPointOntoSegment,
  wallLength,
} from '@/engine/geometry';
import { isPointInPolygon } from '@/engine/mepRouting';
import { getWalkRaycastTargets } from '@/components/viewport3d/WallMesh3D';
import { useUiStore } from '@/store/useUiStore';
import type { FloorLevel, Opening, Point2D } from '@/types/project';

const EYE_HEIGHT_CM = 165;
const PLAYER_RADIUS_CM = 18;
const WALK_SPEED_CM_S = 180;
const SPRINT_SPEED_CM_S = 350;
const DOOR_INTERACT_RANGE_M = 2.2;
const DOOR_RAYCAST_THROTTLE_MS = 55;

interface SolidSegment3D {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  halfThick: number;
  zMin: number;
  zMax: number;
  /** Optional upper foot-elevation threshold; segment is ignored once walker climbs >= maxFootZ */
  maxFootZ?: number;
}

interface DoorBlocker3D extends SolidSegment3D {
  openingId: string;
}

interface CollisionGeometry3D {
  staticSegments: SolidSegment3D[];
  doorBlockers: DoorBlocker3D[];
}

interface CutoutInterval {
  u0: number;
  u1: number;
}

function subtractIntervals(totalLen: number, cuts: CutoutInterval[]): CutoutInterval[] {
  if (cuts.length === 0) return [{ u0: 0, u1: totalLen }];
  const sorted = [...cuts].sort((a, b) => a.u0 - b.u0);
  const merged: CutoutInterval[] = [];
  for (const c of sorted) {
    const u0 = Math.max(0, c.u0);
    const u1 = Math.min(totalLen, c.u1);
    if (u1 - u0 < 1) continue;
    const prev = merged[merged.length - 1];
    if (prev && u0 <= prev.u1 + 0.5) {
      prev.u1 = Math.max(prev.u1, u1);
    } else {
      merged.push({ u0, u1 });
    }
  }

  const out: CutoutInterval[] = [];
  let cursor = 0;
  for (const m of merged) {
    if (m.u0 - cursor >= 2) {
      out.push({ u0: cursor, u1: m.u0 });
    }
    cursor = Math.max(cursor, m.u1);
  }
  if (totalLen - cursor >= 2) {
    out.push({ u0: cursor, u1: totalLen });
  }
  return out;
}

function buildCollisionGeometry(floors: FloorLevel[]): CollisionGeometry3D {
  const segs: SolidSegment3D[] = [];
  const doorBlockers: DoorBlocker3D[] = [];

  for (const floor of floors) {
    const virtualPortals = computeStairArrivalCutouts(floor, floors);
    const openingsByWall = new Map<string, Opening[]>();
    for (const op of floor.openings) {
      const list = openingsByWall.get(op.wallId);
      if (list) list.push(op);
      else openingsByWall.set(op.wallId, [op]);
    }

    for (const wall of floor.walls) {
      const len = wallLength(wall);
      if (len < 2) continue;
      const ux = (wall.end.x - wall.start.x) / len;
      const uy = (wall.end.y - wall.start.y) / len;

      const realOps = openingsByWall.get(wall.id) ?? [];
      const stairPortals = virtualPortals.get(wall.id) ?? [];

      // Cut doorways and virtual stair portals out of static wall spans;
      // Inset each jamb by wall.thickness / 2 so the capsule end-cap stays flush with the masonry jamb.
      // Interactive doors add a matching dynamic blocker segment spanning [u0, u1] when closed;
      // virtual stair portals (e.g. p1_w_corr_west) are never blocked and remain permanently open.
      const jambInset = wall.thickness / 2;
      const walkableCuts: CutoutInterval[] = [];

      for (const portal of stairPortals) {
        if (portal.sillHeight <= 25 && portal.height >= 175) {
          walkableCuts.push({
            u0: portal.offsetFromStart - portal.width / 2 - jambInset,
            u1: portal.offsetFromStart + portal.width / 2 + jambInset,
          });
        }
      }

      for (const op of realOps) {
        if (op.sillHeight <= 25 && op.height >= 175) {
          const u0 = op.offsetFromStart - op.width / 2 - jambInset;
          const u1 = op.offsetFromStart + op.width / 2 + jambInset;
          walkableCuts.push({ u0, u1 });

          if (isInteractiveDoorOpening(op)) {
            const clampedU0 = Math.max(0, u0);
            const clampedU1 = Math.min(len, u1);
            if (clampedU1 - clampedU0 >= 2) {
              doorBlockers.push({
                openingId: op.id,
                ax: wall.start.x + ux * clampedU0,
                ay: wall.start.y + uy * clampedU0,
                bx: wall.start.x + ux * clampedU1,
                by: wall.start.y + uy * clampedU1,
                halfThick: wall.thickness / 2,
                zMin: floor.elevationCm,
                zMax: floor.elevationCm + wall.height,
              });
            }
          }
        }
      }

      const solidSpans = subtractIntervals(len, walkableCuts);
      for (const sp of solidSpans) {
        segs.push({
          ax: wall.start.x + ux * sp.u0,
          ay: wall.start.y + uy * sp.u0,
          bx: wall.start.x + ux * sp.u1,
          by: wall.start.y + uy * sp.u1,
          halfThick: wall.thickness / 2,
          zMin: floor.elevationCm,
          zMax: floor.elevationCm + wall.height,
        });
      }
    }

    // Add upper-floor stairwell guardrails + inner U-stair divider curb
    for (const stair of floor.stairs ?? []) {
      const upperElev = floor.elevationCm + stair.totalRiseCm;
      for (const rail of stair.guardrailsUpper ?? []) {
        segs.push({
          ax: rail.start.x,
          ay: rail.start.y,
          bx: rail.end.x,
          by: rail.end.y,
          halfThick: 4,
          zMin: upperElev,
          zMax: upperElev + 105,
        });
      }

      if (stair.flights.length >= 2) {
        const f0 = stair.flights[0]!;
        const f1 = stair.flights[1]!;
        const dx = f1.end.x - f1.start.x;
        const dy = f1.end.y - f1.start.y;
        const run = Math.hypot(dx, dy);
        if (run >= 20) {
          const nx = -dy / run;
          const ny = dx / run;
          // Choose normal side facing Flight 1 midpoint
          const f0mx = (f0.start.x + f0.end.x) / 2;
          const f0my = (f0.start.y + f0.end.y) / 2;
          const f1mx = (f1.start.x + f1.end.x) / 2;
          const f1my = (f1.start.y + f1.end.y) / 2;
          const sign = (f0mx - f1mx) * nx + (f0my - f1my) * ny >= 0 ? 1 : -1;
          const offset = f1.widthCm / 2 + 2;

          segs.push({
            ax: f1.start.x + sign * nx * offset,
            ay: f1.start.y + sign * ny * offset,
            bx: f1.end.x + sign * nx * offset,
            by: f1.end.y + sign * ny * offset,
            halfThick: 3,
            zMin: floor.elevationCm + f1.startElevationCm + 10,
            zMax: floor.elevationCm + stair.totalRiseCm + 90,
          });
        }
      }

      // Under-landing virtual barrier (e.g. X = 140 cm at PT) active ONLY while footZ < 75 cm:
      // prevents entering from under-stair Ripostiglio beneath the intermediate landing (Z = 145.9 cm)
      // without blocking normal ascent on Flight 1 or descent from Flight 2.
      for (const land of stair.landings) {
        if (land.points.length < 3 || land.elevationCm < 80 || land.elevationCm >= stair.totalRiseCm - 20) {
          continue;
        }
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const pt of land.points) {
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.y > maxY) maxY = pt.y;
        }
        if (Number.isFinite(maxX) && maxY - minY >= 20) {
          segs.push({
            ax: maxX,
            ay: minY,
            bx: maxX,
            by: maxY,
            halfThick: 4,
            zMin: floor.elevationCm,
            zMax: floor.elevationCm + Math.max(120, land.elevationCm),
            maxFootZ: floor.elevationCm + 75,
          });
        }
      }
    }
  }

  return { staticSegments: segs, doorBlockers };
}

function getAllCutoutsForFloor(floor: FloorLevel, floors: FloorLevel[]): Point2D[][] {
  const cutouts: Point2D[][] = [...(floor.slabCutouts ?? [])];
  if (floor.elevationCm > 0) {
    for (const other of floors) {
      if (other.elevationCm < floor.elevationCm) {
        for (const st of other.stairs ?? []) {
          if (
            st.slabCutoutPolygon &&
            Math.abs(other.elevationCm + st.totalRiseCm - floor.elevationCm) <= 40
          ) {
            cutouts.push(st.slabCutoutPolygon);
          }
        }
      }
    }
  }
  return cutouts;
}

function isInsideFurnitureObstacle(x: number, y: number, floor: FloorLevel, padCm: number): boolean {
  for (const f of floor.furniture) {
    if (f.position.z >= 170 || f.dimensions.h <= 8) continue;
    const rad = -(f.rotation.z * Math.PI) / 180;
    const dx = x - f.position.x;
    const dy = y - f.position.y;
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
    if (
      Math.abs(lx) <= f.dimensions.w / 2 + padCm &&
      Math.abs(ly) <= f.dimensions.d / 2 + padCm
    ) {
      return true;
    }
  }
  return false;
}

function findWalkSpawn(
  activeFloor: FloorLevel,
  floors: FloorLevel[],
  segments: SolidSegment3D[],
): { x: number; y: number; lookX: number; lookY: number } {
  const preferredOrder = ['living', 'kitchen', 'hallway', 'bedroom', 'bathroom', 'utility'];
  const sortedRooms = [...activeFloor.rooms].sort(
    (a, b) => preferredOrder.indexOf(a.type) - preferredOrder.indexOf(b.type),
  );
  const cutouts = getAllCutoutsForFloor(activeFloor, floors);
  const floorSegs = segments.filter(
    (s) => s.zMin <= activeFloor.elevationCm + 165 && s.zMax >= activeFloor.elevationCm + 28,
  );

  const offsets: [number, number][] = [
    [0, 0],
    [45, 0], [-45, 0], [0, 45], [0, -45],
    [45, 45], [-45, 45], [45, -45], [-45, -45],
    [90, 0], [-90, 0], [0, 90], [0, -90],
    [90, 90], [-90, 90], [90, -90], [-90, -90],
    [135, 0], [-135, 0], [0, 135], [0, -135],
  ];

  const isPointClear = (px: number, py: number, roomPoly: Point2D[]): boolean => {
    if (!isPointInPolygon({ x: px, y: py }, roomPoly)) return false;
    if (cutouts.some((c) => isPointInPolygon({ x: px, y: py }, c))) return false;
    if (isInsideFurnitureObstacle(px, py, activeFloor, 22)) return false;
    for (const s of floorSegs) {
      const proj = projectPointOntoSegment({ x: px, y: py }, { x: s.ax, y: s.ay }, { x: s.bx, y: s.by });
      if (proj.distance < s.halfThick + 45) return false;
    }
    return true;
  };

  for (const room of sortedRooms) {
    if (room.points.length < 3) continue;
    const c = computePolygonCentroid(room.points);
    for (const [ox, oy] of offsets) {
      const px = c.x + ox;
      const py = c.y + oy;
      if (isPointClear(px, py, room.points)) {
        return { x: px, y: py, lookX: c.x + (ox === 0 ? 120 : -ox), lookY: c.y + (oy === 0 ? 0 : -oy) };
      }
    }
  }

  // Fallback to center of activeFloor walls
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const w of activeFloor.walls) {
    minX = Math.min(minX, w.start.x, w.end.x);
    maxX = Math.max(maxX, w.start.x, w.end.x);
    minY = Math.min(minY, w.start.y, w.end.y);
    maxY = Math.max(maxY, w.start.y, w.end.y);
  }
  const cx = Number.isFinite(minX) ? (minX + maxX) / 2 : 450;
  const cy = Number.isFinite(minY) ? (minY + maxY) / 2 : 450;
  return { x: cx, y: cy, lookX: cx + 100, lookY: cy };
}

function evaluateFootElevationCm(
  xCm: number,
  yCm: number,
  currentFootZCm: number,
  floors: FloorLevel[],
): number {
  const candidates: number[] = [];

  for (const hostFloor of floors) {
    for (const stair of hostFloor.stairs ?? []) {
      for (const fl of stair.flights) {
        const dx = fl.end.x - fl.start.x;
        const dy = fl.end.y - fl.start.y;
        const run = Math.hypot(dx, dy);
        if (run < 1) continue;
        const proj = projectPointOntoSegment({ x: xCm, y: yCm }, fl.start, fl.end);
        if (
          proj.offsetFromStart >= -8 &&
          proj.offsetFromStart <= run + 8 &&
          proj.distance <= fl.widthCm / 2 + 4
        ) {
          const t = Math.max(0, Math.min(1, proj.offsetFromStart / run));
          const z =
            hostFloor.elevationCm +
            fl.startElevationCm +
            t * (fl.endElevationCm - fl.startElevationCm);
          // Critical ±75 cm vertical gate: climb Flight 1 -> Landing -> Flight 2 cleanly while
          // keeping ground-floor Ripostiglio beneath Flight 2 at Z = 0 cm.
          if (Math.abs(z - currentFootZCm) <= 75) {
            candidates.push(z);
          }
        }
      }

      for (const land of stair.landings) {
        if (isPointInPolygon({ x: xCm, y: yCm }, land.points)) {
          const z = hostFloor.elevationCm + land.elevationCm;
          if (Math.abs(z - currentFootZCm) <= 75) {
            candidates.push(z);
          }
        }
      }
    }
  }

  if (candidates.length > 0) {
    let best = candidates[0]!;
    for (const c of candidates) {
      if (Math.abs(c - currentFootZCm) < Math.abs(best - currentFootZCm)) {
        best = c;
      }
    }
    return best;
  }

  // Otherwise snap to nearest valid floor (ignoring upper floor directly over stairwell hole)
  let bestFloor: FloorLevel | null = null;
  let bestDiff = Infinity;
  for (const fl of floors) {
    if (fl.elevationCm > 0) {
      const cutouts = getAllCutoutsForFloor(fl, floors);
      if (cutouts.some((c) => isPointInPolygon({ x: xCm, y: yCm }, c))) {
        continue;
      }
    }
    const diff = Math.abs(currentFootZCm - fl.elevationCm);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestFloor = fl;
    }
  }

  if (bestFloor) {
    if (
      Math.abs(currentFootZCm - bestFloor.elevationCm) < 12 &&
      useUiStore.getState().activeFloorId !== bestFloor.id
    ) {
      useUiStore.getState().setActiveFloorId(bestFloor.id);
    }
    return bestFloor.elevationCm;
  }

  return 0;
}

const MOVEMENT_CODES = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
]);

export interface FirstPersonControlsProps {
  floors: FloorLevel[];
  onLockChange: (locked: boolean) => void;
  onElevationChange?: (footZCm: number) => void;
  isTakingSnapshotRef?: MutableRefObject<boolean>;
}

/**
 * Lightweight First-Person walkthrough controller (`PointerLockControls`).
 * - Wall circle-vs-segment collision with door / french-door / stair-portal passthrough.
 * - Smooth U-staircase elevation interpolation between floors.
 * - Strictly compatible with R3F `frameloop="demand"`: calls `invalidate()` ONLY while
 *   moving, interpolating stair height, or rotating the mouse -> 0 FPS when standing still.
 */
export function FirstPersonControls({
  floors,
  onLockChange,
  onElevationChange,
  isTakingSnapshotRef,
}: FirstPersonControlsProps) {
  const { camera, gl, invalidate } = useThree();
  const plcRef = useRef<ComponentRef<typeof PointerLockControls>>(null);
  const wasLockedRef = useRef(false);
  const keysRef = useRef<Set<string>>(new Set());
  const lastMoveTsRef = useRef<number>(performance.now());
  const posRef = useRef<{ x: number; y: number; footZ: number }>({ x: 450, y: 450, footZ: 0 });
  const savedCameraRef = useRef<{
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
  } | null>(null);
  const lastReportedZRef = useRef<number>(-999);
  const forwardVec = useMemo(() => new THREE.Vector3(), []);
  const dragEuler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const raycaster = useMemo(() => {
    const r = new THREE.Raycaster();
    r.near = 0.05;
    r.far = DOOR_INTERACT_RANGE_M;
    return r;
  }, []);
  const ndcCenter = useMemo(() => new THREE.Vector2(0, 0), []);
  const ndcMouse = useMemo(() => new THREE.Vector2(0, 0), []);
  const mouseInsideRef = useRef(false);
  const lastRaycastTsRef = useRef(0);
  const bypassedClosedDoorsRef = useRef<Set<string>>(new Set());

  const { staticSegments, doorBlockers } = useMemo(
    () => buildCollisionGeometry(floors),
    [floors],
  );

  const doorBlockerById = useMemo(() => {
    const map = new Map<string, DoorBlocker3D>();
    for (const blocker of doorBlockers) {
      map.set(blocker.openingId, blocker);
    }
    return map;
  }, [doorBlockers]);

  const doorFloorElevationById = useMemo(() => {
    const map = new Map<string, number>();
    for (const floor of floors) {
      for (const op of floor.openings) {
        if (isInteractiveDoorOpening(op)) {
          map.set(op.id, floor.elevationCm);
        }
      }
    }
    return map;
  }, [floors]);

  const castDoorAtNdc = useCallback(
    (ndc: THREE.Vector2): string | null => {
      const targets = getWalkRaycastTargets();
      if (targets.length === 0) return null;
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(targets, true);
      const footZ = posRef.current.footZ;

      for (const hit of hits) {
        if (hit.distance > DOOR_INTERACT_RANGE_M) break;
        if (!hit.object.visible) continue;
        const doorId = (hit.object.userData as { interactiveDoorId?: unknown })
          ?.interactiveDoorId;
        if (typeof doorId === 'string') {
          const floorElev = doorFloorElevationById.get(doorId);
          if (floorElev !== undefined && Math.abs(floorElev - footZ) < 120) {
            return doorId;
          }
          continue;
        }
        // Solid wall mesh blocks interaction with doors behind it
        return null;
      }
      return null;
    },
    [camera, raycaster, doorFloorElevationById],
  );

  const updateHoveredDoor = useCallback(
    (force = false) => {
      const now = performance.now();
      if (!force && now - lastRaycastTsRef.current < DOOR_RAYCAST_THROTTLE_MS) {
        return;
      }
      lastRaycastTsRef.current = now;

      let nextId: string | null = null;
      if (document.pointerLockElement) {
        nextId = castDoorAtNdc(ndcCenter);
      } else {
        if (mouseInsideRef.current) {
          nextId = castDoorAtNdc(ndcMouse);
        }
        if (!nextId) {
          nextId = castDoorAtNdc(ndcCenter);
        }
      }

      const ui = useUiStore.getState();
      if (ui.hoveredDoorId !== nextId) {
        ui.setHoveredDoorId(nextId);
        invalidate();
      }
    },
    [castDoorAtNdc, ndcCenter, ndcMouse, invalidate],
  );

  // Anti-trap guard: if a door is closed while the walker stands inside its jamb,
  // keep that door's collision bypassed until the walker steps clear (> halfThick + PLAYER_RADIUS_CM).
  useEffect(() => {
    let prevOpen = useUiStore.getState().openDoorIds;
    const unsub = useUiStore.subscribe((state) => {
      const nextOpen = state.openDoorIds;
      if (nextOpen === prevOpen) return;

      const cur = posRef.current;
      const checkMinZ = cur.footZ + 28;
      const checkMaxZ = cur.footZ + EYE_HEIGHT_CM;

      for (const id of Object.keys(prevOpen)) {
        if (prevOpen[id] && !nextOpen[id]) {
          const blocker = doorBlockerById.get(id);
          if (blocker && blocker.zMax >= checkMinZ && blocker.zMin <= checkMaxZ) {
            const proj = projectPointOntoSegment(
              { x: cur.x, y: cur.y },
              { x: blocker.ax, y: blocker.ay },
              { x: blocker.bx, y: blocker.by },
            );
            if (proj.distance < blocker.halfThick + PLAYER_RADIUS_CM + 4) {
              bypassedClosedDoorsRef.current.add(id);
            }
          }
        }
      }

      for (const id of Object.keys(nextOpen)) {
        if (nextOpen[id]) {
          bypassedClosedDoorsRef.current.delete(id);
        }
      }

      prevOpen = nextOpen;
    });
    return unsub;
  }, [doorBlockerById]);

  // Spawn camera at eye height (165 cm) on initial entry and restore Orbit camera on exit
  useEffect(() => {
    savedCameraRef.current = {
      position: camera.position.clone(),
      quaternion: camera.quaternion.clone(),
    };

    const currentFloorId = useUiStore.getState().activeFloorId;
    const spawnFloor = floors.find((f) => f.id === currentFloorId) ?? floors[0];
    if (spawnFloor) {
      const allInitialSegments = [...staticSegments, ...doorBlockers];
      const spawn = findWalkSpawn(spawnFloor, floors, allInitialSegments);
      posRef.current = { x: spawn.x, y: spawn.y, footZ: spawnFloor.elevationCm };

      const eyeY = (spawnFloor.elevationCm + EYE_HEIGHT_CM) * CM_TO_M;
      camera.position.set(spawn.x * CM_TO_M, eyeY, spawn.y * CM_TO_M);
      camera.lookAt(spawn.lookX * CM_TO_M, eyeY, spawn.lookY * CM_TO_M);
      lastReportedZRef.current = spawnFloor.elevationCm;
      onElevationChange?.(spawnFloor.elevationCm);
    }

    invalidate();
    const rafId = window.requestAnimationFrame(() => updateHoveredDoor(true));
    const plc = plcRef.current;
    if (plc) {
      // Wrap lock() so rejected requestPointerLock() promises (e.g. WrongDocumentError) never go unhandled
      plc.lock = () => {
        try {
          const el = plc.domElement;
          if (!el || !document.hasFocus()) return;
          Promise.resolve(el.requestPointerLock?.()).catch(() => {});
        } catch {
          // Browser may require a direct click on the viewport to engage pointer lock
        }
      };
      plc.lock();
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      useUiStore.getState().setHoveredDoorId(null);
      try {
        plcRef.current?.unlock();
      } catch {
        // Ignore unlock errors on unmount
      }
      if (savedCameraRef.current) {
        camera.position.copy(savedCameraRef.current.position);
        camera.quaternion.copy(savedCameraRef.current.quaternion);
      }
      invalidate();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fallback click-and-drag camera look + cursor hover raycast when PointerLock is not engaged,
  // plus left-click door toggle when PointerLock is active
  useEffect(() => {
    const domEl = gl.domElement;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const onCanvasPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || document.pointerLockElement) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    };

    // During PointerLock, mouse events target document.pointerLockElement (#kantier-3d-viewport),
    // not the inner <canvas>, so listen on window for locked left-click door interaction.
    const onWindowPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || !document.pointerLockElement) return;
      const hovered = useUiStore.getState().hoveredDoorId;
      if (hovered) {
        e.preventDefault();
        useUiStore.getState().toggleWalkDoor(hovered);
        invalidate();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (document.pointerLockElement) return;
      const rect = domEl.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom &&
        rect.width > 0 &&
        rect.height > 0
      ) {
        mouseInsideRef.current = true;
        ndcMouse.set(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
      } else {
        mouseInsideRef.current = false;
      }

      if (dragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        if (dx !== 0 || dy !== 0) {
          dragEuler.setFromQuaternion(camera.quaternion, 'YXZ');
          dragEuler.y -= dx * 0.003;
          dragEuler.x = Math.max(
            -Math.PI * 0.48,
            Math.min(Math.PI * 0.48, dragEuler.x - dy * 0.003),
          );
          camera.quaternion.setFromEuler(dragEuler);
          invalidate();
        }
      }

      if (mouseInsideRef.current || dragging) {
        updateHoveredDoor(false);
      }
    };

    const stopDrag = () => {
      dragging = false;
    };

    domEl.addEventListener('pointerdown', onCanvasPointerDown);
    window.addEventListener('pointerdown', onWindowPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
    window.addEventListener('blur', stopDrag);
    return () => {
      domEl.removeEventListener('pointerdown', onCanvasPointerDown);
      window.removeEventListener('pointerdown', onWindowPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
      window.removeEventListener('blur', stopDrag);
    };
  }, [gl, camera, dragEuler, ndcMouse, invalidate, updateHoveredDoor]);

  // Keyboard movement + [E] door interaction listeners (wake demand loop only on active input)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        useUiStore.getState().exitWalkMode3D();
        return;
      }
      const target = e.target;
      const inInput =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inInput) return;

      if (e.code === 'KeyE' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const hovered = useUiStore.getState().hoveredDoorId;
        if (hovered) {
          useUiStore.getState().toggleWalkDoor(hovered);
          invalidate();
        }
        return;
      }

      if (!MOVEMENT_CODES.has(e.code)) return;
      e.preventDefault();
      e.stopPropagation();
      const wasEmpty =
        !keysRef.current.has('KeyW') &&
        !keysRef.current.has('KeyS') &&
        !keysRef.current.has('KeyA') &&
        !keysRef.current.has('KeyD') &&
        !keysRef.current.has('ArrowUp') &&
        !keysRef.current.has('ArrowDown') &&
        !keysRef.current.has('ArrowLeft') &&
        !keysRef.current.has('ArrowRight');
      keysRef.current.add(e.code);
      if (wasEmpty) {
        lastMoveTsRef.current = performance.now();
        invalidate();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onBlur = () => {
      keysRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [invalidate]);

  useFrame(() => {
    const keys = keysRef.current;
    const moveFwd =
      (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
      (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const moveStrafe =
      (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
      (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const hasMoveInput = moveFwd !== 0 || moveStrafe !== 0;

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastMoveTsRef.current) / 1000));
    lastMoveTsRef.current = now;

    const cur = posRef.current;
    let nextX = cur.x;
    let nextY = cur.y;

    if (hasMoveInput) {
      camera.getWorldDirection(forwardVec);
      forwardVec.y = 0;
      const fLen = Math.hypot(forwardVec.x, forwardVec.z);
      const fx = fLen > 1e-4 ? forwardVec.x / fLen : 1;
      const fz = fLen > 1e-4 ? forwardVec.z / fLen : 0;
      const rx = -fz;
      const rz = fx;

      let dirX = fx * moveFwd + rx * moveStrafe;
      let dirY = fz * moveFwd + rz * moveStrafe;
      const dLen = Math.hypot(dirX, dirY);
      if (dLen > 1e-4) {
        dirX /= dLen;
        dirY /= dLen;
      }

      const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
      const speed = sprint ? SPRINT_SPEED_CM_S : WALK_SPEED_CM_S;
      nextX += dirX * speed * dt;
      nextY += dirY * speed * dt;

      // 2 passes of lightweight circle-vs-segment push-out (static walls + closed doors)
      const openDoorIds = useUiStore.getState().openDoorIds;
      const bypassed = bypassedClosedDoorsRef.current;
      const checkMinZ = cur.footZ + 28;
      const checkMaxZ = cur.footZ + EYE_HEIGHT_CM;

      const pushOutSegment = (seg: SolidSegment3D) => {
        if (seg.maxFootZ !== undefined && cur.footZ >= seg.maxFootZ) return;
        if (seg.zMax < checkMinZ || seg.zMin > checkMaxZ) return;
        const proj = projectPointOntoSegment(
          { x: nextX, y: nextY },
          { x: seg.ax, y: seg.ay },
          { x: seg.bx, y: seg.by },
        );
        const minDist = seg.halfThick + PLAYER_RADIUS_CM;
        if (proj.distance < minDist) {
          const dx = nextX - proj.point.x;
          const dy = nextY - proj.point.y;
          const d = Math.hypot(dx, dy);
          if (d > 1e-4) {
            const push = minDist - d;
            nextX += (dx / d) * push;
            nextY += (dy / d) * push;
          }
        }
      };

      for (let pass = 0; pass < 2; pass++) {
        for (const seg of staticSegments) {
          pushOutSegment(seg);
        }
        for (const blocker of doorBlockers) {
          if (openDoorIds[blocker.openingId] || bypassed.has(blocker.openingId)) {
            continue;
          }
          pushOutSegment(blocker);
        }
      }

      // Release anti-trap bypass once the walker steps clear of a door closed on top of them
      if (bypassed.size > 0) {
        for (const id of Array.from(bypassed)) {
          const blocker = doorBlockerById.get(id);
          if (!blocker || openDoorIds[id]) {
            bypassed.delete(id);
            continue;
          }
          if (blocker.zMax < checkMinZ || blocker.zMin > checkMaxZ) {
            bypassed.delete(id);
            continue;
          }
          const proj = projectPointOntoSegment(
            { x: nextX, y: nextY },
            { x: blocker.ax, y: blocker.ay },
            { x: blocker.bx, y: blocker.by },
          );
          if (proj.distance > blocker.halfThick + PLAYER_RADIUS_CM + 2) {
            bypassed.delete(id);
          }
        }
      }
    }

    const targetFootZ = evaluateFootElevationCm(nextX, nextY, cur.footZ, floors);
    const zDiff = targetFootZ - cur.footZ;
    let nextFootZ = cur.footZ;
    let zSettling = false;

    if (Math.abs(zDiff) >= 0.12) {
      nextFootZ = cur.footZ + zDiff * (1 - Math.exp(-18 * dt));
      if (Math.abs(targetFootZ - nextFootZ) < 0.12) {
        nextFootZ = targetFootZ;
      } else {
        zSettling = true;
      }
    } else {
      nextFootZ = targetFootZ;
    }

    cur.x = nextX;
    cur.y = nextY;
    cur.footZ = nextFootZ;

    camera.position.set(nextX * CM_TO_M, (nextFootZ + EYE_HEIGHT_CM) * CM_TO_M, nextY * CM_TO_M);

    if (Math.abs(nextFootZ - lastReportedZRef.current) >= 2) {
      lastReportedZRef.current = nextFootZ;
      onElevationChange?.(nextFootZ);
    }

    // Demand-loop gate: only raycast & schedule next frame while moving or settling on stairs
    if (hasMoveInput || zSettling) {
      updateHoveredDoor(false);
      invalidate();
    }
  });

  return (
    <PointerLockControls
      ref={plcRef}
      selector="#kantier-3d-viewport"
      onChange={() => {
        invalidate();
        updateHoveredDoor(false);
      }}
      onLock={() => {
        wasLockedRef.current = true;
        onLockChange(true);
        invalidate();
        updateHoveredDoor(true);
      }}
      onUnlock={() => {
        onLockChange(false);
        updateHoveredDoor(true);
        if (isTakingSnapshotRef?.current) {
          // Keep walkMode3D active when Tauri PNG save dialog intentionally unlocks pointer
          wasLockedRef.current = false;
          return;
        }
        if (wasLockedRef.current) {
          useUiStore.getState().exitWalkMode3D();
        }
      }}
    />
  );
}
