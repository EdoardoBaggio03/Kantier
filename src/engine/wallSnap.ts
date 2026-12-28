import type { ConstructionPhase, Opening, Point2D, Room, Wall } from '@/types/project';
import type { SnapSettings, WallDrawAlignment } from '@/types/tools';
import { resolveConstructionPhase } from '@/engine/constructionPhase';
import {
  distance2D,
  getWallPolygon,
  projectPointOntoSegment,
  roundTo,
  wallAngleRad,
  wallLength,
  wallMidpoint,
} from '@/engine/geometry';
import { intersectLines2D, type WallJoinResult } from '@/engine/wallJoins';

export type WallSnapKind =
  | 'corner'
  | 'endpoint'
  | 'perpendicular'
  | 'intersection'
  | 'midpoint'
  | 'on_wall'
  | 'tracking'
  | 'ortho'
  | 'grid'
  | 'none';

export interface TrackingGuideLine {
  from: Point2D;
  to: Point2D;
  axis: 'h' | 'v';
}

export interface WallSnapContext {
  walls: Wall[];
  rooms?: Room[];
  joinPolygons?: Map<string, WallJoinResult>;
  snap: SnapSettings;
  /** Current 2D camera scale (screen px per world cm) */
  cameraScale: number;
  /** Start point P1 of the wall currently being drawn */
  anchorPoint?: Point2D | null;
  /** Direction angle (radians) of the immediately preceding wall in a chain */
  prevWallAngleRad?: number | null;
  /** First point of the current wall chain (for clean perimeter loop closing) */
  chainStartPoint?: Point2D | null;
  /** True while Alt is held: temporarily suspends ALL snaps */
  altKey?: boolean;
  /** True while Shift is held: frees angular constraints for off-square walls */
  shiftKey?: boolean;
  /** Optional explicit capture radius in cm (overrides zoom-adaptive calculation) */
  snapRadiusCm?: number;
}

export interface WallSnapResult {
  point: Point2D;
  kind: WallSnapKind;
  label: string | null;
  targetWallId?: string;
  guides: TrackingGuideLine[];
  angleLocked?: boolean;
  lockedAngleDeg?: number;
}

export interface WallCenterlineResult {
  start: Point2D;
  end: Point2D;
  offsetVec: Point2D;
  /** Reference line P1 -> P2 traced by the user */
  refStart: Point2D;
  refEnd: Point2D;
}

export interface NeighborWallEndpointAdjustment {
  wallId: string;
  endpoint: 'start' | 'end';
  newPoint: Point2D;
  /** Delta to add to every opening's offsetFromStart on this wall (non-zero when `start` moves) */
  openingOffsetDelta: number;
}

export interface WallCommitPlan {
  start: Point2D;
  end: Point2D;
  neighborAdjustments: NeighborWallEndpointAdjustment[];
  /** True when the wall's end closed cleanly onto an existing corner/loop start */
  closedLoop: boolean;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function roundPt(p: Point2D): Point2D {
  return { x: round1(p.x), y: round1(p.y) };
}

/**
 * Given a user-drawn reference segment `p1 -> p2`, wall `thicknessCm`, and
 * `alignment` (`'left' | 'center' | 'right'`), computes the equivalent wall
 * centerline (`start -> end`) so the chosen face passes exactly through `p1` and `p2`.
 *
 * Screen 2D convention (Y-down): walking from `p1` to `p2` with unit tangent `(ux, uy)`:
 * - Left face (`Filo SX`) lies on `p1 -> p2`, body extends right -> centerline offset = `+(-uy, +ux) * (t / 2)`.
 * - Right face (`Filo DX`) lies on `p1 -> p2`, body extends left -> centerline offset = `+(+uy, -ux) * (t / 2)`.
 * - Center (`Centro`): offset = `(0, 0)`.
 */
export function computeWallCenterlineFromRef(
  p1: Point2D,
  p2: Point2D,
  thicknessCm: number,
  alignment: WallDrawAlignment,
): WallCenterlineResult {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);

  if (alignment === 'center' || len < 1e-4) {
    return {
      start: roundPt(p1),
      end: roundPt(p2),
      offsetVec: { x: 0, y: 0 },
      refStart: p1,
      refEnd: p2,
    };
  }

  const ux = dx / len;
  const uy = dy / len;
  // Right-hand normal in Y-down coordinates
  const rx = -uy;
  const ry = ux;
  const sign = alignment === 'left' ? 1 : -1;
  const halfT = thicknessCm / 2;
  const ox = rx * halfT * sign;
  const oy = ry * halfT * sign;

  return {
    start: roundPt({ x: p1.x + ox, y: p1.y + oy }),
    end: roundPt({ x: p2.x + ox, y: p2.y + oy }),
    offsetVec: { x: ox, y: oy },
    refStart: p1,
    refEnd: p2,
  };
}

/** Returns the 4 polygon corners of a wall, preferring resolved miter polygons when provided. */
function getWallCornerPoints(
  wall: Wall,
  joinPolygons?: Map<string, WallJoinResult>,
): Point2D[] {
  const joined = joinPolygons?.get(wall.id);
  if (joined) return joined.polygon;
  return getWallPolygon(wall);
}

/** Returns the 3 line segments representing a wall: centerline, Lato A face, Lato B face. */
function getWallSegments(
  wall: Wall,
  joinPolygons?: Map<string, WallJoinResult>,
): Array<{ a: Point2D; b: Point2D; isFace: boolean }> {
  const joined = joinPolygons?.get(wall.id);
  if (joined) {
    return [
      { a: joined.edgeA[0], b: joined.edgeA[1], isFace: true },
      { a: joined.edgeB[0], b: joined.edgeB[1], isFace: true },
      { a: wall.start, b: wall.end, isFace: false },
    ];
  }
  const poly = getWallPolygon(wall);
  return [
    { a: poly[0]!, b: poly[1]!, isFace: true },
    { a: poly[3]!, b: poly[2]!, isFace: true },
    { a: wall.start, b: wall.end, isFace: false },
  ];
}

function normalizeAngleRad(rad: number): number {
  let a = rad % (Math.PI * 2);
  if (a <= -Math.PI) a += Math.PI * 2;
  if (a > Math.PI) a -= Math.PI * 2;
  return a;
}

function angleDiffRad(a: number, b: number): number {
  return Math.abs(normalizeAngleRad(a - b));
}

/**
 * Resolves angular lock candidate from `anchor` toward `cursor`:
 * - Global cardinal 0° / 90° / 180° / 270° (strong when ortho ON, soft ±5° magnet when ortho OFF)
 * - Relative 0° / 90° / 180° / 270° to `prevWallAngleRad` (even on inclined walls!)
 * - Global 45° diagonals (soft ±3° magnet, ±6° when ortho ON)
 */
function resolveAngleLock(
  anchor: Point2D,
  cursor: Point2D,
  orthoEnabled: boolean,
  prevWallAngleRad: number | null | undefined,
): { angleRad: number; angleDeg: number } | null {
  const dx = cursor.x - anchor.x;
  const dy = cursor.y - anchor.y;
  if (Math.hypot(dx, dy) < 2) return null;

  const rawAngle = Math.atan2(dy, dx);

  interface CandidateAngle {
    rad: number;
    tolRad: number;
    priority: number;
  }

  const candidates: CandidateAngle[] = [];
  const cardinalTol = ((orthoEnabled ? 15 : 5) * Math.PI) / 180;
  const relTol = ((orthoEnabled ? 12 : 5) * Math.PI) / 180;
  const diagTol = ((orthoEnabled ? 6 : 3) * Math.PI) / 180;

  // Global 0/90/180/270
  for (let k = 0; k < 4; k++) {
    candidates.push({ rad: (k * Math.PI) / 2, tolRad: cardinalTol, priority: 1 });
  }

  // Relative 0/90/180/270 to previous wall
  if (prevWallAngleRad !== null && prevWallAngleRad !== undefined && Number.isFinite(prevWallAngleRad)) {
    for (let k = 0; k < 4; k++) {
      candidates.push({
        rad: normalizeAngleRad(prevWallAngleRad + (k * Math.PI) / 2),
        tolRad: relTol,
        priority: 0,
      });
    }
  }

  // Global 45° diagonals
  for (let k = 0; k < 4; k++) {
    candidates.push({ rad: Math.PI / 4 + (k * Math.PI) / 2, tolRad: diagTol, priority: 2 });
  }

  let best: { rad: number; score: number } | null = null;
  for (const c of candidates) {
    const diff = angleDiffRad(rawAngle, c.rad);
    if (diff <= c.tolRad) {
      // Slightly prefer relative 90° and cardinal over 45° when close
      const score = diff + c.priority * 0.015;
      if (!best || score < best.score) {
        best = { rad: c.rad, score };
      }
    }
  }

  if (!best) return null;
  const deg = Math.round(((normalizeAngleRad(best.rad) * 180) / Math.PI + 360) % 360);
  return { angleRad: best.rad, angleDeg: deg };
}

/**
 * Pure high-performance CAD OSNAP engine with zoom-adaptive capture radius (~14 px)
 * and strict 7-level priority hierarchy:
 * 1. corner / endpoint (wall real corners, wall start/end, room vertices, chain start)
 * 2. perpendicular (exact 90° foot onto any wall face/centerline, including inclined walls)
 * 3. intersection (wall-wall or locked-ray-wall intersection)
 * 4. midpoint (wall centerline & face midpoints)
 * 5. on_wall (any point along a wall face or centerline)
 * 6. tracking (horizontal/vertical alignment guides to nearby corners/endpoints)
 * 7. grid (only when SNAP grid enabled and no geometric snap triggered)
 */
export function resolveWallSnap(
  cursorWorld: Point2D,
  context: WallSnapContext,
): WallSnapResult {
  const { walls, rooms, joinPolygons, snap, cameraScale, anchorPoint, prevWallAngleRad, chainStartPoint } = context;

  // Alt temporarily suspends ALL snaps and angular constraints
  if (context.altKey || !snap.enabled) {
    return { point: roundPt(cursorWorld), kind: 'none', label: null, guides: [] };
  }

  const safeScale = Math.max(0.05, cameraScale);
  const radius = context.snapRadiusCm ?? Math.max(4, Math.min(45, 14 / safeScale));
  const trackTol = Math.max(2.5, Math.min(25, 8 / safeScale));

  const angleLock =
    anchorPoint && !context.shiftKey
      ? resolveAngleLock(anchorPoint, cursorWorld, snap.ortho, prevWallAngleRad)
      : null;

  // --- 1. CORNER / ENDPOINT (Highest priority) ---
  if (snap.endpoints) {
    let bestPt: Point2D | null = null;
    let bestDist = radius;
    let bestKind: 'corner' | 'endpoint' = 'corner';
    let bestWallId: string | undefined;

    // Chain start point (closes perimeter cleanly)
    if (chainStartPoint && (!anchorPoint || distance2D(chainStartPoint, anchorPoint) > 3)) {
      const d = distance2D(cursorWorld, chainStartPoint);
      if (d <= bestDist) {
        bestDist = d;
        bestPt = chainStartPoint;
        bestKind = 'corner';
      }
    }

    for (const w of walls) {
      // Real outer/inner wall corners (prefer resolved miter corners when available)
      const corners = getWallCornerPoints(w, joinPolygons);
      for (const c of corners) {
        const d = distance2D(cursorWorld, c);
        if (d < bestDist) {
          bestDist = d;
          bestPt = c;
          bestKind = 'corner';
          bestWallId = w.id;
        }
      }
      // Centerline endpoints
      for (const ep of [w.start, w.end]) {
        const d = distance2D(cursorWorld, ep);
        // Tiny bias (+0.25 cm) so exact corner matches win if cursor is directly over outer corner
        if (d + 0.25 < bestDist) {
          bestDist = d;
          bestPt = ep;
          bestKind = 'endpoint';
          bestWallId = w.id;
        }
      }
    }

    if (rooms) {
      for (const rm of rooms) {
        for (const pt of rm.points) {
          const d = distance2D(cursorWorld, pt);
          if (d < bestDist) {
            bestDist = d;
            bestPt = pt;
            bestKind = 'corner';
            bestWallId = undefined;
          }
        }
      }
    }

    if (bestPt) {
      return {
        point: roundPt(bestPt),
        kind: bestKind,
        label: 'Spigolo',
        targetWallId: bestWallId,
        guides: [],
      };
    }
  }

  // --- 2. PERPENDICULAR (90° foot from anchorPoint onto any wall face or centerline) ---
  if (anchorPoint) {
    let bestFoot: Point2D | null = null;
    let bestDist = radius;
    let bestWallId: string | undefined;

    for (const w of walls) {
      const segs = getWallSegments(w, joinPolygons);
      for (const seg of segs) {
        const dx = seg.b.x - seg.a.x;
        const dy = seg.b.y - seg.a.y;
        const lenSq = dx * dx + dy * dy;
        if (lenSq < 1e-4) continue;
        // Exact perpendicular projection of anchorPoint onto segment line
        const rawT = ((anchorPoint.x - seg.a.x) * dx + (anchorPoint.y - seg.a.y) * dy) / lenSq;
        if (rawT < -0.02 || rawT > 1.02) continue;
        const t = Math.max(0, Math.min(1, rawT));
        const foot: Point2D = { x: seg.a.x + t * dx, y: seg.a.y + t * dy };
        if (distance2D(anchorPoint, foot) < 3) continue;

        const dCursor = distance2D(cursorWorld, foot);
        const bias = seg.isFace ? 0 : 0.4;
        if (dCursor + bias < bestDist) {
          bestDist = dCursor;
          bestFoot = foot;
          bestWallId = w.id;
        }
      }
    }

    if (bestFoot) {
      return {
        point: roundPt(bestFoot),
        kind: 'perpendicular',
        label: '90°',
        targetWallId: bestWallId,
        guides: [],
        angleLocked: true,
      };
    }
  }

  // --- 3. INTERSECTION (wall-wall or angle-locked ray with wall face/centerline) ---
  {
    let bestPt: Point2D | null = null;
    let bestDist = radius;
    let bestWallId: string | undefined;

    // 3a. Locked ray from anchorPoint intersecting an existing wall face/centerline
    if (anchorPoint && angleLock) {
      const rayDir: Point2D = {
        x: Math.cos(angleLock.angleRad),
        y: Math.sin(angleLock.angleRad),
      };
      for (const w of walls) {
        for (const seg of getWallSegments(w, joinPolygons)) {
          const segDir: Point2D = { x: seg.b.x - seg.a.x, y: seg.b.y - seg.a.y };
          const hit = intersectLines2D(anchorPoint, rayDir, seg.a, segDir);
          if (!hit || hit.t < 3 || hit.s < -0.02 || hit.s > 1.02) continue;
          const d = distance2D(cursorWorld, hit.point);
          const bias = seg.isFace ? 0 : 0.4;
          if (d + bias < bestDist) {
            bestDist = d;
            bestPt = hit.point;
            bestWallId = w.id;
          }
        }
      }
    }

    // 3b. Pairwise intersections of wall centerlines near cursor
    const nearbyWalls: Wall[] = [];
    for (const w of walls) {
      const proj = projectPointOntoSegment(cursorWorld, w.start, w.end);
      if (proj.distance <= radius + w.thickness) {
        nearbyWalls.push(w);
      }
    }
    for (let i = 0; i < nearbyWalls.length; i++) {
      for (let j = i + 1; j < nearbyWalls.length; j++) {
        const w1 = nearbyWalls[i]!;
        const w2 = nearbyWalls[j]!;
        const hit = intersectLines2D(
          w1.start,
          { x: w1.end.x - w1.start.x, y: w1.end.y - w1.start.y },
          w2.start,
          { x: w2.end.x - w2.start.x, y: w2.end.y - w2.start.y },
        );
        if (!hit || hit.t < -0.05 || hit.t > 1.05 || hit.s < -0.05 || hit.s > 1.05) continue;
        const d = distance2D(cursorWorld, hit.point);
        if (d < bestDist) {
          bestDist = d;
          bestPt = hit.point;
          bestWallId = w1.id;
        }
      }
    }

    if (bestPt) {
      return {
        point: roundPt(bestPt),
        kind: 'intersection',
        label: 'Intersez.',
        targetWallId: bestWallId,
        guides: [],
        angleLocked: Boolean(angleLock),
        lockedAngleDeg: angleLock?.angleDeg,
      };
    }
  }

  // --- 4. MIDPOINT ---
  if (snap.midpoints) {
    let bestMid: Point2D | null = null;
    let bestDist = radius * 0.85;
    let bestWallId: string | undefined;

    for (const w of walls) {
      for (const seg of getWallSegments(w, joinPolygons)) {
        const mid: Point2D = {
          x: (seg.a.x + seg.b.x) / 2,
          y: (seg.a.y + seg.b.y) / 2,
        };
        const d = distance2D(cursorWorld, mid);
        if (d < bestDist) {
          bestDist = d;
          bestMid = mid;
          bestWallId = w.id;
        }
      }
      const cMid = wallMidpoint(w);
      const dc = distance2D(cursorWorld, cMid);
      if (dc < bestDist) {
        bestDist = dc;
        bestMid = cMid;
        bestWallId = w.id;
      }
    }

    if (bestMid) {
      return {
        point: roundPt(bestMid),
        kind: 'midpoint',
        label: 'Centro',
        targetWallId: bestWallId,
        guides: [],
      };
    }
  }

  // --- 5. ON_WALL (face or centerline of an existing wall) ---
  {
    let bestPt: Point2D | null = null;
    let bestDist = radius * 0.85;
    let bestWallId: string | undefined;

    for (const w of walls) {
      for (const seg of getWallSegments(w, joinPolygons)) {
        const proj = projectPointOntoSegment(cursorWorld, seg.a, seg.b);
        const bias = seg.isFace ? 0 : 0.4;
        if (proj.distance + bias < bestDist) {
          bestDist = proj.distance;
          bestPt = proj.point;
          bestWallId = w.id;
        }
      }
    }

    if (bestPt) {
      return {
        point: roundPt(bestPt),
        kind: 'on_wall',
        label: 'Muro',
        targetWallId: bestWallId,
        guides: [],
      };
    }
  }

  // --- 6. TRACKING (Horizontal & Vertical alignment guides to nearby corners/endpoints) ---
  {
    const refPoints: Point2D[] = [];
    if (chainStartPoint) refPoints.push(chainStartPoint);
    for (const w of walls) {
      refPoints.push(w.start, w.end);
      const corners = getWallCornerPoints(w, joinPolygons);
      refPoints.push(...corners);
    }
    if (rooms) {
      for (const rm of rooms) refPoints.push(...rm.points);
    }

    // Apply angle constraint first to get a baseline working point when drawing P2
    let workPt = cursorWorld;
    let lockedHorizontal = false;
    let lockedVertical = false;

    if (anchorPoint && angleLock) {
      const cosA = Math.cos(angleLock.angleRad);
      const sinA = Math.sin(angleLock.angleRad);
      const projLen = (cursorWorld.x - anchorPoint.x) * cosA + (cursorWorld.y - anchorPoint.y) * sinA;
      workPt = {
        x: anchorPoint.x + cosA * projLen,
        y: anchorPoint.y + sinA * projLen,
      };
      lockedHorizontal = Math.abs(sinA) < 1e-4;
      lockedVertical = Math.abs(cosA) < 1e-4;
    }

    let bestHRef: Point2D | null = null;
    let bestHScore = Infinity;
    let bestVRef: Point2D | null = null;
    let bestVScore = Infinity;

    for (const rp of refPoints) {
      if (anchorPoint && distance2D(rp, anchorPoint) < 2) continue;

      // Horizontal guide (same Y) — skip if locked strictly horizontal onto another Y
      if (!lockedHorizontal) {
        const dy = Math.abs(workPt.y - rp.y);
        if (dy <= trackTol) {
          const score = dy + distance2D(workPt, rp) * 0.002;
          if (score < bestHScore) {
            bestHScore = score;
            bestHRef = rp;
          }
        }
      }

      // Vertical guide (same X) — skip if locked strictly vertical onto another X
      if (!lockedVertical) {
        const dx = Math.abs(workPt.x - rp.x);
        if (dx <= trackTol) {
          const score = dx + distance2D(workPt, rp) * 0.002;
          if (score < bestVScore) {
            bestVScore = score;
            bestVRef = rp;
          }
        }
      }
    }

    if (bestHRef || bestVRef) {
      let snappedPt: Point2D = { ...workPt };

      if (anchorPoint && angleLock && !lockedHorizontal && !lockedVertical) {
        // Intersect angled ray with horizontal or vertical tracking guide
        const rayDir = { x: Math.cos(angleLock.angleRad), y: Math.sin(angleLock.angleRad) };
        if (bestVRef && Math.abs(rayDir.x) > 1e-4) {
          const t = (bestVRef.x - anchorPoint.x) / rayDir.x;
          snappedPt = { x: bestVRef.x, y: anchorPoint.y + t * rayDir.y };
        } else if (bestHRef && Math.abs(rayDir.y) > 1e-4) {
          const t = (bestHRef.y - anchorPoint.y) / rayDir.y;
          snappedPt = { x: anchorPoint.x + t * rayDir.x, y: bestHRef.y };
        }
      } else {
        if (bestHRef) snappedPt.y = bestHRef.y;
        if (bestVRef) snappedPt.x = bestVRef.x;
      }

      const guides: TrackingGuideLine[] = [];
      if (bestHRef && Math.abs(snappedPt.y - bestHRef.y) < 0.5) {
        guides.push({ from: bestHRef, to: snappedPt, axis: 'h' });
      }
      if (bestVRef && Math.abs(snappedPt.x - bestVRef.x) < 0.5) {
        guides.push({ from: bestVRef, to: snappedPt, axis: 'v' });
      }

      if (guides.length > 0) {
        return {
          point: roundPt(snappedPt),
          kind: 'tracking',
          label: 'Allin.',
          guides,
          angleLocked: Boolean(angleLock),
          lockedAngleDeg: angleLock?.angleDeg,
        };
      }
    }
  }

  // --- SMART ANGULAR CONSTRAINT (when anchorPoint is present & !shiftKey) ---
  if (anchorPoint && angleLock) {
    const cosA = Math.cos(angleLock.angleRad);
    const sinA = Math.sin(angleLock.angleRad);
    const rawDist = (cursorWorld.x - anchorPoint.x) * cosA + (cursorWorld.y - anchorPoint.y) * sinA;
    const dist =
      snap.grid && snap.gridSizeCm > 0 ? roundTo(rawDist, snap.gridSizeCm) : Math.round(rawDist);
    return {
      point: roundPt({
        x: anchorPoint.x + cosA * dist,
        y: anchorPoint.y + sinA * dist,
      }),
      kind: 'ortho',
      label: `${angleLock.angleDeg}°`,
      guides: [],
      angleLocked: true,
      lockedAngleDeg: angleLock.angleDeg,
    };
  }

  // --- 7. GRID (Lowest priority) ---
  if (snap.grid && snap.gridSizeCm > 0) {
    return {
      point: {
        x: roundTo(cursorWorld.x, snap.gridSizeCm),
        y: roundTo(cursorWorld.y, snap.gridSizeCm),
      },
      kind: 'grid',
      label: null,
      guides: [],
    };
  }

  return {
    point: roundPt(cursorWorld),
    kind: 'none',
    label: null,
    guides: [],
  };
}

/**
 * Checks whether moving `wall[endpoint]` to `newPoint` preserves all openings on `wall`
 * without clipping into any opening (with a 2 cm safety margin).
 */
function canSafelyMoveWallEndpoint(
  wall: Wall,
  endpoint: 'start' | 'end',
  newPoint: Point2D,
  wallOpenings: Opening[],
): { safe: boolean; openingOffsetDelta: number } {
  const oldLen = wallLength(wall);
  if (oldLen < 1e-3) return { safe: false, openingOffsetDelta: 0 };

  const newStart = endpoint === 'start' ? newPoint : wall.start;
  const newEnd = endpoint === 'end' ? newPoint : wall.end;
  const newLen = distance2D(newStart, newEnd);
  if (newLen < 10) return { safe: false, openingOffsetDelta: 0 };

  const ux = (wall.end.x - wall.start.x) / oldLen;
  const uy = (wall.end.y - wall.start.y) / oldLen;

  // How much wall.start advanced along the wall axis
  const startAdvance =
    endpoint === 'start'
      ? (newPoint.x - wall.start.x) * ux + (newPoint.y - wall.start.y) * uy
      : 0;
  const openingOffsetDelta = round1(-startAdvance);

  const margin = 2;
  for (const op of wallOpenings) {
    const nextCenter = op.offsetFromStart + openingOffsetDelta;
    const halfW = op.width / 2;
    if (nextCenter - halfW < margin || nextCenter + halfW > newLen - margin) {
      return { safe: false, openingOffsetDelta: 0 };
    }
  }

  return { safe: true, openingOffsetDelta };
}

/**
 * Computes the exact wall centerline (`start`, `end`) and any opening-safe neighbor
 * endpoint trims needed to cleanly close L-corners (especially when drawing with
 * `Filo SX` / `Filo DX`) and T-junctions on wall save — returned as a single plan
 * that the store commits in 1 atomic Undo/Redo step.
 */
export function computeWallCommitWithAutoJoin(params: {
  refStart: Point2D;
  refEnd: Point2D;
  thicknessCm: number;
  alignment: WallDrawAlignment;
  phase?: ConstructionPhase;
  existingWalls: Wall[];
  existingOpenings: Opening[];
  joinPolygons?: Map<string, WallJoinResult>;
  prevChainWallId?: string | null;
  chainStartPoint?: Point2D | null;
  startTargetWallId?: string;
  endTargetWallId?: string;
}): WallCommitPlan {
  const {
    refStart,
    refEnd,
    thicknessCm,
    alignment,
    existingWalls,
    existingOpenings,
    joinPolygons,
    prevChainWallId,
    chainStartPoint,
    startTargetWallId,
    endTargetWallId,
  } = params;

  const newPhase = resolveConstructionPhase(params.phase);
  const base = computeWallCenterlineFromRef(refStart, refEnd, thicknessCm, alignment);
  let newStart = { ...base.start };
  let newEnd = { ...base.end };

  const newDx = newEnd.x - newStart.x;
  const newDy = newEnd.y - newStart.y;
  const newLen = Math.hypot(newDx, newDy);
  if (newLen < 1e-3) {
    return { start: newStart, end: newEnd, neighborAdjustments: [], closedLoop: false };
  }
  const uNew: Point2D = { x: newDx / newLen, y: newDy / newLen };

  const samePhaseWalls = existingWalls.filter(
    (w) => resolveConstructionPhase(w.phase) === newPhase && wallLength(w) >= 5,
  );

  const neighborAdjustments: NeighborWallEndpointAdjustment[] = [];
  const adjustedWallIds = new Set<string>();

  const tryAutoJoinEnd = (
    endKind: 'start' | 'end',
    refPt: Point2D,
    centerPt: Point2D,
    preferredWallId?: string,
  ): boolean => {
    // 1. Attempt L-corner centerline intersection with a nearby same-phase wall endpoint/corner
    const orderedWalls = [...samePhaseWalls].sort((a, b) => {
      const aPref = a.id === preferredWallId ? 0 : 1;
      const bPref = b.id === preferredWallId ? 0 : 1;
      return aPref - bPref;
    });

    for (const w of orderedWalls) {
      if (adjustedWallIds.has(w.id)) continue;
      const wLen = wallLength(w);
      const uW: Point2D = {
        x: (w.end.x - w.start.x) / wLen,
        y: (w.end.y - w.start.y) / wLen,
      };
      // Skip nearly parallel walls
      const cross = Math.abs(uNew.x * uW.y - uNew.y * uW.x);
      if (cross < 0.15) continue;

      const corners = getWallCornerPoints(w, joinPolygons);
      const minCornerDist = corners.reduce((m, c) => Math.min(m, distance2D(refPt, c)), Infinity);
      const distWStart = distance2D(centerPt, w.start);
      const distWEnd = distance2D(centerPt, w.end);
      const distRefStart = distance2D(refPt, w.start);
      const distRefEnd = distance2D(refPt, w.end);

      const isNearCorner =
        w.id === preferredWallId ||
        minCornerDist <= 3.5 ||
        Math.min(distWStart, distWEnd) <= 3.5 ||
        Math.min(distRefStart, distRefEnd) <= Math.max(w.thickness, thicknessCm) * 0.65 + 3;

      if (!isNearCorner) continue;

      // Determine which endpoint of `w` is closer
      const wEndKey: 'start' | 'end' =
        Math.min(distWStart, distRefStart) <= Math.min(distWEnd, distRefEnd) ? 'start' : 'end';
      const wEndPt = w[wEndKey];

      // Only treat as L-corner if refPt is actually near that endpoint (not mid-wall!)
      const nearEndThreshold = Math.max(w.thickness, thicknessCm) * 0.9 + 4;
      if (distance2D(refPt, wEndPt) > nearEndThreshold && distance2D(centerPt, wEndPt) > nearEndThreshold) {
        continue;
      }

      const hit = intersectLines2D(newStart, uNew, w.start, uW);
      if (!hit) continue;

      const I = roundPt(hit.point);
      const maxCornerShift = (w.thickness + thicknessCm) * 1.15 + 4;
      if (distance2D(I, centerPt) > maxCornerShift || distance2D(I, wEndPt) > maxCornerShift) {
        continue;
      }

      // Make sure the new wall remains valid length
      const candidateOtherEnd = endKind === 'start' ? newEnd : newStart;
      if (distance2D(I, candidateOtherEnd) < 5) continue;

      // Verify openings on `w` are not clipped by moving `w[wEndKey]` to `I`
      const wOpenings = existingOpenings.filter((o) => o.wallId === w.id);
      const check = canSafelyMoveWallEndpoint(w, wEndKey, I, wOpenings);

      if (check.safe) {
        if (endKind === 'start') newStart = I;
        else newEnd = I;

        if (distance2D(I, wEndPt) > 0.15) {
          neighborAdjustments.push({
            wallId: w.id,
            endpoint: wEndKey,
            newPoint: I,
            openingOffsetDelta: check.openingOffsetDelta,
          });
          adjustedWallIds.add(w.id);
        }
        return true;
      }
    }

    // 2. Attempt T-junction clean snap onto the face/centerline of an existing wall body
    for (const w of orderedWalls) {
      const wLen = wallLength(w);
      const uW: Point2D = {
        x: (w.end.x - w.start.x) / wLen,
        y: (w.end.y - w.start.y) / wLen,
      };
      const cross = Math.abs(uNew.x * uW.y - uNew.y * uW.x);
      if (cross < 0.15) continue;

      const proj = projectPointOntoSegment(centerPt, w.start, w.end);
      if (proj.offsetFromStart < 2 || proj.offsetFromStart > wLen - 2) continue;
      if (proj.distance > w.thickness / 2 + 3.5) continue;

      // Determine which side of `w` the new wall lies on
      const otherEnd = endKind === 'start' ? newEnd : newStart;
      const nAx = -uW.y;
      const nAy = uW.x;
      const signed = (otherEnd.x - w.start.x) * nAx + (otherEnd.y - w.start.y) * nAy;
      const sideSign = signed >= 0 ? 1 : -1;

      const faceOrigin: Point2D = {
        x: w.start.x + nAx * (w.thickness / 2) * sideSign,
        y: w.start.y + nAy * (w.thickness / 2) * sideSign,
      };
      const hitFace = intersectLines2D(newStart, uNew, faceOrigin, uW);
      const hitCenter = intersectLines2D(newStart, uNew, w.start, uW);

      if (hitFace && distance2D(centerPt, hitFace.point) <= 3.5) {
        const pt = roundPt(hitFace.point);
        if (distance2D(pt, otherEnd) >= 5) {
          if (endKind === 'start') newStart = pt;
          else newEnd = pt;
          return true;
        }
      } else if (hitCenter && distance2D(centerPt, hitCenter.point) <= w.thickness / 2 + 3.5) {
        const pt = roundPt(hitCenter.point);
        if (distance2D(pt, otherEnd) >= 5) {
          if (endKind === 'start') newStart = pt;
          else newEnd = pt;
          return true;
        }
      }
    }

    return false;
  };

  tryAutoJoinEnd('start', refStart, newStart, prevChainWallId ?? startTargetWallId);
  const endJoinedExisting = tryAutoJoinEnd('end', refEnd, newEnd, endTargetWallId);

  const closedOntoChainStart = Boolean(
    chainStartPoint && distance2D(refEnd, chainStartPoint) <= 3.5,
  );

  return {
    start: newStart,
    end: newEnd,
    neighborAdjustments,
    closedLoop: closedOntoChainStart || endJoinedExisting,
  };
}

/**
 * Helper for exact numeric length entry along a reference direction when drawing walls.
 */
export function pointAtExactRefDistance(
  anchor: Point2D,
  directionTarget: Point2D,
  distanceCm: number,
  angleRadOverride?: number | null,
): Point2D {
  const angle =
    angleRadOverride !== null && angleRadOverride !== undefined && Number.isFinite(angleRadOverride)
      ? angleRadOverride
      : Math.hypot(directionTarget.x - anchor.x, directionTarget.y - anchor.y) > 0.01
        ? wallAngleRad({ start: anchor, end: directionTarget })
        : 0;
  return roundPt({
    x: anchor.x + Math.cos(angle) * distanceCm,
    y: anchor.y + Math.sin(angle) * distanceCm,
  });
}
