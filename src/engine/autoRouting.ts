import type {
  FloorLevel,
  MepMaterialType,
  MepNode,
  MepRoute,
  MepRouteZone,
  Opening,
  Point2D,
  Point3D,
  Room,
  Wall,
} from '@/types/project';
import {
  computePolygonCentroid,
  createId,
  distance2D,
  distance3D,
  projectPointOntoSegment,
  wallAngleRad,
  wallLength,
} from '@/engine/geometry';
import { findRoomAtPoint, snapMepNodeToWall } from '@/engine/mepRouting';

export type AutoRouteProfile = 'floor' | 'ceiling';

export interface ElectricalAutoRouteOptions {
  profile: AutoRouteProfile;
  suggestJunctionBoxes: boolean;
  enableDaisyChain: boolean;
  backboneDiameterMm: 25 | 32;
}

export interface ElectricalAutoRouteResult {
  newNodes: MepNode[];
  newRoutes: MepRoute[];
  updatedNodeCircuits: Record<string, string>;
  warnings: string[];
  stats: {
    routesCreated: number;
    junctionBoxesAdded: number;
    daisyChainsCreated: number;
    wallChaseMeters: number;
    floorScreedMeters: number;
    ceilingMeters: number;
  };
}

/**
 * Classifies a single 3D pipe/conduit segment into its physical installation zone:
 * - `wall_chase`: vertical riser/drop OR horizontal run embedded in a wall (12 < Z < 245 cm)
 * - `floor_screed`: horizontal run in the floor screed (Z <= 12 cm)
 * - `ceiling`: horizontal run in ceiling / suspended ceiling (Z >= 245 cm)
 */
export function classifySegmentZone(a: Point3D, b: Point3D): MepRouteZone {
  const dz = Math.abs(b.z - a.z);
  if (dz >= 5) return 'wall_chase';
  const avgZ = (a.z + b.z) / 2;
  if (avgZ <= 12) return 'floor_screed';
  if (avgZ >= 245) return 'ceiling';
  return 'wall_chase';
}

function deduplicate3D(points: Point3D[]): Point3D[] {
  const out: Point3D[] = [];
  for (const pt of points) {
    const prev = out[out.length - 1];
    if (!prev || distance3D(prev, pt) >= 0.5) {
      out.push({
        x: Math.round(pt.x * 10) / 10,
        y: Math.round(pt.y * 10) / 10,
        z: Math.round(pt.z * 10) / 10,
      });
    }
  }
  return out;
}

/** Scores how closely a 2D segment hugs existing walls (lower score = closer to perimeter walls). */
function wallHuggingPenalty(p1: Point2D, p2: Point2D, walls: Wall[]): number {
  const mid: Point2D = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  let minD = Infinity;
  for (const w of walls) {
    const proj = projectPointOntoSegment(mid, w.start, w.end);
    if (proj.distance < minD) minD = proj.distance;
  }
  return Number.isFinite(minD) ? minD : 0;
}

/**
 * Builds a clean strictly orthogonal (0°/90°) 3D route between two nodes,
 * choosing the L-corner that hugs walls best instead of cutting across room centers.
 */
export function buildSmartOrthogonalPoints(
  from: Point3D,
  to: Point3D,
  runZ: number,
  walls: Wall[],
): Point3D[] {
  const pts: Point3D[] = [from];

  if (Math.abs(from.z - runZ) >= 1) {
    pts.push({ x: from.x, y: from.y, z: runZ });
  }

  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  if (dx >= 1 && dy >= 1) {
    const cornerA: Point2D = { x: to.x, y: from.y };
    const cornerB: Point2D = { x: from.x, y: to.y };
    const penA =
      wallHuggingPenalty(from, cornerA, walls) + wallHuggingPenalty(cornerA, to, walls);
    const penB =
      wallHuggingPenalty(from, cornerB, walls) + wallHuggingPenalty(cornerB, to, walls);
    const bestCorner = penA <= penB ? cornerA : cornerB;
    pts.push({ x: bestCorner.x, y: bestCorner.y, z: runZ });
  }

  pts.push({ x: to.x, y: to.y, z: runZ });

  if (Math.abs(to.z - runZ) >= 1) {
    pts.push(to);
  }

  return deduplicate3D(pts);
}

/**
 * Checks if a horizontal wall segment between u0 and u1 at height Z intersects any opening on `wall`.
 */
export function hasOpeningObstacleOnWall(
  wallId: string,
  u0: number,
  u1: number,
  zCm: number,
  openings: Opening[],
): Opening | null {
  const lo = Math.min(u0, u1);
  const hi = Math.max(u0, u1);
  for (const op of openings) {
    if (op.wallId !== wallId) continue;
    const opLo = op.offsetFromStart - op.width / 2 - 4;
    const opHi = op.offsetFromStart + op.width / 2 + 4;
    const overlapsU = hi > opLo && lo < opHi;
    const overlapsZ = zCm >= op.sillHeight - 2 && zCm <= op.sillHeight + op.height + 2;
    if (overlapsU && overlapsZ) {
      return op;
    }
  }
  return null;
}

/**
 * Builds a clean route between two adjacent sockets on the same wall (entra-esci).
 * If a door or window lies between them, automatically detours under the opening (Z=5 cm)
 * or over the lintel when in ceiling mode.
 */
function buildSameWallLinkPoints(
  a: MepNode,
  b: MepNode,
  wall: Wall,
  openings: Opening[],
  profile: AutoRouteProfile,
  ceilingH: number,
): Point3D[] {
  const projA = projectPointOntoSegment(a.position, wall.start, wall.end);
  const projB = projectPointOntoSegment(b.position, wall.start, wall.end);
  const avgZ = (a.position.z + b.position.z) / 2;
  const obstacle = hasOpeningObstacleOnWall(
    wall.id,
    projA.offsetFromStart,
    projB.offsetFromStart,
    avgZ,
    openings,
  );

  if (!obstacle) {
    // Straight horizontal wall chase at socket elevation (no obstacle)
    return deduplicate3D([
      a.position,
      { x: b.position.x, y: b.position.y, z: a.position.z },
      b.position,
    ]);
  }

  // Detour under floor screed (or above lintel if ceiling profile and clearance exists)
  const detourZ =
    profile === 'ceiling' && obstacle.sillHeight + obstacle.height + 15 <= ceilingH - 5
      ? Math.min(ceilingH - 8, obstacle.sillHeight + obstacle.height + 12)
      : 5;

  return deduplicate3D([
    a.position,
    { x: a.position.x, y: a.position.y, z: detourZ },
    { x: b.position.x, y: b.position.y, z: detourZ },
    b.position,
  ]);
}

/**
 * Finds a clean obstacle-free wall-face position for a suggested junction box inside a room
 * (or near a cluster centroid).
 */
function findCleanJunctionBoxSpot(
  targetCenter: Point2D,
  room: Room | null,
  walls: Wall[],
  openings: Opening[],
  zCm: number,
): { position: Point3D; wallId?: string; normal?: Point2D } {
  let bestCandidate: {
    pos2D: Point2D;
    wallId: string;
    normal: Point2D;
    score: number;
  } | null = null;

  for (const wall of walls) {
    const len = wallLength(wall);
    if (len < 60) continue;

    // Sample candidate points along wall every 40 cm (staying >= 30 cm from corners)
    const steps = Math.max(1, Math.floor((len - 60) / 40));
    const theta = wallAngleRad(wall);
    const nBaseX = -Math.sin(theta);
    const nBaseY = Math.cos(theta);

    for (let s = 0; s <= steps; s++) {
      const u = 30 + (steps === 0 ? (len - 60) / 2 : (s / steps) * (len - 60));
      // Skip if near any opening on this wall
      const blocked = openings.some((op) => {
        if (op.wallId !== wall.id) return false;
        const distU = Math.abs(u - op.offsetFromStart);
        return distU <= op.width / 2 + 25;
      });
      if (blocked) continue;

      const cx = wall.start.x + Math.cos(theta) * u;
      const cy = wall.start.y + Math.sin(theta) * u;

      // Test both wall faces; prefer face facing into `room` or toward `targetCenter`
      for (const sign of [1, -1] as const) {
        const normal: Point2D = {
          x: Math.round(nBaseX * sign * 10000) / 10000,
          y: Math.round(nBaseY * sign * 10000) / 10000,
        };
        const facePt: Point2D = {
          x: Math.round((cx + normal.x * (wall.thickness / 2)) * 10) / 10,
          y: Math.round((cy + normal.y * (wall.thickness / 2)) * 10) / 10,
        };

        if (room) {
          const detected = findRoomAtPoint(facePt, [room], normal);
          if (!detected) continue;
        }

        const distToTarget = distance2D(facePt, targetCenter);
        // Slightly prefer interior partitions (easier to chase than load-bearing exterior walls)
        const partitionBonus = wall.type === 'partition' ? -60 : 0;
        const score = distToTarget + partitionBonus;

        if (!bestCandidate || score < bestCandidate.score) {
          bestCandidate = { pos2D: facePt, wallId: wall.id, normal, score };
        }
      }
    }
  }

  if (bestCandidate) {
    return {
      position: { x: bestCandidate.pos2D.x, y: bestCandidate.pos2D.y, z: zCm },
      wallId: bestCandidate.wallId,
      normal: bestCandidate.normal,
    };
  }

  // Fallback: snap targetCenter to nearest wall
  const fallbackSnap = snapMepNodeToWall(targetCenter, walls, 120);
  return {
    position: {
      x: fallbackSnap.position2D.x,
      y: fallbackSnap.position2D.y,
      z: zCm,
    },
    wallId: fallbackSnap.wallId,
    normal: fallbackSnap.normal,
  };
}

interface CircuitSpec {
  circuit: string;
  materialType: MepMaterialType;
  diameterMm: number;
  cableSectionMm2: number;
  dedicatedStar: boolean;
}

function resolveCircuitSpec(node: MepNode, room: Room | null): CircuitSpec {
  const existing = node.circuit?.trim();

  if (node.subtype === 'lan' || node.subtype === 'wifi_ap') {
    return {
      circuit: existing || 'D1 Dati/LAN',
      materialType: 'cable_lan_cat6',
      diameterMm: 20,
      cableSectionMm2: 0,
      dedicatedStar: true,
    };
  }

  if (node.subtype === 'tv_antenna') {
    return {
      circuit: existing || 'TV',
      materialType: 'cable_tv_coax',
      diameterMm: 20,
      cableSectionMm2: 0,
      dedicatedStar: true,
    };
  }

  if (node.subtype === 'induction_hob') {
    return {
      circuit: existing || 'I1 Induzione',
      materialType: 'cable_fs17_6_0',
      diameterMm: 25,
      cableSectionMm2: 6,
      dedicatedStar: true,
    };
  }

  if (node.subtype === 'ev_charger') {
    return {
      circuit: existing || 'EV1 Ricarica',
      materialType: 'cable_fs17_6_0',
      diameterMm: 25,
      cableSectionMm2: 6,
      dedicatedStar: true,
    };
  }

  if (node.subtype === 'appliance_point') {
    const labelText = `${node.label ?? ''} ${existing ?? ''}`.toLowerCase();
    const isLightAppliance = /frigo|frigorifero|cappa|microonde/i.test(labelText);
    return {
      circuit: existing || 'C1 Forza/Elettrodomestici',
      materialType: isLightAppliance ? 'cable_fs17_2_5' : 'cable_fs17_4_0',
      diameterMm: isLightAppliance ? 20 : 25,
      cableSectionMm2: isLightAppliance ? 2.5 : 4,
      dedicatedStar: true,
    };
  }

  if (
    node.subtype === 'light_point' ||
    node.subtype === 'switch' ||
    node.subtype === 'shutter_switch' ||
    node.subtype === 'thermostat' ||
    node.subtype === 'intercom'
  ) {
    const fallbackCircuit =
      node.subtype === 'shutter_switch'
        ? 'T1 Tapparelle'
        : node.subtype === 'thermostat'
          ? 'CLIMA'
          : node.subtype === 'intercom'
            ? 'CITOFONO'
            : 'L1 Luci';
    return {
      circuit: existing || fallbackCircuit,
      materialType: 'cable_fs17_1_5',
      diameterMm: 20,
      cableSectionMm2: 1.5,
      dedicatedStar: true,
    };
  }

  // Heavy-load / kitchen / utility appliances -> dedicated 4 mm² / Ø25 mm star line
  const isHeavyCircuit =
    (existing && /cucina|forza|c1|forno|induz|lavat/i.test(existing)) ||
    room?.type === 'kitchen' ||
    (room?.type === 'utility' && node.subtype === 'socket_503') ||
    (node.subtype === 'socket_503' && node.position.z >= 105);

  if (isHeavyCircuit) {
    return {
      circuit: existing || 'C1 Cucina/Forza',
      materialType: 'cable_fs17_4_0',
      diameterMm: 25,
      cableSectionMm2: 4,
      dedicatedStar: true,
    };
  }

  return {
    circuit: existing || 'P1 Prese',
    materialType: 'cable_fs17_2_5',
    diameterMm: 20,
    cableSectionMm2: 2.5,
    dedicatedStar: false,
  };
}

/**
 * Pure CEI 64-8 Electrical Auto-Routing Engine.
 * Preserves all user-created manual nodes and routes; replaces only `autoGenerated: true` items.
 */
export function generateElectricalAutoRoutes(
  floor: FloorLevel,
  options: ElectricalAutoRouteOptions,
): ElectricalAutoRouteResult {
  const warnings: string[] = [];
  const newNodes: MepNode[] = [];
  const newRoutes: MepRoute[] = [];
  const updatedNodeCircuits: Record<string, string> = {};

  // Include manual and furniture-generated electrical nodes; exclude routing-generated junction boxes/risers
  const manualElecNodes = floor.mepNodes.filter(
    (n) => n.layer === 'electrical' && !(n.autoGenerated && !n.sourceFurnitureId),
  );

  if (manualElecNodes.length === 0) {
    return {
      newNodes: [],
      newRoutes: [],
      updatedNodeCircuits: {},
      warnings: [
        'Nessun nodo elettrico presente sul piano attivo. Posiziona prima prese, punti luce o quadro (strumento N).',
      ],
      stats: {
        routesCreated: 0,
        junctionBoxesAdded: 0,
        daisyChainsCreated: 0,
        wallChaseMeters: 0,
        floorScreedMeters: 0,
        ceilingMeters: 0,
      },
    };
  }

  const wallById = new Map<string, Wall>();
  for (const w of floor.walls) wallById.set(w.id, w);

  const roomById = new Map<string, Room>();
  for (const r of floor.rooms) roomById.set(r.id, r);

  const avgCeilingCm =
    floor.rooms.length > 0
      ? Math.round(
          floor.rooms.reduce((s, r) => s + r.ceilingHeight, 0) / floor.rooms.length,
        )
      : 270;
  const runZ = options.profile === 'floor' ? 5 : Math.max(220, avgCeilingCm - 8);
  const jboxZ = options.profile === 'floor' ? 30 : Math.min(240, avgCeilingCm - 25);

  // 1. Locate main panel (or create Montante / Sotto-quadro on floors without a panel)
  let mainPanel = manualElecNodes.find((n) => n.subtype === 'panel') ?? null;
  const manualJboxes = manualElecNodes.filter((n) => n.subtype === 'junction_box');

  if (!mainPanel) {
    if (manualJboxes.length > 0) {
      mainPanel = manualJboxes[0]!;
      warnings.push(
        'Quadro Generale assente su questo piano: utilizzata la prima scatola di derivazione come nodo montante.',
      );
    } else if (options.suggestJunctionBoxes) {
      // Place an autoGenerated "Montante / Sotto-quadro" near hallway/stairs or node centroid
      const hallway = floor.rooms.find((r) => r.type === 'hallway') ?? null;
      const anchorPt = hallway
        ? computePolygonCentroid(hallway.points)
        : {
            x:
              manualElecNodes.reduce((s, n) => s + n.position.x, 0) /
              manualElecNodes.length,
            y:
              manualElecNodes.reduce((s, n) => s + n.position.y, 0) /
              manualElecNodes.length,
          };
      const spot = findCleanJunctionBoxSpot(
        anchorPt,
        hallway,
        floor.walls,
        floor.openings,
        150,
      );
      const riserNode: MepNode = {
        id: createId('mep'),
        layer: 'electrical',
        subtype: 'panel',
        label: 'Montante / Sotto-quadro',
        position: spot.position,
        wallId: spot.wallId,
        normal: spot.normal,
        circuit: 'QG',
        roomId: hallway?.id,
        autoGenerated: true,
      };
      newNodes.push(riserNode);
      mainPanel = riserNode;
      warnings.push(
        'Nessun Quadro Generale sul piano: aggiunto automaticamente un "Montante / Sotto-quadro" (spostabile o sostituibile con un QG manuale).',
      );
    } else {
      return {
        newNodes: [],
        newRoutes: [],
        updatedNodeCircuits: {},
        warnings: [
          'Quadro Generale assente su questo piano. Posiziona un Quadro Generale (o una Scatola di Derivazione principale) oppure attiva "Suggerisci scatole di derivazione".',
        ],
        stats: {
          routesCreated: 0,
          junctionBoxesAdded: 0,
          daisyChainsCreated: 0,
          wallChaseMeters: 0,
          floorScreedMeters: 0,
          ceilingMeters: 0,
        },
      };
    }
  }

  // Collect all load endpoints (everything except panel and junction_box)
  const loadNodes = manualElecNodes.filter(
    (n) => n.subtype !== 'panel' && n.subtype !== 'junction_box',
  );

  // 2. Gather existing junction boxes & suggest missing ones per room / distant cluster (> 400 cm)
  const hubs: MepNode[] = [...manualJboxes.filter((jb) => jb.id !== mainPanel!.id)];
  let junctionBoxesAdded = 0;

  if (options.suggestJunctionBoxes) {
    // Group loads by roomId (or '__free')
    const loadsByRoom = new Map<string, MepNode[]>();
    for (const node of loadNodes) {
      const resolvedRoom =
        (node.roomId ? roomById.get(node.roomId) : null) ??
        findRoomAtPoint(node.position, floor.rooms, node.normal);
      const key = resolvedRoom?.id ?? '__free';
      const arr = loadsByRoom.get(key);
      if (arr) arr.push(node);
      else loadsByRoom.set(key, [node]);
    }

    for (const [roomKey, roomLoads] of loadsByRoom.entries()) {
      if (roomLoads.length === 0) continue;
      const room = roomKey !== '__free' ? roomById.get(roomKey) ?? null : null;

      // Check if any existing hub (or main panel) is already inside this room or within 400 cm of all loads
      const allExistingHubs = [mainPanel, ...hubs];
      const maxDistToNearestHub = Math.max(
        ...roomLoads.map((ld) =>
          Math.min(...allExistingHubs.map((h) => distance2D(ld.position, h.position))),
        ),
      );
      const hasHubInRoom =
        room !== null &&
        allExistingHubs.some(
          (h) =>
            h.roomId === room.id ||
            findRoomAtPoint(h.position, [room], h.normal) !== null,
        );

      if (!hasHubInRoom && (roomLoads.length >= 2 || maxDistToNearestHub > 400)) {
        const centroid: Point2D = {
          x: roomLoads.reduce((s, n) => s + n.position.x, 0) / roomLoads.length,
          y: roomLoads.reduce((s, n) => s + n.position.y, 0) / roomLoads.length,
        };
        const spot = findCleanJunctionBoxSpot(
          centroid,
          room,
          floor.walls,
          floor.openings,
          jboxZ,
        );
        const jbNode: MepNode = {
          id: createId('mep'),
          layer: 'electrical',
          subtype: 'junction_box',
          label: room ? `Derivazione ${room.name}` : `Derivazione Auto ${junctionBoxesAdded + 1}`,
          position: spot.position,
          wallId: spot.wallId,
          normal: spot.normal,
          circuit: 'Dorsale',
          roomId: room?.id,
          autoGenerated: true,
        };
        newNodes.push(jbNode);
        hubs.push(jbNode);
        junctionBoxesAdded += 1;
      }
    }
  }

  // 3. Backbone MST: connect mainPanel -> all junction_box hubs (Ø25 or Ø32 mm)
  const backboneMaterial: MepMaterialType =
    options.backboneDiameterMm === 32 ? 'corrugated_pvc_32' : 'corrugated_pvc_25';
  const mstNodes: MepNode[] = [mainPanel, ...hubs];

  if (mstNodes.length >= 2) {
    const visited = new Set<string>([mainPanel.id]);
    while (visited.size < mstNodes.length) {
      let bestFrom: MepNode | null = null;
      let bestTo: MepNode | null = null;
      let bestDist = Infinity;

      for (const a of mstNodes) {
        if (!visited.has(a.id)) continue;
        for (const b of mstNodes) {
          if (visited.has(b.id)) continue;
          // Manhattan distance mirrors orthogonal conduit runs
          const d =
            Math.abs(a.position.x - b.position.x) +
            Math.abs(a.position.y - b.position.y);
          if (d < bestDist) {
            bestDist = d;
            bestFrom = a;
            bestTo = b;
          }
        }
      }

      if (!bestFrom || !bestTo) break;
      visited.add(bestTo.id);

      const pts = buildSmartOrthogonalPoints(
        bestFrom.position,
        bestTo.position,
        runZ,
        floor.walls,
      );
      newRoutes.push({
        id: createId('rte'),
        layer: 'electrical',
        materialType: backboneMaterial,
        diameterMm: options.backboneDiameterMm,
        points: pts,
        circuit: 'Dorsale QG',
        fromNodeId: bestFrom.id,
        toNodeId: bestTo.id,
        autoGenerated: true,
        routeZone: options.profile === 'floor' ? 'floor_screed' : 'ceiling',
        cableSectionMm2: 4,
      });
    }
  }

  // Helper to pick nearest hub (preferring hub in same room, otherwise nearest Manhattan distance)
  const allHubs = [mainPanel, ...hubs];
  const findNearestHub = (node: MepNode): MepNode => {
    const nodeRoom =
      (node.roomId ? roomById.get(node.roomId) : null) ??
      findRoomAtPoint(node.position, floor.rooms, node.normal);

    let best = mainPanel!;
    let bestScore = Infinity;
    for (const h of allHubs) {
      const dist =
        Math.abs(h.position.x - node.position.x) +
        Math.abs(h.position.y - node.position.y);
      const sameRoomBonus = nodeRoom && h.roomId === nodeRoom.id ? -250 : 0;
      const score = dist + sameRoomBonus;
      if (score < bestScore) {
        bestScore = score;
        best = h;
      }
    }
    return best;
  };

  // 4. Branch Routing: Circuit Assignment + Optional Entra-Esci (max 3 sockets on same wall <= 180 cm) + Star
  const handledNodeIds = new Set<string>();
  let daisyChainsCreated = 0;

  // Resolve specs for all load nodes
  const specsById = new Map<string, CircuitSpec>();
  for (const node of loadNodes) {
    const room =
      (node.roomId ? roomById.get(node.roomId) : null) ??
      findRoomAtPoint(node.position, floor.rooms, node.normal);
    const spec = resolveCircuitSpec(node, room);
    specsById.set(node.id, spec);
    if (!node.circuit) {
      updatedNodeCircuits[node.id] = spec.circuit;
    }
  }

  // 4a. Entra-esci chains for eligible standard sockets on the same wall & same Z
  if (options.enableDaisyChain) {
    const eligibleByWall = new Map<string, MepNode[]>();
    for (const node of loadNodes) {
      const spec = specsById.get(node.id)!;
      if (node.subtype === 'socket_503' && !spec.dedicatedStar && node.wallId) {
        const wallKey = `${node.wallId}__${Math.round(node.position.z / 10)}`;
        const arr = eligibleByWall.get(wallKey);
        if (arr) arr.push(node);
        else eligibleByWall.set(wallKey, [node]);
      }
    }

    for (const groupNodes of eligibleByWall.values()) {
      if (groupNodes.length < 2) continue;
      const wall = wallById.get(groupNodes[0]!.wallId!);
      if (!wall) continue;

      // Sort along wall axis
      const sorted = [...groupNodes].sort((a, b) => {
        const pa = projectPointOntoSegment(a.position, wall.start, wall.end);
        const pb = projectPointOntoSegment(b.position, wall.start, wall.end);
        return pa.offsetFromStart - pb.offsetFromStart;
      });

      // Partition into chains of max 3 sockets with adjacent distance <= 180 cm
      const chains: MepNode[][] = [];
      let currentChain: MepNode[] = [];
      for (const n of sorted) {
        const prev = currentChain[currentChain.length - 1];
        if (
          prev &&
          currentChain.length < 3 &&
          distance2D(prev.position, n.position) <= 180
        ) {
          currentChain.push(n);
        } else {
          if (currentChain.length > 0) chains.push(currentChain);
          currentChain = [n];
        }
      }
      if (currentChain.length > 0) chains.push(currentChain);

      for (const chain of chains) {
        if (chain.length < 2) continue;
        daisyChainsCreated += 1;

        // Connect consecutive sockets in the chain
        for (let i = 0; i < chain.length - 1; i++) {
          const a = chain[i]!;
          const b = chain[i + 1]!;
          const spec = specsById.get(a.id)!;
          const pts = buildSameWallLinkPoints(
            a,
            b,
            wall,
            floor.openings,
            options.profile,
            avgCeilingCm,
          );
          newRoutes.push({
            id: createId('rte'),
            layer: 'electrical',
            materialType: spec.materialType,
            diameterMm: spec.diameterMm,
            points: pts,
            circuit: spec.circuit,
            fromNodeId: a.id,
            toNodeId: b.id,
            autoGenerated: true,
            routeZone: 'wall_chase',
            cableSectionMm2: spec.cableSectionMm2,
          });
        }

        // Feed the chain from the nearest hub into the closest socket of the chain
        let bestEntry = chain[0]!;
        let bestHub = findNearestHub(bestEntry);
        let bestDist = Infinity;
        for (const n of chain) {
          const h = findNearestHub(n);
          const d = distance2D(n.position, h.position);
          if (d < bestDist) {
            bestDist = d;
            bestEntry = n;
            bestHub = h;
          }
        }
        const entrySpec = specsById.get(bestEntry.id)!;
        newRoutes.push({
          id: createId('rte'),
          layer: 'electrical',
          materialType: entrySpec.materialType,
          diameterMm: entrySpec.diameterMm,
          points: buildSmartOrthogonalPoints(
            bestHub.position,
            bestEntry.position,
            runZ,
            floor.walls,
          ),
          circuit: entrySpec.circuit,
          fromNodeId: bestHub.id,
          toNodeId: bestEntry.id,
          autoGenerated: true,
          routeZone: options.profile === 'floor' ? 'floor_screed' : 'ceiling',
          cableSectionMm2: entrySpec.cableSectionMm2,
        });

        for (const n of chain) handledNodeIds.add(n.id);
      }
    }
  }

  // 4b. Star branches for all remaining load nodes (induction direct to mainPanel, TV/LAN separate conduits, switches, lights, appliances, standalone sockets)
  for (const node of loadNodes) {
    if (handledNodeIds.has(node.id)) continue;
    const spec = specsById.get(node.id)!;
    // Induction hob and EV Wallbox always get direct dedicated home-run lines from the main panel;
    // LAN and TV run on their own separate dedicated conduits to the nearest hub/panel.
    const hub =
      node.subtype === 'induction_hob' || node.subtype === 'ev_charger'
        ? mainPanel!
        : findNearestHub(node);

    // Light points and ceiling Wi-Fi APs mounted on ceiling route cleanly via ceiling
    const isCeilingMounted =
      (node.subtype === 'light_point' || node.subtype === 'wifi_ap') && !node.wallId;
    const branchRunZ = isCeilingMounted
      ? Math.max(220, avgCeilingCm - 5)
      : runZ;

    const pts = buildSmartOrthogonalPoints(
      hub.position,
      node.position,
      branchRunZ,
      floor.walls,
    );

    newRoutes.push({
      id: createId('rte'),
      layer: 'electrical',
      materialType: spec.materialType,
      diameterMm: spec.diameterMm,
      points: pts,
      circuit: spec.circuit,
      fromNodeId: hub.id,
      toNodeId: node.id,
      autoGenerated: true,
      routeZone: isCeilingMounted
        ? 'ceiling'
        : options.profile === 'floor'
          ? 'floor_screed'
          : 'ceiling',
      cableSectionMm2: spec.cableSectionMm2,
    });
  }

  // 5. Compute zone length statistics
  let wallChaseCm = 0;
  let floorScreedCm = 0;
  let ceilingCm = 0;
  for (const r of newRoutes) {
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i]!;
      const b = r.points[i + 1]!;
      const len = distance3D(a, b);
      const zone = classifySegmentZone(a, b);
      if (zone === 'wall_chase') wallChaseCm += len;
      else if (zone === 'floor_screed') floorScreedCm += len;
      else ceilingCm += len;
    }
  }

  return {
    newNodes,
    newRoutes,
    updatedNodeCircuits,
    warnings,
    stats: {
      routesCreated: newRoutes.length,
      junctionBoxesAdded,
      daisyChainsCreated,
      wallChaseMeters: Math.round((wallChaseCm / 100) * 100) / 100,
      floorScreedMeters: Math.round((floorScreedCm / 100) * 100) / 100,
      ceilingMeters: Math.round((ceilingCm / 100) * 100) / 100,
    },
  };
}
