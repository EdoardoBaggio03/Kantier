import type {
  FloorLevel,
  FurnitureItem,
  MepNode,
  MepNodeSubtype,
  MepRoute,
  Opening,
  Point2D,
  Point3D,
  Room,
  Wall,
} from '@/types/project';
import type { MepRouteProfile } from '@/types/tools';
import type { ComplianceIssue } from '@/types/compliance';
import {
  distance2D,
  distance3D,
  projectPointOntoSegment,
  wallAngleRad,
  wallLength,
} from '@/engine/geometry';
import { MEP_NODE_PRESETS } from '@/data/defaults';

/** Ray-casting point-in-polygon test in 2D world cm. */
export function isPointInPolygon(point: Point2D, polygon: Point2D[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (!pi || !pj) continue;
    const intersect =
      pi.y > point.y !== pj.y > point.y &&
      point.x < ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y + 1e-9) + pi.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Finds the Room containing `point`. When a node sits on a wall face with an outward
 * `normal`, offsets slightly along the normal (+12 cm) so wall-mounted boxes belong to
 * the room they face into.
 */
export function findRoomAtPoint(
  point: Point2D,
  rooms: Room[],
  normal?: Point2D,
): Room | null {
  const probe: Point2D = normal
    ? { x: point.x + normal.x * 12, y: point.y + normal.y * 12 }
    : point;

  for (const room of rooms) {
    if (isPointInPolygon(probe, room.points)) {
      return room;
    }
  }
  if (normal) {
    for (const room of rooms) {
      if (isPointInPolygon(point, room.points)) {
        return room;
      }
    }
  }
  return null;
}

export interface WallFaceSnapResult {
  snapped: boolean;
  position2D: Point2D;
  wallId?: string;
  normal?: Point2D;
}

/**
 * Snaps a 2D point onto the nearest face of an existing wall (within `maxDistanceCm`),
 * computing the outward unit normal facing toward the cursor side of the wall.
 */
export function snapMepNodeToWall(
  rawPoint: Point2D,
  walls: Wall[],
  maxDistanceCm = 32,
): WallFaceSnapResult {
  let bestWall: Wall | null = null;
  let bestProj: ReturnType<typeof projectPointOntoSegment> | null = null;
  let bestDistToFace = Infinity;

  for (const wall of walls) {
    const len = wallLength(wall);
    if (len < 5) continue;
    const proj = projectPointOntoSegment(rawPoint, wall.start, wall.end);
    const halfT = wall.thickness / 2;
    const distToFace = Math.abs(proj.distance - halfT);
    const limit = Math.max(maxDistanceCm, halfT + 18);

    if (proj.distance <= limit && distToFace < bestDistToFace) {
      bestDistToFace = distToFace;
      bestWall = wall;
      bestProj = proj;
    }
  }

  if (!bestWall || !bestProj) {
    return {
      snapped: false,
      position2D: {
        x: Math.round(rawPoint.x * 10) / 10,
        y: Math.round(rawPoint.y * 10) / 10,
      },
    };
  }

  const theta = wallAngleRad(bestWall);
  // Two unit normals perpendicular to wall axis
  const n1x = -Math.sin(theta);
  const n1y = Math.cos(theta);

  const vx = rawPoint.x - bestProj.point.x;
  const vy = rawPoint.y - bestProj.point.y;
  const dot = vx * n1x + vy * n1y;
  const sign = dot >= 0 ? 1 : -1;
  const normal: Point2D = {
    x: Math.round(n1x * sign * 10000) / 10000,
    y: Math.round(n1y * sign * 10000) / 10000,
  };

  const halfT = bestWall.thickness / 2;
  const facePoint: Point2D = {
    x: Math.round((bestProj.point.x + normal.x * halfT) * 10) / 10,
    y: Math.round((bestProj.point.y + normal.y * halfT) * 10) / 10,
  };

  return {
    snapped: true,
    position2D: facePoint,
    wallId: bestWall.id,
    normal,
  };
}

/**
 * Computes context-aware default installation elevation Z (cm) for a MEP node.
 */
export function getSmartDefaultNodeZ(
  subtype: MepNodeSubtype,
  room: Room | null,
  isWallMounted: boolean,
): number {
  if (subtype === 'socket_503' && room?.type === 'kitchen') {
    return 115; // Prese piano di lavoro cucina
  }
  if (subtype === 'light_point') {
    return isWallMounted ? 210 : (room?.ceilingHeight ?? 270);
  }
  return MEP_NODE_PRESETS[subtype].defaultZCm;
}

function deduplicatePoints3D(points: Point3D[]): Point3D[] {
  const result: Point3D[] = [];
  for (const pt of points) {
    const prev = result[result.length - 1];
    if (!prev || distance3D(prev, pt) >= 0.5) {
      result.push({
        x: Math.round(pt.x * 10) / 10,
        y: Math.round(pt.y * 10) / 10,
        z: Math.round(pt.z * 10) / 10,
      });
    }
  }
  return result;
}

/**
 * Builds a strictly orthogonal 90° 3D polyline connecting two MEP nodes.
 * - `floor`: drops vertically to screed (5 cm), runs orthogonally in XY, rises vertically.
 * - `ceiling`: rises vertically to ceiling - 5 cm, runs orthogonally in XY, drops vertically.
 * - `wall`: travels horizontally at `from.z` in 90° segments, then adjusts vertically if needed.
 */
export function buildOrthogonalRoutePoints(
  from: Point3D,
  to: Point3D,
  profile: MepRouteProfile,
  ceilingHeightCm = 270,
): Point3D[] {
  const runZ =
    profile === 'floor'
      ? 5
      : profile === 'ceiling'
        ? Math.max(200, ceilingHeightCm - 5)
        : from.z;

  const pts: Point3D[] = [from];

  // Vertical transition from start node to horizontal routing plane
  if (Math.abs(from.z - runZ) >= 0.5) {
    pts.push({ x: from.x, y: from.y, z: runZ });
  }

  // Orthogonal XY routing (choose corner so route follows cleanest 90° path)
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  if (dx >= 1 && dy >= 1) {
    pts.push({ x: to.x, y: from.y, z: runZ });
  }

  pts.push({ x: to.x, y: to.y, z: runZ });

  // Vertical transition to destination node
  if (Math.abs(to.z - runZ) >= 0.5) {
    pts.push(to);
  }

  return deduplicatePoints3D(pts);
}

/** Exact minimum distance from a 3D point to a 3D line segment (in cm). */
export function distancePointToSegment3D(p: Point3D, a: Point3D, b: Point3D): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const vz = b.z - a.z;
  const lenSq = vx * vx + vy * vy + vz * vz;
  if (lenSq < 1e-6) return distance3D(p, a);
  const rawT = ((p.x - a.x) * vx + (p.y - a.y) * vy + (p.z - a.z) * vz) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  return Math.hypot(
    p.x - (a.x + t * vx),
    p.y - (a.y + t * vy),
    p.z - (a.z + t * vz),
  );
}

/** Exact minimum distance between two 3D line segments (in cm). */
export function distanceSegmentToSegment3D(
  p1: Point3D,
  q1: Point3D,
  p2: Point3D,
  q2: Point3D,
): number {
  const d1x = q1.x - p1.x;
  const d1y = q1.y - p1.y;
  const d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x;
  const d2y = q2.y - p2.y;
  const d2z = q2.z - p2.z;
  const rx = p1.x - p2.x;
  const ry = p1.y - p2.y;
  const rz = p1.z - p2.z;

  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;

  let s = 0;
  let t = 0;

  if (a <= 1e-6 && e <= 1e-6) {
    return Math.hypot(rx, ry, rz);
  }
  if (a <= 1e-6) {
    t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-6) {
      s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom !== 0 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.max(0, Math.min(1, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.max(0, Math.min(1, (b - c) / a));
      }
    }
  }

  const cx = p1.x + s * d1x - (p2.x + t * d2x);
  const cy = p1.y + s * d1y - (p2.y + t * d2y);
  const cz = p1.z + s * d1z - (p2.z + t * d2z);
  return Math.hypot(cx, cy, cz);
}

function isPointInsideOpening(pt: Point3D, opening: Opening, wall: Wall): boolean {
  const proj = projectPointOntoSegment(pt, wall.start, wall.end);
  const halfT = wall.thickness / 2;
  if (proj.distance > halfT + 6) return false;

  const halfW = opening.width / 2;
  const uMin = opening.offsetFromStart - halfW + 2;
  const uMax = opening.offsetFromStart + halfW - 2;
  if (proj.offsetFromStart < uMin || proj.offsetFromStart > uMax) return false;

  const zMin = opening.sillHeight;
  const zMax = opening.sillHeight + opening.height;
  return pt.z >= zMin + 1 && pt.z <= zMax - 1;
}

function doesSegmentIntersectOpening(
  a: Point3D,
  b: Point3D,
  opening: Opening,
  wall: Wall,
): boolean {
  // Horizontal floor-screed pipes (Z <= 10 cm) run beneath door thresholds inside the slab/screed
  if (opening.sillHeight === 0 && Math.max(a.z, b.z) <= 10) {
    return false;
  }
  // Sample along the 3D segment every ~12 cm (fast & accurate for architectural openings >= 40 cm)
  const len = distance3D(a, b);
  const steps = Math.max(2, Math.ceil(len / 12));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const sample: Point3D = {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
    };
    if (isPointInsideOpening(sample, opening, wall)) {
      return true;
    }
  }
  return false;
}

export interface ClashDetectionResult {
  openingClashes: ComplianceIssue[];
  gasElectricalClashes: ComplianceIssue[];
}

/**
 * Runs real-time basic geometric clash detection:
 * 1. MEP nodes or route segments falling inside door/window cutouts.
 * 2. Gas pipes/valves within < 20 cm (3D) of electrical nodes or conduits.
 */
export function detectMepClashes(
  floor: FloorLevel,
  floorLabel?: string,
): ClashDetectionResult {
  const openingClashes: ComplianceIssue[] = [];
  const gasElectricalClashes: ComplianceIssue[] = [];
  const tag = floorLabel ? `[${floorLabel}] ` : '';

  const wallById = new Map<string, Wall>();
  for (const w of floor.walls) wallById.set(w.id, w);

  // 1a. MEP nodes inside openings
  for (const node of floor.mepNodes) {
    for (const op of floor.openings) {
      const wall = wallById.get(op.wallId);
      if (!wall) continue;
      if (isPointInsideOpening(node.position, op, wall)) {
        const presetLabel = MEP_NODE_PRESETS[node.subtype].label;
        openingClashes.push({
          id: `clash_node_open_${floor.id}_${node.id}_${op.id}`,
          standard: 'CLASH',
          severity: 'error',
          title: `${tag}Interferenza nodo su apertura (${presetLabel})`,
          description: `Il nodo "${node.label || presetLabel}" (quota Z ${Math.round(node.position.z)} cm) ricade all'interno del vano di una ${op.type === 'window' ? 'finestra' : 'porta'}. Spostarlo lungo il muro o modificare la quota Z.`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'mep_node', id: node.id },
        });
        break;
      }
    }
  }

  // 1b. MEP route segments crossing openings
  for (const route of floor.mepRoutes) {
    if (route.points.length < 2) continue;
    let routeFlagged = false;
    for (let i = 0; i < route.points.length - 1 && !routeFlagged; i++) {
      const a = route.points[i];
      const b = route.points[i + 1];
      if (!a || !b) continue;
      for (const op of floor.openings) {
        const wall = wallById.get(op.wallId);
        if (!wall) continue;
        if (doesSegmentIntersectOpening(a, b, op, wall)) {
          openingClashes.push({
            id: `clash_route_open_${floor.id}_${route.id}_${op.id}`,
            standard: 'CLASH',
            severity: 'error',
            title: `${tag}Traccia attraversa il foro di una ${op.type === 'window' ? 'finestra' : 'porta'}`,
            description: `Un tratto della tubazione (Ø${route.diameterMm} mm${route.circuit ? `, circuito ${route.circuit}` : ''}) passa attraverso un'apertura. Deviare il percorso a pavimento (quota 5 cm) o sopra l'architrave.`,
            floorId: floor.id,
            floorLabel,
            target: { kind: 'mep_route', id: route.id },
          });
          routeFlagged = true;
          break;
        }
      }
    }
  }

  // 2. Gas vs Electrical minimum clearance (< 20 cm 3D)
  const GAS_CLEARANCE_CM = 20;
  const gasNodes = floor.mepNodes.filter((n) => n.layer === 'gas');
  const gasRoutes = floor.mepRoutes.filter((r) => r.layer === 'gas');
  const elecNodes = floor.mepNodes.filter((n) => n.layer === 'electrical');
  const elecRoutes = floor.mepRoutes.filter((r) => r.layer === 'electrical');

  // Gas nodes vs electrical nodes
  for (const gn of gasNodes) {
    for (const en of elecNodes) {
      const d = distance3D(gn.position, en.position);
      if (d < GAS_CLEARANCE_CM) {
        gasElectricalClashes.push({
          id: `clash_gas_node_elec_node_${floor.id}_${gn.id}_${en.id}`,
          standard: 'UNI 7129',
          severity: d < 10 ? 'error' : 'warning',
          title: `${tag}Distanza insufficiente Gas / Elettrico (${Math.round(d)} cm)`,
          description: `"${gn.label || MEP_NODE_PRESETS[gn.subtype].label}" si trova a soli ${Math.round(d)} cm da "${en.label || MEP_NODE_PRESETS[en.subtype].label}". Mantenere almeno 20 cm di separazione o interporre guaina/barriera idonea (UNI 7129).`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'mep_node', id: gn.id },
        });
      }
    }
  }

  // Gas routes vs electrical nodes
  for (const gr of gasRoutes) {
    let minDist = Infinity;
    let closestElec: MepNode | null = null;
    for (let i = 0; i < gr.points.length - 1; i++) {
      const a = gr.points[i];
      const b = gr.points[i + 1];
      if (!a || !b) continue;
      for (const en of elecNodes) {
        const d = distancePointToSegment3D(en.position, a, b);
        if (d < minDist) {
          minDist = d;
          closestElec = en;
        }
      }
    }
    if (closestElec && minDist < GAS_CLEARANCE_CM) {
      gasElectricalClashes.push({
        id: `clash_gas_route_elec_node_${floor.id}_${gr.id}_${closestElec.id}`,
        standard: 'UNI 7129',
        severity: minDist < 10 ? 'error' : 'warning',
        title: `${tag}Tubo Gas troppo vicino a nodo elettrico (${Math.round(minDist)} cm)`,
        description: `La tubazione gas Ø${gr.diameterMm} mm passa a ${Math.round(minDist)} cm da "${closestElec.label || MEP_NODE_PRESETS[closestElec.subtype].label}". Verificare distanze minime UNI 7129 e protezioni in guaina.`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'mep_route', id: gr.id },
      });
    }
  }

  // Gas routes vs electrical routes
  for (const gr of gasRoutes) {
    let minDist = Infinity;
    let closestElecRoute: MepRoute | null = null;
    for (let i = 0; i < gr.points.length - 1; i++) {
      const a1 = gr.points[i];
      const b1 = gr.points[i + 1];
      if (!a1 || !b1) continue;
      for (const er of elecRoutes) {
        for (let j = 0; j < er.points.length - 1; j++) {
          const a2 = er.points[j];
          const b2 = er.points[j + 1];
          if (!a2 || !b2) continue;
          const d = distanceSegmentToSegment3D(a1, b1, a2, b2);
          if (d < minDist) {
            minDist = d;
            closestElecRoute = er;
          }
        }
      }
    }
    if (closestElecRoute && minDist < GAS_CLEARANCE_CM) {
      gasElectricalClashes.push({
        id: `clash_gas_route_elec_route_${floor.id}_${gr.id}_${closestElecRoute.id}`,
        standard: 'UNI 7129',
        severity: minDist < 10 ? 'error' : 'warning',
        title: `${tag}Incrocio/parallelismo Gas e Elettrico (${Math.round(minDist)} cm)`,
        description: `Una tubazione gas (Ø${gr.diameterMm} mm) passa a ${Math.round(minDist)} cm da una conduttura elettrica. Rispettare la separazione prevista da UNI 7129 ed evitare parallelismi ravvicinati senza guaina protettiva.`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'mep_route', id: gr.id },
      });
    }
  }

  return { openingClashes, gasElectricalClashes };
}

/** Computes 3D total route length in meters (m). */
export function computeRouteLengthM(route: Pick<MepRoute, 'points'>): number {
  let totalCm = 0;
  for (let i = 0; i < route.points.length - 1; i++) {
    const a = route.points[i];
    const b = route.points[i + 1];
    if (!a || !b) continue;
    totalCm += distance3D(a, b);
  }
  return totalCm / 100;
}

/** Finds nearest existing MEP node within `maxRadiusCm` in 2D (for Node-to-Node routing). */
export function findNearestMepNode2D(
  point: Point2D,
  nodes: MepNode[],
  maxRadiusCm = 24,
): MepNode | null {
  let best: MepNode | null = null;
  let bestDist = maxRadiusCm;
  for (const n of nodes) {
    const d = distance2D(point, n.position);
    if (d <= bestDist) {
      bestDist = d;
      best = n;
    }
  }
  return best;
}

/** Tests whether a 3D point lies inside an oriented 3D furniture bounding box (with margin cm). */
function isPointInFurnitureBox(pt: Point3D, item: FurnitureItem, marginCm = 4): boolean {
  const zMin = item.position.z - marginCm;
  const zMax = item.position.z + item.dimensions.h + marginCm;
  if (pt.z < zMin || pt.z > zMax) return false;

  const rad = -(item.rotation.z * Math.PI) / 180;
  const dx = pt.x - item.position.x;
  const dy = pt.y - item.position.y;
  const localX = dx * Math.cos(rad) - dy * Math.sin(rad);
  const localY = dx * Math.sin(rad) + dy * Math.cos(rad);
  return (
    Math.abs(localX) <= item.dimensions.w / 2 + marginCm &&
    Math.abs(localY) <= item.dimensions.d / 2 + marginCm
  );
}

/**
 * Lightweight optional clash check: Furniture vs MEP nodes (e.g. socket blocked behind wardrobe/bed)
 * and Furniture vs Door/French-door opening clearance.
 */
export function detectFurnitureClashes(
  floor: FloorLevel,
  floorLabel?: string,
): { issues: ComplianceIssue[]; clashingFurnitureIds: Set<string> } {
  const issues: ComplianceIssue[] = [];
  const clashingFurnitureIds = new Set<string>();
  const tag = floorLabel ? `[${floorLabel}] ` : '';

  const wallById = new Map<string, Wall>();
  for (const w of floor.walls) wallById.set(w.id, w);

  for (const item of floor.furniture) {
    // 1. Furniture blocking MEP node (socket, switch, panel, valve)
    for (const node of floor.mepNodes) {
      if (isPointInFurnitureBox(node.position, item, 6)) {
        clashingFurnitureIds.add(item.id);
        issues.push({
          id: `clash_furn_mep_${floor.id}_${item.id}_${node.id}`,
          standard: 'CLASH',
          severity: 'warning',
          title: `${tag}Arredo "${item.name}" copre nodo impianto (${MEP_NODE_PRESETS[node.subtype].label})`,
          description: `L'ingombro di "${item.name}" (Z ${Math.round(item.position.z)}–${Math.round(item.position.z + item.dimensions.h)} cm) interferisce con "${node.label || MEP_NODE_PRESETS[node.subtype].label}" a quota Z ${Math.round(node.position.z)} cm. Verificare accessibilità.`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'furniture', id: item.id },
        });
        break;
      }
    }

    // 2. Furniture blocking door / french-door swing clearance
    for (const op of floor.openings) {
      if (op.type === 'window') continue;
      const wall = wallById.get(op.wallId);
      if (!wall) continue;
      const theta = wallAngleRad(wall);
      const swingIn = op.swingDirection === 'left_in' || op.swingDirection === 'right_in';
      const nx = -Math.sin(theta) * (swingIn ? 1 : -1);
      const ny = Math.cos(theta) * (swingIn ? 1 : -1);
      const cx = wall.start.x + Math.cos(theta) * op.offsetFromStart;
      const cy = wall.start.y + Math.sin(theta) * op.offsetFromStart;
      // Check point inside door sweep zone (~45 cm out from door center)
      const sweepProbe: Point3D = {
        x: cx + nx * (wall.thickness / 2 + Math.min(45, op.width * 0.45)),
        y: cy + ny * (wall.thickness / 2 + Math.min(45, op.width * 0.45)),
        z: 50,
      };
      if (isPointInFurnitureBox(sweepProbe, item, 2)) {
        clashingFurnitureIds.add(item.id);
        issues.push({
          id: `clash_furn_door_${floor.id}_${item.id}_${op.id}`,
          standard: 'CLASH',
          severity: 'warning',
          title: `${tag}Arredo "${item.name}" ostruisce apertura porta/portafinestra`,
          description: `L'ingombro di "${item.name}" ricade nel raggio di apertura di una ${op.type === 'french_door' ? 'portafinestra' : 'porta'}. Verificare lo spazio di manovra.`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'furniture', id: item.id },
        });
        break;
      }
    }
  }

  return { issues, clashingFurnitureIds };
}
