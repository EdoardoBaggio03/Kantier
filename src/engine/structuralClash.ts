import type {
  FloorLevel,
  KantierProject,
  MepNodeSubtype,
  Opening,
  Point2D,
  Wall,
} from '@/types/project';
import type { ComplianceIssue } from '@/types/compliance';
import { MEP_NODE_PRESETS } from '@/data/defaults';
import { resolveCanonicalPresetKey } from '@/data/furnitureCatalog';
import {
  projectPointOntoSegment,
  wallAngleRad,
  wallLength,
} from '@/engine/geometry';
import { isPointInPolygon } from '@/engine/mepRouting';
import { getFurnitureCorners2D } from '@/engine/ergonomics';

const DEEP_RECESSED_MEP_SUBTYPES = new Set<MepNodeSubtype>([
  'panel',
  'floor_manifold',
  'manifold',
  'drain_stack',
]);

const SINK_KEYS = new Set(['kitchen_sink', 'vanity_sink', 'laundry_sink']);

function isStructuralPillarOrPier(wall: Wall): boolean {
  if (wall.type !== 'load_bearing') return false;
  return wallLength(wall) <= 120 || wall.thickness >= 40;
}

function findHostWallForNode(
  pos: Point2D,
  wallId: string | undefined,
  walls: Wall[],
  wallById: Map<string, Wall>,
): Wall | null {
  if (wallId) {
    const direct = wallById.get(wallId);
    if (direct) return direct;
  }
  let best: Wall | null = null;
  let bestDist = Infinity;
  for (const w of walls) {
    const proj = projectPointOntoSegment(pos, w.start, w.end);
    const maxD = w.thickness / 2 + 8;
    if (proj.distance <= maxD && proj.distance < bestDist) {
      bestDist = proj.distance;
      best = w;
    }
  }
  return best;
}

function isPointInsideOpening2D(
  pt: Point2D,
  op: Opening,
  wall: Wall,
  marginAlongCm = 10,
  marginPerpCm = 12,
): boolean {
  const proj = projectPointOntoSegment(pt, wall.start, wall.end);
  if (proj.distance > wall.thickness / 2 + marginPerpCm) return false;
  const halfW = op.width / 2 + marginAlongCm;
  return Math.abs(proj.offsetFromStart - op.offsetFromStart) <= halfW;
}

function isPointInsideFloorFootprint(pt: Point2D, floor: FloorLevel): boolean {
  if (floor.slabOutline && floor.slabOutline.length >= 3) {
    if (isPointInPolygon(pt, floor.slabOutline)) return true;
  }
  for (const room of floor.rooms) {
    if (room.points.length >= 3 && isPointInPolygon(pt, room.points)) {
      return true;
    }
  }
  // Allow columns running inside or right along perimeter walls
  for (const wall of floor.walls) {
    const proj = projectPointOntoSegment(pt, wall.start, wall.end);
    if (proj.distance <= wall.thickness / 2 + 22) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates structural and architectural MEP clashes on a single floor:
 * 1. MEP nodes on structural pillars/piers (and deep recessed enclosures on load-bearing walls >= 30 cm).
 * 2. Window opening vs wall-hung cabinets/hoods (warning) and low-sill windows vs sinks/taps (info).
 */
export function evaluateFloorStructuralClashes(
  floor: FloorLevel,
  floorLabel: string,
): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];
  const tag = `[${floorLabel}] `;

  const wallById = new Map<string, Wall>();
  for (const w of floor.walls) wallById.set(w.id, w);

  // 1. MEP nodes on structural pillars / load-bearing deep recesses (selective to avoid false-positive noise)
  for (const node of floor.mepNodes) {
    // Skip ceiling-mounted fixtures without host wall
    if (
      !node.wallId &&
      (node.subtype === 'light_point' || node.subtype === 'wifi_ap') &&
      node.position.z >= 230
    ) {
      continue;
    }

    const hostWall = findHostWallForNode(node.position, node.wallId, floor.walls, wallById);
    if (!hostWall || hostWall.type !== 'load_bearing') continue;

    const presetLabel = MEP_NODE_PRESETS[node.subtype].label;
    if (isStructuralPillarOrPier(hostWall)) {
      issues.push({
        id: `clash_mep_pillar_${floor.id}_${node.id}`,
        standard: 'CLASH',
        category: 'clash',
        severity: 'warning',
        title: `${tag}Nodo MEP su pilastro/setto strutturale (${presetLabel})`,
        description: `"${node.label || presetLabel}" ricade su un elemento portante concentrato (${Math.round(wallLength(hostWall))}×${Math.round(hostWall.thickness)} cm). Evitare tracce nel cemento armato e prevedere controparete o spostamento.`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'mep_node', id: node.id },
      });
    } else if (
      DEEP_RECESSED_MEP_SUBTYPES.has(node.subtype) &&
      hostWall.thickness >= 30
    ) {
      issues.push({
        id: `clash_mep_loadbearing_${floor.id}_${node.id}`,
        standard: 'CLASH',
        category: 'clash',
        severity: 'warning',
        title: `${tag}Incasso profondo su muro portante (${presetLabel})`,
        description: `"${node.label || presetLabel}" è posizionato su muro portante da ${Math.round(hostWall.thickness)} cm. Evitare scassi profondi sulla muratura strutturale o prevedere controparete tecnica / installazione da parete.`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'mep_node', id: node.id },
      });
    }
  }

  // 2. Windows vs wall cabinets (warning) and low-sill windows vs sinks/mixers (info)
  const windows = floor.openings.filter((op) => op.type === 'window');
  if (windows.length > 0 && floor.furniture.length > 0) {
    for (const op of windows) {
      const wall = wallById.get(op.wallId);
      if (!wall) continue;

      const theta = wallAngleRad(wall);
      const ux = Math.cos(theta);
      const uy = Math.sin(theta);
      const nx = -uy;
      const ny = ux;
      const opStart = op.offsetFromStart - op.width / 2;
      const opEnd = op.offsetFromStart + op.width / 2;
      const winZMin = op.sillHeight;
      const winZMax = op.sillHeight + op.height;

      for (const item of floor.furniture) {
        const key = resolveCanonicalPresetKey(item.presetKey);
        const isWallCabinet =
          key === 'kitchen_wall_unit' ||
          key === 'kitchen_hood' ||
          (item.position.z >= 100 &&
            key !== 'bath_mirror' &&
            key !== 'towel_warmer' &&
            key !== 'ev_wallbox');
        const isSink = SINK_KEYS.has(key);
        if (!isWallCabinet && !isSink) continue;

        // Project furniture corners into host wall local coordinates
        const corners = getFurnitureCorners2D(item);
        let alongMin = Infinity;
        let alongMax = -Infinity;
        let minPerpAbs = Infinity;
        for (const pt of corners) {
          const dx = pt.x - wall.start.x;
          const dy = pt.y - wall.start.y;
          const along = dx * ux + dy * uy;
          const perp = Math.abs(dx * nx + dy * ny);
          if (along < alongMin) alongMin = along;
          if (along > alongMax) alongMax = along;
          if (perp < minPerpAbs) minPerpAbs = perp;
        }

        const horizOverlap = Math.min(alongMax, opEnd) - Math.max(alongMin, opStart);
        if (horizOverlap < 6) continue;

        const maxDistFromWallAxis = wall.thickness / 2 + (isWallCabinet ? 48 : 70);
        if (minPerpAbs > maxDistFromWallAxis) continue;

        const itemZMin = item.position.z;
        const itemZMax = item.position.z + item.dimensions.h;

        if (isWallCabinet && itemZMin < winZMax - 2 && itemZMax > winZMin + 2) {
          issues.push({
            id: `clash_win_cabinet_${floor.id}_${op.id}_${item.id}`,
            standard: 'CLASH',
            category: 'clash',
            severity: 'warning',
            title: `${tag}Finestra interferisce con "${item.name}"`,
            description: `"${item.name}" (quota Z ${Math.round(itemZMin)}–${Math.round(itemZMax)} cm) si sovrappone in pianta e altezza alla finestra (davanzale ${Math.round(winZMin)} cm, architrave ${Math.round(winZMax)} cm). Spostare il pensile o ridimensionare il vano.`,
            floorId: floor.id,
            floorLabel,
            target: { kind: 'furniture', id: item.id },
          });
        } else if (isSink && winZMin <= itemZMax + 30) {
          issues.push({
            id: `clash_win_sink_${floor.id}_${op.id}_${item.id}`,
            standard: 'CLASH',
            category: 'clash',
            severity: 'info',
            title: `${tag}Lavello sotto finestra: verificare miscelatore ("${item.name}")`,
            description: `La finestra ha davanzale a ${Math.round(winZMin)} cm sopra "${item.name}" (piano a ${Math.round(itemZMax)} cm). Verificare l'apertura dell'anta e prevedere un miscelatore abbattibile/sottofinestra.`,
            floorId: floor.id,
            floorLabel,
            target: { kind: 'furniture', id: item.id },
          });
        }
      }
    }
  }

  return issues;
}

/**
 * Multi-floor inter-level vertical drain stack projection check (warning, category 'clash').
 * Projects `drain_stack` nodes from each upper floor onto the floor directly below to detect
 * stacks landing inside a lower-floor door/window opening or outside the lower floor's footprint.
 */
export function evaluateInterFloorDrainStacks(
  project: KantierProject,
  getFloorLabel: (floor: FloorLevel, originalIndex: number) => string,
): ComplianceIssue[] {
  if (project.floors.length < 2) return [];

  const issues: ComplianceIssue[] = [];
  const indexed = project.floors.map((floor, idx) => ({
    floor,
    label: getFloorLabel(floor, idx),
  }));
  indexed.sort((a, b) => a.floor.elevationCm - b.floor.elevationCm);

  for (let i = 1; i < indexed.length; i++) {
    const upper = indexed[i]!;
    const lower = indexed[i - 1]!;
    const drainStacks = upper.floor.mepNodes.filter((n) => n.subtype === 'drain_stack');
    if (drainStacks.length === 0) continue;

    const lowerWallById = new Map<string, Wall>();
    for (const w of lower.floor.walls) lowerWallById.set(w.id, w);
    const lowerHasFootprint =
      lower.floor.rooms.length > 0 ||
      lower.floor.walls.length > 0 ||
      Boolean(lower.floor.slabOutline && lower.floor.slabOutline.length >= 3);

    for (const stack of drainStacks) {
      let hitOpening: Opening | null = null;
      for (const op of lower.floor.openings) {
        const w = lowerWallById.get(op.wallId);
        if (!w) continue;
        if (isPointInsideOpening2D(stack.position, op, w, 10, 14)) {
          hitOpening = op;
          break;
        }
      }

      if (hitOpening) {
        issues.push({
          id: `clash_drain_stack_opening_${upper.floor.id}_${stack.id}_${hitOpening.id}`,
          standard: 'CLASH',
          category: 'clash',
          severity: 'warning',
          title: `[${upper.label} → ${lower.label}] Colonna di scarico atterra su un'apertura`,
          description: `La colonna di scarico "${stack.label || 'Ø110'}" di ${upper.floor.name} proietta all'interno di una ${hitOpening.type === 'window' ? 'finestra' : 'porta'} al piano inferiore (${lower.floor.name}). Spostare la discesa lungo un muro pieno o cavedio.`,
          floorId: upper.floor.id,
          floorLabel: upper.label,
          target: { kind: 'mep_node', id: stack.id },
        });
        continue;
      }

      if (lowerHasFootprint && !isPointInsideFloorFootprint(stack.position, lower.floor)) {
        issues.push({
          id: `clash_drain_stack_outside_${upper.floor.id}_${stack.id}`,
          standard: 'CLASH',
          category: 'clash',
          severity: 'warning',
          title: `[${upper.label} → ${lower.label}] Colonna di scarico fuori perimetro inferiore`,
          description: `La colonna di scarico "${stack.label || 'Ø110'}" di ${upper.floor.name} cade fuori dal perimetro del piano inferiore (${lower.floor.name}). Verificare cavedio tecnico o spostamento della colonna.`,
          floorId: upper.floor.id,
          floorLabel: upper.label,
          target: { kind: 'mep_node', id: stack.id },
        });
      }
    }
  }

  return issues;
}
