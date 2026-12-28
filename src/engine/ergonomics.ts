import type {
  FloorLevel,
  FurnitureItem,
  Opening,
  Point2D,
  Wall,
} from '@/types/project';
import type { ComplianceIssue } from '@/types/compliance';
import {
  distance2D,
  getWallPolygon,
  projectPointOntoSegment,
  wallAngleRad,
  wallLength,
} from '@/engine/geometry';
import { findRoomAtPoint } from '@/engine/mepRouting';
import { resolveCanonicalPresetKey } from '@/data/furnitureCatalog';

const BULKY_PASSAGE_KEYS = new Set([
  'bed_double',
  'bed_queen',
  'bed_single',
  'bed_bunk',
  'wardrobe_hinged',
  'wardrobe_sliding',
  'dresser',
  'bath_tall_cabinet',
  'dining_table_rect',
  'dining_table_square',
  'dining_table_round',
  'desk',
  'desk_l',
  'pc_workstation',
  'outdoor_table',
  'kitchen_island',
  'sofa_linear',
  'sofa_l_left',
  'sofa_l_right',
  'sofa_corner',
  'sofa_u',
  'armchair',
  'outdoor_lounge',
  'sideboard',
  'bookcase',
  'tv_unit',
  'tv_unit_with_tv',
  'entry_shoe_cabinet',
  'garage_shelf',
  'coffee_table',
]);

const SOFA_KEYS = new Set([
  'sofa_linear',
  'sofa_l_left',
  'sofa_l_right',
  'sofa_corner',
  'sofa_u',
  'armchair',
]);

const TABLE_KEYS = new Set([
  'dining_table_rect',
  'dining_table_square',
  'dining_table_round',
  'desk',
  'desk_l',
  'pc_workstation',
  'kitchen_island',
  'outdoor_table',
]);

const CHAIR_KEYS = new Set([
  'dining_chair',
  'office_chair',
  'bar_stool',
  'outdoor_chair',
  'pouf',
]);

const TV_KEYS = new Set(['tv_standalone', 'tv_unit', 'tv_unit_with_tv']);

const SANITARY_60_KEYS = new Set([
  'wc',
  'bidet',
  'vanity_sink',
  'shower_box',
  'shower_walkin',
  'bathtub',
]);

const APPLIANCE_75_KEYS = new Set([
  'washing_machine',
  'dryer',
  'laundry_tower',
  'kitchen_dishwasher',
  'kitchen_oven',
]);

const WALL_BACKED_KEYS = new Set([
  'bed_double',
  'bed_queen',
  'bed_single',
  'bed_bunk',
  'wardrobe_hinged',
  'wardrobe_sliding',
  'dresser',
  'bath_tall_cabinet',
  'sofa_linear',
  'sofa_l_left',
  'sofa_l_right',
  'sofa_corner',
  'sofa_u',
  'sideboard',
  'bookcase',
  'tv_unit',
  'tv_unit_with_tv',
  'entry_shoe_cabinet',
  'garage_shelf',
  'kitchen_base',
  'kitchen_corner',
  'kitchen_sink',
  'kitchen_hob',
  'kitchen_oven',
  'kitchen_fridge',
  'kitchen_dishwasher',
  'desk',
  'desk_l',
  'pc_workstation',
]);

/** Returns the 4 world-space 2D corners of a rotated furniture footprint. */
export function getFurnitureCorners2D(item: FurnitureItem, insetCm = 0): Point2D[] {
  const rad = (item.rotation.z * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const hw = Math.max(1, item.dimensions.w / 2 - insetCm);
  const hd = Math.max(1, item.dimensions.d / 2 - insetCm);

  const local: [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  return local.map(([lx, ly]) => ({
    x: item.position.x + lx * c - ly * s,
    y: item.position.y + lx * s + ly * c,
  }));
}

/** Outward unit vector pointing toward the furniture's front face (+localY in KANTIER). */
export function getFurnitureFrontDir2D(item: Pick<FurnitureItem, 'rotation'>): Point2D {
  const rad = (item.rotation.z * Math.PI) / 180;
  return { x: -Math.sin(rad), y: Math.cos(rad) };
}

/** Tests whether a 2D point lies inside a rotated furniture footprint (optional margin). */
export function isPointInFurniture2D(
  pt: Point2D,
  item: FurnitureItem,
  marginCm = 0,
): boolean {
  const rad = -(item.rotation.z * Math.PI) / 180;
  const dx = pt.x - item.position.x;
  const dy = pt.y - item.position.y;
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
  return (
    Math.abs(lx) <= item.dimensions.w / 2 + marginCm &&
    Math.abs(ly) <= item.dimensions.d / 2 + marginCm
  );
}

function pointInConvexPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const cross = (b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x);
    if (Math.abs(cross) < 1e-6) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

function segmentsIntersect2D(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const ccw = (p1: Point2D, p2: Point2D, p3: Point2D) =>
    (p3.y - p1.y) * (p2.x - p1.x) - (p2.y - p1.y) * (p3.x - p1.x);
  const d1 = ccw(a, b, c);
  const d2 = ccw(a, b, d);
  const d3 = ccw(c, d, a);
  const d4 = ccw(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Exact minimum Euclidean distance between two convex 2D polygons (0 if overlapping). */
export function minDistanceConvexPolygons(polyA: Point2D[], polyB: Point2D[]): number {
  for (const p of polyA) {
    if (pointInConvexPolygon(p, polyB)) return 0;
  }
  for (const p of polyB) {
    if (pointInConvexPolygon(p, polyA)) return 0;
  }
  for (let i = 0; i < polyA.length; i++) {
    const a1 = polyA[i]!;
    const a2 = polyA[(i + 1) % polyA.length]!;
    for (let j = 0; j < polyB.length; j++) {
      const b1 = polyB[j]!;
      const b2 = polyB[(j + 1) % polyB.length]!;
      if (segmentsIntersect2D(a1, a2, b1, b2)) return 0;
    }
  }

  let best = Infinity;
  for (const p of polyA) {
    for (let j = 0; j < polyB.length; j++) {
      const d = projectPointOntoSegment(p, polyB[j]!, polyB[(j + 1) % polyB.length]!).distance;
      if (d < best) best = d;
    }
  }
  for (const p of polyB) {
    for (let i = 0; i < polyA.length; i++) {
      const d = projectPointOntoSegment(p, polyA[i]!, polyA[(i + 1) % polyA.length]!).distance;
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * Exact geometric check: does a hinged door / french-door opening arc sector intersect
 * a furniture item's 2D rotated footprint?
 */
export function doesDoorSwingIntersectFurniture(
  op: Opening,
  wall: Wall,
  item: FurnitureItem,
): boolean {
  if (op.type !== 'door' && op.type !== 'french_door') return false;
  if (op.width < 30) return false;

  const key = resolveCanonicalPresetKey(item.presetKey);
  if (key === 'rug') return false;
  // Ignore ceiling fixtures or high wall-hung items clearing the door head height
  if (item.position.z >= op.height - 5) return false;
  if (item.dimensions.h < 12) return false;

  const theta = wallAngleRad(wall);
  const ux = Math.cos(theta);
  const uy = Math.sin(theta);
  const nx = -uy;
  const ny = ux;

  const cx = wall.start.x + ux * op.offsetFromStart;
  const cy = wall.start.y + uy * op.offsetFromStart;
  const halfW = op.width / 2;
  const halfT = wall.thickness / 2;

  const hingeLeft =
    op.swingDirection === 'left_in' || op.swingDirection === 'left_out';
  const swingIn =
    op.swingDirection === 'left_in' || op.swingDirection === 'right_in';
  const swingSignN = swingIn ? 1 : -1;

  // Wide French doors (>= 140 cm) open as double symmetrical leaves (each width / 2)
  const isDoubleLeaf = op.type === 'french_door' && op.width >= 140;
  const leafWidth = isDoubleLeaf ? op.width / 2 : op.width;
  // 5 cm clearance margin from leaf radius so flush adjacent trim/cabinets don't false-positive
  const radius = Math.max(20, leafWidth - 5);
  const hingeSigns: (-1 | 1)[] = isDoubleLeaf ? [-1, 1] : [hingeLeft ? -1 : 1];

  const itemDiag = Math.hypot(item.dimensions.w, item.dimensions.d) / 2;
  const corners = getFurnitureCorners2D(item, 2);

  for (const hingeSignU of hingeSigns) {
    // Hinge pivot in world coordinates (matches Canvas2D.tsx door arc rendering)
    const hx = cx + ux * (hingeSignU * halfW) + nx * (swingSignN * halfT);
    const hy = cy + uy * (hingeSignU * halfW) + ny * (swingSignN * halfT);

    // Quick bounding circle rejection per leaf
    if (Math.hypot(item.position.x - hx, item.position.y - hy) > radius + itemDiag + 4) {
      continue;
    }

    // Basis vectors of the 90° sweep quadrant: e1 along closed door leaf, e2 along fully open leaf
    const e1x = -hingeSignU * ux;
    const e1y = -hingeSignU * uy;
    const e2x = swingSignN * nx;
    const e2y = swingSignN * ny;

    // 1. Check if any furniture corner lies strictly inside the sweep quarter-circle sector
    for (const pt of corners) {
      const vx = pt.x - hx;
      const vy = pt.y - hy;
      const c1 = vx * e1x + vy * e1y;
      const c2 = vx * e2x + vy * e2y;
      const r = Math.hypot(c1, c2);
      if (c1 > 4 && c2 > 4 && r <= radius) {
        return true;
      }
    }

    // 2. Sample interior + perimeter of the quarter-circle sector
    const angleSteps = 10;
    const radialSteps = Math.max(3, Math.ceil(radius / 14));
    for (let ai = 1; ai < angleSteps; ai++) {
      const alpha = ((ai / angleSteps) * Math.PI) / 2;
      const ca = Math.cos(alpha);
      const sa = Math.sin(alpha);
      const dirX = e1x * ca + e2x * sa;
      const dirY = e1y * ca + e2y * sa;
      for (let ri = 1; ri <= radialSteps; ri++) {
        const rr = (ri / radialSteps) * radius;
        if (rr < 15) continue;
        const probe: Point2D = { x: hx + dirX * rr, y: hy + dirY * rr };
        if (isPointInFurniture2D(probe, item, -1)) {
          return true;
        }
      }
    }
  }

  return false;
}

/** Projects a polygon onto a unit axis and returns [min, max]. */
function projectPolyOntoAxis(poly: Point2D[], ax: number, ay: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of poly) {
    const v = p.x * ax + p.y * ay;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}

/** Checks if two furniture boxes share at least `minOverlapCm` projection overlap on a separating axis. */
function hasParallelFaceOverlap(
  itemA: FurnitureItem,
  polyA: Point2D[],
  polyB: Point2D[],
  minOverlapCm = 18,
): boolean {
  const rad = (itemA.rotation.z * Math.PI) / 180;
  const axes: [number, number][] = [
    [Math.cos(rad), Math.sin(rad)],
    [-Math.sin(rad), Math.cos(rad)],
  ];
  for (const [ax, ay] of axes) {
    const [a0, a1] = projectPolyOntoAxis(polyA, ax, ay);
    const [b0, b1] = projectPolyOntoAxis(polyB, ax, ay);
    const overlap = Math.min(a1, b1) - Math.max(a0, b0);
    if (overlap >= minOverlapCm) return true;
  }
  return false;
}

function isChairTuckedNearTable(chair: FurnitureItem, tables: FurnitureItem[]): boolean {
  const chairPoly = getFurnitureCorners2D(chair);
  for (const t of tables) {
    if (t.id === chair.id) continue;
    const d = minDistanceConvexPolygons(chairPoly, getFurnitureCorners2D(t));
    if (d <= 15) return true;
  }
  return false;
}

/** Checks if a segment between two points crosses any wall on the floor. */
function isSeparatedByWall(a: Point2D, b: Point2D, walls: Wall[]): boolean {
  for (const w of walls) {
    if (segmentsIntersect2D(a, b, w.start, w.end)) return true;
  }
  return false;
}

/**
 * Evaluates residential ergonomics and clearance rules on a single floor.
 * Every emitted issue uses `category: 'ergonomics'` and severity `'warning'` or `'info'`
 * (never `'error'`, keeping regulatory error counts strictly pure).
 */
export function evaluateFloorErgonomics(
  floor: FloorLevel,
  floorLabel: string,
): { issues: ComplianceIssue[]; doorClashingFurnitureIds: Set<string> } {
  const issues: ComplianceIssue[] = [];
  const doorClashingFurnitureIds = new Set<string>();
  const tag = `[${floorLabel}] `;

  if (floor.furniture.length === 0) {
    return { issues, doorClashingFurnitureIds };
  }

  const wallById = new Map<string, Wall>();
  const wallPolys = new Map<string, Point2D[]>();
  for (const w of floor.walls) {
    wallById.set(w.id, w);
    wallPolys.set(w.id, getWallPolygon(w));
  }

  const furnPolys = new Map<string, Point2D[]>();
  const furnRoomIds = new Map<string, string | null>();
  for (const item of floor.furniture) {
    furnPolys.set(item.id, getFurnitureCorners2D(item));
    const rm = findRoomAtPoint(item.position, floor.rooms);
    furnRoomIds.set(item.id, rm?.id ?? null);
  }

  // 1. Door / French-door swing arc vs furniture footprint (warning)
  for (const item of floor.furniture) {
    for (const op of floor.openings) {
      if (op.type !== 'door' && op.type !== 'french_door') continue;
      const wall = wallById.get(op.wallId);
      if (!wall) continue;
      if (doesDoorSwingIntersectFurniture(op, wall, item)) {
        doorClashingFurnitureIds.add(item.id);
        issues.push({
          id: `ergo_door_swing_${floor.id}_${item.id}_${op.id}`,
          standard: 'ERGONOMIA',
          category: 'ergonomics',
          severity: 'warning',
          title: `${tag}Urto anta ${op.type === 'french_door' ? 'portafinestra' : 'porta'} su "${item.name}"`,
          description: `L'arco di apertura dell'anta (${Math.round(op.width)} cm) interseca l'ingombro di "${item.name}". Spostare l'arredo o invertire il verso di apertura.`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'furniture', id: item.id },
        });
        break;
      }
    }
  }

  // 2. Narrow passages (< 60 cm, > 4 cm; 35 cm exception for sofa <-> coffee_table)
  const tables = floor.furniture.filter((f) => TABLE_KEYS.has(resolveCanonicalPresetKey(f.presetKey)));
  const bulkyItems = floor.furniture.filter((item) => {
    const key = resolveCanonicalPresetKey(item.presetKey);
    if (key === 'rug' || key === 'plant_pot') return false;
    if (item.position.z >= 120) return false; // wall-hung cabinets, hoods, mirrors
    if (CHAIR_KEYS.has(key)) {
      if (isChairTuckedNearTable(item, tables)) return false;
      return false; // never treat loose chairs as bulky passage obstacles
    }
    return BULKY_PASSAGE_KEYS.has(key);
  });

  // 2a. Bulky furniture vs Bulky furniture
  const reportedPairs = new Set<string>();
  for (let i = 0; i < bulkyItems.length; i++) {
    const a = bulkyItems[i]!;
    const keyA = resolveCanonicalPresetKey(a.presetKey);
    const polyA = furnPolys.get(a.id)!;
    const roomA = furnRoomIds.get(a.id);

    for (let j = i + 1; j < bulkyItems.length; j++) {
      const b = bulkyItems[j]!;
      const keyB = resolveCanonicalPresetKey(b.presetKey);
      const roomB = furnRoomIds.get(b.id);
      if (roomA && roomB && roomA !== roomB) continue;
      if (isSeparatedByWall(a.position, b.position, floor.walls)) continue;

      const polyB = furnPolys.get(b.id)!;
      const dist = minDistanceConvexPolygons(polyA, polyB);
      const isSofaCoffeePair =
        (SOFA_KEYS.has(keyA) && keyB === 'coffee_table') ||
        (SOFA_KEYS.has(keyB) && keyA === 'coffee_table');
      const threshold = isSofaCoffeePair ? 35 : 60;

      if (dist > 4 && dist < threshold && hasParallelFaceOverlap(a, polyA, polyB, 18)) {
        const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        if (reportedPairs.has(pairKey)) continue;
        reportedPairs.add(pairKey);

        issues.push({
          id: `ergo_passage_furn_${floor.id}_${pairKey}`,
          standard: 'ERGONOMIA',
          category: 'ergonomics',
          severity: 'warning',
          title: `${tag}Passaggio stretto (${Math.round(dist)} cm) tra "${a.name}" e "${b.name}"`,
          description: `Lo spazio libero tra "${a.name}" e "${b.name}" è di ${Math.round(dist)} cm (minimo consigliato ${threshold} cm${isSofaCoffeePair ? ' tra divano e tavolino' : ' per il passaggio comodo'}).`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'furniture', id: a.id },
        });
      }
    }
  }

  // 2b. Bulky furniture vs Walls (excluding wall-backed rear cable/skirting gaps <= 12 cm)
  for (const item of bulkyItems) {
    const key = resolveCanonicalPresetKey(item.presetKey);
    if (key === 'coffee_table') continue;
    const poly = furnPolys.get(item.id)!;
    const frontDir = getFurnitureFrontDir2D(item);
    const isWallBacked = WALL_BACKED_KEYS.has(key);

    let worstWallDist = Infinity;
    let worstWall: Wall | null = null;

    for (const wall of floor.walls) {
      if (wallLength(wall) < 30) continue;
      const wPoly = wallPolys.get(wall.id)!;
      const dist = minDistanceConvexPolygons(poly, wPoly);
      if (dist <= 4 || dist >= 60) continue;

      // Require >= 20 cm parallel overlap along wall axis so corner grazing doesn't false-positive
      const wRad = wallAngleRad(wall);
      const wUx = Math.cos(wRad);
      const wUy = Math.sin(wRad);
      const [w0, w1] = projectPolyOntoAxis(wPoly, wUx, wUy);
      const [f0, f1] = projectPolyOntoAxis(poly, wUx, wUy);
      const parallelOverlap = Math.min(w1, f1) - Math.max(w0, f0);
      if (parallelOverlap < 20) continue;

      // Ignore small rear skirting/cabling gaps (<= 12 cm) behind the back face of wall-backed furniture
      if (isWallBacked && dist <= 12) {
        const proj = projectPointOntoSegment(item.position, wall.start, wall.end);
        const toWallX = proj.point.x - item.position.x;
        const toWallY = proj.point.y - item.position.y;
        const toWallLen = Math.hypot(toWallX, toWallY);
        if (toWallLen > 1) {
          const dotFront = (toWallX * frontDir.x + toWallY * frontDir.y) / toWallLen;
          if (dotFront < -0.7) continue; // wall is directly behind the back of the item
        }
      }

      if (dist < worstWallDist) {
        worstWallDist = dist;
        worstWall = wall;
      }
    }

    if (worstWall && worstWallDist < 60) {
      issues.push({
        id: `ergo_passage_wall_${floor.id}_${item.id}_${worstWall.id}`,
        standard: 'ERGONOMIA',
        category: 'ergonomics',
        severity: 'warning',
        title: `${tag}Passaggio stretto (${Math.round(worstWallDist)} cm) tra "${item.name}" e muro`,
        description: `Lo spazio libero tra "${item.name}" e la parete adiacente è di ${Math.round(worstWallDist)} cm (< 60 cm consigliati per il transito). Accostare l'arredo a muro o aumentare il passaggio.`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'furniture', id: item.id },
      });
    }
  }

  // 3. Sanitary & laundry / appliance front maneuvering clearance (warning)
  for (const item of floor.furniture) {
    const key = resolveCanonicalPresetKey(item.presetKey);
    const requiredFrontCm = SANITARY_60_KEYS.has(key)
      ? 60
      : APPLIANCE_75_KEYS.has(key)
        ? 75
        : 0;
    if (requiredFrontCm === 0) continue;

    // Build front clearance strip in world coords, laterally inset to ignore flush side neighbors
    const rad = (item.rotation.z * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const sideInset = Math.min(7, item.dimensions.w * 0.16);
    const hw = Math.max(6, item.dimensions.w / 2 - sideInset);
    const yStart = item.dimensions.d / 2 + 2;
    const yEnd = item.dimensions.d / 2 + requiredFrontCm - 2;

    const clearancePoly: Point2D[] = [
      [-hw, yStart],
      [hw, yStart],
      [hw, yEnd],
      [-hw, yEnd],
    ].map(([lx, ly]) => ({
      x: item.position.x + lx! * c - ly! * s,
      y: item.position.y + lx! * s + ly! * c,
    }));

    let blockerName: string | null = null;

    // Check against walls
    for (const wall of floor.walls) {
      const wPoly = wallPolys.get(wall.id)!;
      if (minDistanceConvexPolygons(clearancePoly, wPoly) === 0) {
        blockerName = 'parete';
        break;
      }
    }

    // Check against other floor-level furniture items
    if (!blockerName) {
      for (const other of floor.furniture) {
        if (other.id === item.id) continue;
        const otherKey = resolveCanonicalPresetKey(other.presetKey);
        if (otherKey === 'rug' || otherKey === 'plant_pot') continue;
        if (other.position.z >= 140) continue;
        const otherPoly = furnPolys.get(other.id)!;
        if (minDistanceConvexPolygons(clearancePoly, otherPoly) === 0) {
          blockerName = `"${other.name}"`;
          break;
        }
      }
    }

    if (blockerName) {
      issues.push({
        id: `ergo_front_clearance_${floor.id}_${item.id}`,
        standard: 'ERGONOMIA',
        category: 'ergonomics',
        severity: 'warning',
        title: `${tag}Spazio di manovra insufficiente davanti a "${item.name}"`,
        description: `La fascia libera frontale di ${requiredFrontCm} cm davanti a "${item.name}" è invasa da ${blockerName}. Garantire almeno ${requiredFrontCm} cm liberi per l'uso comodo e l'apertura.`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'furniture', id: item.id },
      });
    }
  }

  // 4. Sofa <-> TV viewing distance (info: < 150 cm or > 450 cm)
  const sofas = floor.furniture.filter((f) => {
    const k = resolveCanonicalPresetKey(f.presetKey);
    return k.startsWith('sofa_');
  });
  const tvs = floor.furniture.filter((f) => TV_KEYS.has(resolveCanonicalPresetKey(f.presetKey)));

  for (const sofa of sofas) {
    const sofaRoom = furnRoomIds.get(sofa.id);
    const candidates = tvs.filter((tv) => {
      const tvRoom = furnRoomIds.get(tv.id);
      if (sofaRoom && tvRoom && sofaRoom !== tvRoom) return false;
      if (isSeparatedByWall(sofa.position, tv.position, floor.walls)) return false;
      return true;
    });
    if (candidates.length === 0) continue;

    let nearestTv = candidates[0]!;
    let nearestDist = distance2D(sofa.position, nearestTv.position);
    for (let i = 1; i < candidates.length; i++) {
      const d = distance2D(sofa.position, candidates[i]!.position);
      if (d < nearestDist) {
        nearestDist = d;
        nearestTv = candidates[i]!;
      }
    }

    if (nearestDist < 150) {
      issues.push({
        id: `ergo_sofa_tv_${floor.id}_${sofa.id}_${nearestTv.id}`,
        standard: 'ERGONOMIA',
        category: 'ergonomics',
        severity: 'info',
        title: `${tag}Distanza divano–TV ravvicinata (${Math.round(nearestDist)} cm)`,
        description: `La distanza tra "${sofa.name}" e "${nearestTv.name}" è di ${Math.round(nearestDist)} cm (< 150 cm consigliati per un comfort visivo ottimale).`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'furniture', id: sofa.id },
      });
    } else if (nearestDist > 450) {
      issues.push({
        id: `ergo_sofa_tv_${floor.id}_${sofa.id}_${nearestTv.id}`,
        standard: 'ERGONOMIA',
        category: 'ergonomics',
        severity: 'info',
        title: `${tag}Distanza divano–TV elevata (${Math.round(nearestDist)} cm)`,
        description: `La distanza tra "${sofa.name}" e "${nearestTv.name}" è di ${Math.round(nearestDist)} cm (> 450 cm consigliati). Valutare di avvicinare la seduta o prevedere uno schermo adeguato.`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'furniture', id: sofa.id },
      });
    }
  }

  return { issues, doorClashingFurnitureIds };
}
