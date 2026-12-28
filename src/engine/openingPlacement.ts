import type { Opening, Point2D, Wall } from '@/types/project';
import type { SnapSettings } from '@/types/tools';
import {
  findNearestWall,
  roundTo,
  wallAngleRad,
  wallLength,
} from '@/engine/geometry';

/** Minimum allowed clear opening width in cm (consistent with RightInspector). */
export const MIN_OPENING_WIDTH_CM = 40;

/** Minimum solid wall margin from wall.start / wall.end in cm (exceeds wallExtrusion 1.5 cm margin). */
export const WALL_EDGE_MARGIN_CM = 2;

/** Minimum solid pillar gap between two adjacent openings on the same wall in cm (exceeds wallExtrusion 1 cm gap). */
export const OPENING_GAP_CM = 2;

/** Maximum perpendicular distance (cm) from a wall axis to pull alignment snaps from other walls/openings. */
const ALIGNMENT_PROJECTION_MAX_DIST_CM = 600;

export type OpeningSnapKind =
  | 'midpoint'
  | 'opening_edge'
  | 'wall_corner'
  | 'grid'
  | 'none';

export interface WallFreeInterval {
  insideExisting: boolean;
  freeMin: number;
  freeMax: number;
  leftBlockedByOpening: boolean;
  rightBlockedByOpening: boolean;
}

export interface OpeningPointProjection {
  wall: Wall;
  wallLength: number;
  /** Snapped & wall-clamped offset along wall.start -> wall.end in cm */
  offset: number;
  /** World 2D point on the wall centerline corresponding to `offset` */
  point: Point2D;
  /** Distance from wall.start in cm */
  distFromStart: number;
  /** Distance from wall.end in cm */
  distFromEnd: number;
  snapKind: OpeningSnapKind;
  snapLabel: string | null;
  /** True when the hovered offset falls inside an existing visible opening on this wall */
  blockedByExistingOpening: boolean;
  freeMin: number;
  freeMax: number;
  /** True when the free segment containing `offset` can fit at least MIN_OPENING_WIDTH_CM */
  hasMinSpace: boolean;
}

export interface OpeningTwoPointSpan {
  wall: Wall;
  wallLength: number;
  offset1: number;
  /** Final clamped offset2 along wall axis in cm */
  offset2: number;
  /** Unclamped snapped offset2 along wall axis in cm */
  rawOffset2: number;
  startOffset: number;
  endOffset: number;
  /** Center offset from wall.start (Opening.offsetFromStart convention) */
  centerOffset: number;
  /** Clear width in cm (`endOffset - startOffset`) */
  width: number;
  valid: boolean;
  invalidReason?: 'too_narrow' | 'overlap';
  clampedByWallEdge: boolean;
  clampedByAdjacentOpening: boolean;
  /** Offset of the adjacent opening border that stopped the span, if clamped */
  blockingEdgeOffset?: number;
  snapKind: OpeningSnapKind;
  snapLabel: string | null;
  /** Distance from wall.start to startOffset in cm */
  distFromStart: number;
  /** Distance from endOffset to wall.end in cm */
  distFromEnd: number;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function wallUnitDir(wall: Pick<Wall, 'start' | 'end'>): {
  len: number;
  ux: number;
  uy: number;
} {
  const dx = wall.end.x - wall.start.x;
  const dy = wall.end.y - wall.start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { len: 0, ux: 1, uy: 0 };
  return { len, ux: dx / len, uy: dy / len };
}

/** Projects any world 2D point onto the infinite axis of `wall` (unclamped offset in cm from wall.start). */
export function projectPointOntoWallAxis(
  point: Point2D,
  wall: Pick<Wall, 'start' | 'end'>,
): { offset: number; perpDistance: number; wallLength: number; ux: number; uy: number } {
  const { len, ux, uy } = wallUnitDir(wall);
  const rx = point.x - wall.start.x;
  const ry = point.y - wall.start.y;
  const offset = rx * ux + ry * uy;
  const perpDistance = Math.abs(-rx * uy + ry * ux);
  return { offset, perpDistance, wallLength: len, ux, uy };
}

/** Returns world 2D point at `offset` cm from `wall.start` along `wall`. */
export function pointAlongWall(wall: Pick<Wall, 'start' | 'end'>, offset: number): Point2D {
  const { ux, uy } = wallUnitDir(wall);
  return {
    x: wall.start.x + ux * offset,
    y: wall.start.y + uy * offset,
  };
}

/**
 * Computes the contiguous free interval `[freeMin, freeMax]` along `wall` containing `offset`,
 * bounded by wall end margins and by all existing visible openings on the same wall.
 */
export function getWallFreeInterval(
  len: number,
  openingsOnWall: readonly Pick<Opening, 'offsetFromStart' | 'width'>[],
  offset: number,
  edgeMarginCm = WALL_EDGE_MARGIN_CM,
  gapCm = OPENING_GAP_CM,
): WallFreeInterval {
  const safeEdge = Math.min(edgeMarginCm, len / 2);
  let freeMin = safeEdge;
  let freeMax = Math.max(safeEdge, len - safeEdge);
  let leftBlockedByOpening = false;
  let rightBlockedByOpening = false;
  let insideExisting = false;

  const eps = 1e-4;
  for (const op of openingsOnWall) {
    const opStart = op.offsetFromStart - op.width / 2;
    const opEnd = op.offsetFromStart + op.width / 2;

    if (offset > opStart - gapCm + eps && offset < opEnd + gapCm - eps) {
      insideExisting = true;
    }

    if (opEnd + gapCm <= offset + eps) {
      if (opEnd + gapCm > freeMin) {
        freeMin = opEnd + gapCm;
        leftBlockedByOpening = true;
      }
    } else if (opStart - gapCm >= offset - eps) {
      if (opStart - gapCm < freeMax) {
        freeMax = opStart - gapCm;
        rightBlockedByOpening = true;
      }
    }
  }

  return {
    insideExisting,
    freeMin: round1(freeMin),
    freeMax: round1(Math.max(freeMin, freeMax)),
    leftBlockedByOpening,
    rightBlockedByOpening,
  };
}

interface OffsetSnapCandidate {
  offset: number;
  kind: Exclude<OpeningSnapKind, 'grid' | 'none'>;
  label: string;
  priority: number;
}

/**
 * Collects magnetic snap targets along `wall`:
 * - wall midpoint
 * - jamb edges of existing openings (same wall + projected from nearby walls)
 * - endpoints/corners of adjacent visible walls projected onto `wall`
 */
function collectWallAxisSnapCandidates(
  wall: Wall,
  visibleWalls: readonly Wall[],
  visibleOpenings: readonly Opening[],
  snap: SnapSettings,
  edgeMarginCm: number,
): OffsetSnapCandidate[] {
  const { len, ux, uy } = wallUnitDir(wall);
  if (len < 1) return [];

  const minS = Math.min(edgeMarginCm, len / 2);
  const maxS = Math.max(minS, len - edgeMarginCm);
  const candidates: OffsetSnapCandidate[] = [];

  if (snap.midpoints) {
    candidates.push({
      offset: round1(len / 2),
      kind: 'midpoint',
      label: 'Centro muro',
      priority: 1,
    });
  }

  const wallById = new Map<string, Wall>();
  for (const w of visibleWalls) {
    wallById.set(w.id, w);
  }

  // Extremities (jambs) of visible openings on this wall and nearby walls
  for (const op of visibleOpenings) {
    if (op.wallId === wall.id) {
      const s0 = op.offsetFromStart - op.width / 2;
      const s1 = op.offsetFromStart + op.width / 2;
      if (s0 >= minS && s0 <= maxS) {
        candidates.push({ offset: round1(s0), kind: 'opening_edge', label: 'Stipite', priority: 2 });
      }
      if (s1 >= minS && s1 <= maxS) {
        candidates.push({ offset: round1(s1), kind: 'opening_edge', label: 'Stipite', priority: 2 });
      }
      continue;
    }

    const host = wallById.get(op.wallId);
    if (!host) continue;
    const rad = wallAngleRad(host);
    const hux = Math.cos(rad);
    const huy = Math.sin(rad);
    const halfW = op.width / 2;
    const jambA: Point2D = {
      x: host.start.x + hux * (op.offsetFromStart - halfW),
      y: host.start.y + huy * (op.offsetFromStart - halfW),
    };
    const jambB: Point2D = {
      x: host.start.x + hux * (op.offsetFromStart + halfW),
      y: host.start.y + huy * (op.offsetFromStart + halfW),
    };

    for (const pt of [jambA, jambB]) {
      const rx = pt.x - wall.start.x;
      const ry = pt.y - wall.start.y;
      const s = rx * ux + ry * uy;
      const perp = Math.abs(-rx * uy + ry * ux);
      if (perp <= ALIGNMENT_PROJECTION_MAX_DIST_CM && s >= minS && s <= maxS) {
        candidates.push({
          offset: round1(s),
          kind: 'opening_edge',
          label: 'Allin. apertura',
          priority: 2,
        });
      }
    }
  }

  // Endpoints / corners of other visible walls projected onto this wall axis
  if (snap.endpoints) {
    for (const other of visibleWalls) {
      if (other.id === wall.id) continue;
      for (const pt of [other.start, other.end]) {
        const rx = pt.x - wall.start.x;
        const ry = pt.y - wall.start.y;
        const s = rx * ux + ry * uy;
        const perp = Math.abs(-rx * uy + ry * ux);
        if (perp <= ALIGNMENT_PROJECTION_MAX_DIST_CM && s >= minS + 1 && s <= maxS - 1) {
          candidates.push({
            offset: round1(s),
            kind: 'wall_corner',
            label: 'Allin. muro',
            priority: 3,
          });
        }
      }
    }
  }

  return candidates;
}

/**
 * Applies lightweight magnetic snaps along `wall` (disabled completely when `altKey` is held).
 * When `anchorOffset` is provided (State 1), grid rounding snaps the opening WIDTH to `snap.gridSizeCm`
 * instead of snapping the absolute wall coordinate.
 */
export function snapOffsetAlongWall(params: {
  wall: Wall;
  rawOffset: number;
  visibleWalls: readonly Wall[];
  visibleOpenings: readonly Opening[];
  snap: SnapSettings;
  cameraScale: number;
  altKey?: boolean;
  anchorOffset?: number;
  edgeMarginCm?: number;
}): { offset: number; snapKind: OpeningSnapKind; snapLabel: string | null } {
  const {
    wall,
    rawOffset,
    visibleWalls,
    visibleOpenings,
    snap,
    cameraScale,
    altKey = false,
    anchorOffset,
    edgeMarginCm = WALL_EDGE_MARGIN_CM,
  } = params;

  const len = wallLength(wall);
  const safeEdge = Math.min(edgeMarginCm, len / 2);
  const minS = safeEdge;
  const maxS = Math.max(safeEdge, len - safeEdge);

  if (altKey || !snap.enabled) {
    return {
      offset: clamp(Math.round(rawOffset), minS, maxS),
      snapKind: 'none',
      snapLabel: null,
    };
  }

  // Screen-space ~11 px magnetic capture radius, clamped in cm for comfortable feel at any zoom
  const snapTolCm = clamp(11 / Math.max(cameraScale, 0.05), 3, 18);
  const clampedRaw = clamp(rawOffset, minS, maxS);
  const candidates = collectWallAxisSnapCandidates(
    wall,
    visibleWalls,
    visibleOpenings,
    snap,
    edgeMarginCm,
  );

  let best: OffsetSnapCandidate | null = null;
  let bestDist = snapTolCm;
  for (const c of candidates) {
    const d = Math.abs(c.offset - clampedRaw);
    if (d < bestDist - 1e-4 || (Math.abs(d - bestDist) <= 1e-4 && best && c.priority < best.priority)) {
      best = c;
      bestDist = d;
    }
  }

  if (best) {
    return {
      offset: clamp(best.offset, minS, maxS),
      snapKind: best.kind,
      snapLabel: best.label,
    };
  }

  if (snap.grid && snap.gridSizeCm > 0) {
    if (anchorOffset !== undefined) {
      const snappedWidth = roundTo(rawOffset - anchorOffset, snap.gridSizeCm);
      return {
        offset: clamp(round1(anchorOffset + snappedWidth), minS, maxS),
        snapKind: 'grid',
        snapLabel: `${snap.gridSizeCm} cm`,
      };
    }
    return {
      offset: clamp(roundTo(rawOffset, snap.gridSizeCm), minS, maxS),
      snapKind: 'grid',
      snapLabel: `${snap.gridSizeCm} cm`,
    };
  }

  return {
    offset: clamp(Math.round(rawOffset), minS, maxS),
    snapKind: 'none',
    snapLabel: null,
  };
}

/**
 * State 0 (Hover before Click 1): locates the nearest visible wall and projects the first jamb point.
 */
export function projectOpeningStartPoint(params: {
  cursorWorld: Point2D;
  visibleWalls: Wall[];
  visibleOpenings: readonly Opening[];
  snap: SnapSettings;
  cameraScale: number;
  altKey?: boolean;
  maxWallDistanceCm?: number;
  edgeMarginCm?: number;
  minWidthCm?: number;
}): OpeningPointProjection | null {
  const {
    cursorWorld,
    visibleWalls,
    visibleOpenings,
    snap,
    cameraScale,
    altKey = false,
    maxWallDistanceCm,
    edgeMarginCm = WALL_EDGE_MARGIN_CM,
    minWidthCm = MIN_OPENING_WIDTH_CM,
  } = params;

  const hitRadius = maxWallDistanceCm ?? Math.max(25, 24 / Math.max(cameraScale, 0.05));
  const hit = findNearestWall(cursorWorld, visibleWalls, hitRadius);
  if (!hit) return null;

  const len = wallLength(hit.wall);
  if (len < 1) return null;

  const snapped = snapOffsetAlongWall({
    wall: hit.wall,
    rawOffset: hit.projection.offsetFromStart,
    visibleWalls,
    visibleOpenings,
    snap,
    cameraScale,
    altKey,
    edgeMarginCm,
  });

  const openingsOnWall = visibleOpenings.filter((o) => o.wallId === hit.wall.id);
  const free = getWallFreeInterval(len, openingsOnWall, snapped.offset, edgeMarginCm);

  return {
    wall: hit.wall,
    wallLength: round1(len),
    offset: snapped.offset,
    point: pointAlongWall(hit.wall, snapped.offset),
    distFromStart: Math.round(snapped.offset),
    distFromEnd: Math.max(0, Math.round(len - snapped.offset)),
    snapKind: snapped.snapKind,
    snapLabel: snapped.snapLabel,
    blockedByExistingOpening: free.insideExisting,
    freeMin: free.freeMin,
    freeMax: free.freeMax,
    hasMinSpace: !free.insideExisting && free.freeMax - free.freeMin >= minWidthCm - 1e-4,
  };
}

/**
 * State 1 (Dragging / moving after Click 1): always projects onto the locked host wall,
 * applies snaps, clamps against wall edges and adjacent openings, and validates minimum width.
 * Works symmetrically in both directions (P1 -> P2 and P2 -> P1).
 */
export function computeTwoPointOpeningSpan(params: {
  wall: Wall;
  offset1: number;
  cursorWorld: Point2D;
  visibleWalls: readonly Wall[];
  visibleOpenings: readonly Opening[];
  snap: SnapSettings;
  cameraScale: number;
  altKey?: boolean;
  edgeMarginCm?: number;
  gapCm?: number;
  minWidthCm?: number;
}): OpeningTwoPointSpan {
  const {
    wall,
    offset1,
    cursorWorld,
    visibleWalls,
    visibleOpenings,
    snap,
    cameraScale,
    altKey = false,
    edgeMarginCm = WALL_EDGE_MARGIN_CM,
    gapCm = OPENING_GAP_CM,
    minWidthCm = MIN_OPENING_WIDTH_CM,
  } = params;

  const proj = projectPointOntoWallAxis(cursorWorld, wall);
  const len = proj.wallLength;
  const safeEdge = Math.min(edgeMarginCm, len / 2);
  const wallMin = safeEdge;
  const wallMax = Math.max(safeEdge, len - safeEdge);

  const safeOffset1 = clamp(round1(offset1), wallMin, wallMax);
  const snapped = snapOffsetAlongWall({
    wall,
    rawOffset: proj.offset,
    visibleWalls,
    visibleOpenings,
    snap,
    cameraScale,
    altKey,
    anchorOffset: safeOffset1,
    edgeMarginCm,
  });

  const openingsOnWall = visibleOpenings.filter((o) => o.wallId === wall.id);
  const free = getWallFreeInterval(len, openingsOnWall, safeOffset1, edgeMarginCm, gapCm);

  let clampedOffset2 = snapped.offset;
  let clampedByWallEdge = proj.offset < wallMin - 1e-4 || proj.offset > wallMax + 1e-4;
  let clampedByAdjacentOpening = false;
  let blockingEdgeOffset: number | undefined;

  if (!free.insideExisting) {
    if (snapped.offset > free.freeMax + 1e-4) {
      clampedOffset2 = free.freeMax;
      if (free.rightBlockedByOpening) {
        clampedByAdjacentOpening = true;
        blockingEdgeOffset = free.freeMax;
      } else {
        clampedByWallEdge = true;
      }
    } else if (snapped.offset < free.freeMin - 1e-4) {
      clampedOffset2 = free.freeMin;
      if (free.leftBlockedByOpening) {
        clampedByAdjacentOpening = true;
        blockingEdgeOffset = free.freeMin;
      } else {
        clampedByWallEdge = true;
      }
    }
  }

  const startOffset = round1(Math.min(safeOffset1, clampedOffset2));
  const endOffset = round1(Math.max(safeOffset1, clampedOffset2));
  const width = round1(endOffset - startOffset);
  const centerOffset = round1((startOffset + endOffset) / 2);

  // Explicit safety overlap check against every existing visible opening on the host wall
  let overlapsExisting = free.insideExisting;
  if (!overlapsExisting) {
    const eps = 1e-4;
    for (const op of openingsOnWall) {
      const opStart = op.offsetFromStart - op.width / 2;
      const opEnd = op.offsetFromStart + op.width / 2;
      if (endOffset > opStart + eps && startOffset < opEnd - eps) {
        overlapsExisting = true;
        break;
      }
    }
  }

  let valid = true;
  let invalidReason: 'too_narrow' | 'overlap' | undefined;
  if (overlapsExisting) {
    valid = false;
    invalidReason = 'overlap';
  } else if (width < minWidthCm - 1e-4) {
    valid = false;
    invalidReason = 'too_narrow';
  }

  return {
    wall,
    wallLength: round1(len),
    offset1: safeOffset1,
    offset2: round1(clampedOffset2),
    rawOffset2: snapped.offset,
    startOffset,
    endOffset,
    centerOffset,
    width,
    valid,
    invalidReason,
    clampedByWallEdge,
    clampedByAdjacentOpening,
    blockingEdgeOffset,
    snapKind: clampedByAdjacentOpening ? 'opening_edge' : snapped.snapKind,
    snapLabel: clampedByAdjacentOpening ? 'Bordo apertura' : snapped.snapLabel,
    distFromStart: Math.round(startOffset),
    distFromEnd: Math.max(0, Math.round(len - endOffset)),
  };
}
