import type {
  FloorLevel,
  KantierProject,
  MepLayerId,
  MepNode,
  MepNodeSubtype,
  OpeningType,
  SwingDirection,
  Wall,
} from '@/types/project';
import { LAYER_META, MEP_NODE_PRESETS } from '@/data/defaults';
import {
  projectPointOntoSegment,
  wallAngleRad,
  wallLength,
  wallMidpoint,
} from '@/engine/geometry';
import { findRoomAtPoint } from '@/engine/mepRouting';
import { getFurnitureCorners2D } from '@/engine/ergonomics';
import { getOpeningCodeMap } from '@/engine/openingsSchedule';

export type WallElevationSide = 'A' | 'B';

export type WallElevationFilter = 'all' | 'electrical' | 'plumbing' | 'tv_data';

export interface WallElevationOpening {
  openingId: string;
  code: string;
  type: OpeningType;
  typeLabel: string;
  xLeftCm: number;
  xRightCm: number;
  widthCm: number;
  heightCm: number;
  sillHeightCm: number;
  lintelHeightCm: number;
  leaves: number;
  swingDirection: SwingDirection;
}

export interface WallElevationTopSegment {
  kind: 'wall' | 'opening';
  xStartCm: number;
  xEndCm: number;
  lengthCm: number;
  label: string;
  code?: string;
}

export interface WallElevationMepNode {
  id: string;
  subtype: MepNodeSubtype;
  layer: MepLayerId;
  filterCategory: 'electrical' | 'plumbing' | 'tv_data';
  color: string;
  label: string;
  typeLabel: string;
  circuit?: string;
  face: WallElevationSide;
  isOppositeFace: boolean;
  xFromLeftCm: number;
  xFromRightCm: number;
  zCm: number;
  /** Anti-overlap horizontal dimension row beneath floor datum (0, 1, 2...) */
  xLane: number;
  /** Anti-overlap Z-callout horizontal placement relative to symbol */
  zCalloutSide: 'right' | 'left';
  /** Anti-overlap vertical nudge in cm for very close Z callouts */
  zCalloutOffsetCm: number;
}

export interface WallElevationFurniture {
  id: string;
  name: string;
  presetKey?: string;
  xLeftCm: number;
  xRightCm: number;
  zBottomCm: number;
  zTopCm: number;
}

export interface WallElevationLegendItem {
  subtype: MepNodeSubtype;
  label: string;
  color: string;
  count: number;
}

export interface WallElevationData {
  wallId: string;
  wallType: Wall['type'];
  floorId: string;
  floorName: string;
  side: WallElevationSide;
  sideAName: string;
  sideBName: string;
  activeSideName: string;
  lengthCm: number;
  heightCm: number;
  thicknessCm: number;
  openings: WallElevationOpening[];
  topChain: WallElevationTopSegment[];
  mepNodes: WallElevationMepNode[];
  activeMepNodes: WallElevationMepNode[];
  oppositeMepNodes: WallElevationMepNode[];
  maxXLane: number;
  furniture: WallElevationFurniture[];
  legend: WallElevationLegendItem[];
}

const TV_DATA_SUBTYPES = new Set<MepNodeSubtype>([
  'lan',
  'wifi_ap',
  'tv_antenna',
  'intercom',
]);

export function classifyElevationMepFilter(
  node: Pick<MepNode, 'layer' | 'subtype'>,
): 'electrical' | 'plumbing' | 'tv_data' {
  if (TV_DATA_SUBTYPES.has(node.subtype)) return 'tv_data';
  if (node.layer === 'plumbing' || node.layer === 'heating' || node.layer === 'gas') {
    return 'plumbing';
  }
  return 'electrical';
}

export function getElevationMepColor(node: Pick<MepNode, 'layer' | 'subtype'>): string {
  if (node.subtype === 'lan' || node.subtype === 'wifi_ap') return '#0891B2';
  if (node.subtype === 'tv_antenna' || node.subtype === 'intercom') return '#7C3AED';
  if (node.subtype === 'water_hot') return '#DC2626';
  if (node.subtype === 'drain' || node.subtype === 'drain_stack') return '#475569';
  return LAYER_META[node.layer].color;
}

/**
 * Assigns stacked non-overlapping lane indices (0, 1, 2...) to sorted X coordinates so
 * closely spaced MEP boxes (e.g. 12 cm apart) never have colliding dimension numbers.
 */
export function assignHorizontalDimensionLanes(
  sortedXCm: number[],
  minGapCm: number,
): number[] {
  const laneLastX: number[] = [];
  const lanes: number[] = [];

  for (const x of sortedXCm) {
    let chosen = -1;
    for (let i = 0; i < laneLastX.length; i++) {
      if (x - laneLastX[i]! >= minGapCm) {
        chosen = i;
        laneLastX[i] = x;
        break;
      }
    }
    if (chosen === -1) {
      chosen = laneLastX.length;
      laneLastX.push(x);
    }
    lanes.push(chosen);
  }
  return lanes;
}

/**
 * Resolves the human-readable adjacent room names (or "Esterno") for Lato A (+nA)
 * and Lato B (-nA) of a wall, shared identically by Wall Elevation 2D and Wall Finishes UI.
 */
export function getWallFaceRoomNames(
  wall: Wall,
  floor: FloorLevel,
): { sideAName: string; sideBName: string } {
  const theta = wallAngleRad(wall);
  const nAx = -Math.sin(theta);
  const nAy = Math.cos(theta);
  const mid = wallMidpoint(wall);
  const roomProbeDist = wall.thickness / 2 + 28;
  const roomA = findRoomAtPoint(
    { x: mid.x + nAx * roomProbeDist, y: mid.y + nAy * roomProbeDist },
    floor.rooms,
  );
  const roomB = findRoomAtPoint(
    { x: mid.x - nAx * roomProbeDist, y: mid.y - nAy * roomProbeDist },
    floor.rooms,
  );
  return {
    sideAName: roomA?.name ?? (wall.type === 'load_bearing' ? 'Esterno' : 'Lato A'),
    sideBName: roomB?.name ?? (wall.type === 'load_bearing' ? 'Esterno' : 'Lato B'),
  };
}

/**
 * Pure geometric builder for a dimensioned 2D front elevation of a single wall.
 *
 * Face conventions (matching KANTIER 2D/3D and `elevationExport.ts`):
 * - Let `u = (cos θ, sin θ)` from `wall.start` to `wall.end`, `nA = (-sin θ, +cos θ)`.
 * - Viewing **Lato A** (standing on `+nA` looking toward wall): left edge is `start` (`x = u`), right edge is `end`.
 * - Viewing **Lato B** (standing on `-nA` looking toward wall): horizontal axis flips so left edge is `end` (`x = L - u`).
 */
export function buildWallElevation(
  project: KantierProject,
  floor: FloorLevel,
  wall: Wall,
  options?: {
    side?: WallElevationSide;
    filter?: WallElevationFilter;
    minDimGapCm?: number;
  },
): WallElevationData {
  const side: WallElevationSide = options?.side ?? 'A';
  const filter: WallElevationFilter = options?.filter ?? 'all';
  const lengthCm = Math.max(10, Math.round(wallLength(wall) * 10) / 10);
  const heightCm = Math.max(50, Math.round(wall.height * 10) / 10);
  const thicknessCm = wall.thickness;

  const theta = wallAngleRad(wall);
  const ux = Math.cos(theta);
  const uy = Math.sin(theta);
  // Lato A outward normal
  const nAx = -uy;
  const nAy = ux;
  const activeNx = side === 'A' ? nAx : -nAx;
  const activeNy = side === 'A' ? nAy : -nAy;

  const { sideAName, sideBName } = getWallFaceRoomNames(wall, floor);
  const activeSideName = side === 'A' ? sideAName : sideBName;

  const mapU = (uCm: number) => (side === 'A' ? uCm : lengthCm - uCm);

  // 1. Project openings on this wall with deterministic codes from openingsSchedule
  const codeMap = getOpeningCodeMap(project);
  const openings: WallElevationOpening[] = floor.openings
    .filter((o) => o.wallId === wall.id)
    .map((op) => {
      const u1 = op.offsetFromStart - op.width / 2;
      const u2 = op.offsetFromStart + op.width / 2;
      const x1 = mapU(u1);
      const x2 = mapU(u2);
      const xLeftCm = Math.max(0, Math.min(lengthCm, Math.round(Math.min(x1, x2) * 10) / 10));
      const xRightCm = Math.max(0, Math.min(lengthCm, Math.round(Math.max(x1, x2) * 10) / 10));
      const widthCm = Math.round(op.width);
      const heightOpCm = Math.round(op.height);
      const sillHeightCm = Math.round(op.sillHeight);
      const leaves =
        (op.type === 'window' || op.type === 'french_door') && widthCm >= 140 ? 2 : 1;
      const typeLabel =
        op.type === 'window'
          ? 'Finestra'
          : op.type === 'french_door'
            ? 'Portafinestra'
            : 'Porta';

      return {
        openingId: op.id,
        code: codeMap.get(op.id) ?? (op.type === 'window' ? 'F' : op.type === 'french_door' ? 'PF' : 'P'),
        type: op.type,
        typeLabel,
        xLeftCm,
        xRightCm,
        widthCm,
        heightCm: heightOpCm,
        sillHeightCm,
        lintelHeightCm: sillHeightCm + heightOpCm,
        leaves,
        swingDirection: op.swingDirection,
      };
    })
    .sort((a, b) => a.xLeftCm - b.xLeftCm);

  // 2. Build top dimension chain (alternating wall / opening segments)
  const topChain: WallElevationTopSegment[] = [];
  let cursorX = 0;
  for (const op of openings) {
    if (op.xLeftCm - cursorX >= 2) {
      const len = Math.round(op.xLeftCm - cursorX);
      topChain.push({
        kind: 'wall',
        xStartCm: cursorX,
        xEndCm: op.xLeftCm,
        lengthCm: len,
        label: `${len}`,
      });
    }
    const opLen = Math.round(op.xRightCm - op.xLeftCm);
    topChain.push({
      kind: 'opening',
      xStartCm: op.xLeftCm,
      xEndCm: op.xRightCm,
      lengthCm: opLen,
      label: `${opLen} (${op.code})`,
      code: op.code,
    });
    cursorX = Math.max(cursorX, op.xRightCm);
  }
  if (lengthCm - cursorX >= 2 || topChain.length === 0) {
    const len = Math.round(lengthCm - cursorX);
    topChain.push({
      kind: 'wall',
      xStartCm: cursorX,
      xEndCm: lengthCm,
      lengthCm: len,
      label: `${len}`,
    });
  }

  // 3. Project MEP nodes belonging to this wall (distinguishing active vs opposite face)
  const nearWallLimit = thicknessCm / 2 + 12;
  const rawNodes: Omit<WallElevationMepNode, 'xLane' | 'zCalloutSide' | 'zCalloutOffsetCm'>[] = [];

  for (const node of floor.mepNodes) {
    const proj = projectPointOntoSegment(node.position, wall.start, wall.end);
    const belongs =
      node.wallId === wall.id ||
      (proj.distance <= nearWallLimit &&
        proj.offsetFromStart >= -4 &&
        proj.offsetFromStart <= lengthCm + 4);
    if (!belongs) continue;

    const filterCategory = classifyElevationMepFilter(node);
    if (filter !== 'all' && filterCategory !== filter) continue;

    // Determine which face (A or B) the node sits on
    let face: WallElevationSide = 'A';
    if (node.normal) {
      const dot = node.normal.x * nAx + node.normal.y * nAy;
      face = dot >= 0 ? 'A' : 'B';
    } else {
      const dx = node.position.x - wall.start.x;
      const dy = node.position.y - wall.start.y;
      const signedPerp = dx * nAx + dy * nAy;
      face = signedPerp >= 0 ? 'A' : 'B';
    }

    const xFromLeftCm = Math.max(
      0,
      Math.min(lengthCm, Math.round(mapU(proj.offsetFromStart) * 10) / 10),
    );
    const xFromRightCm = Math.max(0, Math.round((lengthCm - xFromLeftCm) * 10) / 10);
    const preset = MEP_NODE_PRESETS[node.subtype];

    rawNodes.push({
      id: node.id,
      subtype: node.subtype,
      layer: node.layer,
      filterCategory,
      color: getElevationMepColor(node),
      label: node.label?.trim() || preset.label,
      typeLabel: preset.label,
      circuit: node.circuit,
      face,
      isOppositeFace: face !== side,
      xFromLeftCm,
      xFromRightCm,
      zCm: Math.round(node.position.z * 10) / 10,
    });
  }

  rawNodes.sort((a, b) =>
    a.xFromLeftCm !== b.xFromLeftCm ? a.xFromLeftCm - b.xFromLeftCm : a.zCm - b.zCm,
  );

  // Assign anti-overlap X-dimension lanes for active-face nodes
  const minDimGapCm = options?.minDimGapCm ?? Math.max(26, Math.round(lengthCm * 0.055));
  const activeRaw = rawNodes.filter((n) => !n.isOppositeFace);
  const oppositeRaw = rawNodes.filter((n) => n.isOppositeFace);

  const activeLanes = assignHorizontalDimensionLanes(
    activeRaw.map((n) => n.xFromLeftCm),
    minDimGapCm,
  );

  // Assign anti-overlap Z callout side & subtle vertical offset for closely stacked nodes
  const activeMepNodes: WallElevationMepNode[] = activeRaw.map((n, idx) => {
    let zCalloutSide: 'right' | 'left' = n.xFromLeftCm > lengthCm * 0.85 ? 'left' : 'right';
    let zCalloutOffsetCm = 0;

    if (idx > 0) {
      const prev = activeRaw[idx - 1]!;
      const dx = Math.abs(n.xFromLeftCm - prev.xFromLeftCm);
      const dz = Math.abs(n.zCm - prev.zCm);
      if (dx < 24 && dz < 22) {
        zCalloutOffsetCm = n.zCm >= prev.zCm ? 12 : -12;
        if (dx < 14 && zCalloutSide === 'right') {
          zCalloutSide = 'left';
        }
      }
    }

    return {
      ...n,
      xLane: activeLanes[idx] ?? 0,
      zCalloutSide,
      zCalloutOffsetCm,
    };
  });

  const oppositeMepNodes: WallElevationMepNode[] = oppositeRaw.map((n) => ({
    ...n,
    xLane: 0,
    zCalloutSide: 'right',
    zCalloutOffsetCm: 0,
  }));

  const maxXLane = activeMepNodes.reduce((acc, n) => Math.max(acc, n.xLane), -1);

  // 4. Project adjacent furniture silhouettes on the active face (within ~25 cm of wall face)
  const furniture: WallElevationFurniture[] = [];
  const wallFaceSurface = thicknessCm / 2;
  const maxFurnitureGapCm = 25;

  for (const item of floor.furniture) {
    if (item.presetKey === 'rug') continue;
    const corners = getFurnitureCorners2D(item);
    let alongMin = Infinity;
    let alongMax = -Infinity;
    let perpMin = Infinity;
    let perpMax = -Infinity;

    for (const pt of corners) {
      const dx = pt.x - wall.start.x;
      const dy = pt.y - wall.start.y;
      const along = dx * ux + dy * uy;
      const perp = dx * activeNx + dy * activeNy;
      if (along < alongMin) alongMin = along;
      if (along > alongMax) alongMax = along;
      if (perp < perpMin) perpMin = perp;
      if (perp > perpMax) perpMax = perp;
    }

    const centerPerp =
      (item.position.x - wall.start.x) * activeNx +
      (item.position.y - wall.start.y) * activeNy;

    // Must lie on active side of wall centerline, within 25 cm of wall surface, and overlap wall span
    if (centerPerp <= 0) continue;
    if (perpMin > wallFaceSurface + maxFurnitureGapCm) continue;
    if (perpMax < wallFaceSurface - 6) continue;
    if (alongMax <= 4 || alongMin >= lengthCm - 4) continue;

    const clampedStart = Math.max(0, Math.min(lengthCm, alongMin));
    const clampedEnd = Math.max(0, Math.min(lengthCm, alongMax));
    const x1 = mapU(clampedStart);
    const x2 = mapU(clampedEnd);

    furniture.push({
      id: item.id,
      name: item.name,
      presetKey: item.presetKey,
      xLeftCm: Math.round(Math.min(x1, x2) * 10) / 10,
      xRightCm: Math.round(Math.max(x1, x2) * 10) / 10,
      zBottomCm: Math.round(item.position.z * 10) / 10,
      zTopCm: Math.round((item.position.z + item.dimensions.h) * 10) / 10,
    });
  }
  furniture.sort((a, b) => a.xLeftCm - b.xLeftCm);

  // 5. Compact legend counts of active-face MEP nodes
  const legendMap = new Map<MepNodeSubtype, WallElevationLegendItem>();
  for (const n of activeMepNodes) {
    const existing = legendMap.get(n.subtype);
    if (existing) {
      existing.count += 1;
    } else {
      legendMap.set(n.subtype, {
        subtype: n.subtype,
        label: n.typeLabel,
        color: n.color,
        count: 1,
      });
    }
  }

  return {
    wallId: wall.id,
    wallType: wall.type,
    floorId: floor.id,
    floorName: floor.name,
    side,
    sideAName,
    sideBName,
    activeSideName,
    lengthCm,
    heightCm,
    thicknessCm,
    openings,
    topChain,
    mepNodes: [...activeMepNodes, ...oppositeMepNodes],
    activeMepNodes,
    oppositeMepNodes,
    maxXLane,
    furniture,
    legend: Array.from(legendMap.values()).sort((a, b) => b.count - a.count),
  };
}
