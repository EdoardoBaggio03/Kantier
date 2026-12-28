import type { FloorLevel, Opening, PhaseViewMode, Point2D, Room, Wall } from '@/types/project';
import {
  computePolygonCentroid,
  getWallPolygon,
  wallAngleRad,
  wallLength,
} from '@/engine/geometry';
import { getVisibleFloorStructure } from '@/engine/constructionPhase';

export interface DimensionBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface DimensionSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Origin point near the building edge where extension line 1 starts */
  ext1From: Point2D;
  /** Origin point near the building edge where extension line 2 starts */
  ext2From: Point2D;
  orientation: 'horizontal' | 'vertical';
  side: 'top' | 'bottom' | 'left' | 'right' | 'interior';
  /** 1 = walls+openings, 2 = structural wall breaks, 3 = building overall, 0 = interior room */
  tier: 0 | 1 | 2 | 3;
  valueCm: number;
  label: string;
  /** True when adjacent short segments (< 35 cm) should stagger their text outward */
  staggered?: boolean;
}

export interface AutoDimensionsResult {
  bounds: DimensionBounds | null;
  outerBounds: DimensionBounds | null;
  chains: DimensionSegment[];
  interior: DimensionSegment[];
  all: DimensionSegment[];
}

export const AUTO_DIM_OFFSETS = {
  tier1: 55,
  tier2: 105,
  tier3: 155,
} as const;

const MIN_SEGMENT_CM = 5;
const MERGE_TOLERANCE_CM = 3;
const STAGGER_THRESHOLD_CM = 35;
const MIN_INTERIOR_SPAN_CM = 80;

function mergeSortedCoords(coords: number[], minVal: number, maxVal: number): number[] {
  const clamped = coords
    .filter((v) => Number.isFinite(v))
    .map((v) => Math.max(minVal, Math.min(maxVal, v)));
  clamped.push(minVal, maxVal);
  clamped.sort((a, b) => a - b);

  const merged: number[] = [];
  for (const val of clamped) {
    const prev = merged[merged.length - 1];
    if (prev === undefined || val - prev > MERGE_TOLERANCE_CM) {
      merged.push(val);
    } else if (Math.abs(val - maxVal) < 0.01) {
      // Snap final coordinate cleanly to maxVal
      merged[merged.length - 1] = maxVal;
    }
  }
  return merged;
}

function buildChainSegments(
  coords: number[],
  axisPos: number,
  anchorPos: number,
  orientation: 'horizontal' | 'vertical',
  side: 'top' | 'bottom' | 'left' | 'right',
  tier: 1 | 2 | 3,
): DimensionSegment[] {
  const out: DimensionSegment[] = [];
  let prevStaggered = false;

  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i]!;
    const b = coords[i + 1]!;
    const span = b - a;
    if (span < MIN_SEGMENT_CM) continue;

    const valueCm = Math.round(span);
    const isShort = span < STAGGER_THRESHOLD_CM;
    const isStaggered: boolean = isShort && !prevStaggered;
    prevStaggered = isStaggered;

    if (orientation === 'horizontal') {
      out.push({
        x1: a,
        y1: axisPos,
        x2: b,
        y2: axisPos,
        ext1From: { x: a, y: anchorPos },
        ext2From: { x: b, y: anchorPos },
        orientation,
        side,
        tier,
        valueCm,
        label: String(valueCm),
        staggered: isStaggered,
      });
    } else {
      out.push({
        x1: axisPos,
        y1: a,
        x2: axisPos,
        y2: b,
        ext1From: { x: anchorPos, y: a },
        ext2From: { x: anchorPos, y: b },
        orientation,
        side,
        tier,
        valueCm,
        label: String(valueCm),
        staggered: isStaggered,
      });
    }
  }

  return out;
}

function computeFloorBounds(walls: Wall[], rooms: Room[]): DimensionBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const wall of walls) {
    for (const pt of getWallPolygon(wall)) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  if (!Number.isFinite(minX)) {
    for (const room of rooms) {
      for (const pt of room.points) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
  }

  if (!Number.isFinite(minX) || maxX - minX < 1 || maxY - minY < 1) {
    return null;
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

/**
 * Intersects a horizontal or vertical line passing through `origin` with a closed polygon
 * and returns the tightest span [minCoord, maxCoord] enclosing `origin`.
 */
function findPolygonChordThroughPoint(
  poly: Point2D[],
  origin: Point2D,
  axis: 'horizontal' | 'vertical',
): [number, number] | null {
  if (poly.length < 3) return null;
  const hits: number[] = [];

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (axis === 'horizontal') {
      const y = origin.y;
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
        const t = (y - a.y) / (b.y - a.y);
        hits.push(a.x + t * (b.x - a.x));
      }
    } else {
      const x = origin.x;
      if ((a.x <= x && b.x > x) || (b.x <= x && a.x > x)) {
        const t = (x - a.x) / (b.x - a.x);
        hits.push(a.y + t * (b.y - a.y));
      }
    }
  }

  if (hits.length < 2) return null;
  hits.sort((u, v) => u - v);

  const ref = axis === 'horizontal' ? origin.x : origin.y;
  for (let i = 0; i < hits.length - 1; i += 2) {
    const lo = hits[i]!;
    const hi = hits[i + 1]!;
    if (ref >= lo - 1 && ref <= hi + 1) {
      return [lo, hi];
    }
  }
  return [hits[0]!, hits[hits.length - 1]!];
}

function buildInteriorRoomDimensions(rooms: Room[]): DimensionSegment[] {
  const segments: DimensionSegment[] = [];

  for (const room of rooms) {
    if (room.points.length < 3) continue;
    const centroid = computePolygonCentroid(room.points);
    const hChord = findPolygonChordThroughPoint(room.points, centroid, 'horizontal');
    const vChord = findPolygonChordThroughPoint(room.points, centroid, 'vertical');

    if (hChord) {
      const [x1, x2] = hChord;
      const span = x2 - x1;
      if (span >= MIN_INTERIOR_SPAN_CM) {
        // Place slightly below centroid to stay clear of the room title/area label
        const y = centroid.y + 22;
        const val = Math.round(span);
        segments.push({
          x1,
          y1: y,
          x2,
          y2: y,
          ext1From: { x: x1, y: y - 6 },
          ext2From: { x: x2, y: y - 6 },
          orientation: 'horizontal',
          side: 'interior',
          tier: 0,
          valueCm: val,
          label: String(val),
        });
      }
    }

    if (vChord) {
      const [y1, y2] = vChord;
      const span = y2 - y1;
      if (span >= MIN_INTERIOR_SPAN_CM) {
        const x = centroid.x + 28;
        const val = Math.round(span);
        segments.push({
          x1: x,
          y1,
          x2: x,
          y2,
          ext1From: { x: x - 6, y: y1 },
          ext2From: { x: x - 6, y: y2 },
          orientation: 'vertical',
          side: 'interior',
          tier: 0,
          valueCm: val,
          label: String(val),
        });
      }
    }
  }

  return segments;
}

/**
 * Pure automatic architectural dimension chain generator shared by Canvas2D,
 * vector PDF export, and DXF R12 export.
 *
 * Produces:
 * - Exterior 3-tier chains around all 4 sides of the building bounding box:
 *   - Tier 1 (+55 cm): wall segments + clear opening widths
 *   - Tier 2 (+105 cm): principal wall breaks / structural intersections
 *   - Tier 3 (+155 cm): overall building facade length
 * - Interior net room dimensions (W x D through centroid for rooms >= 80 cm).
 */
export function buildAutoDimensions(
  floor: FloorLevel,
  phaseView: PhaseViewMode = 'proposed',
): AutoDimensionsResult {
  const { walls, openings } = getVisibleFloorStructure(floor, phaseView);
  const bounds = computeFloorBounds(walls, floor.rooms);

  if (!bounds) {
    return {
      bounds: null,
      outerBounds: null,
      chains: [],
      interior: [],
      all: [],
    };
  }

  const openingsByWall = new Map<string, Opening[]>();
  for (const op of openings) {
    const list = openingsByWall.get(op.wallId);
    if (list) list.push(op);
    else openingsByWall.set(op.wallId, [op]);
  }

  const facadeTolerance = (w: Wall) => Math.max(48, w.thickness + 18);

  const sideStops = {
    top: { tier1: [] as number[], tier2: [] as number[] },
    bottom: { tier1: [] as number[], tier2: [] as number[] },
    left: { tier1: [] as number[], tier2: [] as number[] },
    right: { tier1: [] as number[], tier2: [] as number[] },
  };

  for (const wall of walls) {
    const len = wallLength(wall);
    if (len < MIN_SEGMENT_CM) continue;

    const dx = wall.end.x - wall.start.x;
    const dy = wall.end.y - wall.start.y;
    const isHoriz = Math.abs(dy) <= Math.max(8, len * 0.18);
    const isVert = Math.abs(dx) <= Math.max(8, len * 0.18);
    const tol = facadeTolerance(wall);
    const wallOpenings = openingsByWall.get(wall.id) ?? [];
    const angleRad = wallAngleRad(wall);
    const ux = Math.cos(angleRad);
    const uy = Math.sin(angleRad);

    // Collect facade openings & endpoints on horizontal facades
    if (isHoriz) {
      const midY = (wall.start.y + wall.end.y) / 2;
      const nearTop = Math.abs(midY - bounds.minY) <= tol;
      const nearBottom = Math.abs(midY - bounds.maxY) <= tol;
      const xMinW = Math.min(wall.start.x, wall.end.x) - wall.thickness / 2;
      const xMaxW = Math.max(wall.start.x, wall.end.x) + wall.thickness / 2;

      const pushHoriz = (target: { tier1: number[]; tier2: number[] }) => {
        target.tier1.push(xMinW, xMaxW);
        target.tier2.push(xMinW, xMaxW);
        for (const op of wallOpenings) {
          const cx = wall.start.x + ux * op.offsetFromStart;
          const halfW = op.width / 2;
          target.tier1.push(cx - halfW, cx + halfW);
        }
      };

      if (nearTop) pushHoriz(sideStops.top);
      if (nearBottom) pushHoriz(sideStops.bottom);
    }

    // Collect facade openings & endpoints on vertical facades
    if (isVert) {
      const midX = (wall.start.x + wall.end.x) / 2;
      const nearLeft = Math.abs(midX - bounds.minX) <= tol;
      const nearRight = Math.abs(midX - bounds.maxX) <= tol;
      const yMinW = Math.min(wall.start.y, wall.end.y) - wall.thickness / 2;
      const yMaxW = Math.max(wall.start.y, wall.end.y) + wall.thickness / 2;

      const pushVert = (target: { tier1: number[]; tier2: number[] }) => {
        target.tier1.push(yMinW, yMaxW);
        target.tier2.push(yMinW, yMaxW);
        for (const op of wallOpenings) {
          const cy = wall.start.y + uy * op.offsetFromStart;
          const halfW = op.width / 2;
          target.tier1.push(cy - halfW, cy + halfW);
        }
      };

      if (nearLeft) pushVert(sideStops.left);
      if (nearRight) pushVert(sideStops.right);
    }

    // Perpendicular interior walls touching a facade register as structural breaks on Tier 1 & Tier 2
    // (skip outer corner walls whose centerline sits within half-thickness of the outer face)
    if (isVert) {
      const xCenter = (wall.start.x + wall.end.x) / 2;
      const isInteriorBreak =
        Math.abs(xCenter - bounds.minX) > wall.thickness / 2 + 4 &&
        Math.abs(xCenter - bounds.maxX) > wall.thickness / 2 + 4;
      if (isInteriorBreak) {
        const yLo = Math.min(wall.start.y, wall.end.y);
        const yHi = Math.max(wall.start.y, wall.end.y);
        if (Math.abs(yLo - bounds.minY) <= tol) {
          sideStops.top.tier1.push(xCenter);
          sideStops.top.tier2.push(xCenter);
        }
        if (Math.abs(yHi - bounds.maxY) <= tol) {
          sideStops.bottom.tier1.push(xCenter);
          sideStops.bottom.tier2.push(xCenter);
        }
      }
    }

    if (isHoriz) {
      const yCenter = (wall.start.y + wall.end.y) / 2;
      const isInteriorBreak =
        Math.abs(yCenter - bounds.minY) > wall.thickness / 2 + 4 &&
        Math.abs(yCenter - bounds.maxY) > wall.thickness / 2 + 4;
      if (isInteriorBreak) {
        const xLo = Math.min(wall.start.x, wall.end.x);
        const xHi = Math.max(wall.start.x, wall.end.x);
        if (Math.abs(xLo - bounds.minX) <= tol) {
          sideStops.left.tier1.push(yCenter);
          sideStops.left.tier2.push(yCenter);
        }
        if (Math.abs(xHi - bounds.maxX) <= tol) {
          sideStops.right.tier1.push(yCenter);
          sideStops.right.tier2.push(yCenter);
        }
      }
    }
  }

  const chains: DimensionSegment[] = [];

  const emitSide = (
    side: 'top' | 'bottom' | 'left' | 'right',
    orientation: 'horizontal' | 'vertical',
    minC: number,
    maxC: number,
    anchorPos: number,
    dir: -1 | 1,
    stops: { tier1: number[]; tier2: number[] },
  ) => {
    const t1Coords = mergeSortedCoords(stops.tier1, minC, maxC);
    const t2Coords = mergeSortedCoords(stops.tier2, minC, maxC);

    const t1Segs = buildChainSegments(
      t1Coords,
      anchorPos + dir * AUTO_DIM_OFFSETS.tier1,
      anchorPos,
      orientation,
      side,
      1,
    );
    const t2Segs = buildChainSegments(
      t2Coords,
      anchorPos + dir * AUTO_DIM_OFFSETS.tier2,
      anchorPos,
      orientation,
      side,
      2,
    );
    const t3Segs = buildChainSegments(
      [minC, maxC],
      anchorPos + dir * AUTO_DIM_OFFSETS.tier3,
      anchorPos,
      orientation,
      side,
      3,
    );

    if (t1Segs.length >= 2) {
      chains.push(...t1Segs);
    }
    if (t2Segs.length >= 2) {
      chains.push(...t2Segs);
    }
    chains.push(...t3Segs);
  };

  emitSide('top', 'horizontal', bounds.minX, bounds.maxX, bounds.minY, -1, sideStops.top);
  emitSide('bottom', 'horizontal', bounds.minX, bounds.maxX, bounds.maxY, 1, sideStops.bottom);
  emitSide('left', 'vertical', bounds.minY, bounds.maxY, bounds.minX, -1, sideStops.left);
  emitSide('right', 'vertical', bounds.minY, bounds.maxY, bounds.maxX, 1, sideStops.right);

  const interior = buildInteriorRoomDimensions(floor.rooms);
  const pad = AUTO_DIM_OFFSETS.tier3 + 35;
  const outerBounds: DimensionBounds = {
    minX: bounds.minX - pad,
    minY: bounds.minY - pad,
    maxX: bounds.maxX + pad,
    maxY: bounds.maxY + pad,
    width: bounds.width + pad * 2,
    height: bounds.height + pad * 2,
  };

  return {
    bounds,
    outerBounds,
    chains,
    interior,
    all: [...chains, ...interior],
  };
}
