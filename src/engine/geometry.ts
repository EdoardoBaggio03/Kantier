import type { Point2D, Point3D, Room, UnitMode, Wall } from '@/types/project';
import type { SnapKind, SnapSettings } from '@/types/tools';

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 8);
  const stamp = Date.now().toString(36).slice(-4);
  return `${prefix}_${stamp}${rand}`;
}

export function distance2D(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function distance3D(a: Point3D, b: Point3D): number {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

export function wallLength(wall: Pick<Wall, 'start' | 'end'>): number {
  return distance2D(wall.start, wall.end);
}

export function wallAngleRad(wall: Pick<Wall, 'start' | 'end'>): number {
  return Math.atan2(wall.end.y - wall.start.y, wall.end.x - wall.start.x);
}

export function wallAngleDeg(wall: Pick<Wall, 'start' | 'end'>): number {
  return (wallAngleRad(wall) * 180) / Math.PI;
}

export function wallMidpoint(wall: Pick<Wall, 'start' | 'end'>): Point2D {
  return {
    x: (wall.start.x + wall.end.x) / 2,
    y: (wall.start.y + wall.end.y) / 2,
  };
}

export interface SegmentProjection {
  point: Point2D;
  /** Clamped parameter [0..1] along the segment */
  t: number;
  /** Perpendicular distance from point to segment in cm */
  distance: number;
  /** Distance along the segment from start in cm */
  offsetFromStart: number;
  segmentLength: number;
}

export function projectPointOntoSegment(
  p: Point2D,
  a: Point2D,
  b: Point2D,
): SegmentProjection {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  const len = Math.sqrt(lenSq);

  if (lenSq < 1e-6) {
    return {
      point: { x: a.x, y: a.y },
      t: 0,
      distance: distance2D(p, a),
      offsetFromStart: 0,
      segmentLength: 0,
    };
  }

  const rawT = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const proj: Point2D = {
    x: a.x + t * dx,
    y: a.y + t * dy,
  };

  return {
    point: proj,
    t,
    distance: distance2D(p, proj),
    offsetFromStart: t * len,
    segmentLength: len,
  };
}

export interface WallHitResult {
  wall: Wall;
  projection: SegmentProjection;
}

export function findNearestWall(
  point: Point2D,
  walls: Wall[],
  maxDistanceCm = 35,
): WallHitResult | null {
  let best: WallHitResult | null = null;
  for (const wall of walls) {
    const projection = projectPointOntoSegment(point, wall.start, wall.end);
    const threshold = Math.max(maxDistanceCm, wall.thickness * 0.75);
    if (projection.distance <= threshold) {
      if (!best || projection.distance < best.projection.distance) {
        best = { wall, projection };
      }
    }
  }
  return best;
}

export interface SnapResult {
  point: Point2D;
  kind: SnapKind;
  guidePoint?: Point2D;
}

export function roundTo(value: number, step: number): number {
  if (step <= 0) return value;
  return Math.round(value / step) * step;
}

/**
 * Computes magnetic CAD snap in priority order:
 * 1. Existing wall endpoints
 * 2. Existing wall midpoints
 * 3. Orthogonal 0°/45°/90° ray from anchorPoint (with optional grid rounding)
 * 4. Metric grid
 */
export function computeMagneticSnap(
  rawPoint: Point2D,
  walls: Wall[],
  snap: SnapSettings,
  options?: {
    anchorPoint?: Point2D | null;
    snapRadiusCm?: number;
    extraPoints?: Point2D[];
  },
): SnapResult {
  if (!snap.enabled) {
    return {
      point: { x: Math.round(rawPoint.x * 10) / 10, y: Math.round(rawPoint.y * 10) / 10 },
      kind: 'none',
    };
  }

  const radius = options?.snapRadiusCm ?? 18;
  const anchor = options?.anchorPoint ?? null;

  // 1. Vertex / endpoint snap
  if (snap.endpoints) {
    let bestPt: Point2D | null = null;
    let bestDist = radius;

    const candidates: Point2D[] = [];
    for (const w of walls) {
      candidates.push(w.start, w.end);
    }
    if (options?.extraPoints) {
      candidates.push(...options.extraPoints);
    }

    for (const pt of candidates) {
      const d = distance2D(rawPoint, pt);
      if (d <= bestDist) {
        bestDist = d;
        bestPt = pt;
      }
    }

    if (bestPt) {
      return { point: { x: bestPt.x, y: bestPt.y }, kind: 'endpoint', guidePoint: bestPt };
    }
  }

  // 2. Wall midpoint snap
  if (snap.midpoints) {
    let bestMid: Point2D | null = null;
    let bestDist = radius * 0.85;

    for (const w of walls) {
      const mid = wallMidpoint(w);
      const d = distance2D(rawPoint, mid);
      if (d <= bestDist) {
        bestDist = d;
        bestMid = mid;
      }
    }

    if (bestMid) {
      return { point: bestMid, kind: 'midpoint', guidePoint: bestMid };
    }
  }

  // 3. Orthogonal / 45° angle snap relative to anchor
  if (snap.ortho && anchor) {
    const dx = rawPoint.x - anchor.x;
    const dy = rawPoint.y - anchor.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 1) {
      const rawAngle = Math.atan2(dy, dx);
      const stepRad = Math.PI / 4; // 45° increments (0°, 45°, 90°, ...)
      const nearestAngle = Math.round(rawAngle / stepRad) * stepRad;
      const angleDiff = Math.abs(rawAngle - nearestAngle);
      const maxAngleTolerance = (10 * Math.PI) / 180; // 10° magnetic pull

      if (angleDiff <= maxAngleTolerance) {
        const snappedDist = snap.grid ? roundTo(dist, snap.gridSizeCm) : Math.round(dist);
        return {
          point: {
            x: Math.round((anchor.x + Math.cos(nearestAngle) * snappedDist) * 10) / 10,
            y: Math.round((anchor.y + Math.sin(nearestAngle) * snappedDist) * 10) / 10,
          },
          kind: 'ortho',
        };
      }
    }
  }

  // 4. Metric grid snap
  if (snap.grid && snap.gridSizeCm > 0) {
    return {
      point: {
        x: roundTo(rawPoint.x, snap.gridSizeCm),
        y: roundTo(rawPoint.y, snap.gridSizeCm),
      },
      kind: 'grid',
    };
  }

  return {
    point: { x: Math.round(rawPoint.x * 10) / 10, y: Math.round(rawPoint.y * 10) / 10 },
    kind: 'none',
  };
}

/**
 * Returns a point placed at an exact distance (cm) from `anchor` along the direction
 * toward `directionTarget` (respecting 45° ortho snap if enabled).
 */
export function pointAtExactDistance(
  anchor: Point2D,
  directionTarget: Point2D,
  distanceCm: number,
  orthoEnabled: boolean,
): Point2D {
  const dx = directionTarget.x - anchor.x;
  const dy = directionTarget.y - anchor.y;
  let angle = Math.hypot(dx, dy) > 0.01 ? Math.atan2(dy, dx) : 0;
  if (orthoEnabled) {
    const step = Math.PI / 4;
    angle = Math.round(angle / step) * step;
  }
  return {
    x: Math.round((anchor.x + Math.cos(angle) * distanceCm) * 10) / 10,
    y: Math.round((anchor.y + Math.sin(angle) * distanceCm) * 10) / 10,
  };
}

/** Computes polygon area in square meters (m²) from vertices in centimeters (cm). */
export function computePolygonAreaSqm(points: Point2D[]): number {
  if (points.length < 3) return 0;
  let twiceArea = 0;
  for (let i = 0; i < points.length; i++) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    if (!current || !next) continue;
    twiceArea += current.x * next.y - next.x * current.y;
  }
  const areaSqCm = Math.abs(twiceArea) / 2;
  return areaSqCm / 10_000;
}

/** Computes polygon perimeter in meters (m) from vertices in centimeters (cm). */
export function computePolygonPerimeterM(points: Point2D[]): number {
  if (points.length < 2) return 0;
  let totalCm = 0;
  for (let i = 0; i < points.length; i++) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    if (!current || !next) continue;
    totalCm += distance2D(current, next);
  }
  return totalCm / 100;
}

/** Computes visual centroid of a polygon in cm. */
export function computePolygonCentroid(points: Point2D[]): Point2D {
  if (points.length === 0) return { x: 0, y: 0 };
  let signedArea = 0;
  let cx = 0;
  let cy = 0;

  for (let i = 0; i < points.length; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    if (!p0 || !p1) continue;
    const cross = p0.x * p1.y - p1.x * p0.y;
    signedArea += cross;
    cx += (p0.x + p1.x) * cross;
    cy += (p0.y + p1.y) * cross;
  }

  signedArea *= 0.5;
  if (Math.abs(signedArea) < 1e-4) {
    const sum = points.reduce(
      (acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }),
      { x: 0, y: 0 },
    );
    return { x: sum.x / points.length, y: sum.y / points.length };
  }

  return {
    x: cx / (6 * signedArea),
    y: cy / (6 * signedArea),
  };
}

export function computeRoomVolumeCum(room: Room): number {
  return computePolygonAreaSqm(room.points) * (room.ceilingHeight / 100);
}

/** Computes 4 corner points (clockwise) of a wall rectangle in cm. */
export function getWallPolygon(wall: Wall): Point2D[] {
  const len = wallLength(wall);
  if (len < 1e-4) {
    return [wall.start, wall.start, wall.end, wall.end];
  }
  const nx = -(wall.end.y - wall.start.y) / len;
  const ny = (wall.end.x - wall.start.x) / len;
  const halfT = wall.thickness / 2;

  return [
    { x: wall.start.x + nx * halfT, y: wall.start.y + ny * halfT },
    { x: wall.end.x + nx * halfT, y: wall.end.y + ny * halfT },
    { x: wall.end.x - nx * halfT, y: wall.end.y - ny * halfT },
    { x: wall.start.x - nx * halfT, y: wall.start.y - ny * halfT },
  ];
}

export function formatLength(cm: number, unit: UnitMode): string {
  if (unit === 'm') {
    return `${(cm / 100).toFixed(2)} m`;
  }
  return `${Math.round(cm)} cm`;
}
