import type {
  FloorLevel,
  FurnitureItem,
  KantierProject,
  LightPointStyle,
  MepNode,
  MepNodeSubtype,
  Opening,
  Point2D,
  Room,
  Wall,
} from '@/types/project';
import { MEP_NODE_PRESETS } from '@/data/defaults';
import { resolveCanonicalPresetKey } from '@/data/furnitureCatalog';
import {
  distance2D,
  projectPointOntoSegment,
  wallAngleRad,
  wallLength,
} from '@/engine/geometry';
import { findRoomAtPoint } from '@/engine/mepRouting';

export type AutoMepScope = 'floor' | 'room' | 'project';
export type AutoMepCategory = 'electrical' | 'plumbing' | 'tv_data';
export type AutoMepMode = 'update_auto' | 'regenerate_all';

export interface AutoMepOptions {
  scope: AutoMepScope;
  activeFloorId?: string;
  selectedRoomId?: string;
  categories: Record<AutoMepCategory, boolean>;
  mode: AutoMepMode;
}

export interface AutoMepNodeAddition {
  floorId: string;
  node: Omit<MepNode, 'id'>;
}

export interface AutoMepFloorPlan {
  floorId: string;
  removeIds: string[];
  addNodes: Omit<MepNode, 'id'>[];
}

export type AutoMepSkipReason =
  | 'duplicate'
  | 'wall_too_far'
  | 'opening_blocked'
  | 'cei_64_8_bathroom'
  | 'overlap_blocked'
  | 'out_of_wall';

export interface AutoMepSkippedItem {
  floorId: string;
  furnitureId: string;
  furnitureName: string;
  subtype?: MepNodeSubtype;
  reason: AutoMepSkipReason;
  detail: string;
}

export interface AutoMepWarning {
  floorId: string;
  floorName: string;
  furnitureId: string;
  furnitureName: string;
  code: Exclude<AutoMepSkipReason, 'duplicate'>;
  message: string;
}

export interface AutoMepPlan {
  toAdd: AutoMepNodeAddition[];
  toRemoveIds: string[];
  floorChanges: AutoMepFloorPlan[];
  skipped: AutoMepSkippedItem[];
  warnings: AutoMepWarning[];
  stats: {
    addedCount: number;
    removedCount: number;
    skippedCount: number;
    warningCount: number;
    byCategory: Record<AutoMepCategory, number>;
  };
}

interface MepSpec {
  subtype: MepNodeSubtype;
  zCm: number;
  /** Lateral offset along furniture local X axis (cm, 0 = center) */
  offsetXCm: number;
  /** Optional fallback lateral offset (e.g. opposite side of vanity or sofa) */
  altOffsetXCm?: number;
  /** 'wall' snaps onto nearest aligned wall; 'floor' stays at furniture center */
  mount: 'wall' | 'floor';
  circuit?: string;
  label?: string;
  lightStyle?: LightPointStyle;
  /** Custom anti-duplicate radius along wall/2D (defaults to 35 cm) */
  dedupRadiusCm?: number;
  /** If true, dedup checks horizontal distance regardless of elevation Z */
  dedupAnyHeight?: boolean;
  /** If true, this spec checks CEI 64-8 >= 60 cm clearance from shower/bathtub */
  checkCeiBathroom?: boolean;
}

interface PlacedWallNode {
  wallId?: string;
  u: number;
  normal?: Point2D;
  position: { x: number; y: number; z: number };
  subtype: MepNodeSubtype;
}

const MAX_WALL_DISTANCE_CM = 80;
const WALL_END_MARGIN_CM = 12;
const OPENING_MARGIN_CM = 15;
const MAX_OPENING_SHIFT_CM = 45;
const OVERLAP_HEIGHT_BAND_CM = 20;
const MIN_NODE_SPACING_CM = 18;
const DEFAULT_DEDUP_RADIUS_CM = 35;
const CEI_WET_CLEARANCE_CM = 60;

/** Infrastructural subtypes that must NEVER be automatically deleted, even in regenerate_all mode. */
const PROTECTED_SUBTYPES = new Set<MepNodeSubtype>([
  'panel',
  'heat_pump',
  'drain_stack',
  'wifi_ap',
  'junction_box',
  'manifold',
  'floor_manifold',
  'boiler',
  'ac_split',
  'radiator',
  'gas_meter',
  'gas_valve',
  'thermostat',
  'intercom',
  'shutter_switch',
]);

export function getAutoMepCategory(subtype: MepNodeSubtype): AutoMepCategory | null {
  if (PROTECTED_SUBTYPES.has(subtype)) return null;
  if (subtype === 'tv_antenna' || subtype === 'lan') return 'tv_data';
  if (subtype === 'water_cold' || subtype === 'water_hot' || subtype === 'drain') {
    return 'plumbing';
  }
  if (
    subtype === 'socket_503' ||
    subtype === 'switch' ||
    subtype === 'light_point' ||
    subtype === 'appliance_point' ||
    subtype === 'induction_hob' ||
    subtype === 'ev_charger'
  ) {
    return 'electrical';
  }
  return null;
}

function isProtectedNode(node: MepNode): boolean {
  if (PROTECTED_SUBTYPES.has(node.subtype)) return true;
  // Preserve general ceiling luminaires (not wall-mounted and not generated from furniture)
  if (
    node.subtype === 'light_point' &&
    !node.sourceFurnitureId &&
    !node.wallId &&
    !node.normal &&
    node.lightStyle !== 'wall'
  ) {
    return true;
  }
  return false;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** Transforms a local point (lx, ly) on a furniture item to 2D world coordinates (cm). */
function furnitureLocalToWorld(item: FurnitureItem, lx: number, ly: number): Point2D {
  const rad = (item.rotation.z * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: item.position.x + lx * c - ly * s,
    y: item.position.y + lx * s + ly * c,
  };
}

/** Unit vector pointing from furniture center toward its back edge (local -Y). */
function furnitureBackDir(item: FurnitureItem): Point2D {
  const rad = (item.rotation.z * Math.PI) / 180;
  return { x: Math.sin(rad), y: -Math.cos(rad) };
}

/** Exact 2D horizontal distance (cm) from a point to a rotated furniture footprint (matches compliance.ts). */
function distancePointToFurniture2D(pt: Point2D, item: FurnitureItem): number {
  const rad = -(item.rotation.z * Math.PI) / 180;
  const dx = pt.x - item.position.x;
  const dy = pt.y - item.position.y;
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
  const ox = Math.max(0, Math.abs(lx) - item.dimensions.w / 2);
  const oy = Math.max(0, Math.abs(ly) - item.dimensions.d / 2);
  return Math.hypot(ox, oy);
}

function isWetFixture(item: FurnitureItem): boolean {
  return /shower|bath_tub|bathtub|vasca|doccia/i.test(`${item.presetKey ?? ''} ${item.name}`);
}

function getFurniturePriority(item: FurnitureItem): number {
  const key = resolveCanonicalPresetKey(item.presetKey);
  if (key === 'bed_double' || key === 'bed_queen' || key === 'bed_single' || key === 'bed_bunk') {
    return 1;
  }
  if (key === 'kitchen_hood' || key === 'bath_mirror' || key === 'nightstand') {
    return 3;
  }
  if (key === 'kitchen_base' || key === 'kitchen_corner' || key.startsWith('sofa_')) {
    return 4;
  }
  return 2;
}

interface WallAnchor {
  wall: Wall;
  wallLen: number;
  theta: number;
  normal: Point2D;
  distToFace: number;
}

/**
 * Selects the best wall within `MAX_WALL_DISTANCE_CM` behind a furniture item,
 * preferring walls aligned with the furniture back edge and facing into the same room.
 */
function findBackWallForFurniture(
  item: FurnitureItem,
  walls: Wall[],
  rooms: Room[],
  furnitureRoom: Room | null,
): WallAnchor | null {
  const backCenter = furnitureLocalToWorld(item, 0, -item.dimensions.d / 2);
  const backDir = furnitureBackDir(item);

  let best: WallAnchor | null = null;
  let bestScore = Infinity;

  for (const wall of walls) {
    const len = wallLength(wall);
    if (len < 20) continue;

    const projBack = projectPointOntoSegment(backCenter, wall.start, wall.end);
    const halfT = wall.thickness / 2;
    const distToFace = Math.max(0, projBack.distance - halfT);
    if (distToFace > MAX_WALL_DISTANCE_CM) continue;

    const theta = wallAngleRad(wall);
    const n1x = -Math.sin(theta);
    const n1y = Math.cos(theta);

    // Orient normal toward the furniture center (room interior side of wall)
    const projCenter = projectPointOntoSegment(item.position, wall.start, wall.end);
    const vx = item.position.x - projCenter.point.x;
    const vy = item.position.y - projCenter.point.y;
    const sign = vx * n1x + vy * n1y >= 0 ? 1 : -1;
    const normal: Point2D = {
      x: Math.round(n1x * sign * 10000) / 10000,
      y: Math.round(n1y * sign * 10000) / 10000,
    };

    // Alignment: +1 when furniture back faces wall directly, 0 when perpendicular, -1 when facing away
    const align = -(backDir.x * normal.x + backDir.y * normal.y);
    if (align < -0.15) continue;

    // For non-aligned (perpendicular) walls, only accept if actually touching/very close
    if (align < 0.6 && distToFace > 30) continue;

    // Prefer walls whose face points into the same room as the furniture
    const facePt: Point2D = {
      x: projBack.point.x + normal.x * halfT,
      y: projBack.point.y + normal.y * halfT,
    };
    const faceRoom = findRoomAtPoint(facePt, rooms, normal);
    const roomPenalty =
      furnitureRoom && faceRoom && faceRoom.id !== furnitureRoom.id ? 120 : 0;

    const alignPenalty = align >= 0.7 ? (1 - align) * 20 : 55 + (0.7 - align) * 40;
    const score = distToFace + alignPenalty + roomPenalty;

    if (score < bestScore) {
      bestScore = score;
      best = { wall, wallLen: len, theta, normal, distToFace };
    }
  }

  return best;
}

/** Tests whether a single-bed side (`sideSign`: -1 left, +1 right) has free room clearance (not against a side wall). */
function isBedSideFree(
  item: FurnitureItem,
  sideSign: -1 | 1,
  headWallId: string,
  floor: FloorLevel,
  furnitureRoom: Room | null,
): boolean {
  const probe = furnitureLocalToWorld(
    item,
    sideSign * (item.dimensions.w / 2 + 20),
    -item.dimensions.d / 2 + 20,
  );
  if (furnitureRoom) {
    const probeRoom = findRoomAtPoint(probe, floor.rooms);
    if (!probeRoom || probeRoom.id !== furnitureRoom.id) return false;
  }
  for (const w of floor.walls) {
    if (w.id === headWallId) continue;
    const proj = projectPointOntoSegment(probe, w.start, w.end);
    if (proj.distance - w.thickness / 2 < 10) {
      return false;
    }
  }
  return true;
}

/**
 * Maps a furniture item to its ordered MEP attachment specs using ONLY existing
 * `MepNodeSubtype` values and `FURNITURE_CATALOG` canonical preset keys.
 */
function getSpecsForFurniture(
  item: FurnitureItem,
  floor: FloorLevel,
  anchor: WallAnchor | null,
  furnitureRoom: Room | null,
): { specs: MepSpec[]; expectsWall: boolean } {
  const key = resolveCanonicalPresetKey(item.presetKey);
  const nameLower = item.name.toLowerCase();
  const w = item.dimensions.w;

  // 1. TV / Mobile TV
  if (key === 'tv_standalone' || (nameLower.includes('televisione') && !nameLower.includes('mobile'))) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'tv_antenna', zCm: 110, offsetXCm: -20, mount: 'wall', circuit: 'TV', label: 'Presa TV parete', dedupAnyHeight: true },
        { subtype: 'lan', zCm: 110, offsetXCm: 0, mount: 'wall', circuit: 'D1 Dati/LAN', label: 'Presa LAN TV', dedupAnyHeight: true },
        { subtype: 'socket_503', zCm: 110, offsetXCm: 20, mount: 'wall', circuit: 'P1 Prese', label: 'Presa 503 TV' },
      ],
    };
  }
  if (key === 'tv_unit' || key === 'tv_unit_with_tv' || nameLower.includes('mobile tv')) {
    const specs: MepSpec[] = [
      { subtype: 'tv_antenna', zCm: 30, offsetXCm: -32, mount: 'wall', circuit: 'TV', label: 'Presa TV', dedupAnyHeight: true },
      { subtype: 'lan', zCm: 30, offsetXCm: -12, mount: 'wall', circuit: 'D1 Dati/LAN', label: 'Presa LAN TV', dedupAnyHeight: true },
      { subtype: 'socket_503', zCm: 30, offsetXCm: 18, mount: 'wall', circuit: 'P1 Prese', label: 'Presa 503 TV 1' },
    ];
    if (w >= 110) {
      specs.push({
        subtype: 'socket_503',
        zCm: 30,
        offsetXCm: 38,
        mount: 'wall',
        circuit: 'P1 Prese',
        label: 'Presa 503 TV 2',
        dedupRadiusCm: 16,
      });
    }
    return { expectsWall: true, specs };
  }

  // 2. Cucina — Lavello
  if (key === 'kitchen_sink' || nameLower.includes('lavello')) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'water_hot', zCm: 55, offsetXCm: -18, mount: 'wall', circuit: 'ACS', label: 'Acqua calda lavello', dedupAnyHeight: true },
        { subtype: 'drain', zCm: 45, offsetXCm: 0, mount: 'wall', circuit: 'SCARICO', label: 'Scarico lavello', dedupAnyHeight: true },
        { subtype: 'water_cold', zCm: 55, offsetXCm: 18, mount: 'wall', circuit: 'AF', label: 'Acqua fredda lavello', dedupAnyHeight: true },
        { subtype: 'socket_503', zCm: 115, offsetXCm: 0, mount: 'wall', circuit: 'P1 Prese', label: 'Presa piano lavoro' },
      ],
    };
  }

  // 3. Cucina — Piano cottura / Induzione (+ punto cappa a 215 cm)
  if (key === 'kitchen_hob' || nameLower.includes('induzione') || nameLower.includes('piano cottura')) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'induction_hob', zCm: 60, offsetXCm: 0, mount: 'wall', circuit: 'I1 Induzione', label: 'Attacco piano induzione', dedupAnyHeight: true },
        { subtype: 'appliance_point', zCm: 215, offsetXCm: 0, mount: 'wall', circuit: 'C1 Cucina/Forza', label: 'Alimentazione cappa' },
      ],
    };
  }

  // Cucina — Cappa aspirante (deduplicata se già coperta dal piano cottura)
  if (key === 'kitchen_hood' || nameLower.includes('cappa')) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'appliance_point', zCm: 215, offsetXCm: 0, mount: 'wall', circuit: 'C1 Cucina/Forza', label: 'Alimentazione cappa' },
      ],
    };
  }

  // 4. Cucina — Frigo / Forno / Lavastoviglie / Microonde
  if (key === 'kitchen_fridge' || nameLower.includes('frigo')) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'appliance_point', zCm: 50, offsetXCm: 0, mount: 'wall', circuit: 'C1 Cucina/Forza', label: 'Presa frigorifero' },
      ],
    };
  }
  if (key === 'kitchen_oven' || nameLower.includes('forno') || nameLower.includes('microonde')) {
    return {
      expectsWall: true,
      specs: [
        {
          subtype: 'appliance_point',
          zCm: 60,
          offsetXCm: 0,
          mount: 'wall',
          circuit: 'C1 Cucina/Forza',
          label: nameLower.includes('microonde') ? 'Presa microonde' : 'Presa forno',
        },
      ],
    };
  }
  if (key === 'kitchen_dishwasher' || nameLower.includes('lavastoviglie')) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'water_cold', zCm: 50, offsetXCm: -18, mount: 'wall', circuit: 'AF', label: 'Carico lavastoviglie', dedupAnyHeight: true },
        { subtype: 'drain', zCm: 45, offsetXCm: 0, mount: 'wall', circuit: 'SCARICO', label: 'Scarico lavastoviglie', dedupAnyHeight: true },
        { subtype: 'appliance_point', zCm: 50, offsetXCm: 18, mount: 'wall', circuit: 'C1 Cucina/Forza', label: 'Presa lavastoviglie' },
      ],
    };
  }

  // 5. Cucina — Basi / Piano lavoro neutri (1 presa sopra piano solo se assente entro ~90 cm)
  if (key === 'kitchen_base' || key === 'kitchen_corner') {
    return {
      expectsWall: true,
      specs: [
        {
          subtype: 'socket_503',
          zCm: 115,
          offsetXCm: 0,
          mount: 'wall',
          circuit: 'P1 Prese',
          label: 'Presa piano lavoro',
          dedupRadiusCm: 90,
        },
      ],
    };
  }

  // Isola cucina: segnala avviso se isolata dal muro, altrimenti presa servizio
  if (key === 'kitchen_island') {
    return {
      expectsWall: true,
      specs: [
        {
          subtype: 'socket_503',
          zCm: 115,
          offsetXCm: 0,
          mount: 'wall',
          circuit: 'P1 Prese',
          label: 'Presa penisola cucina',
          dedupRadiusCm: 90,
        },
      ],
    };
  }

  // 6. Bagno — Lavabo / Mobile bagno
  if (key === 'vanity_sink' || nameLower.includes('lavabo')) {
    const lateralOffset = Math.max(32, Math.round(w / 2 + 12));
    return {
      expectsWall: true,
      specs: [
        { subtype: 'water_hot', zCm: 55, offsetXCm: -18, mount: 'wall', circuit: 'ACS', label: 'Acqua calda lavabo', dedupAnyHeight: true },
        { subtype: 'drain', zCm: 45, offsetXCm: 0, mount: 'wall', circuit: 'SCARICO', label: 'Scarico lavabo', dedupAnyHeight: true },
        { subtype: 'water_cold', zCm: 55, offsetXCm: 18, mount: 'wall', circuit: 'AF', label: 'Acqua fredda lavabo', dedupAnyHeight: true },
        {
          subtype: 'light_point',
          zCm: 200,
          offsetXCm: 0,
          mount: 'wall',
          circuit: 'L1 Luci',
          label: 'Punto luce specchio',
          lightStyle: 'wall',
        },
        {
          subtype: 'socket_503',
          zCm: 115,
          offsetXCm: lateralOffset,
          altOffsetXCm: -lateralOffset,
          mount: 'wall',
          circuit: 'P1 Prese',
          label: 'Presa bagno lavabo',
          checkCeiBathroom: true,
        },
      ],
    };
  }

  // Bagno — Specchiera LED
  if (key === 'bath_mirror' || nameLower.includes('specchiera')) {
    return {
      expectsWall: true,
      specs: [
        {
          subtype: 'light_point',
          zCm: 200,
          offsetXCm: 0,
          mount: 'wall',
          circuit: 'L1 Luci',
          label: 'Punto luce specchio',
          lightStyle: 'wall',
        },
      ],
    };
  }

  // 7. Bagno — WC
  if (key === 'wc' || /\bwc\b/.test(nameLower)) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'water_cold', zCm: 35, offsetXCm: 18, mount: 'wall', circuit: 'AF', label: 'Carico cassetta WC', dedupAnyHeight: true },
        { subtype: 'drain', zCm: 18, offsetXCm: 0, mount: 'wall', circuit: 'SCARICO', label: 'Scarico WC Ø110', dedupAnyHeight: true },
      ],
    };
  }

  // 8. Bagno — Bidet
  if (key === 'bidet' || nameLower.includes('bidet')) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'water_hot', zCm: 20, offsetXCm: -18, mount: 'wall', circuit: 'ACS', label: 'Acqua calda bidet', dedupAnyHeight: true },
        { subtype: 'drain', zCm: 15, offsetXCm: 0, mount: 'wall', circuit: 'SCARICO', label: 'Scarico bidet', dedupAnyHeight: true },
        { subtype: 'water_cold', zCm: 20, offsetXCm: 18, mount: 'wall', circuit: 'AF', label: 'Acqua fredda bidet', dedupAnyHeight: true },
      ],
    };
  }

  // 9. Bagno — Doccia / Vasca
  if (
    key === 'shower_box' ||
    key === 'shower_walkin' ||
    key.startsWith('shower_') ||
    key === 'bathtub' ||
    nameLower.includes('doccia') ||
    nameLower.includes('vasca')
  ) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'water_hot', zCm: 110, offsetXCm: -18, mount: 'wall', circuit: 'ACS', label: 'Calda miscelatore', dedupAnyHeight: true },
        { subtype: 'water_cold', zCm: 110, offsetXCm: 18, mount: 'wall', circuit: 'AF', label: 'Fredda miscelatore', dedupAnyHeight: true },
        { subtype: 'drain', zCm: 0, offsetXCm: 0, mount: 'floor', circuit: 'SCARICO', label: 'Piletta scarico', dedupAnyHeight: true },
      ],
    };
  }

  // 10. Lavanderia — Colonna / Lavatrice / Asciugatrice / Pilozzo
  if (key === 'laundry_tower' || (nameLower.includes('lavatrice') && nameLower.includes('asciug'))) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'water_cold', zCm: 60, offsetXCm: -18, mount: 'wall', circuit: 'AF', label: 'Rubinetto lavatrice', dedupAnyHeight: true },
        { subtype: 'drain', zCm: 55, offsetXCm: 0, mount: 'wall', circuit: 'SCARICO', label: 'Scarico lavatrice', dedupAnyHeight: true },
        { subtype: 'appliance_point', zCm: 110, offsetXCm: -18, mount: 'wall', circuit: 'C1 Cucina/Forza', label: 'Presa lavatrice', checkCeiBathroom: true },
        { subtype: 'appliance_point', zCm: 110, offsetXCm: 18, mount: 'wall', circuit: 'C1 Cucina/Forza', label: 'Presa asciugatrice', dedupRadiusCm: 18, checkCeiBathroom: true },
      ],
    };
  }
  if (key === 'washing_machine' || nameLower.includes('lavatrice')) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'water_cold', zCm: 60, offsetXCm: -18, mount: 'wall', circuit: 'AF', label: 'Rubinetto lavatrice', dedupAnyHeight: true },
        { subtype: 'drain', zCm: 55, offsetXCm: 0, mount: 'wall', circuit: 'SCARICO', label: 'Scarico lavatrice', dedupAnyHeight: true },
        { subtype: 'appliance_point', zCm: 110, offsetXCm: 18, mount: 'wall', circuit: 'C1 Cucina/Forza', label: 'Presa lavatrice', checkCeiBathroom: true },
      ],
    };
  }
  if (key === 'dryer' || nameLower.includes('asciugatrice')) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'appliance_point', zCm: 110, offsetXCm: 0, mount: 'wall', circuit: 'C1 Cucina/Forza', label: 'Presa asciugatrice', checkCeiBathroom: true },
      ],
    };
  }
  if (key === 'laundry_sink' || nameLower.includes('pilozzo') || nameLower.includes('lavatoio')) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'water_hot', zCm: 55, offsetXCm: -18, mount: 'wall', circuit: 'ACS', label: 'Acqua calda lavatoio', dedupAnyHeight: true },
        { subtype: 'drain', zCm: 45, offsetXCm: 0, mount: 'wall', circuit: 'SCARICO', label: 'Scarico lavatoio', dedupAnyHeight: true },
        { subtype: 'water_cold', zCm: 55, offsetXCm: 18, mount: 'wall', circuit: 'AF', label: 'Acqua fredda lavatoio', dedupAnyHeight: true },
      ],
    };
  }

  // 11. Letto matrimoniale / 1 piazza e mezza (entrambi i lati a ±(w/2 + 20 cm))
  if (key === 'bed_double' || key === 'bed_queen') {
    const sideBase = Math.round(w / 2 + 20);
    return {
      expectsWall: true,
      specs: [
        { subtype: 'socket_503', zCm: 65, offsetXCm: -sideBase, mount: 'wall', circuit: 'P1 Prese', label: 'Presa comodino SX' },
        { subtype: 'switch', zCm: 65, offsetXCm: -(sideBase + 18), mount: 'wall', circuit: 'L1 Luci', label: 'Comando luce SX' },
        { subtype: 'socket_503', zCm: 65, offsetXCm: sideBase, mount: 'wall', circuit: 'P1 Prese', label: 'Presa comodino DX' },
        { subtype: 'switch', zCm: 65, offsetXCm: sideBase + 18, mount: 'wall', circuit: 'L1 Luci', label: 'Comando luce DX' },
      ],
    };
  }

  // 12. Letto singolo / castello (1 lato libero, o entrambi se staccato dalle pareti laterali)
  if (key === 'bed_single' || key === 'bed_bunk') {
    const sideBase = Math.round(w / 2 + 20);
    const headWallId = anchor?.wall.id ?? '';
    const leftFree = isBedSideFree(item, -1, headWallId, floor, furnitureRoom);
    const rightFree = isBedSideFree(item, 1, headWallId, floor, furnitureRoom);
    const specs: MepSpec[] = [];

    if (leftFree || !rightFree) {
      specs.push(
        { subtype: 'socket_503', zCm: 65, offsetXCm: -sideBase, mount: 'wall', circuit: 'P1 Prese', label: 'Presa comodino SX' },
        { subtype: 'switch', zCm: 65, offsetXCm: -(sideBase + 18), mount: 'wall', circuit: 'L1 Luci', label: 'Comando luce SX' },
      );
    }
    if (rightFree) {
      specs.push(
        { subtype: 'socket_503', zCm: 65, offsetXCm: sideBase, mount: 'wall', circuit: 'P1 Prese', label: 'Presa comodino DX' },
        { subtype: 'switch', zCm: 65, offsetXCm: sideBase + 18, mount: 'wall', circuit: 'L1 Luci', label: 'Comando luce DX' },
      );
    }
    return { expectsWall: true, specs };
  }

  // 13. Comodini (solo se non già coperti dal letto adiacente — dedupRadiusCm = 55)
  if (key === 'nightstand' || nameLower.includes('comodino')) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'socket_503', zCm: 65, offsetXCm: -9, mount: 'wall', circuit: 'P1 Prese', label: 'Presa comodino', dedupRadiusCm: 55 },
        { subtype: 'switch', zCm: 65, offsetXCm: 9, mount: 'wall', circuit: 'L1 Luci', label: 'Comando luce comodino', dedupRadiusCm: 55 },
      ],
    };
  }

  // 14. Scrivania / Postazione PC
  if (
    key === 'pc_workstation' ||
    key === 'desk' ||
    key === 'desk_l' ||
    nameLower.includes('computer') ||
    nameLower.includes('scrivania')
  ) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'socket_503', zCm: 30, offsetXCm: -20, mount: 'wall', circuit: 'P1 Prese', label: 'Presa 503 scrivania SX' },
        { subtype: 'lan', zCm: 30, offsetXCm: 0, mount: 'wall', circuit: 'D1 Dati/LAN', label: 'Presa LAN scrivania', dedupAnyHeight: true },
        { subtype: 'socket_503', zCm: 30, offsetXCm: 20, mount: 'wall', circuit: 'P1 Prese', label: 'Presa 503 scrivania DX', dedupRadiusCm: 18 },
      ],
    };
  }

  // 15. Divano (1 presa laterale vicino al muro, solo se appoggiato a una parete)
  if (
    key === 'sofa_linear' ||
    key === 'sofa_l_left' ||
    key === 'sofa_l_right' ||
    key === 'sofa_corner' ||
    key === 'sofa_u'
  ) {
    const sideOffset = Math.round(w / 2 + 18);
    return {
      expectsWall: true,
      specs: [
        {
          subtype: 'socket_503',
          zCm: 30,
          offsetXCm: sideOffset,
          altOffsetXCm: -sideOffset,
          mount: 'wall',
          circuit: 'P1 Prese',
          label: 'Presa servizio divano',
        },
      ],
    };
  }

  // 16. Wallbox EV (garage)
  if (key === 'ev_wallbox' || nameLower.includes('wallbox')) {
    return {
      expectsWall: true,
      specs: [
        { subtype: 'ev_charger', zCm: 120, offsetXCm: 0, mount: 'wall', circuit: 'EV1 Ricarica', label: 'Wallbox EV (6/10 mm²)', dedupAnyHeight: true },
      ],
    };
  }

  return { expectsWall: false, specs: [] };
}

function pointOnWallFace(anchor: WallAnchor, u: number): Point2D {
  const halfT = anchor.wall.thickness / 2;
  return {
    x: round1(anchor.wall.start.x + Math.cos(anchor.theta) * u + anchor.normal.x * halfT),
    y: round1(anchor.wall.start.y + Math.sin(anchor.theta) * u + anchor.normal.y * halfT),
  };
}

function isInsideExpectedRoom(
  facePt: Point2D,
  normal: Point2D,
  expectedRoom: Room | null,
  rooms: Room[],
): boolean {
  if (!expectedRoom) return true;
  const resolved = findRoomAtPoint(facePt, rooms, normal);
  return resolved?.id === expectedRoom.id;
}

function isBlockedByOpening(u: number, z: number, wallOpenings: Opening[]): Opening | null {
  for (const op of wallOpenings) {
    const uMin = op.offsetFromStart - op.width / 2 - OPENING_MARGIN_CM;
    const uMax = op.offsetFromStart + op.width / 2 + OPENING_MARGIN_CM;
    if (u < uMin || u > uMax) continue;

    // Doors/French doors block from floor to top lintel; windows block across their sill-to-lintel band
    const zMin = op.sillHeight === 0 ? -1 : op.sillHeight - 10;
    const zMax = op.sillHeight + op.height + 10;
    if (z >= zMin && z <= zMax) {
      return op;
    }
  }
  return null;
}

function isWithinWetZone(pt: Point2D, wetFixtures: FurnitureItem[]): boolean {
  for (const wf of wetFixtures) {
    if (distancePointToFurniture2D(pt, wf) < CEI_WET_CLEARANCE_CM) {
      return true;
    }
  }
  return false;
}

function sameWallSide(a?: Point2D, b?: Point2D): boolean {
  if (!a || !b) return true;
  return a.x * b.x + a.y * b.y > 0.5;
}

function hasOverlapOnWall(
  u: number,
  z: number,
  anchor: WallAnchor,
  pool: PlacedWallNode[],
): boolean {
  for (const other of pool) {
    if (other.wallId !== anchor.wall.id) continue;
    if (!sameWallSide(other.normal, anchor.normal)) continue;
    if (Math.abs(other.position.z - z) >= OVERLAP_HEIGHT_BAND_CM) continue;
    if (Math.abs(other.u - u) < MIN_NODE_SPACING_CM) {
      return true;
    }
  }
  return false;
}

function hasDuplicateInPool(
  spec: MepSpec,
  pos2D: Point2D,
  wallId: string | undefined,
  u: number | undefined,
  normal: Point2D | undefined,
  pool: PlacedWallNode[],
): boolean {
  const radius = spec.dedupRadiusCm ?? DEFAULT_DEDUP_RADIUS_CM;
  for (const other of pool) {
    if (other.subtype !== spec.subtype) continue;
    const heightMatch =
      spec.dedupAnyHeight || Math.abs(other.position.z - spec.zCm) < 25;
    if (!heightMatch) continue;

    if (wallId && other.wallId === wallId && u !== undefined && sameWallSide(other.normal, normal)) {
      if (Math.abs(other.u - u) <= radius) return true;
    } else if (distance2D(other.position, pos2D) <= radius) {
      return true;
    }
  }
  return false;
}

function toPlacedWallNode(node: Pick<MepNode, 'wallId' | 'normal' | 'position' | 'subtype'>, wallById: Map<string, Wall>): PlacedWallNode {
  let u = 0;
  if (node.wallId) {
    const w = wallById.get(node.wallId);
    if (w) {
      u = projectPointOntoSegment(node.position, w.start, w.end).offsetFromStart;
    }
  }
  return {
    wallId: node.wallId,
    u,
    normal: node.normal,
    position: node.position,
    subtype: node.subtype,
  };
}

/**
 * Pure furniture-driven MEP placement engine.
 * Produces a complete dry-run plan (`toAdd`, `toRemoveIds`, `floorChanges`, `skipped`, `warnings`)
 * suitable for live modal previews and single-commit atomic undo/redo application.
 */
export function planAutoMep(
  project: KantierProject,
  options: AutoMepOptions,
): AutoMepPlan {
  const toAdd: AutoMepNodeAddition[] = [];
  const toRemoveIds: string[] = [];
  const floorChanges: AutoMepFloorPlan[] = [];
  const skipped: AutoMepSkippedItem[] = [];
  const warnings: AutoMepWarning[] = [];
  const byCategory: Record<AutoMepCategory, number> = {
    electrical: 0,
    plumbing: 0,
    tv_data: 0,
  };

  const targetFloors: FloorLevel[] =
    options.scope === 'project'
      ? project.floors
      : project.floors.filter(
          (f) => f.id === (options.activeFloorId ?? project.floors[0]?.id),
        );

  for (const floor of targetFloors) {
    const floorRemoveIds: string[] = [];
    const floorAddNodes: Omit<MepNode, 'id'>[] = [];

    const wallById = new Map<string, Wall>();
    for (const w of floor.walls) wallById.set(w.id, w);

    const openingsByWall = new Map<string, Opening[]>();
    for (const op of floor.openings) {
      const list = openingsByWall.get(op.wallId);
      if (list) list.push(op);
      else openingsByWall.set(op.wallId, [op]);
    }

    const resolveNodeRoomId = (n: MepNode): string | undefined =>
      n.roomId && floor.rooms.some((r) => r.id === n.roomId)
        ? n.roomId
        : findRoomAtPoint(n.position, floor.rooms, n.normal)?.id;

    // 1. Determine which existing nodes are removed vs retained
    for (const node of floor.mepNodes) {
      if (isProtectedNode(node)) continue;
      const cat = getAutoMepCategory(node.subtype);
      if (!cat || !options.categories[cat]) continue;

      if (options.scope === 'room' && options.selectedRoomId) {
        if (resolveNodeRoomId(node) !== options.selectedRoomId) continue;
      }

      if (options.mode === 'regenerate_all') {
        floorRemoveIds.push(node.id);
      } else if (node.autoGenerated) {
        // In update_auto mode, only remove previously auto-generated furniture nodes
        floorRemoveIds.push(node.id);
      }
    }

    const removeSet = new Set(floorRemoveIds);
    const retainedNodes = floor.mepNodes.filter((n) => !removeSet.has(n.id));
    const pool: PlacedWallNode[] = retainedNodes.map((n) => toPlacedWallNode(n, wallById));

    // Precompute wet fixtures per room for CEI 64-8 safety
    const wetFixturesAll = floor.furniture.filter(isWetFixture);

    // 2. Select & sort furniture in scope
    const scopedFurniture = floor.furniture
      .filter((item) => {
        if (options.scope === 'room' && options.selectedRoomId) {
          const r = findRoomAtPoint(item.position, floor.rooms);
          return r?.id === options.selectedRoomId;
        }
        return true;
      })
      .sort((a, b) => getFurniturePriority(a) - getFurniturePriority(b));

    for (const item of scopedFurniture) {
      const furnitureRoom = findRoomAtPoint(item.position, floor.rooms);
      const anchor = findBackWallForFurniture(item, floor.walls, floor.rooms, furnitureRoom);
      const { specs, expectsWall } = getSpecsForFurniture(item, floor, anchor, furnitureRoom);
      if (specs.length === 0) continue;

      // Filter specs to enabled categories
      const activeSpecs = specs.filter((s) => {
        const cat = getAutoMepCategory(s.subtype);
        return cat !== null && options.categories[cat];
      });
      if (activeSpecs.length === 0) continue;

      // If furniture requires a wall and none is within 80 cm, skip wall-mounted specs with warning
      const hasWallSpec = activeSpecs.some((s) => s.mount === 'wall');
      if (expectsWall && hasWallSpec && !anchor) {
        const msg = `"${item.name}" è distante oltre ${MAX_WALL_DISTANCE_CM} cm dalle pareti: posizionare manualmente eventuali attacchi.`;
        warnings.push({
          floorId: floor.id,
          floorName: floor.name,
          furnitureId: item.id,
          furnitureName: item.name,
          code: 'wall_too_far',
          message: msg,
        });
        skipped.push({
          floorId: floor.id,
          furnitureId: item.id,
          furnitureName: item.name,
          reason: 'wall_too_far',
          detail: msg,
        });
        // Still allow floor-mounted specs (e.g. freestanding bathtub floor drain)
        if (!activeSpecs.some((s) => s.mount === 'floor')) continue;
      }

      const roomWetFixtures = furnitureRoom
        ? wetFixturesAll.filter(
            (wf) => findRoomAtPoint(wf.position, [furnitureRoom]) !== null,
          )
        : wetFixturesAll;
      const wallOpenings = anchor ? (openingsByWall.get(anchor.wall.id) ?? []) : [];

      for (const spec of activeSpecs) {
        const cat = getAutoMepCategory(spec.subtype);
        if (!cat || !options.categories[cat]) continue;

        // Floor-mounted node (e.g. shower/bathtub floor drain)
        if (spec.mount === 'floor') {
          const pos2D = furnitureLocalToWorld(item, spec.offsetXCm, 0);
          const rounded: Point2D = { x: round1(pos2D.x), y: round1(pos2D.y) };
          if (hasDuplicateInPool(spec, rounded, undefined, undefined, undefined, pool)) {
            skipped.push({
              floorId: floor.id,
              furnitureId: item.id,
              furnitureName: item.name,
              subtype: spec.subtype,
              reason: 'duplicate',
              detail: `Attacco ${MEP_NODE_PRESETS[spec.subtype].label} già presente entro ${spec.dedupRadiusCm ?? DEFAULT_DEDUP_RADIUS_CM} cm.`,
            });
            continue;
          }
          const preset = MEP_NODE_PRESETS[spec.subtype];
          const node: Omit<MepNode, 'id'> = {
            layer: preset.layer,
            subtype: spec.subtype,
            label: spec.label ?? preset.label,
            position: { x: rounded.x, y: rounded.y, z: spec.zCm },
            circuit: spec.circuit ?? preset.defaultCircuit,
            roomId: furnitureRoom?.id,
            autoGenerated: true,
            sourceFurnitureId: item.id,
          };
          floorAddNodes.push(node);
          toAdd.push({ floorId: floor.id, node });
          byCategory[cat] += 1;
          pool.push({
            wallId: undefined,
            u: 0,
            normal: undefined,
            position: node.position,
            subtype: node.subtype,
          });
          continue;
        }

        // Wall-mounted node
        if (!anchor) continue;

        const checkWet =
          Boolean(spec.checkCeiBathroom) ||
          (furnitureRoom?.type === 'bathroom' &&
            (spec.subtype === 'socket_503' ||
              spec.subtype === 'switch' ||
              spec.subtype === 'appliance_point'));

        const offsetAttempts =
          spec.altOffsetXCm !== undefined
            ? [spec.offsetXCm, spec.altOffsetXCm]
            : [spec.offsetXCm];

        let placed = false;
        let lastFailure: { code: Exclude<AutoMepSkipReason, 'duplicate'>; detail: string } | null =
          null;

        for (const tryOffsetX of offsetAttempts) {
          const rawTarget = furnitureLocalToWorld(item, tryOffsetX, -item.dimensions.d / 2);
          const rawProj = projectPointOntoSegment(rawTarget, anchor.wall.start, anchor.wall.end);

          // Reject if projected point is far outside the wall segment
          if (rawProj.distance - anchor.wall.thickness / 2 > MAX_WALL_DISTANCE_CM + 45) {
            lastFailure = {
              code: 'out_of_wall',
              detail: `"${item.name}" (${spec.label ?? spec.subtype}): punto oltre il limite della parete.`,
            };
            continue;
          }

          const minU = WALL_END_MARGIN_CM;
          const maxU = anchor.wallLen - WALL_END_MARGIN_CM;
          if (maxU < minU) {
            lastFailure = {
              code: 'out_of_wall',
              detail: `Parete troppo corta per "${item.name}".`,
            };
            continue;
          }

          const baseU = Math.max(minU, Math.min(maxU, rawProj.offsetFromStart));
          const baseFace = pointOnWallFace(anchor, baseU);

          // Dedup check BEFORE shifting so already-existing nearby nodes cleanly deduplicate
          if (hasDuplicateInPool(spec, baseFace, anchor.wall.id, baseU, anchor.normal, pool)) {
            skipped.push({
              floorId: floor.id,
              furnitureId: item.id,
              furnitureName: item.name,
              subtype: spec.subtype,
              reason: 'duplicate',
              detail: `${MEP_NODE_PRESETS[spec.subtype].label} già presente vicino a "${item.name}".`,
            });
            placed = true;
            break;
          }

          const isValidU = (candidateU: number, requireNoOverlap: boolean): boolean => {
            if (candidateU < minU || candidateU > maxU) return false;
            const pt = pointOnWallFace(anchor, candidateU);
            if (!isInsideExpectedRoom(pt, anchor.normal, furnitureRoom, floor.rooms)) {
              return false;
            }
            if (isBlockedByOpening(candidateU, spec.zCm, wallOpenings) !== null) {
              return false;
            }
            if (checkWet && roomWetFixtures.length > 0 && isWithinWetZone(pt, roomWetFixtures)) {
              return false;
            }
            if (requireNoOverlap && hasOverlapOnWall(candidateU, spec.zCm, anchor, pool)) {
              return false;
            }
            return true;
          };

          let chosenU: number | null = null;

          // First try exact baseU
          if (isValidU(baseU, true)) {
            chosenU = baseU;
          } else {
            // Diagnose primary constraint for accurate warning reporting
            const blockingOp = isBlockedByOpening(baseU, spec.zCm, wallOpenings);
            const inWet =
              checkWet && roomWetFixtures.length > 0 && isWithinWetZone(baseFace, roomWetFixtures);
            const outOfRoom = !isInsideExpectedRoom(
              baseFace,
              anchor.normal,
              furnitureRoom,
              floor.rooms,
            );

            // Build candidate shifts along the wall
            const candidates: number[] = [];
            if (blockingOp) {
              const leftEdge = blockingOp.offsetFromStart - blockingOp.width / 2 - OPENING_MARGIN_CM;
              const rightEdge = blockingOp.offsetFromStart + blockingOp.width / 2 + OPENING_MARGIN_CM;
              for (const extra of [0, 4, 10, 18, 26]) {
                candidates.push(leftEdge - extra, rightEdge + extra);
              }
            }
            const maxShift = inWet ? 65 : MAX_OPENING_SHIFT_CM;
            for (const delta of [18, 22, 26, 30, 36, 42, 45, 55, 65]) {
              if (delta <= maxShift) {
                candidates.push(baseU + delta, baseU - delta);
              }
            }

            // Sort candidates by proximity to baseU, keeping within maxShift
            const sorted = candidates
              .filter((c) => Math.abs(c - baseU) <= maxShift)
              .sort((a, b) => Math.abs(a - baseU) - Math.abs(b - baseU));

            for (const c of sorted) {
              if (isValidU(c, true)) {
                chosenU = c;
                break;
              }
            }

            if (chosenU === null) {
              if (inWet) {
                lastFailure = {
                  code: 'cei_64_8_bathroom',
                  detail: `CEI 64-8: "${spec.label ?? MEP_NODE_PRESETS[spec.subtype].label}" per "${item.name}" saltata (entro 60 cm da doccia/vasca).`,
                };
              } else if (blockingOp) {
                lastFailure = {
                  code: 'opening_blocked',
                  detail: `"${spec.label ?? MEP_NODE_PRESETS[spec.subtype].label}" per "${item.name}" ricade su ${blockingOp.type === 'window' ? 'finestra' : 'porta'} senza tratto libero entro ±${MAX_OPENING_SHIFT_CM} cm.`,
                };
              } else if (outOfRoom) {
                lastFailure = {
                  code: 'out_of_wall',
                  detail: `"${spec.label ?? MEP_NODE_PRESETS[spec.subtype].label}" per "${item.name}" esce dal perimetro della stanza.`,
                };
              } else {
                lastFailure = {
                  code: 'overlap_blocked',
                  detail: `"${spec.label ?? MEP_NODE_PRESETS[spec.subtype].label}" per "${item.name}" non trova spazio libero da altri nodi sulla parete.`,
                };
              }
              continue;
            }
          }

          const finalFace = pointOnWallFace(anchor, chosenU);

          // Final anti-duplicate check at the resolved position
          if (hasDuplicateInPool(spec, finalFace, anchor.wall.id, chosenU, anchor.normal, pool)) {
            skipped.push({
              floorId: floor.id,
              furnitureId: item.id,
              furnitureName: item.name,
              subtype: spec.subtype,
              reason: 'duplicate',
              detail: `${MEP_NODE_PRESETS[spec.subtype].label} già presente vicino a "${item.name}".`,
            });
            placed = true;
            break;
          }

          const preset = MEP_NODE_PRESETS[spec.subtype];
          const resolvedRoom =
            findRoomAtPoint(finalFace, floor.rooms, anchor.normal) ?? furnitureRoom;

          const node: Omit<MepNode, 'id'> = {
            layer: preset.layer,
            subtype: spec.subtype,
            label: spec.label ?? preset.label,
            position: { x: finalFace.x, y: finalFace.y, z: spec.zCm },
            wallId: anchor.wall.id,
            normal: anchor.normal,
            circuit: spec.circuit ?? preset.defaultCircuit,
            roomId: resolvedRoom?.id,
            ...(spec.lightStyle ? { lightStyle: spec.lightStyle } : {}),
            autoGenerated: true,
            sourceFurnitureId: item.id,
          };

          floorAddNodes.push(node);
          toAdd.push({ floorId: floor.id, node });
          byCategory[cat] += 1;
          pool.push({
            wallId: anchor.wall.id,
            u: chosenU,
            normal: anchor.normal,
            position: node.position,
            subtype: node.subtype,
          });
          placed = true;
          break;
        }

        if (!placed && lastFailure) {
          warnings.push({
            floorId: floor.id,
            floorName: floor.name,
            furnitureId: item.id,
            furnitureName: item.name,
            code: lastFailure.code,
            message: lastFailure.detail,
          });
          skipped.push({
            floorId: floor.id,
            furnitureId: item.id,
            furnitureName: item.name,
            subtype: spec.subtype,
            reason: lastFailure.code,
            detail: lastFailure.detail,
          });
        }
      }
    }

    if (floorRemoveIds.length > 0 || floorAddNodes.length > 0) {
      floorChanges.push({
        floorId: floor.id,
        removeIds: floorRemoveIds,
        addNodes: floorAddNodes,
      });
      toRemoveIds.push(...floorRemoveIds);
    }
  }

  return {
    toAdd,
    toRemoveIds,
    floorChanges,
    skipped,
    warnings,
    stats: {
      addedCount: toAdd.length,
      removedCount: toRemoveIds.length,
      skippedCount: skipped.length,
      warningCount: warnings.length,
      byCategory,
    },
  };
}
