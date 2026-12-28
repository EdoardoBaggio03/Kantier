import type { ConstructionPhase, PhaseViewMode, Point2D, Wall, WallType } from '@/types/project';
import { isElementVisibleInPhase, resolveConstructionPhase } from '@/engine/constructionPhase';
import { distance2D, projectPointOntoSegment, wallLength } from '@/engine/geometry';

export interface WallSideStrokeBreak {
  /** Start parameter along wall axis (cm from wall.start) */
  s0: number;
  /** End parameter along wall axis (cm from wall.start) */
  s1: number;
  /** Phase and type of the incoming T-branch wall for visual fusion check */
  branchPhase: ConstructionPhase;
  branchType: WallType;
}

export interface WallJoinEndInfo {
  /** Local parameter (cm from wall.start) where Lato A (+nA) ends */
  sideA: number;
  /** Local parameter (cm from wall.start) where Lato B (-nA) ends */
  sideB: number;
  /** True when joined cleanly to another wall so the internal seam stroke can be omitted */
  joined: boolean;
  /** Kind of architectural join resolved at this end */
  kind: 'none' | 'L' | 'T' | 'collinear';
  /** True when miter limit clamping triggered on an acute angle (< 25°) */
  beveled: boolean;
  /** Optional intermediate bevel vertex in world cm (for crisp flat bevel in 2D) */
  bevelPoint?: Point2D;
}

export interface WallJoinResult {
  wallId: string;
  /** Closed 2D footprint polygon in world cm (4 vertices normally, 5-6 if beveled) */
  polygon: Point2D[];
  /** Lato A edge polyline endpoints in world cm: [startA, endA] */
  edgeA: [Point2D, Point2D];
  /** Lato B edge polyline endpoints in world cm: [startB, endB] */
  edgeB: [Point2D, Point2D];
  start: WallJoinEndInfo;
  end: WallJoinEndInfo;
  /** Intervals along Lato A where a same-phase T-branch wall meets this wall */
  sideABreaks: WallSideStrokeBreak[];
  /** Intervals along Lato B where a same-phase T-branch wall meets this wall */
  sideBBreaks: WallSideStrokeBreak[];
}

interface WallGeom {
  wall: Wall;
  len: number;
  /** Unit tangent from start to end */
  ux: number;
  uy: number;
  /** Unit normal for Lato A: (-uy, +ux) */
  nAx: number;
  nAy: number;
  halfT: number;
  phase: ConstructionPhase;
}

const ENDPOINT_JOIN_TOL_CM = 2.5;
const T_JOIN_TOL_CM = 3.0;
const MITER_MIN_ANGLE_DEG = 25;

/** Intersects two infinite 2D lines P1 + t*d1 and P2 + s*d2. Returns parameter t along line 1, or null if parallel. */
export function intersectLines2D(
  p1: Point2D,
  d1: Point2D,
  p2: Point2D,
  d2: Point2D,
): { t: number; s: number; point: Point2D } | null {
  const denom = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(denom) < 1e-6) return null;
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const t = (rx * d2.y - ry * d2.x) / denom;
  const s = (rx * d1.y - ry * d1.x) / denom;
  return {
    t,
    s,
    point: { x: p1.x + t * d1.x, y: p1.y + t * d1.y },
  };
}

function canWallsJoin(a: WallGeom, b: WallGeom, phaseView: PhaseViewMode): boolean {
  if (a.wall.id === b.wall.id) return false;
  // In Gialli e Rossi comparative mode, strictly isolate different renovation phases so
  // yellow ('demolish'), red ('new'), and existing walls stay visually crisp and unmerged.
  if (phaseView === 'comparative') {
    return a.phase === b.phase;
  }
  return true;
}

function toWorldFromLocal(g: WallGeom, s: number, sideSign: 1 | -1): Point2D {
  return {
    x: g.wall.start.x + g.ux * s + g.nAx * g.halfT * sideSign,
    y: g.wall.start.y + g.uy * s + g.nAy * g.halfT * sideSign,
  };
}

interface OutgoingEndRef {
  geom: WallGeom;
  endKey: 'start' | 'end';
  /** Outward unit vector away from the junction into the wall body */
  dx: number;
  dy: number;
  /** Left normal relative to outward vector (-dy, +dx) */
  nLx: number;
  nLy: number;
  /** Whether outward Left normal corresponds to Lato A (+nA) of this wall */
  leftIsSideA: boolean;
  /** Angle in radians [-PI, PI] of outward direction */
  angle: number;
}

function makeOutgoingRef(g: WallGeom, endKey: 'start' | 'end'): OutgoingEndRef {
  const dx = endKey === 'start' ? g.ux : -g.ux;
  const dy = endKey === 'start' ? g.uy : -g.uy;
  const nLx = -dy;
  const nLy = dx;
  return {
    geom: g,
    endKey,
    dx,
    dy,
    nLx,
    nLy,
    leftIsSideA: endKey === 'start',
    angle: Math.atan2(dy, dx),
  };
}

/** Converts an outward parameter `t` (cm from junction along outward dir) into wall local `s` (cm from wall.start). */
function outwardTToLocalS(ref: OutgoingEndRef, tOutward: number): number {
  return ref.endKey === 'start' ? tOutward : ref.geom.len - tOutward;
}

/**
 * Computes the miter intersection between two adjacent walls meeting at junction `J`:
 * specifically `w1`'s Left face (`+n1L`) with `w2`'s Right face (`-n2L`),
 * with automatic miter-limit bevel clamping for acute angles (< 25°).
 */
function solveFacePairMiter(
  J: Point2D,
  w1: OutgoingEndRef,
  w2: OutgoingEndRef,
): {
  t1: number;
  t2: number;
  beveled: boolean;
  bevelPoint?: Point2D;
} | null {
  const dot = Math.max(-1, Math.min(1, w1.dx * w2.dx + w1.dy * w2.dy));
  const angleDeg = (Math.acos(dot) * 180) / Math.PI;

  // Nearly straight collinear continuation
  if (angleDeg > 175) {
    return { t1: 0, t2: 0, beveled: false };
  }
  // Folded-back overlapping walls
  if (angleDeg < 3) {
    return null;
  }

  const p1: Point2D = {
    x: J.x + w1.nLx * w1.geom.halfT,
    y: J.y + w1.nLy * w1.geom.halfT,
  };
  const p2: Point2D = {
    x: J.x - w2.nLx * w2.geom.halfT,
    y: J.y - w2.nLy * w2.geom.halfT,
  };

  const hit = intersectLines2D(
    p1,
    { x: w1.dx, y: w1.dy },
    p2,
    { x: w2.dx, y: w2.dy },
  );
  if (!hit) return null;

  let t1 = hit.t;
  let t2 = hit.s;
  let beveled = false;
  let bevelPoint: Point2D | undefined;

  const maxH = Math.max(w1.geom.halfT, w2.geom.halfT);
  const maxInner1 = Math.min(w1.geom.len * 0.42, maxH * 3.5);
  const maxInner2 = Math.min(w2.geom.len * 0.42, maxH * 3.5);

  // Outer corner (negative t values extending behind J): enforce miter limit for acute angles
  const isOuterCorner = t1 < -1e-3 && t2 < -1e-3;
  const miterLimitDist = maxH * 2.8;

  if (isOuterCorner && (angleDeg < MITER_MIN_ANGLE_DEG || distance2D(J, hit.point) > miterLimitDist)) {
    const bx = w1.dx + w2.dx;
    const by = w1.dy + w2.dy;
    const bLen = Math.hypot(bx, by);
    if (bLen > 1e-5) {
      const ux = bx / bLen;
      const uy = by / bLen;
      // Bevel plane perpendicular to bisector at miterLimitDist behind J
      const capOrigin: Point2D = {
        x: J.x - ux * miterLimitDist,
        y: J.y - uy * miterLimitDist,
      };
      const capDir: Point2D = { x: -uy, y: ux };
      const c1 = intersectLines2D(p1, { x: w1.dx, y: w1.dy }, capOrigin, capDir);
      const c2 = intersectLines2D(p2, { x: w2.dx, y: w2.dy }, capOrigin, capDir);
      if (c1 && c2) {
        t1 = Math.max(-Math.min(w1.geom.len * 0.45, miterLimitDist + maxH), Math.min(0, c1.t));
        t2 = Math.max(-Math.min(w2.geom.len * 0.45, miterLimitDist + maxH), Math.min(0, c2.t));
        beveled = true;
        bevelPoint = {
          x: (c1.point.x + c2.point.x) / 2,
          y: (c1.point.y + c2.point.y) / 2,
        };
      }
    }
  }

  // Clamp inner corner pullback so short walls never invert
  if (t1 > maxInner1) t1 = maxInner1;
  if (t2 > maxInner2) t2 = maxInner2;
  // Also clamp extreme negative spikes if bevel didn't trigger
  const absExt1 = Math.min(w1.geom.len * 0.45, miterLimitDist + maxH);
  const absExt2 = Math.min(w2.geom.len * 0.45, miterLimitDist + maxH);
  if (t1 < -absExt1) {
    t1 = -absExt1;
    beveled = true;
  }
  if (t2 < -absExt2) {
    t2 = -absExt2;
    beveled = true;
  }

  return { t1, t2, beveled, bevelPoint };
}

/**
 * Computes clean L-miter and T-junction polygons for all visible walls without
 * mutating the stored wall centerline data (`start`, `end`, `thickness`).
 *
 * Returns a Map keyed by `wall.id` containing:
 * - exact 2D footprint polygons (with bevel clamping on acute angles < 25°),
 * - joined end flags so 2D can omit internal seam strokes on same-phase corners,
 * - T-junction host face stroke breaks,
 * - local `sideA`/`sideB` trim scalars reused directly by 3D `buildWallGeometry`.
 */
export function computeWallJoinPolygons(
  walls: Wall[],
  phaseView: PhaseViewMode = 'proposed',
): Map<string, WallJoinResult> {
  const geoms: WallGeom[] = [];
  const geomMap = new Map<string, WallGeom>();

  for (const w of walls) {
    if (!isElementVisibleInPhase(w.phase, phaseView)) continue;
    const len = wallLength(w);
    if (len < 1e-3) continue;
    const ux = (w.end.x - w.start.x) / len;
    const uy = (w.end.y - w.start.y) / len;
    const g: WallGeom = {
      wall: w,
      len,
      ux,
      uy,
      nAx: -uy,
      nAy: ux,
      halfT: w.thickness / 2,
      phase: resolveConstructionPhase(w.phase),
    };
    geoms.push(g);
    geomMap.set(w.id, g);
  }

  // Mutable working state per wall
  interface WorkingJoin {
    geom: WallGeom;
    start: WallJoinEndInfo;
    end: WallJoinEndInfo;
    sideABreaks: WallSideStrokeBreak[];
    sideBBreaks: WallSideStrokeBreak[];
  }

  const working = new Map<string, WorkingJoin>();
  for (const g of geoms) {
    working.set(g.wall.id, {
      geom: g,
      start: { sideA: 0, sideB: 0, joined: false, kind: 'none', beveled: false },
      end: { sideA: g.len, sideB: g.len, joined: false, kind: 'none', beveled: false },
      sideABreaks: [],
      sideBBreaks: [],
    });
  }

  const setEndSide = (
    ref: OutgoingEndRef,
    whichFace: 'left' | 'right',
    tOutward: number,
    joined: boolean,
    kind: WallJoinEndInfo['kind'],
    beveled: boolean,
    bevelPoint?: Point2D,
  ) => {
    const wj = working.get(ref.geom.wall.id);
    if (!wj) return;
    const target = ref.endKey === 'start' ? wj.start : wj.end;
    const localS = outwardTToLocalS(ref, tOutward);
    const isSideA = whichFace === 'left' ? ref.leftIsSideA : !ref.leftIsSideA;
    if (isSideA) target.sideA = localS;
    else target.sideB = localS;
    if (joined) target.joined = true;
    if (kind !== 'none') target.kind = kind;
    if (beveled) {
      target.beveled = true;
      if (bevelPoint) target.bevelPoint = bevelPoint;
    }
  };

  // --- STEP 1: Endpoint-to-Endpoint Clusters (L-joins, collinear seams & N-way hubs) ---
  // Partition endpoints by phase when in comparative mode so different phases never cluster together
  interface EndpointNode {
    geom: WallGeom;
    endKey: 'start' | 'end';
    pt: Point2D;
    visited: boolean;
  }

  const allEndpoints: EndpointNode[] = [];
  for (const g of geoms) {
    allEndpoints.push({ geom: g, endKey: 'start', pt: g.wall.start, visited: false });
    allEndpoints.push({ geom: g, endKey: 'end', pt: g.wall.end, visited: false });
  }

  for (let i = 0; i < allEndpoints.length; i++) {
    const seed = allEndpoints[i]!;
    if (seed.visited) continue;
    seed.visited = true;

    const cluster: EndpointNode[] = [seed];
    for (let j = i + 1; j < allEndpoints.length; j++) {
      const cand = allEndpoints[j]!;
      if (cand.visited) continue;
      if (!canWallsJoin(seed.geom, cand.geom, phaseView)) continue;
      if (distance2D(seed.pt, cand.pt) <= ENDPOINT_JOIN_TOL_CM) {
        // Avoid adding both ends of the same degenerate wall
        if (!cluster.some((c) => c.geom.wall.id === cand.geom.wall.id)) {
          cand.visited = true;
          cluster.push(cand);
        }
      }
    }

    if (cluster.length < 2) continue;

    // Average junction point J
    const J: Point2D = {
      x: cluster.reduce((sum, n) => sum + n.pt.x, 0) / cluster.length,
      y: cluster.reduce((sum, n) => sum + n.pt.y, 0) / cluster.length,
    };

    const refs = cluster.map((n) => makeOutgoingRef(n.geom, n.endKey));

    if (refs.length === 2) {
      const r1 = refs[0]!;
      const r2 = refs[1]!;
      const dot = Math.max(-1, Math.min(1, r1.dx * r2.dx + r1.dy * r2.dy));
      const angleDeg = (Math.acos(dot) * 180) / Math.PI;

      if (angleDeg > 175) {
        // Collinear wall continuation
        const sameThickness = Math.abs(r1.geom.wall.thickness - r2.geom.wall.thickness) < 0.5;
        setEndSide(r1, 'left', 0, sameThickness, 'collinear', false);
        setEndSide(r1, 'right', 0, sameThickness, 'collinear', false);
        setEndSide(r2, 'left', 0, sameThickness, 'collinear', false);
        setEndSide(r2, 'right', 0, sameThickness, 'collinear', false);
        continue;
      }

      // Pair 1: r1.Left with r2.Right
      const mA = solveFacePairMiter(J, r1, r2);
      // Pair 2: r2.Left with r1.Right
      const mB = solveFacePairMiter(J, r2, r1);

      if (mA && mB) {
        setEndSide(r1, 'left', mA.t1, true, 'L', mA.beveled, mA.bevelPoint);
        setEndSide(r2, 'right', mA.t2, true, 'L', mA.beveled, mA.bevelPoint);
        setEndSide(r2, 'left', mB.t1, true, 'L', mB.beveled, mB.bevelPoint);
        setEndSide(r1, 'right', mB.t2, true, 'L', mB.beveled, mB.bevelPoint);
      }
    } else {
      // N-way hub (3+ walls sharing an endpoint): sort by angle and miter consecutive angular neighbors
      refs.sort((a, b) => a.angle - b.angle);
      for (let k = 0; k < refs.length; k++) {
        const cur = refs[k]!;
        const next = refs[(k + 1) % refs.length]!;
        const m = solveFacePairMiter(J, cur, next);
        if (m) {
          setEndSide(cur, 'left', m.t1, true, 'L', m.beveled, m.bevelPoint);
          setEndSide(next, 'right', m.t2, true, 'L', m.beveled, m.bevelPoint);
        }
      }
    }
  }

  // --- STEP 2: T-Junctions (unjoined wall endpoint meeting the body of another wall) ---
  for (const gB of geoms) {
    const wjB = working.get(gB.wall.id)!;

    for (const endKey of ['start', 'end'] as const) {
      const endInfo = endKey === 'start' ? wjB.start : wjB.end;
      if (endInfo.joined) continue;

      const P = gB.wall[endKey];
      const refB = makeOutgoingRef(gB, endKey);

      let bestHost: WallGeom | null = null;
      let bestDist = Infinity;

      for (const gA of geoms) {
        if (!canWallsJoin(gA, gB, phaseView)) continue;
        // Must not be nearly parallel
        const cross = Math.abs(refB.dx * gA.uy - refB.dy * gA.ux);
        if (cross < 0.15) continue;

        const proj = projectPointOntoSegment(P, gA.wall.start, gA.wall.end);
        // Must lie along the body of gA (allow slight overhang at ends)
        if (proj.offsetFromStart < -gA.halfT * 0.5 || proj.offsetFromStart > gA.len + gA.halfT * 0.5) {
          continue;
        }
        const maxDist = gA.halfT + T_JOIN_TOL_CM;
        if (proj.distance <= maxDist && proj.distance < bestDist) {
          bestDist = proj.distance;
          bestHost = gA;
        }
      }

      if (!bestHost) continue;

      // Determine which side of bestHost wallB lies on using a sample point into wallB's body
      const samplePt: Point2D = {
        x: P.x + refB.dx * Math.min(20, gB.len * 0.5),
        y: P.y + refB.dy * Math.min(20, gB.len * 0.5),
      };
      const signed =
        (samplePt.x - bestHost.wall.start.x) * bestHost.nAx +
        (samplePt.y - bestHost.wall.start.y) * bestHost.nAy;
      const hostSideSign: 1 | -1 = signed >= 0 ? 1 : -1;

      const hostFaceOrigin: Point2D = {
        x: bestHost.wall.start.x + bestHost.nAx * bestHost.halfT * hostSideSign,
        y: bestHost.wall.start.y + bestHost.nAy * bestHost.halfT * hostSideSign,
      };
      const hostDir: Point2D = { x: bestHost.ux, y: bestHost.uy };

      // Intersect both faces of wallB with bestHost's near face line
      const bLeftOrigin: Point2D = {
        x: P.x + refB.nLx * gB.halfT,
        y: P.y + refB.nLy * gB.halfT,
      };
      const bRightOrigin: Point2D = {
        x: P.x - refB.nLx * gB.halfT,
        y: P.y - refB.nLy * gB.halfT,
      };
      const bDir: Point2D = { x: refB.dx, y: refB.dy };

      const hitL = intersectLines2D(bLeftOrigin, bDir, hostFaceOrigin, hostDir);
      const hitR = intersectLines2D(bRightOrigin, bDir, hostFaceOrigin, hostDir);
      if (!hitL || !hitR) continue;

      const maxPull = Math.min(gB.len * 0.45, bestHost.wall.thickness * 1.5);
      const maxPush = Math.min(gB.len * 0.35, bestHost.wall.thickness * 1.2);
      const tL = Math.max(-maxPush, Math.min(maxPull, hitL.t));
      const tR = Math.max(-maxPush, Math.min(maxPull, hitR.t));

      setEndSide(refB, 'left', tL, true, 'T', false);
      setEndSide(refB, 'right', tR, true, 'T', false);

      // Record stroke break on host wall's touched face so 2D can seamlessly fuse T-mouth
      const wjHost = working.get(bestHost.wall.id);
      if (wjHost) {
        const s0 = Math.max(0, Math.min(bestHost.len, Math.min(hitL.s, hitR.s)));
        const s1 = Math.max(0, Math.min(bestHost.len, Math.max(hitL.s, hitR.s)));
        if (s1 - s0 >= 1) {
          const brk: WallSideStrokeBreak = {
            s0,
            s1,
            branchPhase: gB.phase,
            branchType: gB.wall.type,
          };
          if (hostSideSign === 1) wjHost.sideABreaks.push(brk);
          else wjHost.sideBBreaks.push(brk);
        }
      }
    }
  }

  // --- STEP 3: Assemble final polygons & edge segments ---
  const results = new Map<string, WallJoinResult>();
  for (const g of geoms) {
    const wj = working.get(g.wall.id)!;

    // Final safety guarantee: never invert start past end
    const minBodyCm = Math.min(2, g.len * 0.1);
    if (wj.start.sideA > wj.end.sideA - minBodyCm) {
      wj.start.sideA = 0;
      wj.end.sideA = g.len;
    }
    if (wj.start.sideB > wj.end.sideB - minBodyCm) {
      wj.start.sideB = 0;
      wj.end.sideB = g.len;
    }

    const startA = toWorldFromLocal(g, wj.start.sideA, 1);
    const endA = toWorldFromLocal(g, wj.end.sideA, 1);
    const endB = toWorldFromLocal(g, wj.end.sideB, -1);
    const startB = toWorldFromLocal(g, wj.start.sideB, -1);

    const polygon: Point2D[] = [startA, endA];
    if (wj.end.beveled && wj.end.bevelPoint) {
      polygon.push(wj.end.bevelPoint);
    }
    polygon.push(endB, startB);
    if (wj.start.beveled && wj.start.bevelPoint) {
      polygon.push(wj.start.bevelPoint);
    }

    results.set(g.wall.id, {
      wallId: g.wall.id,
      polygon,
      edgeA: [startA, endA],
      edgeB: [startB, endB],
      start: wj.start,
      end: wj.end,
      sideABreaks: wj.sideABreaks,
      sideBBreaks: wj.sideBBreaks,
    });
  }

  return results;
}
