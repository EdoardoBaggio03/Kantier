import * as THREE from 'three';
import type { FloorLevel, Opening, Point2D, Room, Wall } from '@/types/project';
import { projectPointOntoSegment, wallAngleRad, wallLength } from '@/engine/geometry';
import type { WallJoinResult } from '@/engine/wallJoins';

export const CM_TO_M = 0.01;

export type InteractiveDoorKind =
  | 'hinged_single'
  | 'hinged_double'
  | 'sliding'
  | 'garage';

/**
 * Returns true for floor-level doors interactive in first-person Walk mode
 * (door, french_door, plus forward-compatible sliding_door / garage_door).
 * Excludes windows and virtual stair portals (handled separately).
 */
export function isInteractiveDoorOpening(opening: Opening): boolean {
  const t = opening.type as string;
  if (t === 'window') return false;
  if (
    t === 'door' ||
    t === 'french_door' ||
    t === 'sliding_door' ||
    t === 'garage_door'
  ) {
    return opening.sillHeight <= 25 && opening.height >= 175;
  }
  return false;
}

export function getInteractiveDoorKind(opening: Opening): InteractiveDoorKind | null {
  if (!isInteractiveDoorOpening(opening)) return null;
  const t = opening.type as string;
  if (
    t === 'garage_door' ||
    (t === 'door' &&
      (opening.width >= 200 || /sectional|garage_door|basculant/i.test(opening.id)))
  ) {
    return 'garage';
  }
  if (t === 'sliding_door' || /sliding|scorr/i.test(opening.id)) {
    return 'sliding';
  }
  if (t === 'french_door' && opening.width >= 140) {
    return 'hinged_double';
  }
  return 'hinged_single';
}

export function getInteractiveDoorLabel(opening: Opening): string {
  const kind = getInteractiveDoorKind(opening);
  if (kind === 'garage') return 'portone garage';
  if (kind === 'sliding') return 'porta scorrevole';
  if (opening.type === 'french_door') return 'portafinestra';
  return 'porta';
}

/**
 * Centralized 2D (cm, Y-down) -> 3D Three.js (m, Y-up) coordinate mapping.
 * Ensures zero mirroring between 2D floorplan and 3D scene:
 *   3D X = x2d / 100
 *   3D Y = zHeight / 100
 *   3D Z = y2d / 100
 */
export function toWorld3D(xCm: number, yCm: number, zCm = 0): [number, number, number] {
  return [xCm * CM_TO_M, zCm * CM_TO_M, yCm * CM_TO_M];
}

export interface WallTransform3D {
  position: [number, number, number];
  /** Rotation around Three.js Y axis in radians (-theta2D) */
  rotationY: number;
  lengthM: number;
  heightM: number;
  thicknessM: number;
}

export function getWallTransform3D(wall: Wall): WallTransform3D {
  const lengthCm = wallLength(wall);
  const theta2D = wallAngleRad(wall);
  return {
    position: toWorld3D(wall.start.x, wall.start.y, 0),
    rotationY: -theta2D,
    lengthM: Math.max(0.01, lengthCm * CM_TO_M),
    heightM: Math.max(0.1, wall.height * CM_TO_M),
    thicknessM: Math.max(0.02, wall.thickness * CM_TO_M),
  };
}

interface ClampedOpeningSpan {
  id: string;
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

function clampOpeningsForWall(wall: Wall, openings: Opening[]): ClampedOpeningSpan[] {
  const lengthM = wallLength(wall) * CM_TO_M;
  const heightM = wall.height * CM_TO_M;
  const margin = 0.015; // 1.5 cm minimum solid margin from wall edges

  const spans: ClampedOpeningSpan[] = [];
  for (const op of openings) {
    if (op.wallId !== wall.id) continue;
    const centerM = op.offsetFromStart * CM_TO_M;
    const halfW = (op.width * CM_TO_M) / 2;
    const u0 = Math.max(margin, centerM - halfW);
    const u1 = Math.min(lengthM - margin, centerM + halfW);
    if (u1 - u0 < 0.05) continue;

    const v0 = Math.max(0, op.sillHeight * CM_TO_M);
    const v1 = Math.min(heightM - margin, v0 + op.height * CM_TO_M);
    if (v1 - v0 < 0.05) continue;

    spans.push({ id: op.id, u0, u1, v0, v1 });
  }

  // Sort along wall axis and enforce non-overlapping gaps so Earcut triangulation never fails
  spans.sort((a, b) => a.u0 - b.u0);
  const clean: ClampedOpeningSpan[] = [];
  for (const span of spans) {
    const prev = clean[clean.length - 1];
    if (prev && span.u0 < prev.u1 + 0.01) {
      const adjustedU0 = prev.u1 + 0.01;
      if (span.u1 - adjustedU0 >= 0.05) {
        clean.push({ ...span, u0: adjustedU0 });
      }
    } else {
      clean.push(span);
    }
  }
  return clean;
}

/** Returns true when a wall defines a custom per-face finish on Lato A and/or Lato B. */
export function hasPerFaceWallFinish(wall: Pick<Wall, 'finishSideA' | 'finishSideB'>): boolean {
  const aActive = Boolean(
    wall.finishSideA && (wall.finishSideA.preset !== 'default' || wall.finishSideA.color),
  );
  const bActive = Boolean(
    wall.finishSideB && (wall.finishSideB.preset !== 'default' || wall.finishSideB.color),
  );
  return aActive || bActive;
}

/**
 * Splits a non-indexed extruded wall geometry into 3 clean material groups based on
 * local triangle normal Z (which aligns with 2D wall face normals after rotationY = -theta2D):
 * - materialIndex 0: edges, top/bottom caps, opening jambs (`|nz| <= 0.5`)
 * - materialIndex 1: Lato A face (`nz > 0.5`, outward normal `+nA`)
 * - materialIndex 2: Lato B face (`nz < -0.5`, outward normal `-nA`)
 * Also enforces world-scale UVs in meters (`u = x` on Lato A, `u = lengthM - x` on Lato B, `v = y`)
 * so wood slats / boiserie / wallpaper never stretch across different wall lengths.
 */
function splitWallGeometryByFace(
  geometry: THREE.ExtrudeGeometry,
  lengthM: number,
): THREE.BufferGeometry {
  const src = geometry.index ? geometry.toNonIndexed() : geometry;
  const posAttr = src.getAttribute('position');
  const normAttr = src.getAttribute('normal');
  const uvAttr = src.getAttribute('uv');
  const vertCount = posAttr.count;
  const triCount = Math.floor(vertCount / 3);

  const buckets: [number[], number[], number[]] = [[], [], []];
  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const nz = (normAttr.getZ(i0) + normAttr.getZ(i0 + 1) + normAttr.getZ(i0 + 2)) / 3;
    // Strict ±0.98 threshold so oblique 45° miter end-caps (|nz| ~ 0.707) stay in edge group 0
    if (nz > 0.98) buckets[1].push(t);
    else if (nz < -0.98) buckets[2].push(t);
    else buckets[0].push(t);
  }

  const outPos = new Float32Array(vertCount * 3);
  const outNorm = new Float32Array(vertCount * 3);
  const outUv = new Float32Array(vertCount * 2);

  let cursorVert = 0;
  const groupStarts = [0, 0, 0];
  const groupCounts = [0, 0, 0];

  for (let g = 0; g < 3; g++) {
    groupStarts[g] = cursorVert;
    const tris = buckets[g]!;
    groupCounts[g] = tris.length * 3;
    for (let k = 0; k < tris.length; k++) {
      const base = tris[k]! * 3;
      for (let v = 0; v < 3; v++) {
        const si = base + v;
        const di = cursorVert++;
        const px = posAttr.getX(si);
        const py = posAttr.getY(si);
        const pz = posAttr.getZ(si);
        outPos[di * 3] = px;
        outPos[di * 3 + 1] = py;
        outPos[di * 3 + 2] = pz;

        outNorm[di * 3] = normAttr.getX(si);
        outNorm[di * 3 + 1] = normAttr.getY(si);
        outNorm[di * 3 + 2] = normAttr.getZ(si);

        if (g === 1) {
          // Lato A: world-scale meters (u = x, v = y)
          outUv[di * 2] = px;
          outUv[di * 2 + 1] = py;
        } else if (g === 2) {
          // Lato B: mirrored world-scale meters (u = lengthM - x, v = y)
          outUv[di * 2] = lengthM - px;
          outUv[di * 2 + 1] = py;
        } else {
          outUv[di * 2] = uvAttr ? uvAttr.getX(si) : px;
          outUv[di * 2 + 1] = uvAttr ? uvAttr.getY(si) : py;
        }
      }
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  out.clearGroups();
  for (let g = 0; g < 3; g++) {
    if (groupCounts[g]! > 0) {
      out.addGroup(groupStarts[g]!, groupCounts[g]!, g);
    }
  }
  out.computeBoundingBox();
  out.computeBoundingSphere();

  if (src !== geometry) src.dispose();
  geometry.dispose();
  return out;
}

/**
 * Generates an extruded wall BufferGeometry with crisp door/window cutouts using
 * THREE.Shape + shape.holes + THREE.ExtrudeGeometry (zero CSG overhead).
 * - Floor-level doors (sill <= 5mm) cleanly notch the outer Shape bottom contour so no threshold bar blocks the opening.
 * - Elevated openings (windows) are cut via shape.holes.
 * - Geometry is centered along local Z (-thickness/2 .. +thickness/2) so it matches the 2D wall footprint to the millimeter.
 * - When `splitFaceGroups` is true, splits triangles into 3 groups (0=edges, 1=Lato A, 2=Lato B) with world-scale meter UVs.
 */
export function buildWallGeometry(
  wall: Wall,
  wallOpenings: Opening[],
  splitFaceGroups = false,
  wallJoin?: WallJoinResult,
): THREE.BufferGeometry {
  const { lengthM, heightM, thicknessM } = getWallTransform3D(wall);
  const spans = clampOpeningsForWall(wall, wallOpenings);

  const floorSpans = spans.filter((s) => s.v0 <= 0.005);
  const elevatedSpans = spans.filter((s) => s.v0 > 0.005);

  const shape = new THREE.Shape();
  shape.moveTo(0, 0);

  // Trace bottom edge with clean rectangular notches for floor-level openings (doors / french doors)
  for (const span of floorSpans) {
    shape.lineTo(span.u0, 0);
    shape.lineTo(span.u0, span.v1);
    shape.lineTo(span.u1, span.v1);
    shape.lineTo(span.u1, 0);
  }

  shape.lineTo(lengthM, 0);
  shape.lineTo(lengthM, heightM);
  shape.lineTo(0, heightM);
  shape.closePath();

  // Add elevated openings (windows) as clean Shape holes
  for (const span of elevatedSpans) {
    const hole = new THREE.Path();
    hole.moveTo(span.u0, span.v0);
    hole.lineTo(span.u1, span.v0);
    hole.lineTo(span.u1, span.v1);
    hole.lineTo(span.u0, span.v1);
    hole.closePath();
    shape.holes.push(hole);
  }

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thicknessM,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1,
  });

  // Center extrusion along wall centerline
  geometry.translate(0, 0, -thicknessM / 2);

  // Apply L-miter / T-junction per-face end trims without ever cutting into an opening
  if (wallJoin) {
    const firstOpenU0 = spans.length > 0 ? spans[0]!.u0 : lengthM;
    const lastOpenU1 = spans.length > 0 ? spans[spans.length - 1]!.u1 : 0;
    const safeMaxStart = spans.length > 0 ? firstOpenU0 - 0.015 : lengthM * 0.45;
    const safeMinEnd = spans.length > 0 ? lastOpenU1 + 0.015 : lengthM * 0.55;

    const uStartA = Math.min(safeMaxStart, wallJoin.start.sideA * CM_TO_M);
    const uStartB = Math.min(safeMaxStart, wallJoin.start.sideB * CM_TO_M);
    const uEndA = Math.max(safeMinEnd, wallJoin.end.sideA * CM_TO_M);
    const uEndB = Math.max(safeMinEnd, wallJoin.end.sideB * CM_TO_M);

    const hasTrim =
      Math.abs(uStartA) > 1e-4 ||
      Math.abs(uStartB) > 1e-4 ||
      Math.abs(uEndA - lengthM) > 1e-4 ||
      Math.abs(uEndB - lengthM) > 1e-4;

    if (hasTrim && uStartA < uEndA - 0.02 && uStartB < uEndB - 0.02) {
      const posAttr = geometry.getAttribute('position');
      const uvAttr = geometry.getAttribute('uv');
      const normAttr = geometry.getAttribute('normal');
      for (let i = 0; i < posAttr.count; i++) {
        const x = posAttr.getX(i);
        const z = posAttr.getZ(i);
        let newX = x;
        if (Math.abs(x) < 1e-4) {
          newX = z >= 0 ? uStartA : uStartB;
        } else if (Math.abs(x - lengthM) < 1e-4) {
          newX = z >= 0 ? uEndA : uEndB;
        }
        if (newX !== x) {
          posAttr.setX(i, newX);
          // Keep world-scale planar UVs undistorted on Lato A/B faces
          if (uvAttr && normAttr && Math.abs(normAttr.getZ(i)) > 0.9) {
            uvAttr.setX(i, newX);
          }
        }
      }
      posAttr.needsUpdate = true;
      if (uvAttr) uvAttr.needsUpdate = true;
    }
  }

  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  if (splitFaceGroups) {
    return splitWallGeometryByFace(geometry, lengthM);
  }
  return geometry;
}

/**
 * Generates a planar ShapeGeometry for a room floor polygon.
 * Uses (xM, -yM) in Shape XY so rotating the mesh by rotation.x = -Math.PI/2 places
 * every vertex at exact 3D world (xM, yOffset, yM) with an upward (+Y) normal.
 */
export function buildRoomFloorGeometry(points: Point2D[]): THREE.ShapeGeometry | null {
  if (points.length < 3) return null;
  const shape = new THREE.Shape();
  const first = points[0];
  if (!first) return null;

  shape.moveTo(first.x * CM_TO_M, -first.y * CM_TO_M);
  for (let i = 1; i < points.length; i++) {
    const pt = points[i];
    if (!pt) continue;
    shape.lineTo(pt.x * CM_TO_M, -pt.y * CM_TO_M);
  }
  shape.closePath();

  const geometry = new THREE.ShapeGeometry(shape);
  geometry.computeVertexNormals();
  return geometry;
}

export interface ProjectBounds3D {
  center: [number, number, number];
  radiusM: number;
  isEmpty: boolean;
}

/**
 * Computes bounding sphere/center in 3D meters across one or more floors
 * for clean isometric camera framing (including multi-story elevation).
 */
export function computeMultiFloorBounds3D(floors: FloorLevel[]): ProjectBounds3D {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const include2D = (xCm: number, yCm: number, zLowCm: number, zHighCm: number) => {
    const xm = xCm * CM_TO_M;
    const zm = yCm * CM_TO_M;
    minX = Math.min(minX, xm);
    maxX = Math.max(maxX, xm);
    minZ = Math.min(minZ, zm);
    maxZ = Math.max(maxZ, zm);
    minY = Math.min(minY, zLowCm * CM_TO_M);
    maxY = Math.max(maxY, zHighCm * CM_TO_M);
  };

  for (const fl of floors) {
    for (const w of fl.walls) {
      include2D(w.start.x, w.start.y, fl.elevationCm, fl.elevationCm + w.height);
      include2D(w.end.x, w.end.y, fl.elevationCm, fl.elevationCm + w.height);
    }
    for (const r of fl.rooms) {
      for (const p of r.points) {
        include2D(p.x, p.y, fl.elevationCm, fl.elevationCm + r.ceilingHeight);
      }
    }
    if (
      fl.walls.length === 0 &&
      fl.rooms.length === 0 &&
      fl.floorplan.dataUrl &&
      fl.floorplan.naturalWidth > 0
    ) {
      const fwCm = (fl.floorplan.naturalWidth / fl.floorplan.pixelsPerMeter) * 100;
      const fhCm = (fl.floorplan.naturalHeight / fl.floorplan.pixelsPerMeter) * 100;
      include2D(fl.floorplan.offsetX, fl.floorplan.offsetY, fl.elevationCm, fl.elevationCm + 270);
      include2D(
        fl.floorplan.offsetX + fwCm,
        fl.floorplan.offsetY + fhCm,
        fl.elevationCm,
        fl.elevationCm + 270,
      );
    }
  }

  if (!Number.isFinite(minX)) {
    return { center: [3, 1.2, 3], radiusM: 5, isEmpty: true };
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const spanX = Math.max(2, maxX - minX);
  const spanY = Math.max(2, maxY - minY);
  const spanZ = Math.max(2, maxZ - minZ);
  const radiusM = Math.max(2.5, Math.hypot(spanX, spanY, spanZ) * 0.55);

  return {
    center: [cx, cy, cz],
    radiusM,
    isEmpty: false,
  };
}

/**
 * Computes a clean architectural slab bounding box under an elevated floor
 * (derived from its walls & rooms footprint) for crisp visual separation in multi-floor 3D.
 */
export function computeFloorSlabBox(
  floor: FloorLevel,
): { centerX: number; centerZ: number; widthM: number; depthM: number; thicknessM: number } | null {
  if (floor.elevationCm <= 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const w of floor.walls) {
    const halfT = w.thickness / 2;
    minX = Math.min(minX, w.start.x - halfT, w.end.x - halfT);
    maxX = Math.max(maxX, w.start.x + halfT, w.end.x + halfT);
    minY = Math.min(minY, w.start.y - halfT, w.end.y - halfT);
    maxY = Math.max(maxY, w.start.y + halfT, w.end.y + halfT);
  }
  if (!Number.isFinite(minX)) return null;

  const thicknessM = Math.max(0.15, (floor.slabThicknessCm || 30) * CM_TO_M);
  return {
    centerX: ((minX + maxX) / 2) * CM_TO_M,
    centerZ: ((minY + maxY) / 2) * CM_TO_M,
    widthM: (maxX - minX) * CM_TO_M,
    depthM: (maxY - minY) * CM_TO_M,
    thicknessM,
  };
}

/**
 * Builds an extruded 3D architectural floor slab with real stairwell cutout holes
 * using THREE.Shape + shape.holes + THREE.ExtrudeGeometry.
 * Coordinate convention matches `buildRoomFloorGeometry`: Shape XY = (xM, -yM),
 * rotated by rotation.x = -Math.PI/2 so extrusion goes UP along +Y from -thicknessM to 0.
 */
export function buildFloorSlabGeometry(
  floor: FloorLevel,
  extraCutouts: Point2D[][] = [],
): { geometry: THREE.ExtrudeGeometry; thicknessM: number } | null {
  if (floor.elevationCm <= 0) return null;
  const thicknessM = Math.max(0.15, (floor.slabThicknessCm || 30) * CM_TO_M);

  let outline: Point2D[] = [];
  if (floor.slabOutline && floor.slabOutline.length >= 3) {
    outline = floor.slabOutline;
  } else {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const w of floor.walls) {
      const halfT = w.thickness / 2;
      minX = Math.min(minX, w.start.x - halfT, w.end.x - halfT);
      maxX = Math.max(maxX, w.start.x + halfT, w.end.x + halfT);
      minY = Math.min(minY, w.start.y - halfT, w.end.y - halfT);
      maxY = Math.max(maxY, w.start.y + halfT, w.end.y + halfT);
    }
    if (!Number.isFinite(minX)) return null;
    outline = [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ];
  }

  const shape = new THREE.Shape();
  const first = outline[0]!;
  shape.moveTo(first.x * CM_TO_M, -first.y * CM_TO_M);
  for (let i = 1; i < outline.length; i++) {
    const pt = outline[i]!;
    shape.lineTo(pt.x * CM_TO_M, -pt.y * CM_TO_M);
  }
  shape.closePath();

  const allCutouts = [...(floor.slabCutouts ?? []), ...extraCutouts];
  for (const poly of allCutouts) {
    if (poly.length < 3) continue;
    const hole = new THREE.Path();
    const h0 = poly[0]!;
    hole.moveTo(h0.x * CM_TO_M, -h0.y * CM_TO_M);
    for (let i = 1; i < poly.length; i++) {
      const hp = poly[i]!;
      hole.lineTo(hp.x * CM_TO_M, -hp.y * CM_TO_M);
    }
    hole.closePath();
    shape.holes.push(hole);
  }

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thicknessM,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1,
  });
  geometry.computeVertexNormals();
  return { geometry, thicknessM };
}

/**
 * Computes virtual open portal cutouts on upper-floor walls intersected by a staircase
 * arrival flight from a lower floor (e.g. Flight 2 arriving at p1_w_corr_west on P1),
 * without mutating saved .kantier.json files.
 */
export function computeStairArrivalCutouts(
  floor: FloorLevel,
  allFloors: FloorLevel[],
): Map<string, Opening[]> {
  const result = new Map<string, Opening[]>();
  if (floor.elevationCm <= 0) return result;

  let portalIdx = 0;
  for (const other of allFloors) {
    if (other.elevationCm >= floor.elevationCm) continue;
    for (const stair of other.stairs ?? []) {
      for (const flight of stair.flights) {
        const landingElev = other.elevationCm + flight.endElevationCm;
        if (Math.abs(landingElev - floor.elevationCm) > 25) continue;

        for (const wall of floor.walls) {
          const proj = projectPointOntoSegment(flight.end, wall.start, wall.end);
          if (proj.distance <= wall.thickness / 2 + 18) {
            const portal: Opening = {
              id: `stair_portal_${wall.id}_${portalIdx++}`,
              wallId: wall.id,
              offsetFromStart: proj.offsetFromStart,
              width: flight.widthCm + 8,
              height: Math.max(210, wall.height - 4),
              sillHeight: 0,
              type: 'door',
              swingDirection: 'left_in',
            };
            const list = result.get(wall.id);
            if (list) list.push(portal);
            else result.set(wall.id, [portal]);
          }
        }
      }
    }
  }

  return result;
}

export function computeProjectBounds3D(
  walls: Wall[],
  rooms: Room[],
  floorplan?: {
    dataUrl: string | null;
    naturalWidth: number;
    naturalHeight: number;
    pixelsPerMeter: number;
    offsetX: number;
    offsetY: number;
  },
): ProjectBounds3D {
  return computeMultiFloorBounds3D([
    {
      id: 'tmp',
      name: 'tmp',
      elevationCm: 0,
      slabThicknessCm: 20,
      floorplan: floorplan
        ? { ...floorplan, fileName: null, opacity: 0.5, locked: false }
        : {
            dataUrl: null,
            fileName: null,
            naturalWidth: 0,
            naturalHeight: 0,
            opacity: 0.5,
            pixelsPerMeter: 100,
            offsetX: 0,
            offsetY: 0,
            locked: false,
          },
      walls,
      openings: [],
      rooms,
      mepNodes: [],
      mepRoutes: [],
      furniture: [],
    },
  ]);
}
