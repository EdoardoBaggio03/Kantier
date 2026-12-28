import type {
  FloorUnderlay,
  OpeningType,
  Point2D,
  RoomType,
  SwingDirection,
  WallType,
} from '@/types/project';
import { computePolygonAreaSqm, computePolygonCentroid } from '@/engine/geometry';
import { underlayLocalCmToWorld } from '@/engine/underlayMath';

/** Cached lightweight vector primitives extracted from a PDF page in rasterized pixel coords. */
export interface VectorPrimitives {
  /** Line segments: [x1, y1, x2, y2] in underlay raster pixel coordinates */
  segments: [number, number, number, number][];
  /** Axis-aligned filled rectangles: [x1, y1, x2, y2] in underlay raster pixel coordinates */
  filledRects: [number, number, number, number][];
}

export type AutoTraceModePreference = 'auto' | 'vector' | 'raster';

export interface AutoTraceParams {
  /** Engine selection: 'auto' uses vector when >= 12 primitives exist, else raster */
  mode: AutoTraceModePreference;
  /** Grayscale luminance threshold (0-255; darker than threshold = ink) */
  threshold: number;
  /** Minimum wall thickness in cm */
  minWallThicknessCm: number;
  /** Maximum wall thickness in cm */
  maxWallThicknessCm: number;
  /** Collinear merge / corner snap / polygon simplification tolerance in cm */
  snapCm: number;
  /** Detect collinear wall gaps between 65 cm and 260 cm as openings */
  detectOpenings: boolean;
  /** Detect enclosed room regions >= 0.8 sqm via flood-fill */
  detectRooms: boolean;
  /** Restrict detection to horizontal/vertical 0°/90° walls */
  orthogonalOnly: boolean;
}

export const DEFAULT_AUTO_TRACE_PARAMS: AutoTraceParams = {
  mode: 'auto',
  threshold: 160,
  minWallThicknessCm: 8,
  maxWallThicknessCm: 45,
  snapCm: 8,
  detectOpenings: true,
  detectRooms: true,
  orthogonalOnly: true,
};

/** Intermediate wall centerline in unrotated underlay local centimeters. */
export interface RawWallSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
}

export interface ProposedWall {
  tempId: string;
  start: Point2D;
  end: Point2D;
  thickness: number;
  height: number;
  type: WallType;
  phase: 'existing';
}

export interface ProposedOpening {
  tempId: string;
  wallTempId: string;
  offsetFromStart: number;
  width: number;
  height: number;
  sillHeight: number;
  type: OpeningType;
  swingDirection: SwingDirection;
  phase: 'existing';
}

export interface ProposedRoom {
  tempId: string;
  name: string;
  type: RoomType;
  points: Point2D[];
  ceilingHeight: number;
  areaSqm: number;
}

export interface AutoTraceStats {
  wallCount: number;
  openingCount: number;
  roomCount: number;
  elapsedMs: number;
}

export interface AutoTraceResult {
  mode: 'vector' | 'raster';
  hasVectorData: boolean;
  walls: ProposedWall[];
  openings: ProposedOpening[];
  rooms: ProposedRoom[];
  stats: AutoTraceStats;
  warnings: string[];
}

export type UnderlayTransformRef = Pick<FloorUnderlay, 'x' | 'y' | 'cmPerPx' | 'rotation'>;

const MIN_WALL_LENGTH_CM = 20;
const MIN_OPENING_GAP_CM = 65;
const MAX_OPENING_GAP_CM = 260;
const MIN_ROOM_AREA_SQM = 0.8;
const DEFAULT_WALL_HEIGHT_CM = 270;
const DEFAULT_DOOR_HEIGHT_CM = 210;

interface LocalOpening {
  /** Center distance from wall start along wall direction (cm) */
  offsetFromStart: number;
  width: number;
}

interface WorkingWall {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
  openings: LocalOpening[];
}

function segLength(s: Pick<RawWallSegment, 'x1' | 'y1' | 'x2' | 'y2'>): number {
  return Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
}

/** Returns canonical orientation angle in [0, Math.PI). */
function canonicalAngle(x1: number, y1: number, x2: number, y2: number): number {
  let a = Math.atan2(y2 - y1, x2 - x1);
  if (a < 0) a += Math.PI;
  if (a >= Math.PI - 1e-6) a = 0;
  return a;
}

function angleDiffRad(a: number, b: number): number {
  let d = Math.abs(a - b) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return d;
}

function canonicalizeSegment(seg: RawWallSegment): RawWallSegment {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  if (dx < -1e-4 || (Math.abs(dx) <= 1e-4 && dy < 0)) {
    return {
      x1: seg.x2,
      y1: seg.y2,
      x2: seg.x1,
      y2: seg.y1,
      thickness: seg.thickness,
    };
  }
  return { ...seg };
}

function clampThickness(t: number, params: AutoTraceParams): number {
  const clamped = Math.max(params.minWallThicknessCm, Math.min(params.maxWallThicknessCm, t));
  return Math.round(clamped);
}

/**
 * Merges overlapping or nearly touching collinear wall segments into clean continuous centerlines.
 */
export function mergeCollinearWalls(
  rawWalls: RawWallSegment[],
  params: AutoTraceParams,
): RawWallSegment[] {
  const snap = Math.max(2, params.snapCm);
  const maxAngleRad = (4 * Math.PI) / 180;

  let segments: RawWallSegment[] = rawWalls
    .filter((w) => Number.isFinite(w.x1) && Number.isFinite(w.y1) && Number.isFinite(w.x2) && Number.isFinite(w.y2))
    .map((w) => {
      const c = canonicalizeSegment(w);
      return { ...c, thickness: clampThickness(c.thickness, params) };
    })
    .filter((w) => segLength(w) >= 8);

  let mergedAny = true;
  let guard = 0;

  while (mergedAny && guard < 12) {
    mergedAny = false;
    guard++;

    // Sort longest first so major walls absorb fragments cleanly
    segments.sort((a, b) => segLength(b) - segLength(a));
    const used = new Uint8Array(segments.length);
    const next: RawWallSegment[] = [];

    for (let i = 0; i < segments.length; i++) {
      if (used[i]) continue;
      let cur = segments[i]!;
      used[i] = 1;

      let curLen = segLength(cur);
      let curAng = canonicalAngle(cur.x1, cur.y1, cur.x2, cur.y2);
      let ux = Math.cos(curAng);
      let uy = Math.sin(curAng);
      let nx = -uy;
      let ny = ux;

      for (let j = i + 1; j < segments.length; j++) {
        if (used[j]) continue;
        const other = segments[j]!;
        const otherAng = canonicalAngle(other.x1, other.y1, other.x2, other.y2);
        if (angleDiffRad(curAng, otherAng) > maxAngleRad) continue;

        const curOff = ((cur.x1 + cur.x2) * 0.5) * nx + ((cur.y1 + cur.y2) * 0.5) * ny;
        const otherOff = ((other.x1 + other.x2) * 0.5) * nx + ((other.y1 + other.y2) * 0.5) * ny;
        const perpTol = Math.max(snap, Math.min(cur.thickness, other.thickness) * 0.65);
        if (Math.abs(curOff - otherOff) > perpTol) continue;

        const a1 = cur.x1 * ux + cur.y1 * uy;
        const a2 = cur.x2 * ux + cur.y2 * uy;
        const b1 = other.x1 * ux + other.y1 * uy;
        const b2 = other.x2 * ux + other.y2 * uy;
        const minA = Math.min(a1, a2);
        const maxA = Math.max(a1, a2);
        const minB = Math.min(b1, b2);
        const maxB = Math.max(b1, b2);

        const gap = Math.max(minA, minB) - Math.min(maxA, maxB);
        if (gap > snap) continue;

        // Merge into weighted centerline
        const otherLen = segLength(other);
        const totalW = curLen + otherLen;
        const avgOff = (curOff * curLen + otherOff * otherLen) / totalW;
        const avgThick = (cur.thickness * curLen + other.thickness * otherLen) / totalW;
        const pMin = Math.min(minA, minB);
        const pMax = Math.max(maxA, maxB);

        // Snap near-0° / near-90° axis cleanly when orthogonalOnly or within 1.5°
        let finalAng = curAng;
        const deg = (curAng * 180) / Math.PI;
        if (params.orthogonalOnly || deg < 1.5 || deg > 178.5 || Math.abs(deg - 90) < 1.5) {
          finalAng = Math.abs(deg - 90) < 45 ? Math.PI / 2 : 0;
        }
        ux = Math.cos(finalAng);
        uy = Math.sin(finalAng);
        nx = -uy;
        ny = ux;

        cur = canonicalizeSegment({
          x1: ux * pMin + nx * avgOff,
          y1: uy * pMin + ny * avgOff,
          x2: ux * pMax + nx * avgOff,
          y2: uy * pMax + ny * avgOff,
          thickness: clampThickness(avgThick, params),
        });
        curLen = segLength(cur);
        curAng = finalAng;
        used[j] = 1;
        mergedAny = true;
      }

      next.push(cur);
    }

    segments = next;
  }

  return segments.filter((w) => segLength(w) >= MIN_WALL_LENGTH_CM);
}

/**
 * Snaps L-corners and T-junctions by extending/trimming endpoints onto intersecting wall centerlines.
 */
export function snapWallJunctions(
  walls: RawWallSegment[],
  params: AutoTraceParams,
): RawWallSegment[] {
  const out = walls.map((w) => ({ ...w }));
  const snap = Math.max(2, params.snapCm);
  const minAngleBetween = (15 * Math.PI) / 180;

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < out.length; i++) {
      const a = out[i]!;
      const lenA = segLength(a);
      if (lenA < 5) continue;
      const dAx = (a.x2 - a.x1) / lenA;
      const dAy = (a.y2 - a.y1) / lenA;
      const angA = canonicalAngle(a.x1, a.y1, a.x2, a.y2);

      for (const endIdx of [0, 1] as const) {
        const px = endIdx === 0 ? a.x1 : a.x2;
        const py = endIdx === 0 ? a.y1 : a.y2;

        let bestDist = Infinity;
        let bestIx = px;
        let bestIy = py;
        let bestJ = -1;
        let bestTOnB = 0;
        let bestLenB = 0;

        for (let j = 0; j < out.length; j++) {
          if (i === j) continue;
          const b = out[j]!;
          const lenB = segLength(b);
          if (lenB < 5) continue;
          const angB = canonicalAngle(b.x1, b.y1, b.x2, b.y2);
          if (angleDiffRad(angA, angB) < minAngleBetween) continue;

          const dBx = (b.x2 - b.x1) / lenB;
          const dBy = (b.y2 - b.y1) / lenB;
          const det = dAx * dBy - dAy * dBx;
          if (Math.abs(det) < 1e-4) continue;

          // Solve a.start + tA * dA = b.start + tB * dB
          const rx = b.x1 - a.x1;
          const ry = b.y1 - a.y1;
          const tA = (rx * dBy - ry * dBx) / det;
          const tB = (rx * dAy - ry * dAx) / det;

          const ix = a.x1 + tA * dAx;
          const iy = a.y1 + tA * dAy;

          // Distance from this endpoint of A to the intersection
          const distFromEndA = endIdx === 0 ? Math.abs(tA) : Math.abs(tA - lenA);
          // Allow reaching through the perpendicular wall's half-thickness + snap tolerance
          const maxReachA = Math.min(45, snap + b.thickness * 0.65);
          if (distFromEndA > maxReachA) continue;

          // Ensure intersection does not shrink A past minimum length
          const newLenA = endIdx === 0 ? lenA - tA : tA;
          if (newLenA < MIN_WALL_LENGTH_CM * 0.7) continue;

          // Intersection must lie on B or within reach of B's nearest end
          const maxReachB = Math.min(45, snap + a.thickness * 0.65);
          if (tB < -maxReachB || tB > lenB + maxReachB) continue;

          if (distFromEndA < bestDist) {
            bestDist = distFromEndA;
            bestIx = ix;
            bestIy = iy;
            bestJ = j;
            bestTOnB = tB;
            bestLenB = lenB;
          }
        }

        if (bestJ >= 0 && bestDist > 0.05) {
          if (endIdx === 0) {
            a.x1 = bestIx;
            a.y1 = bestIy;
          } else {
            a.x2 = bestIx;
            a.y2 = bestIy;
          }

          // For L-corners where intersection is slightly past B's endpoint, also close B
          const b = out[bestJ]!;
          if (bestTOnB < 0 && bestLenB - bestTOnB >= MIN_WALL_LENGTH_CM) {
            b.x1 = bestIx;
            b.y1 = bestIy;
          } else if (bestTOnB > bestLenB && bestTOnB >= MIN_WALL_LENGTH_CM) {
            b.x2 = bestIx;
            b.y2 = bestIy;
          }
        }
      }
    }
  }

  return out.filter((w) => segLength(w) >= MIN_WALL_LENGTH_CM);
}

/** Checks whether any third wall crosses strictly through the middle 60% of a candidate opening gap. */
function isGapBlockedByWall(
  gx1: number,
  gy1: number,
  gx2: number,
  gy2: number,
  walls: WorkingWall[],
  ignoreA: number,
  ignoreB: number,
): boolean {
  // Shrink test segment to central 60% of the gap so touching jamb walls don't false-trigger
  const mx1 = gx1 + (gx2 - gx1) * 0.2;
  const my1 = gy1 + (gy2 - gy1) * 0.2;
  const mx2 = gx1 + (gx2 - gx1) * 0.8;
  const my2 = gy1 + (gy2 - gy1) * 0.8;

  const dx = mx2 - mx1;
  const dy = my2 - my1;

  for (let k = 0; k < walls.length; k++) {
    if (k === ignoreA || k === ignoreB) continue;
    const w = walls[k]!;
    const wx = w.x2 - w.x1;
    const wy = w.y2 - w.y1;
    const det = dx * wy - dy * wx;
    if (Math.abs(det) < 1e-4) continue;
    const rx = w.x1 - mx1;
    const ry = w.y1 - my1;
    const t = (rx * wy - ry * wx) / det;
    const u = (rx * dy - ry * dx) / det;
    if (t >= 0 && t <= 1 && u >= -0.05 && u <= 1.05) {
      return true;
    }
  }
  return false;
}

/**
 * Merges collinear walls separated by a 65-260 cm gap into continuous walls with proposed door openings.
 */
function detectWallOpenings(
  segments: RawWallSegment[],
  params: AutoTraceParams,
): WorkingWall[] {
  const working: WorkingWall[] = segments.map((s) => ({
    ...canonicalizeSegment(s),
    openings: [],
  }));

  if (!params.detectOpenings) {
    return working;
  }

  const maxAngleRad = (3 * Math.PI) / 180;
  const snap = Math.max(2, params.snapCm);

  let merged = true;
  let guard = 0;

  while (merged && guard < 40) {
    merged = false;
    guard++;

    let bestPair: {
      i: number;
      j: number;
      gapCm: number;
      ux: number;
      uy: number;
      nx: number;
      ny: number;
      avgOff: number;
      pMin: number;
      pMax: number;
      gapStart: number;
      gapEnd: number;
      avgThick: number;
    } | null = null;

    for (let i = 0; i < working.length; i++) {
      const a = working[i]!;
      const lenA = segLength(a);
      const angA = canonicalAngle(a.x1, a.y1, a.x2, a.y2);
      const ux = Math.cos(angA);
      const uy = Math.sin(angA);
      const nx = -uy;
      const ny = ux;
      const offA = ((a.x1 + a.x2) * 0.5) * nx + ((a.y1 + a.y2) * 0.5) * ny;
      const a1 = a.x1 * ux + a.y1 * uy;
      const a2 = a.x2 * ux + a.y2 * uy;
      const minA = Math.min(a1, a2);
      const maxA = Math.max(a1, a2);

      for (let j = i + 1; j < working.length; j++) {
        const b = working[j]!;
        const angB = canonicalAngle(b.x1, b.y1, b.x2, b.y2);
        if (angleDiffRad(angA, angB) > maxAngleRad) continue;

        const maxThick = Math.max(a.thickness, b.thickness);
        if (Math.abs(a.thickness - b.thickness) > Math.max(8, maxThick * 0.4)) continue;

        const offB = ((b.x1 + b.x2) * 0.5) * nx + ((b.y1 + b.y2) * 0.5) * ny;
        const perpTol = Math.max(snap, maxThick * 0.55);
        if (Math.abs(offA - offB) > perpTol) continue;

        const b1 = b.x1 * ux + b.y1 * uy;
        const b2 = b.x2 * ux + b.y2 * uy;
        const minB = Math.min(b1, b2);
        const maxB = Math.max(b1, b2);

        let gapStart: number;
        let gapEnd: number;
        if (maxA < minB) {
          gapStart = maxA;
          gapEnd = minB;
        } else if (maxB < minA) {
          gapStart = maxB;
          gapEnd = minA;
        } else {
          continue; // Overlapping, not a doorway gap
        }

        const gapCm = gapEnd - gapStart;
        if (gapCm < MIN_OPENING_GAP_CM || gapCm > MAX_OPENING_GAP_CM) continue;

        const lenB = segLength(b);
        const avgOff = (offA * lenA + offB * lenB) / (lenA + lenB);
        const gx1 = ux * gapStart + nx * avgOff;
        const gy1 = uy * gapStart + ny * avgOff;
        const gx2 = ux * gapEnd + nx * avgOff;
        const gy2 = uy * gapEnd + ny * avgOff;

        if (isGapBlockedByWall(gx1, gy1, gx2, gy2, working, i, j)) continue;

        if (!bestPair || gapCm < bestPair.gapCm) {
          bestPair = {
            i,
            j,
            gapCm,
            ux,
            uy,
            nx,
            ny,
            avgOff,
            pMin: Math.min(minA, minB),
            pMax: Math.max(maxA, maxB),
            gapStart,
            gapEnd,
            avgThick: clampThickness((a.thickness * lenA + b.thickness * lenB) / (lenA + lenB), params),
          };
        }
      }
    }

    if (!bestPair) break;

    const a = working[bestPair.i]!;
    const b = working[bestPair.j]!;
    const { ux, uy, nx, ny, avgOff, pMin, pMax, gapStart, gapEnd, avgThick } = bestPair;

    const newX1 = ux * pMin + nx * avgOff;
    const newY1 = uy * pMin + ny * avgOff;
    const newX2 = ux * pMax + nx * avgOff;
    const newY2 = uy * pMax + ny * avgOff;
    const mergedLen = Math.hypot(newX2 - newX1, newY2 - newY1);

    // Remap existing openings from both A and B onto the merged wall axis
    const carriedOpenings: LocalOpening[] = [];
    for (const src of [a, b]) {
      const sLen = segLength(src);
      if (sLen < 1e-4) continue;
      const sdx = (src.x2 - src.x1) / sLen;
      const sdy = (src.y2 - src.y1) / sLen;
      for (const op of src.openings) {
        const ox = src.x1 + sdx * op.offsetFromStart;
        const oy = src.y1 + sdy * op.offsetFromStart;
        const proj = (ox - newX1) * ux + (oy - newY1) * uy;
        carriedOpenings.push({
          offsetFromStart: Math.round(proj * 10) / 10,
          width: op.width,
        });
      }
    }

    const gapCenterOffset = (gapStart + gapEnd) * 0.5 - pMin;
    const openingWidth = Math.max(
      MIN_OPENING_GAP_CM,
      Math.min(MAX_OPENING_GAP_CM, Math.round(bestPair.gapCm)),
    );
    const halfW = openingWidth / 2;
    const clampedOffset = Math.max(
      halfW + 2,
      Math.min(Math.max(halfW + 2, mergedLen - halfW - 2), gapCenterOffset),
    );
    carriedOpenings.push({
      offsetFromStart: Math.round(clampedOffset * 10) / 10,
      width: openingWidth,
    });

    working[bestPair.i] = {
      x1: newX1,
      y1: newY1,
      x2: newX2,
      y2: newY2,
      thickness: avgThick,
      openings: carriedOpenings,
    };
    working.splice(bestPair.j, 1);
    merged = true;
  }

  return working;
}

/** Rasterizes a thick wall segment (solid, including endpoint caps) onto a binary occupancy grid. */
function rasterizeWallOnGrid(
  grid: Uint8Array,
  gridW: number,
  gridH: number,
  originX: number,
  originY: number,
  cellCm: number,
  wall: WorkingWall,
): void {
  const len = segLength(wall);
  if (len < 1e-3) return;
  const halfT = Math.max(wall.thickness * 0.5, cellCm * 1.15);
  const pad = halfT + cellCm * 0.75;

  const minGX = Math.max(0, Math.floor((Math.min(wall.x1, wall.x2) - pad - originX) / cellCm));
  const maxGX = Math.min(gridW - 1, Math.ceil((Math.max(wall.x1, wall.x2) + pad - originX) / cellCm));
  const minGY = Math.max(0, Math.floor((Math.min(wall.y1, wall.y2) - pad - originY) / cellCm));
  const maxGY = Math.min(gridH - 1, Math.ceil((Math.max(wall.y1, wall.y2) + pad - originY) / cellCm));

  const dx = wall.x2 - wall.x1;
  const dy = wall.y2 - wall.y1;
  const lenSq = dx * dx + dy * dy;
  // Slightly extend endpoints by cellCm so corner junctions never leak diagonally
  const extT = (cellCm * 0.9) / len;
  const threshSq = halfT * halfT;

  for (let gy = minGY; gy <= maxGY; gy++) {
    const py = originY + (gy + 0.5) * cellCm;
    const rowOff = gy * gridW;
    for (let gx = minGX; gx <= maxGX; gx++) {
      const px = originX + (gx + 0.5) * cellCm;
      const rawT = ((px - wall.x1) * dx + (py - wall.y1) * dy) / lenSq;
      const t = Math.max(-extT, Math.min(1 + extT, rawT));
      const cx = wall.x1 + t * dx;
      const cy = wall.y1 + t * dy;
      const distSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
      if (distSq <= threshSq) {
        grid[rowOff + gx] = 1;
      }
    }
  }
}

/** Douglas-Peucker simplification on an open polyline. */
export function douglasPeucker(points: Point2D[], epsilon: number): Point2D[] {
  if (points.length <= 2) return points;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const len = Math.hypot(dx, dy);

  let maxDist = -1;
  let splitIdx = 0;

  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    let dist: number;
    if (len < 1e-6) {
      dist = Math.hypot(p.x - first.x, p.y - first.y);
    } else {
      dist = Math.abs(dy * p.x - dx * p.y + last.x * first.y - last.y * first.x) / len;
    }
    if (dist > maxDist) {
      maxDist = dist;
      splitIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = douglasPeucker(points.slice(0, splitIdx + 1), epsilon);
    const right = douglasPeucker(points.slice(splitIdx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

/** Simplifies a closed polygon with Douglas-Peucker and removes near-collinear/duplicate vertices. */
function simplifyClosedPolygon(points: Point2D[], epsilon: number): Point2D[] {
  if (points.length < 3) return points;

  // Find two farthest vertices to split the closed ring cleanly for DP
  let idxA = 0;
  let idxB = Math.floor(points.length / 2);
  let maxDistSq = -1;
  const anchor = points[0]!;
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!;
    const dSq = (p.x - anchor.x) ** 2 + (p.y - anchor.y) ** 2;
    if (dSq > maxDistSq) {
      maxDistSq = dSq;
      idxB = i;
    }
  }
  const pB = points[idxB]!;
  maxDistSq = -1;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const dSq = (p.x - pB.x) ** 2 + (p.y - pB.y) ** 2;
    if (dSq > maxDistSq) {
      maxDistSq = dSq;
      idxA = i;
    }
  }

  const ordered: Point2D[] = [];
  for (let k = 0; k < points.length; k++) {
    ordered.push(points[(idxA + k) % points.length]!);
  }
  const split = (idxB - idxA + points.length) % points.length;
  if (split <= 0 || split >= ordered.length) return points;

  const arc1 = douglasPeucker(ordered.slice(0, split + 1), epsilon);
  const arc2 = douglasPeucker(ordered.slice(split).concat([ordered[0]!]), epsilon);
  const combined = arc1.slice(0, -1).concat(arc2.slice(0, -1));

  // Prune redundant collinear or micro-step vertices
  const cleaned: Point2D[] = [];
  for (let i = 0; i < combined.length; i++) {
    const prev = combined[(i - 1 + combined.length) % combined.length]!;
    const cur = combined[i]!;
    const next = combined[(i + 1) % combined.length]!;
    if (Math.hypot(cur.x - prev.x, cur.y - prev.y) < 3) continue;
    const cross = Math.abs((cur.x - prev.x) * (next.y - cur.y) - (cur.y - prev.y) * (next.x - cur.x));
    const base = Math.hypot(next.x - prev.x, next.y - prev.y);
    if (base > 1e-4 && cross / base < Math.min(epsilon * 0.5, 4)) continue;
    cleaned.push({
      x: Math.round(cur.x * 10) / 10,
      y: Math.round(cur.y * 10) / 10,
    });
  }

  return cleaned.length >= 3 ? cleaned : combined;
}

/**
 * Extracts the outer boundary polygon of a connected grid component via directed dual-lattice edges.
 * Automatically ignores interior holes (pillars) by selecting the cycle with maximum area.
 */
function extractComponentOuterContour(
  compGrid: Int32Array,
  gridW: number,
  gridH: number,
  compId: number,
  minGX: number,
  maxGX: number,
  minGY: number,
  maxGY: number,
  originX: number,
  originY: number,
  cellCm: number,
): Point2D[] {
  const stride = gridW + 1;
  const edgeMap = new Map<number, number[]>();

  const addEdge = (x1: number, y1: number, x2: number, y2: number) => {
    const from = y1 * stride + x1;
    const to = y2 * stride + x2;
    const list = edgeMap.get(from);
    if (list) list.push(to);
    else edgeMap.set(from, [to]);
  };

  for (let gy = minGY; gy <= maxGY; gy++) {
    for (let gx = minGX; gx <= maxGX; gx++) {
      if (compGrid[gy * gridW + gx] !== compId) continue;
      if (gy === 0 || compGrid[(gy - 1) * gridW + gx] !== compId) {
        addEdge(gx, gy, gx + 1, gy);
      }
      if (gx === gridW - 1 || compGrid[gy * gridW + gx + 1] !== compId) {
        addEdge(gx + 1, gy, gx + 1, gy + 1);
      }
      if (gy === gridH - 1 || compGrid[(gy + 1) * gridW + gx] !== compId) {
        addEdge(gx + 1, gy + 1, gx, gy + 1);
      }
      if (gx === 0 || compGrid[gy * gridW + gx - 1] !== compId) {
        addEdge(gx, gy + 1, gx, gy);
      }
    }
  }

  let bestLoop: Point2D[] = [];
  let bestArea = 0;

  while (edgeMap.size > 0) {
    const firstEntry = edgeMap.entries().next().value as [number, number[]] | undefined;
    if (!firstEntry) break;
    const startKey = firstEntry[0];
    const loopKeys: number[] = [startKey];
    let cur = startKey;
    let prevDx = 0;
    let prevDy = 0;

    let stepGuard = 0;
    while (stepGuard < 100000) {
      stepGuard++;
      const targets = edgeMap.get(cur);
      if (!targets || targets.length === 0) break;

      let nextIdx = 0;
      if (targets.length > 1 && (prevDx !== 0 || prevDy !== 0)) {
        // Prefer turning right (outer boundary tie-breaker at pinch vertices)
        const cx = cur % stride;
        const cy = Math.floor(cur / stride);
        for (let t = 0; t < targets.length; t++) {
          const nk = targets[t]!;
          const ndx = (nk % stride) - cx;
          const ndy = Math.floor(nk / stride) - cy;
          // Right turn in Y-down coordinates: prevDx * ndy - prevDy * ndx > 0
          if (prevDx * ndy - prevDy * ndx > 0) {
            nextIdx = t;
            break;
          }
        }
      }

      const nextKey = targets.splice(nextIdx, 1)[0]!;
      if (targets.length === 0) edgeMap.delete(cur);

      const cx = cur % stride;
      const cy = Math.floor(cur / stride);
      prevDx = (nextKey % stride) - cx;
      prevDy = Math.floor(nextKey / stride) - cy;
      cur = nextKey;

      if (cur === startKey) break;
      loopKeys.push(cur);
    }

    if (loopKeys.length < 4) continue;

    // Collapse consecutive collinear grid steps before converting to cm
    const rawPts: Point2D[] = [];
    for (let i = 0; i < loopKeys.length; i++) {
      const kPrev = loopKeys[(i - 1 + loopKeys.length) % loopKeys.length]!;
      const kCur = loopKeys[i]!;
      const kNext = loopKeys[(i + 1) % loopKeys.length]!;
      const x0 = kPrev % stride;
      const y0 = Math.floor(kPrev / stride);
      const x1 = kCur % stride;
      const y1 = Math.floor(kCur / stride);
      const x2 = kNext % stride;
      const y2 = Math.floor(kNext / stride);
      if ((x1 - x0) === (x2 - x1) && (y1 - y0) === (y2 - y1)) continue;
      rawPts.push({
        x: originX + x1 * cellCm,
        y: originY + y1 * cellCm,
      });
    }

    const area = computePolygonAreaSqm(rawPts);
    if (area > bestArea) {
      bestArea = area;
      bestLoop = rawPts;
    }
  }

  return bestLoop;
}

/**
 * Flood-fills enclosed interior regions formed by the final solid walls and extracts clean room polygons.
 */
function detectClosedRooms(
  walls: WorkingWall[],
  params: AutoTraceParams,
): { points: Point2D[]; areaSqm: number; centroid: Point2D }[] {
  if (!params.detectRooms || walls.length < 3) return [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const w of walls) {
    minX = Math.min(minX, w.x1, w.x2);
    minY = Math.min(minY, w.y1, w.y2);
    maxX = Math.max(maxX, w.x1, w.x2);
    maxY = Math.max(maxY, w.y1, w.y2);
  }
  if (!Number.isFinite(minX)) return [];

  const padCm = 60;
  const originX = minX - padCm;
  const originY = minY - padCm;
  const spanX = maxX - minX + padCm * 2;
  const spanY = maxY - minY + padCm * 2;

  const cellCm = Math.max(5, Math.ceil(Math.max(spanX, spanY) / 700));
  const gridW = Math.max(4, Math.ceil(spanX / cellCm));
  const gridH = Math.max(4, Math.ceil(spanY / cellCm));

  const grid = new Uint8Array(gridW * gridH);
  for (const w of walls) {
    rasterizeWallOnGrid(grid, gridW, gridH, originX, originY, cellCm, w);
  }

  // BFS flood-fill exterior starting from the entire 4-sided border
  const queue = new Int32Array(gridW * gridH);
  let qHead = 0;
  let qTail = 0;

  const seedExterior = (idx: number) => {
    if (grid[idx] === 0) {
      grid[idx] = 2;
      queue[qTail++] = idx;
    }
  };

  for (let gx = 0; gx < gridW; gx++) {
    seedExterior(gx);
    seedExterior((gridH - 1) * gridW + gx);
  }
  for (let gy = 0; gy < gridH; gy++) {
    seedExterior(gy * gridW);
    seedExterior(gy * gridW + gridW - 1);
  }

  while (qHead < qTail) {
    const idx = queue[qHead++]!;
    const gx = idx % gridW;
    const gy = (idx - gx) / gridW;
    if (gx > 0 && grid[idx - 1] === 0) {
      grid[idx - 1] = 2;
      queue[qTail++] = idx - 1;
    }
    if (gx < gridW - 1 && grid[idx + 1] === 0) {
      grid[idx + 1] = 2;
      queue[qTail++] = idx + 1;
    }
    if (gy > 0 && grid[idx - gridW] === 0) {
      grid[idx - gridW] = 2;
      queue[qTail++] = idx - gridW;
    }
    if (gy < gridH - 1 && grid[idx + gridW] === 0) {
      grid[idx + gridW] = 2;
      queue[qTail++] = idx + gridW;
    }
  }

  // Connected components for remaining interior cells (grid === 0)
  const compGrid = new Int32Array(gridW * gridH);
  let nextCompId = 1;
  const cellAreaSqm = (cellCm * cellCm) / 10000;
  const minCells = Math.ceil(MIN_ROOM_AREA_SQM / cellAreaSqm);
  const dpEps = Math.max(cellCm * 1.4, Math.min(params.snapCm, 12));

  const rooms: { points: Point2D[]; areaSqm: number; centroid: Point2D }[] = [];

  for (let idx = 0; idx < grid.length; idx++) {
    if (grid[idx] !== 0 || compGrid[idx] !== 0) continue;

    const compId = nextCompId++;
    qHead = 0;
    qTail = 0;
    compGrid[idx] = compId;
    queue[qTail++] = idx;

    let minGX = gridW;
    let maxGX = 0;
    let minGY = gridH;
    let maxGY = 0;

    while (qHead < qTail) {
      const cur = queue[qHead++]!;
      const gx = cur % gridW;
      const gy = (cur - gx) / gridW;
      if (gx < minGX) minGX = gx;
      if (gx > maxGX) maxGX = gx;
      if (gy < minGY) minGY = gy;
      if (gy > maxGY) maxGY = gy;

      if (gx > 0 && grid[cur - 1] === 0 && compGrid[cur - 1] === 0) {
        compGrid[cur - 1] = compId;
        queue[qTail++] = cur - 1;
      }
      if (gx < gridW - 1 && grid[cur + 1] === 0 && compGrid[cur + 1] === 0) {
        compGrid[cur + 1] = compId;
        queue[qTail++] = cur + 1;
      }
      if (gy > 0 && grid[cur - gridW] === 0 && compGrid[cur - gridW] === 0) {
        compGrid[cur - gridW] = compId;
        queue[qTail++] = cur - gridW;
      }
      if (gy < gridH - 1 && grid[cur + gridW] === 0 && compGrid[cur + gridW] === 0) {
        compGrid[cur + gridW] = compId;
        queue[qTail++] = cur + gridW;
      }
    }

    if (qTail < minCells) continue;

    const rawPoly = extractComponentOuterContour(
      compGrid,
      gridW,
      gridH,
      compId,
      minGX,
      maxGX,
      minGY,
      maxGY,
      originX,
      originY,
      cellCm,
    );
    if (rawPoly.length < 3) continue;

    const simplified = simplifyClosedPolygon(rawPoly, dpEps);
    if (simplified.length < 3) continue;

    const areaSqm = computePolygonAreaSqm(simplified);
    if (areaSqm < MIN_ROOM_AREA_SQM) continue;

    rooms.push({
      points: simplified,
      areaSqm: Math.round(areaSqm * 100) / 100,
      centroid: computePolygonCentroid(simplified),
    });
  }

  // Deterministic naming order: top-to-bottom bands, then left-to-right
  rooms.sort((a, b) => {
    const bandDiff = Math.round(a.centroid.y / 120) - Math.round(b.centroid.y / 120);
    if (bandDiff !== 0) return bandDiff;
    return a.centroid.x - b.centroid.x;
  });

  return rooms;
}

/**
 * Shared post-processing pipeline used by both Vector (Track A) and Raster CV (Track B).
 * Takes raw wall centerlines in underlay local cm and produces world-space walls, openings, and rooms.
 */
export function finalizeAutoTrace(
  rawWallsLocalCm: RawWallSegment[],
  params: AutoTraceParams,
  underlay: UnderlayTransformRef,
  mode: 'vector' | 'raster',
  hasVectorData: boolean,
  startTimeMs: number,
  extraWarnings: string[] = [],
): AutoTraceResult {
  const warnings = [...extraWarnings];

  const merged = mergeCollinearWalls(rawWallsLocalCm, params);
  const snapped = snapWallJunctions(merged, params);
  // Re-merge collinear segments that became touching after snapping onto T-junctions
  const consolidated = mergeCollinearWalls(snapped, params);
  const workingWalls = detectWallOpenings(consolidated, params);
  const localRooms = detectClosedRooms(workingWalls, params);

  const walls: ProposedWall[] = [];
  const openings: ProposedOpening[] = [];
  let openingSeq = 1;

  for (let i = 0; i < workingWalls.length; i++) {
    const w = workingWalls[i]!;
    if (segLength(w) < MIN_WALL_LENGTH_CM) continue;

    const wallTempId = `at_wall_${i + 1}`;
    const startWorld = underlayLocalCmToWorld(underlay, w.x1, w.y1);
    const endWorld = underlayLocalCmToWorld(underlay, w.x2, w.y2);
    const worldLen = Math.hypot(endWorld.x - startWorld.x, endWorld.y - startWorld.y);
    if (worldLen < MIN_WALL_LENGTH_CM) continue;

    const thickness = clampThickness(w.thickness, params);
    const wallType: WallType = thickness >= 20 ? 'load_bearing' : 'partition';

    walls.push({
      tempId: wallTempId,
      start: startWorld,
      end: endWorld,
      thickness,
      height: DEFAULT_WALL_HEIGHT_CM,
      type: wallType,
      phase: 'existing',
    });

    for (const op of w.openings) {
      const halfW = op.width / 2;
      const safeOffset = Math.max(
        halfW + 1,
        Math.min(Math.max(halfW + 1, worldLen - halfW - 1), op.offsetFromStart),
      );
      openings.push({
        tempId: `at_op_${openingSeq++}`,
        wallTempId,
        offsetFromStart: Math.round(safeOffset * 10) / 10,
        width: op.width,
        height: DEFAULT_DOOR_HEIGHT_CM,
        sillHeight: 0,
        type: 'door',
        swingDirection: 'left_in',
        phase: 'existing',
      });
    }
  }

  const rooms: ProposedRoom[] = localRooms.map((r, idx) => ({
    tempId: `at_room_${idx + 1}`,
    name: `Locale ${idx + 1}`,
    type: 'living',
    points: r.points.map((pt) => underlayLocalCmToWorld(underlay, pt.x, pt.y)),
    ceilingHeight: DEFAULT_WALL_HEIGHT_CM,
    areaSqm: r.areaSqm,
  }));

  if (walls.length === 0) {
    warnings.push(
      mode === 'vector'
        ? 'Nessun muro rilevato dai vettori PDF con gli spessori selezionati. Prova a cambiare parametri o passa a Immagine CV.'
        : 'Nessun muro rilevato. Prova ad aumentare la sensibilità nero o verificare la calibrazione.',
    );
  }

  const elapsedMs = Math.max(1, Math.round(performance.now() - startTimeMs));

  return {
    mode,
    hasVectorData,
    walls,
    openings,
    rooms,
    stats: {
      wallCount: walls.length,
      openingCount: openings.length,
      roomCount: rooms.length,
      elapsedMs,
    },
    warnings,
  };
}
