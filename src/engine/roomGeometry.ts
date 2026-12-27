import {
  computePolygonAreaSqm,
  computePolygonCentroid,
  distance2D,
  getWallPolygon,
  projectPointOntoSegment,
  roundTo,
} from '@/engine/geometry';
import { isPointInPolygon } from '@/engine/mepRouting';
import type { MepNode, Opening, Point2D, Room, Wall } from '@/types/project';
import type { SnapKind, SnapSettings } from '@/types/tools';

const EPS = 1e-4;
const COORD_SNAP_KEY_SCALE = 20; // 0.05 cm quantization for graph vertices

function roundCoord(v: number): number {
  return Math.round(v * 10) / 10;
}

function cross2D(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function signedPolygonArea(points: Point2D[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

/** Ensures positive signed area (`sum(x_i*y_{i+1} - x_{i+1}*y_i) > 0`), so interior is on `+cross` side. */
export function ensurePositiveOrientation(points: Point2D[]): Point2D[] {
  if (points.length < 3) return points.map((p) => ({ x: p.x, y: p.y }));
  const copy = points.map((p) => ({ x: p.x, y: p.y }));
  if (signedPolygonArea(copy) < 0) {
    copy.reverse();
  }
  return copy;
}

/**
 * Cleans up a room polygon by removing consecutive near-duplicate vertices
 * and collinear intermediate points (keeping at least 3 vertices when possible).
 */
export function simplifyRoomPolygon(points: Point2D[], epsilonCm = 0.25): Point2D[] {
  if (points.length === 0) return [];

  // 1. Remove consecutive near-duplicates
  const deduped: Point2D[] = [];
  for (const pt of points) {
    const p = { x: roundCoord(pt.x), y: roundCoord(pt.y) };
    const prev = deduped[deduped.length - 1];
    if (!prev || distance2D(prev, p) >= 0.4) {
      deduped.push(p);
    }
  }
  while (deduped.length > 2 && distance2D(deduped[0]!, deduped[deduped.length - 1]!) < 0.4) {
    deduped.pop();
  }
  if (deduped.length <= 3) return deduped;

  // 2. Iteratively prune collinear intermediate vertices
  let current = deduped;
  let changed = true;
  while (changed && current.length > 3) {
    changed = false;
    const next: Point2D[] = [];
    const n = current.length;
    for (let i = 0; i < n; i++) {
      const prev = current[(i - 1 + n) % n]!;
      const curr = current[i]!;
      const nxt = current[(i + 1) % n]!;
      const segLen = distance2D(prev, nxt);
      if (segLen < 0.2) {
        changed = true;
        continue;
      }
      const proj = projectPointOntoSegment(curr, prev, nxt);
      if (proj.distance <= epsilonCm) {
        changed = true;
        continue;
      }
      next.push(curr);
    }
    if (next.length >= 3) {
      current = next;
    } else {
      break;
    }
  }

  return current;
}

function segmentsProperlyOrImproperlyIntersect(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D,
): boolean {
  const rX = a2.x - a1.x;
  const rY = a2.y - a1.y;
  const sX = b2.x - b1.x;
  const sY = b2.y - b1.y;
  const denom = cross2D(rX, rY, sX, sY);
  const qpX = b1.x - a1.x;
  const qpY = b1.y - a1.y;

  if (Math.abs(denom) < 1e-6) {
    // Collinear overlap check
    if (Math.abs(cross2D(qpX, qpY, rX, rY)) > 1e-3) return false;
    const rLenSq = rX * rX + rY * rY;
    if (rLenSq < 1e-6) return false;
    const t0 = ((b1.x - a1.x) * rX + (b1.y - a1.y) * rY) / rLenSq;
    const t1 = ((b2.x - a1.x) * rX + (b2.y - a1.y) * rY) / rLenSq;
    const lo = Math.min(t0, t1);
    const hi = Math.max(t0, t1);
    return hi > EPS && lo < 1 - EPS;
  }

  const t = cross2D(qpX, qpY, sX, sY) / denom;
  const u = cross2D(qpX, qpY, rX, rY) / denom;
  return t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS;
}

/** Returns true if any two non-adjacent edges of the polygon intersect or overlap. */
export function isPolygonSelfIntersecting(points: Point2D[]): boolean {
  const n = points.length;
  if (n < 3) return true;
  for (let i = 0; i < n; i++) {
    const a1 = points[i]!;
    const a2 = points[(i + 1) % n]!;
    if (distance2D(a1, a2) < 0.5) return true;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // Adjacent wrap-around edge
      const b1 = points[j]!;
      const b2 = points[(j + 1) % n]!;
      if (segmentsProperlyOrImproperlyIntersect(a1, a2, b1, b2)) {
        return true;
      }
    }
  }
  return false;
}

export interface RoomPolygonValidation {
  valid: boolean;
  reason?: string;
  simplified: Point2D[];
  areaSqm: number;
}

/** Validates and simplifies an edited room polygon before committing to store. */
export function validateRoomPolygon(
  points: Point2D[],
  minAreaSqm = 0.2,
): RoomPolygonValidation {
  const simplified = simplifyRoomPolygon(points);
  if (simplified.length < 3) {
    return {
      valid: false,
      reason: 'Il locale deve avere almeno 3 vertici distinti.',
      simplified,
      areaSqm: 0,
    };
  }
  const areaSqm = computePolygonAreaSqm(simplified);
  if (areaSqm < minAreaSqm) {
    return {
      valid: false,
      reason: `Superficie troppo piccola (${areaSqm.toFixed(2)} mq).`,
      simplified,
      areaSqm,
    };
  }
  if (isPolygonSelfIntersecting(simplified)) {
    return {
      valid: false,
      reason: 'Il poligono si auto-interseca.',
      simplified,
      areaSqm,
    };
  }
  return { valid: true, simplified, areaSqm };
}

function minDistanceToPolygonBoundary(pt: Point2D, points: Point2D[]): number {
  let minDist = Infinity;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    const d = projectPointOntoSegment(pt, a, b).distance;
    if (d < minDist) minDist = d;
  }
  return minDist;
}

/**
 * Computes a guaranteed interior label position for a room polygon.
 * Uses the geometric centroid when it sits comfortably inside (rectangles / convex rooms),
 * and falls back to a fast grid-refined Pole of Inaccessibility for concave / L-shaped rooms.
 */
export function computeRoomLabelPoint(points: Point2D[]): Point2D {
  if (points.length < 3) return computePolygonCentroid(points);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  if (width < 1 || height < 1) return computePolygonCentroid(points);

  const centroid = computePolygonCentroid(points);
  if (isPointInPolygon(centroid, points)) {
    const margin = minDistanceToPolygonBoundary(centroid, points);
    if (margin >= Math.min(35, Math.min(width, height) * 0.22)) {
      return centroid;
    }
  }

  // Grid-refined Pole of Inaccessibility: always lands strictly inside the widest arm of L/U shapes
  let bestPt = centroid;
  let bestDist = isPointInPolygon(centroid, points)
    ? minDistanceToPolygonBoundary(centroid, points)
    : -1;

  const coarseCols = 12;
  const coarseRows = 12;
  const stepX = width / coarseCols;
  const stepY = height / coarseRows;

  for (let ix = 0; ix < coarseCols; ix++) {
    for (let iy = 0; iy < coarseRows; iy++) {
      const candidate = {
        x: minX + (ix + 0.5) * stepX,
        y: minY + (iy + 0.5) * stepY,
      };
      if (!isPointInPolygon(candidate, points)) continue;
      const d = minDistanceToPolygonBoundary(candidate, points);
      if (d > bestDist) {
        bestDist = d;
        bestPt = candidate;
      }
    }
  }

  // Two local refinement passes
  let rx = stepX;
  let ry = stepY;
  for (let pass = 0; pass < 2; pass++) {
    const base = bestPt;
    for (let gx = -2; gx <= 2; gx++) {
      for (let gy = -2; gy <= 2; gy++) {
        if (gx === 0 && gy === 0) continue;
        const candidate = { x: base.x + (gx * rx) / 2, y: base.y + (gy * ry) / 2 };
        if (!isPointInPolygon(candidate, points)) continue;
        const d = minDistanceToPolygonBoundary(candidate, points);
        if (d > bestDist) {
          bestDist = d;
          bestPt = candidate;
        }
      }
    }
    rx *= 0.45;
    ry *= 0.45;
  }

  return bestPt;
}

export interface RoomSnapResult {
  point: Point2D;
  kind: SnapKind;
  guidePoint?: Point2D;
}

/** Collects wall endpoints, wall face corners (from getWallPolygon), and long wall face segments. */
function collectWallSnapFeatures(walls: Wall[]): {
  corners: Point2D[];
  faceSegments: [Point2D, Point2D][];
} {
  const corners: Point2D[] = [];
  const faceSegments: [Point2D, Point2D][] = [];
  for (const w of walls) {
    corners.push(w.start, w.end);
    const poly = getWallPolygon(w);
    if (poly.length === 4) {
      const p0 = poly[0]!;
      const p1 = poly[1]!;
      const p2 = poly[2]!;
      const p3 = poly[3]!;
      corners.push(p0, p1, p2, p3);
      faceSegments.push([p0, p1], [p2, p3]);
    }
  }
  return { corners, faceSegments };
}

/**
 * Smart snap for dragging a room vertex:
 * 1. Wall endpoints & wall inner/outer face corners
 * 2. Other room vertices
 * 3. Wall face segments (perpendicular snap onto inner/outer plaster face)
 * 4. Alignment with adjacent room vertices (0°/90° orthogonal snap)
 * 5. Metric grid
 */
export function computeRoomVertexSnap(
  rawPoint: Point2D,
  walls: Wall[],
  rooms: Room[],
  editingRoomId: string,
  snap: SnapSettings,
  options?: {
    snapRadiusCm?: number;
    adjacentVertices?: Point2D[];
  },
): RoomSnapResult {
  if (!snap.enabled) {
    return {
      point: { x: roundCoord(rawPoint.x), y: roundCoord(rawPoint.y) },
      kind: 'none',
    };
  }

  const radius = options?.snapRadiusCm ?? 12;
  const { corners, faceSegments } = collectWallSnapFeatures(walls);

  // 1. Wall endpoints, wall face corners & other room vertices
  let bestCorner: Point2D | null = null;
  let bestCornerDist = radius;
  if (snap.endpoints) {
    for (const c of corners) {
      const d = distance2D(rawPoint, c);
      if (d <= bestCornerDist) {
        bestCornerDist = d;
        bestCorner = c;
      }
    }
    for (const r of rooms) {
      if (r.id === editingRoomId) continue;
      for (const p of r.points) {
        const d = distance2D(rawPoint, p);
        if (d <= bestCornerDist) {
          bestCornerDist = d;
          bestCorner = p;
        }
      }
    }
    if (bestCorner) {
      return {
        point: { x: roundCoord(bestCorner.x), y: roundCoord(bestCorner.y) },
        kind: 'endpoint',
        guidePoint: bestCorner,
      };
    }
  }

  // 2. Snap perpendicularly onto wall faces (keeps room polygons flush with inner plaster faces)
  let bestFacePt: Point2D | null = null;
  let bestFaceDist = radius;
  for (const [a, b] of faceSegments) {
    const proj = projectPointOntoSegment(rawPoint, a, b);
    if (proj.distance <= bestFaceDist) {
      bestFaceDist = proj.distance;
      bestFacePt = proj.point;
    }
  }
  if (bestFacePt) {
    return {
      point: { x: roundCoord(bestFacePt.x), y: roundCoord(bestFacePt.y) },
      kind: 'midpoint',
      guidePoint: bestFacePt,
    };
  }

  // 3. Axis alignment with adjacent vertices of the edited polygon (keeps rectangular rooms crisp)
  let outX = snap.grid && snap.gridSizeCm > 0 ? roundTo(rawPoint.x, snap.gridSizeCm) : roundCoord(rawPoint.x);
  let outY = snap.grid && snap.gridSizeCm > 0 ? roundTo(rawPoint.y, snap.gridSizeCm) : roundCoord(rawPoint.y);
  let orthoSnapped = false;

  if (snap.ortho && options?.adjacentVertices) {
    const orthoTol = Math.min(radius, 10);
    for (const adj of options.adjacentVertices) {
      if (Math.abs(rawPoint.x - adj.x) <= orthoTol) {
        outX = roundCoord(adj.x);
        orthoSnapped = true;
      }
      if (Math.abs(rawPoint.y - adj.y) <= orthoTol) {
        outY = roundCoord(adj.y);
        orthoSnapped = true;
      }
    }
  }

  if (orthoSnapped) {
    return {
      point: { x: outX, y: outY },
      kind: 'ortho',
      guidePoint: { x: outX, y: outY },
    };
  }

  if (snap.grid && snap.gridSizeCm > 0) {
    return { point: { x: outX, y: outY }, kind: 'grid' };
  }

  return {
    point: { x: roundCoord(rawPoint.x), y: roundCoord(rawPoint.y) },
    kind: 'none',
  };
}

export interface RoomEdgeDragResult {
  points: Point2D[];
  offsetCm: number;
  kind: SnapKind;
  guidePoint?: Point2D;
}

/**
 * Translates edge `(edgeIdx -> (edgeIdx + 1) % n)` strictly along its unit normal,
 * snapping cleanly to parallel wall faces, other room vertices, or the metric grid.
 */
export function computeRoomEdgeDrag(
  basePoints: Point2D[],
  edgeIdx: number,
  rawDelta: Point2D,
  walls: Wall[],
  rooms: Room[],
  editingRoomId: string,
  snap: SnapSettings,
  snapRadiusCm = 12,
): RoomEdgeDragResult {
  const n = basePoints.length;
  const p0 = basePoints[edgeIdx];
  const p1 = basePoints[(edgeIdx + 1) % n];
  if (!p0 || !p1) {
    return { points: basePoints, offsetCm: 0, kind: 'none' };
  }

  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.5) {
    return { points: basePoints, offsetCm: 0, kind: 'none' };
  }

  // Unit tangent `u` and unit normal `normal`
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;

  // Raw normal displacement
  let offset = rawDelta.x * nx + rawDelta.y * ny;
  let kind: SnapKind = 'none';
  let guidePoint: Point2D | undefined;

  if (snap.enabled) {
    const midBase = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    const midTarget = { x: midBase.x + nx * offset, y: midBase.y + ny * offset };
    const p0ProjU = p0.x * ux + p0.y * uy;
    const p1ProjU = p1.x * ux + p1.y * uy;
    const minEdgeU = Math.min(p0ProjU, p1ProjU);
    const maxEdgeU = Math.max(p0ProjU, p1ProjU);

    let bestSnapDelta = snapRadiusCm;
    let bestOffset: number | null = null;
    let bestGuide: Point2D | undefined;
    let bestKind: SnapKind = 'none';

    // 1. Snap to parallel wall face lines overlapping this edge's span
    const { faceSegments } = collectWallSnapFeatures(walls);
    for (const [a, b] of faceSegments) {
      const fdx = b.x - a.x;
      const fdy = b.y - a.y;
      const flen = Math.hypot(fdx, fdy);
      if (flen < 1) continue;
      const parallelDot = Math.abs((fdx / flen) * ux + (fdy / flen) * uy);
      if (parallelDot < 0.985) continue; // Must be parallel (~10°)

      const au = a.x * ux + a.y * uy;
      const bu = b.x * ux + b.y * uy;
      const overlap = Math.min(maxEdgeU, Math.max(au, bu)) - Math.max(minEdgeU, Math.min(au, bu));
      if (overlap < -30) continue; // Ignore distant walls along tangent

      const faceNormalPos = a.x * nx + a.y * ny;
      const baseNormalPos = p0.x * nx + p0.y * ny;
      const candidateOffset = faceNormalPos - baseNormalPos;
      const diff = Math.abs(candidateOffset - offset);
      if (diff <= bestSnapDelta) {
        bestSnapDelta = diff;
        bestOffset = candidateOffset;
        bestGuide = { x: midBase.x + nx * candidateOffset, y: midBase.y + ny * candidateOffset };
        bestKind = 'endpoint';
      }
    }

    // 2. Snap to vertices of other rooms along the normal
    for (const r of rooms) {
      if (r.id === editingRoomId) continue;
      for (const pt of r.points) {
        const pu = pt.x * ux + pt.y * uy;
        if (pu < minEdgeU - 40 || pu > maxEdgeU + 40) continue;
        const ptNormalPos = pt.x * nx + pt.y * ny;
        const baseNormalPos = p0.x * nx + p0.y * ny;
        const candidateOffset = ptNormalPos - baseNormalPos;
        const diff = Math.abs(candidateOffset - offset);
        if (diff <= bestSnapDelta) {
          bestSnapDelta = diff;
          bestOffset = candidateOffset;
          bestGuide = pt;
          bestKind = 'endpoint';
        }
      }
    }

    if (bestOffset !== null) {
      offset = bestOffset;
      kind = bestKind;
      guidePoint = bestGuide;
    } else if (snap.grid && snap.gridSizeCm > 0) {
      // Snap absolute normal coordinate to grid when axis-aligned, else snap offset step
      if (Math.abs(nx) > 0.99 || Math.abs(ny) > 0.99) {
        const targetCoord = Math.abs(nx) > 0.99 ? midTarget.x : midTarget.y;
        const baseCoord = Math.abs(nx) > 0.99 ? midBase.x : midBase.y;
        const sign = Math.abs(nx) > 0.99 ? Math.sign(nx) : Math.sign(ny);
        offset = (roundTo(targetCoord, snap.gridSizeCm) - baseCoord) * sign;
      } else {
        offset = roundTo(offset, snap.gridSizeCm);
      }
      kind = 'grid';
    }
  }

  const next = basePoints.map((pt, idx) => {
    if (idx === edgeIdx || idx === (edgeIdx + 1) % n) {
      return {
        x: roundCoord(pt.x + nx * offset),
        y: roundCoord(pt.y + ny * offset),
      };
    }
    return pt;
  });

  return { points: next, offsetCm: offset, kind, guidePoint };
}

// ============================================================================
// Exact 2D Planar Arrangement Outer-Contour Union & Partition-Gap Bridging
// ============================================================================

interface DirectedEdge {
  a: Point2D;
  b: Point2D;
}

function vertexKey(p: Point2D): string {
  return `${Math.round(p.x * COORD_SNAP_KEY_SCALE)}_${Math.round(p.y * COORD_SNAP_KEY_SCALE)}`;
}

function getSegmentSplitParams(a: Point2D, b: Point2D, c: Point2D, d: Point2D): number[] {
  const ts: number[] = [];
  const rX = b.x - a.x;
  const rY = b.y - a.y;
  const sX = d.x - c.x;
  const sY = d.y - c.y;
  const rLenSq = rX * rX + rY * rY;
  if (rLenSq < 1e-8) return ts;

  const denom = cross2D(rX, rY, sX, sY);
  const qpX = c.x - a.x;
  const qpY = c.y - a.y;

  if (Math.abs(denom) < 1e-6) {
    // Parallel / collinear: split `ab` at endpoints `c` and `d` if they lie on `ab`
    const perp = Math.abs(cross2D(qpX, qpY, rX, rY)) / Math.sqrt(rLenSq);
    if (perp <= 0.05) {
      const tc = ((c.x - a.x) * rX + (c.y - a.y) * rY) / rLenSq;
      const td = ((d.x - a.x) * rX + (d.y - a.y) * rY) / rLenSq;
      if (tc > EPS && tc < 1 - EPS) ts.push(tc);
      if (td > EPS && td < 1 - EPS) ts.push(td);
    }
    return ts;
  }

  const t = cross2D(qpX, qpY, sX, sY) / denom;
  const u = cross2D(qpX, qpY, rX, rY) / denom;
  if (t > EPS && t < 1 - EPS && u >= -EPS && u <= 1 + EPS) {
    ts.push(t);
  }
  return ts;
}

function isPointInsideAny(pt: Point2D, polygons: Point2D[][]): boolean {
  for (const poly of polygons) {
    if (isPointInPolygon(pt, poly)) return true;
  }
  return false;
}

export interface PolygonUnionResult {
  ok: boolean;
  polygon?: Point2D[];
  hasHole?: boolean;
  disconnected?: boolean;
  reason?: string;
}

/**
 * Computes the simple outer-boundary union of 2+ simple 2D polygons using
 * planar edge-splitting + exterior-normal filtering + outer-loop tracing.
 * Zero external dependencies; handles orthogonal, angled, and concave L/U shapes.
 */
export function unionSimplePolygons(rawPolygons: Point2D[][]): PolygonUnionResult {
  const polygons = rawPolygons
    .map((p) => ensurePositiveOrientation(p))
    .filter((p) => p.length >= 3 && Math.abs(signedPolygonArea(p)) > 1);

  if (polygons.length === 0) {
    return { ok: false, reason: 'Nessun poligono valido da unire.' };
  }

  // 1. Collect all directed edges
  const allEdges: DirectedEdge[] = [];
  for (const poly of polygons) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      if (distance2D(a, b) > 0.05) {
        allEdges.push({ a, b });
      }
    }
  }

  // 2. Split every edge against every other edge, then keep only true exterior boundary sub-edges
  const surviving = new Map<string, DirectedEdge>();
  const probeOffset = 0.04; // 0.4 mm normal probe

  for (let i = 0; i < allEdges.length; i++) {
    const e = allEdges[i]!;
    const params: number[] = [0, 1];
    for (let j = 0; j < allEdges.length; j++) {
      if (i === j) continue;
      const other = allEdges[j]!;
      const splits = getSegmentSplitParams(e.a, e.b, other.a, other.b);
      for (const t of splits) params.push(t);
    }
    params.sort((x, y) => x - y);

    // Deduplicate split parameters
    const uniqT: number[] = [params[0]!];
    for (let k = 1; k < params.length; k++) {
      if (params[k]! - uniqT[uniqT.length - 1]! > 1e-5) {
        uniqT.push(params[k]!);
      }
    }

    const dx = e.b.x - e.a.x;
    const dy = e.b.y - e.a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-5) continue;
    // Outward normal for positive-signed-area polygon (points toward `-cross` exterior side)
    const outNx = dy / len;
    const outNy = -dx / len;

    for (let k = 0; k < uniqT.length - 1; k++) {
      const t0 = uniqT[k]!;
      const t1 = uniqT[k + 1]!;
      const p0 = { x: e.a.x + dx * t0, y: e.a.y + dy * t0 };
      const p1 = { x: e.a.x + dx * t1, y: e.a.y + dy * t1 };
      if (distance2D(p0, p1) < 0.05) continue;

      const midX = (p0.x + p1.x) * 0.5;
      const midY = (p0.y + p1.y) * 0.5;
      const probeOut = { x: midX + outNx * probeOffset, y: midY + outNy * probeOffset };
      const probeIn = { x: midX - outNx * probeOffset, y: midY - outNy * probeOffset };

      // True outer boundary: exterior on `probeOut`, interior on `probeIn`
      if (!isPointInsideAny(probeOut, polygons) && isPointInsideAny(probeIn, polygons)) {
        const k0 = vertexKey(p0);
        const k1 = vertexKey(p1);
        if (k0 === k1) continue;
        const edgeKey = `${k0}->${k1}`;
        if (!surviving.has(edgeKey)) {
          surviving.set(edgeKey, { a: p0, b: p1 });
        }
      }
    }
  }

  if (surviving.size < 3) {
    return { ok: false, reason: 'Impossibile calcolare il contorno unificato.' };
  }

  // 3. Build directed adjacency list keyed by quantized vertex
  interface GraphEdge {
    id: number;
    fromKey: string;
    toKey: string;
    from: Point2D;
    to: Point2D;
    angle: number;
    used: boolean;
  }

  const edgesList: GraphEdge[] = [];
  const outgoing = new Map<string, GraphEdge[]>();
  let nextEdgeId = 0;

  for (const edge of surviving.values()) {
    const fk = vertexKey(edge.a);
    const tk = vertexKey(edge.b);
    const ge: GraphEdge = {
      id: nextEdgeId++,
      fromKey: fk,
      toKey: tk,
      from: edge.a,
      to: edge.b,
      angle: Math.atan2(edge.b.y - edge.a.y, edge.b.x - edge.a.x),
      used: false,
    };
    edgesList.push(ge);
    const list = outgoing.get(fk);
    if (list) list.push(ge);
    else outgoing.set(fk, [ge]);
  }

  // 4. Trace closed boundary loops
  const loops: { points: Point2D[]; signedArea: number }[] = [];
  for (const startEdge of edgesList) {
    if (startEdge.used) continue;

    const loopPts: Point2D[] = [];
    let curr: GraphEdge | undefined = startEdge;
    let safety = edgesList.length + 5;

    while (curr && !curr.used && safety-- > 0) {
      curr.used = true;
      loopPts.push(curr.from);

      if (curr.toKey === startEdge.fromKey) {
        break;
      }

      const candidates: GraphEdge[] = (outgoing.get(curr.toKey) ?? []).filter((e) => !e.used);
      if (candidates.length === 0) {
        curr = undefined;
        break;
      }
      if (candidates.length === 1) {
        curr = candidates[0];
      } else {
        // At a pinch vertex, pick the sharpest right turn (keeps exterior loop maximal)
        const backAngle = curr.angle + Math.PI;
        let best: GraphEdge | undefined;
        let bestTurn = Infinity;
        for (const cand of candidates) {
          let turn = cand.angle - backAngle;
          while (turn <= 0) turn += Math.PI * 2;
          while (turn > Math.PI * 2) turn -= Math.PI * 2;
          if (turn < bestTurn) {
            bestTurn = turn;
            best = cand;
          }
        }
        curr = best;
      }
    }

    if (loopPts.length >= 3 && curr && curr.toKey === startEdge.fromKey) {
      loops.push({ points: loopPts, signedArea: signedPolygonArea(loopPts) });
    }
  }

  const outerLoops = loops.filter((l) => l.signedArea > 50); // > 0.005 mq
  const holeLoops = loops.filter((l) => l.signedArea < -50);

  if (outerLoops.length === 0) {
    return { ok: false, reason: 'Contorno risultante non valido.' };
  }
  if (outerLoops.length > 1) {
    return {
      ok: false,
      disconnected: true,
      reason: 'I due locali non risultano contigui: l’unione produrrebbe due aree separate.',
    };
  }
  if (holeLoops.length > 0) {
    return {
      ok: false,
      hasHole: true,
      reason:
        'L’unione dei due locali creerebbe un foro/isola interno (non supportato per un singolo poligono locale).',
    };
  }

  const simplified = simplifyRoomPolygon(outerLoops[0]!.points);
  const validation = validateRoomPolygon(simplified);
  if (!validation.valid) {
    return { ok: false, reason: validation.reason };
  }
  return { ok: true, polygon: validation.simplified };
}

interface GapBridge {
  quad: Point2D[];
  gapCm: number;
  overlapLenCm: number;
  /** Centerline along the gap between the two opposing edges */
  seamStart: Point2D;
  seamEnd: Point2D;
  unitTangent: Point2D;
  unitNormal: Point2D;
}

/**
 * Finds opposing parallel edges between room polygons A and B separated by `<= maxGapCm`
 * (e.g. an 8–20 cm internal partition wall) and constructs slight-overlap bridge rectangles
 * so the union closes the partition strip seamlessly into one simple polygon.
 */
function findPartitionGapBridges(
  polyARaw: Point2D[],
  polyBRaw: Point2D[],
  maxGapCm: number,
  minOverlapCm = 15,
): { bridges: GapBridge[]; cornerQuads: Point2D[][]; minGapCm: number } {
  const polyA = ensurePositiveOrientation(polyARaw);
  const polyB = ensurePositiveOrientation(polyBRaw);
  const bridges: GapBridge[] = [];
  let minGapCm = Infinity;

  for (let i = 0; i < polyA.length; i++) {
    const a0 = polyA[i]!;
    const a1 = polyA[(i + 1) % polyA.length]!;
    const adx = a1.x - a0.x;
    const ady = a1.y - a0.y;
    const aLen = Math.hypot(adx, ady);
    if (aLen < minOverlapCm) continue;

    const ux = adx / aLen;
    const uy = ady / aLen;
    // Outward normal of edge A (toward exterior of A)
    const nx = uy;
    const ny = -ux;

    for (let j = 0; j < polyB.length; j++) {
      const b0 = polyB[j]!;
      const b1 = polyB[(j + 1) % polyB.length]!;
      const bdx = b1.x - b0.x;
      const bdy = b1.y - b0.y;
      const bLen = Math.hypot(bdx, bdy);
      if (bLen < minOverlapCm) continue;

      const bux = bdx / bLen;
      const buy = bdy / bLen;
      // Opposing edges have opposite tangent direction (dot ≈ -1)
      const tangentDot = ux * bux + uy * buy;
      if (tangentDot > -0.985) continue;

      // Signed normal distance from edge A outward to edge B
      const dist0 = (b0.x - a0.x) * nx + (b0.y - a0.y) * ny;
      const dist1 = (b1.x - a0.x) * nx + (b1.y - a0.y) * ny;
      const gap = (dist0 + dist1) * 0.5;
      if (Math.abs(dist0 - dist1) > 4) continue; // Non-parallel drift
      if (gap < -2) continue; // Edge B is behind edge A, not facing across a gap

      // Tangent overlap interval along A's coordinate frame
      const b0u = (b0.x - a0.x) * ux + (b0.y - a0.y) * uy;
      const b1u = (b1.x - a0.x) * ux + (b1.y - a0.y) * uy;
      const loU = Math.max(0, Math.min(b0u, b1u));
      const hiU = Math.min(aLen, Math.max(b0u, b1u));
      const overlapLen = hiU - loU;
      if (overlapLen < minOverlapCm) continue;

      const clampedGap = Math.max(0, gap);
      if (clampedGap < minGapCm) minGapCm = clampedGap;
      if (clampedGap > maxGapCm) continue;

      // Expand bridge by 0.4 cm into both A and B along the normal so seams overlap cleanly
      const inset = 0.4;
      const nStart = -inset;
      const nEnd = clampedGap + inset;

      const mkPt = (u: number, nVal: number): Point2D => ({
        x: a0.x + ux * u + nx * nVal,
        y: a0.y + uy * u + ny * nVal,
      });

      const quad: Point2D[] = [
        mkPt(loU, nStart),
        mkPt(hiU, nStart),
        mkPt(hiU, nEnd),
        mkPt(loU, nEnd),
      ];

      bridges.push({
        quad,
        gapCm: clampedGap,
        overlapLenCm: overlapLen,
        seamStart: mkPt(loU, clampedGap * 0.5),
        seamEnd: mkPt(hiU, clampedGap * 0.5),
        unitTangent: { x: ux, y: uy },
        unitNormal: { x: nx, y: ny },
      });
    }
  }

  // Fill L-corner partition junctions where two non-parallel gap bridges meet
  // (e.g. a 10x10 cm corner square where two internal partitions meet at 90°)
  const cornerQuads: Point2D[][] = [];
  for (let i = 0; i < bridges.length; i++) {
    const b1 = bridges[i]!;
    for (let j = i + 1; j < bridges.length; j++) {
      const b2 = bridges[j]!;
      const denom = cross2D(b1.unitTangent.x, b1.unitTangent.y, b2.unitTangent.x, b2.unitTangent.y);
      if (Math.abs(denom) < 0.25) continue; // Nearly parallel, not an L-corner

      const dpx = b2.seamStart.x - b1.seamStart.x;
      const dpy = b2.seamStart.y - b1.seamStart.y;
      const s = cross2D(dpx, dpy, b2.unitTangent.x, b2.unitTangent.y) / denom;
      const r = cross2D(dpx, dpy, b1.unitTangent.x, b1.unitTangent.y) / denom;

      const reach = Math.max(b1.gapCm, b2.gapCm) + 6;
      const nearB1 = s >= -reach && s <= b1.overlapLenCm + reach;
      const nearB2 = r >= -reach && r <= b2.overlapLenCm + reach;
      if (!nearB1 || !nearB2) continue;

      const ix = b1.seamStart.x + b1.unitTangent.x * s;
      const iy = b1.seamStart.y + b1.unitTangent.y * s;
      const h1 = b1.gapCm * 0.5 + 0.6;
      const h2 = b2.gapCm * 0.5 + 0.6;
      const n1 = b1.unitNormal;
      const n2 = b2.unitNormal;

      cornerQuads.push([
        { x: ix - n1.x * h1 - n2.x * h2, y: iy - n1.y * h1 - n2.y * h2 },
        { x: ix + n1.x * h1 - n2.x * h2, y: iy + n1.y * h1 - n2.y * h2 },
        { x: ix + n1.x * h1 + n2.x * h2, y: iy + n1.y * h1 + n2.y * h2 },
        { x: ix - n1.x * h1 + n2.x * h2, y: iy - n1.y * h1 + n2.y * h2 },
      ]);
    }
  }

  return { bridges, cornerQuads, minGapCm };
}

function polygonsOverlapOrTouch(polyA: Point2D[], polyB: Point2D[]): boolean {
  for (const p of polyA) {
    if (isPointInPolygon(p, polyB)) return true;
  }
  for (const p of polyB) {
    if (isPointInPolygon(p, polyA)) return true;
  }
  for (let i = 0; i < polyA.length; i++) {
    const a1 = polyA[i]!;
    const a2 = polyA[(i + 1) % polyA.length]!;
    for (let j = 0; j < polyB.length; j++) {
      const b1 = polyB[j]!;
      const b2 = polyB[(j + 1) % polyB.length]!;
      if (segmentsProperlyOrImproperlyIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

export interface RoomMergeAnalysis {
  canMerge: boolean;
  reason?: string;
  mergedPoints?: Point2D[];
  mergedAreaSqm?: number;
  gapCm: number;
  isAdjacent: boolean;
  /** Safe removable non-load-bearing internal partition walls (thickness <= 15 cm) fully along the shared seam */
  dividingPartitions: Wall[];
  /** Load-bearing or thick structural walls (>= 25 cm or load_bearing) lying on the seam — never auto-removed */
  loadBearingSeamWalls: Wall[];
  /** Openings hosted on `dividingPartitions` that would also be removed if the checkbox is ticked */
  affectedOpenings: Opening[];
  /** MEP nodes attached to `dividingPartitions` (user must be warned before deleting the partition) */
  affectedMepNodes: MepNode[];
}

/**
 * Analyzes whether two rooms on the same floor can be merged, computes the unified
 * simple polygon (bridging partition gaps up to `maxGapCm`), and identifies any
 * safe removable dividing partition wall (`thickness <= 15 cm`, non-load-bearing).
 */
export function analyzeRoomMerge(
  primary: Room,
  secondary: Room,
  walls: Wall[],
  openings: Opening[],
  mepNodes: MepNode[],
  maxGapCm = 25,
): RoomMergeAnalysis {
  if (primary.id === secondary.id) {
    return {
      canMerge: false,
      reason: 'Seleziona un altro locale diverso da quello corrente.',
      gapCm: Infinity,
      isAdjacent: false,
      dividingPartitions: [],
      loadBearingSeamWalls: [],
      affectedOpenings: [],
      affectedMepNodes: [],
    };
  }

  const { bridges, cornerQuads, minGapCm } = findPartitionGapBridges(
    primary.points,
    secondary.points,
    maxGapCm,
  );
  const directOverlap = polygonsOverlapOrTouch(primary.points, secondary.points);

  if (bridges.length === 0 && !directOverlap) {
    const distMsg = Number.isFinite(minGapCm)
      ? `Distanza rilevata ${Math.round(minGapCm)} cm (> ${maxGapCm} cm max).`
      : 'Nessun lato affacciato parallelo entro 25 cm.';
    return {
      canMerge: false,
      reason: `I due locali non sono adiacenti. ${distMsg}`,
      gapCm: minGapCm,
      isAdjacent: false,
      dividingPartitions: [],
      loadBearingSeamWalls: [],
      affectedOpenings: [],
      affectedMepNodes: [],
    };
  }

  const unionRes = unionSimplePolygons([
    primary.points,
    secondary.points,
    ...bridges.map((b) => b.quad),
    ...cornerQuads,
  ]);

  if (!unionRes.ok || !unionRes.polygon) {
    return {
      canMerge: false,
      reason: unionRes.reason ?? 'Impossibile unire i due poligoni in un singolo locale.',
      gapCm: directOverlap ? 0 : minGapCm,
      isAdjacent: true,
      dividingPartitions: [],
      loadBearingSeamWalls: [],
      affectedOpenings: [],
      affectedMepNodes: [],
    };
  }

  // Identify walls lying along the bridge seam(s)
  const dividingPartitions: Wall[] = [];
  const loadBearingSeamWalls: Wall[] = [];

  for (const w of walls) {
    const wdx = w.end.x - w.start.x;
    const wdy = w.end.y - w.start.y;
    const wLen = Math.hypot(wdx, wdy);
    if (wLen < 10) continue;
    const wux = wdx / wLen;
    const wuy = wdy / wLen;

    let liesOnSeam = false;
    let fullyContainedInSeam = false;

    for (const br of bridges) {
      const parallelDot = Math.abs(wux * br.unitTangent.x + wuy * br.unitTangent.y);
      if (parallelDot < 0.97) continue;

      // Distance from wall centerline to bridge seam centerline
      const midW = { x: (w.start.x + w.end.x) * 0.5, y: (w.start.y + w.end.y) * 0.5 };
      const normalDist = Math.abs(
        (midW.x - br.seamStart.x) * br.unitNormal.x +
          (midW.y - br.seamStart.y) * br.unitNormal.y,
      );
      const maxNormalDist = Math.max(8, br.gapCm * 0.5 + w.thickness * 0.5 + 3);
      if (normalDist > maxNormalDist) continue;

      // Overlap along bridge tangent
      const s0 =
        (w.start.x - br.seamStart.x) * br.unitTangent.x +
        (w.start.y - br.seamStart.y) * br.unitTangent.y;
      const s1 =
        (w.end.x - br.seamStart.x) * br.unitTangent.x +
        (w.end.y - br.seamStart.y) * br.unitTangent.y;
      const wLo = Math.min(s0, s1);
      const wHi = Math.max(s0, s1);
      const overlap = Math.min(br.overlapLenCm, wHi) - Math.max(0, wLo);

      if (overlap >= Math.min(25, br.overlapLenCm * 0.5)) {
        liesOnSeam = true;
        // Safety guard: only auto-offer removal when the wall does not continue far past the merged seam
        const overhangStart = Math.max(0, -wLo);
        const overhangEnd = Math.max(0, wHi - br.overlapLenCm);
        if (overhangStart <= 22 && overhangEnd <= 22) {
          fullyContainedInSeam = true;
        }
      }
    }

    if (!liesOnSeam) continue;

    // Never allow removal of load-bearing or thick structural walls (>= 25 cm)
    if (w.type === 'load_bearing' || w.thickness >= 25) {
      loadBearingSeamWalls.push(w);
    } else if (w.thickness <= 15 && fullyContainedInSeam) {
      dividingPartitions.push(w);
    }
  }

  const partitionIds = new Set(dividingPartitions.map((w) => w.id));
  const affectedOpenings = openings.filter((o) => partitionIds.has(o.wallId));
  const affectedMepNodes = mepNodes.filter((n) => n.wallId !== undefined && partitionIds.has(n.wallId));

  return {
    canMerge: true,
    mergedPoints: unionRes.polygon,
    mergedAreaSqm: computePolygonAreaSqm(unionRes.polygon),
    gapCm: directOverlap ? 0 : minGapCm,
    isAdjacent: true,
    dividingPartitions,
    loadBearingSeamWalls,
    affectedOpenings,
    affectedMepNodes,
  };
}

export interface RoomMergeCandidate {
  room: Room;
  analysis: RoomMergeAnalysis;
  centroidDistanceCm: number;
}

/** Lists all other rooms on the same floor, sorted with adjacent mergeable rooms first. */
export function rankMergeCandidates(
  primary: Room,
  rooms: Room[],
  walls: Wall[],
  openings: Opening[],
  mepNodes: MepNode[],
  maxGapCm = 25,
): RoomMergeCandidate[] {
  const cPrimary = computePolygonCentroid(primary.points);
  const candidates: RoomMergeCandidate[] = [];

  for (const room of rooms) {
    if (room.id === primary.id) continue;
    const analysis = analyzeRoomMerge(primary, room, walls, openings, mepNodes, maxGapCm);
    const cOther = computePolygonCentroid(room.points);
    candidates.push({
      room,
      analysis,
      centroidDistanceCm: distance2D(cPrimary, cOther),
    });
  }

  candidates.sort((a, b) => {
    if (a.analysis.canMerge !== b.analysis.canMerge) {
      return a.analysis.canMerge ? -1 : 1;
    }
    if (a.analysis.gapCm !== b.analysis.gapCm) {
      return a.analysis.gapCm - b.analysis.gapCm;
    }
    return a.centroidDistanceCm - b.centroidDistanceCm;
  });

  return candidates;
}
