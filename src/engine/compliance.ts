import type {
  FloorLevel,
  FurnitureItem,
  KantierProject,
  Opening,
  Point2D,
  Room,
  Wall,
} from '@/types/project';
import type { ComplianceCategory, ComplianceIssue } from '@/types/compliance';
import {
  computePolygonAreaSqm,
  projectPointOntoSegment,
  wallAngleRad,
} from '@/engine/geometry';
import {
  detectFurnitureClashes,
  detectMepClashes,
  findRoomAtPoint,
} from '@/engine/mepRouting';
import { evaluateFloorErgonomics } from '@/engine/ergonomics';
import {
  evaluateFloorStructuralClashes,
  evaluateInterFloorDrainStacks,
} from '@/engine/structuralClash';
import { isElementVisibleInPhase } from '@/engine/constructionPhase';

export function getIssueCategory(issue: ComplianceIssue): ComplianceCategory {
  if (issue.category) return issue.category;
  return issue.standard === 'CLASH' ? 'clash' : 'normative';
}

export function getFloorShortLabel(floor: FloorLevel, index: number): string {
  const lower = floor.name.toLowerCase();
  if (lower.includes('terra') || index === 0) return 'PT';
  if (lower.includes('primo') || index === 1) return 'P1';
  if (lower.includes('secondo') || index === 2) return 'P2';
  if (lower.includes('interrato') || lower.includes('seminterrato')) return 'S1';
  return `P${index}`;
}

interface CeiRoomRequirement {
  minSockets: number;
  minLights: number;
}

function getCeiLevel1Requirements(room: Room, areaSqm: number): CeiRoomRequirement {
  switch (room.type) {
    case 'kitchen':
      return { minSockets: 5, minLights: 2 };
    case 'bathroom':
      return { minSockets: 2, minLights: 2 };
    case 'hallway':
    case 'utility':
      return { minSockets: 1, minLights: 1 };
    case 'living':
    case 'bedroom':
    default:
      if (areaSqm > 20) return { minSockets: 5, minLights: 2 };
      if (areaSqm >= 12) return { minSockets: 4, minLights: 1 };
      return { minSockets: 3, minLights: 1 };
  }
}

function isOutdoorRoom(room: Room): boolean {
  return /\b(portic[oi]|terrazz[oi]|balcon[ei]|loggi[ae]|giardin[oi]|estern[oi])\b/i.test(
    room.name,
  );
}

/** 2D horizontal distance (cm) from a point to a rotated furniture item's footprint box. */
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

function getOpeningCenter2D(opening: Opening, wall: Wall): Point2D {
  const theta = wallAngleRad(wall);
  return {
    x: wall.start.x + Math.cos(theta) * opening.offsetFromStart,
    y: wall.start.y + Math.sin(theta) * opening.offsetFromStart,
  };
}

function distancePointToPolygonBoundary(pt: Point2D, polygon: Point2D[]): number {
  let minD = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (!a || !b) continue;
    const proj = projectPointOntoSegment(pt, a, b);
    if (proj.distance < minD) minD = proj.distance;
  }
  return minD;
}

function filterFloorForProposedCompliance(floor: FloorLevel): FloorLevel {
  const hasDemolished =
    floor.walls.some((w) => w.phase === 'demolish') ||
    floor.openings.some((op) => op.phase === 'demolish');
  if (!hasDemolished) return floor;
  const walls = floor.walls.filter((w) => isElementVisibleInPhase(w.phase, 'proposed'));
  const visibleWallIds = new Set(walls.map((w) => w.id));
  const openings = floor.openings.filter(
    (op) => visibleWallIds.has(op.wallId) && isElementVisibleInPhase(op.phase, 'proposed'),
  );
  return { ...floor, walls, openings };
}

function evaluateFloorCompliance(
  rawFloor: FloorLevel,
  floorLabel: string,
  includeFurnitureClashes: boolean,
  hasGas: boolean,
): ComplianceIssue[] {
  const floor = filterFloorForProposedCompliance(rawFloor);
  const issues: ComplianceIssue[] = [];
  const tag = `[${floorLabel}] `;

  // 0. Geometric clashes on this floor
  const clashes = detectMepClashes(floor, floorLabel);
  issues.push(...clashes.openingClashes);
  const floorHasGasElements =
    floor.mepNodes.some((n) => n.layer === 'gas') ||
    floor.mepRoutes.some((r) => r.layer === 'gas');
  if (hasGas || floorHasGasElements) {
    issues.push(...clashes.gasElectricalClashes);
  }

  if (includeFurnitureClashes && floor.furniture.length > 0) {
    const furnClashes = detectFurnitureClashes(floor, floorLabel);
    issues.push(...furnClashes.issues);
  }

  // 0b. Structural & window MEP clashes (warning / info only)
  issues.push(...evaluateFloorStructuralClashes(floor, floorLabel));

  // 0c. Residential ergonomics & clearance checks (warning / info only)
  if (floor.furniture.length > 0) {
    const ergo = evaluateFloorErgonomics(floor, floorLabel);
    issues.push(...ergo.issues);
  }

  const wallById = new Map<string, Wall>();
  for (const w of floor.walls) wallById.set(w.id, w);

  // Assign each glazed opening to at most ONE interior room (closest perimeter) to avoid double-counting at corners
  const glazedOpeningsByRoom = new Map<string, Opening[]>();
  const interiorRooms = floor.rooms.filter((r) => !isOutdoorRoom(r));
  for (const op of floor.openings) {
    if (op.type !== 'window' && op.type !== 'french_door') continue;
    const wall = wallById.get(op.wallId);
    if (!wall) continue;
    const center = getOpeningCenter2D(op, wall);
    const maxDist = wall.thickness / 2 + 28;
    let bestRoomId: string | null = null;
    let bestDist = Infinity;
    for (const r of interiorRooms) {
      const d = distancePointToPolygonBoundary(center, r.points);
      if (d <= maxDist && d < bestDist) {
        bestDist = d;
        bestRoomId = r.id;
      }
    }
    if (bestRoomId) {
      const list = glazedOpeningsByRoom.get(bestRoomId);
      if (list) list.push(op);
      else glazedOpeningsByRoom.set(bestRoomId, [op]);
    }
  }

  const wetFixtures = floor.furniture.filter((item) =>
    /shower|bath_tub|bathtub|vasca|doccia/i.test(`${item.presetKey ?? ''} ${item.name}`),
  );

  const nodesByRoom = new Map<string, typeof floor.mepNodes>();
  for (const node of floor.mepNodes) {
    const resolvedRoomId =
      node.roomId && floor.rooms.some((r) => r.id === node.roomId)
        ? node.roomId
        : findRoomAtPoint(node.position, floor.rooms, node.normal)?.id;

    if (resolvedRoomId) {
      const list = nodesByRoom.get(resolvedRoomId);
      if (list) list.push(node);
      else nodesByRoom.set(resolvedRoomId, [node]);
    }
  }

  // 1. DM 05/07/1975 — Heights, Areas, RAI
  for (const room of floor.rooms) {
    const areaSqm = computePolygonAreaSqm(room.points);
    const isHabitable =
      room.type === 'living' || room.type === 'kitchen' || room.type === 'bedroom';
    const minHeightCm = isHabitable ? 270 : 240;

    if (room.ceilingHeight < minHeightCm) {
      issues.push({
        id: `dm75_height_${floor.id}_${room.id}`,
        standard: 'DM 05/07/1975',
        severity: 'error',
        title: `${tag}Altezza interna insufficiente in "${room.name}"`,
        description: `Altezza netta impostata a ${(room.ceilingHeight / 100).toFixed(2)} m. Il DM 05/07/1975 richiede almeno ${(minHeightCm / 100).toFixed(2)} m per ${isHabitable ? 'locali abitabili' : 'bagni, corridoi e ripostigli'}.`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'room', id: room.id },
      });
    } else {
      issues.push({
        id: `dm75_height_ok_${floor.id}_${room.id}`,
        standard: 'DM 05/07/1975',
        severity: 'ok',
        title: `${tag}Altezza interna conforme in "${room.name}"`,
        description: `Altezza ${(room.ceilingHeight / 100).toFixed(2)} m >= minimo ${(minHeightCm / 100).toFixed(2)} m.`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'room', id: room.id },
      });
    }

    if (room.type === 'living') {
      if (areaSqm < 14) {
        issues.push({
          id: `dm75_area_${floor.id}_${room.id}`,
          standard: 'DM 05/07/1975',
          severity: 'error',
          title: `${tag}Superficie soggiorno sotto minimo in "${room.name}"`,
          description: `Superficie attuale ${areaSqm.toFixed(2)} mq (< 14,00 mq minimi previsti dal DM 05/07/1975 per il soggiorno).`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'room', id: room.id },
        });
      } else {
        issues.push({
          id: `dm75_area_ok_${floor.id}_${room.id}`,
          standard: 'DM 05/07/1975',
          severity: 'ok',
          title: `${tag}Superficie soggiorno conforme in "${room.name}"`,
          description: `Superficie ${areaSqm.toFixed(2)} mq >= 14,00 mq.`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'room', id: room.id },
        });
      }
    } else if (room.type === 'bedroom') {
      if (areaSqm < 9) {
        issues.push({
          id: `dm75_area_${floor.id}_${room.id}`,
          standard: 'DM 05/07/1975',
          severity: 'error',
          title: `${tag}Superficie camera sotto minimo in "${room.name}"`,
          description: `Superficie attuale ${areaSqm.toFixed(2)} mq. Minimo 9,00 mq per camera singola e 14,00 mq per camera matrimoniale.`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'room', id: room.id },
        });
      } else if (areaSqm < 14) {
        issues.push({
          id: `dm75_area_single_${floor.id}_${room.id}`,
          standard: 'DM 05/07/1975',
          severity: 'ok',
          title: `${tag}Superficie idonea a camera singola in "${room.name}"`,
          description: `Superficie ${areaSqm.toFixed(2)} mq (>= 9,00 mq per singola; servono almeno 14,00 mq per matrimoniale).`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'room', id: room.id },
        });
      } else {
        issues.push({
          id: `dm75_area_double_${floor.id}_${room.id}`,
          standard: 'DM 05/07/1975',
          severity: 'ok',
          title: `${tag}Superficie idonea a camera matrimoniale in "${room.name}"`,
          description: `Superficie ${areaSqm.toFixed(2)} mq >= 14,00 mq.`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'room', id: room.id },
        });
      }
    }

    if (isHabitable && areaSqm > 0.5) {
      const roomGlazed = glazedOpeningsByRoom.get(room.id) ?? [];
      let glazedAreaSqm = 0;
      const windowCount = roomGlazed.length;

      for (const op of roomGlazed) {
        glazedAreaSqm += (op.width / 100) * (op.height / 100);
      }

      const rai = glazedAreaSqm / areaSqm;
      const requiredAreaSqm = areaSqm / 8;

      if (windowCount === 0) {
        issues.push({
          id: `dm75_rai_none_${floor.id}_${room.id}`,
          standard: 'DM 05/07/1975',
          severity: 'warning',
          title: `${tag}Nessuna finestra rilevata sul perimetro di "${room.name}"`,
          description: `Impossibile verificare il Rapporto Aeroilluminante (RAI >= 1/8, richiesti almeno ${requiredAreaSqm.toFixed(2)} mq di superficie finestrata).`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'room', id: room.id },
        });
      } else if (rai < 0.125) {
        issues.push({
          id: `dm75_rai_low_${floor.id}_${room.id}`,
          standard: 'DM 05/07/1975',
          severity: 'error',
          title: `${tag}Rapporto Aeroilluminante (RAI) insufficiente in "${room.name}"`,
          description: `Superficie finestrata ${glazedAreaSqm.toFixed(2)} mq su ${areaSqm.toFixed(2)} mq (RAI = ${(rai * 100).toFixed(1)}% < 12,5% = 1/8).`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'room', id: room.id },
        });
      } else {
        issues.push({
          id: `dm75_rai_ok_${floor.id}_${room.id}`,
          standard: 'DM 05/07/1975',
          severity: 'ok',
          title: `${tag}Rapporto Aeroilluminante (RAI) conforme in "${room.name}"`,
          description: `${windowCount} aperture vetrate (${glazedAreaSqm.toFixed(2)} mq) su ${areaSqm.toFixed(2)} mq → RAI ${(rai * 100).toFixed(1)}% (>= 12,5% / 1/8).`,
          floorId: floor.id,
          floorLabel,
          target: { kind: 'room', id: room.id },
        });
      }
    }

    // 2. CEI 64-8 per-room Level 1 endowments & Bathroom Zones (indoor rooms only)
    if (isOutdoorRoom(room)) continue;

    const req = getCeiLevel1Requirements(room, areaSqm);
    const roomNodes = nodesByRoom.get(room.id) ?? [];
    const sockets = roomNodes.filter(
      (n) =>
        n.subtype === 'socket_503' ||
        n.subtype === 'appliance_point' ||
        n.subtype === 'induction_hob',
    );
    const lights = roomNodes.filter((n) => n.subtype === 'light_point');

    if (sockets.length < req.minSockets) {
      issues.push({
        id: `cei_sockets_${floor.id}_${room.id}`,
        standard: 'CEI 64-8',
        severity: 'warning',
        title: `${tag}Dotazione prese sotto Livello 1 in "${room.name}"`,
        description: `Presenti ${sockets.length} prese/punti utenza su almeno ${req.minSockets} consigliati dalla CEI 64-8 (Livello 1) per ${room.name} (${areaSqm.toFixed(1)} mq).`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'room', id: room.id },
      });
    } else {
      issues.push({
        id: `cei_sockets_ok_${floor.id}_${room.id}`,
        standard: 'CEI 64-8',
        severity: 'ok',
        title: `${tag}Dotazione prese Livello 1 soddisfatta in "${room.name}"`,
        description: `${sockets.length} prese/punti utenza presenti (minimo orientativo: ${req.minSockets}).`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'room', id: room.id },
      });
    }

    if (lights.length < req.minLights) {
      issues.push({
        id: `cei_lights_${floor.id}_${room.id}`,
        standard: 'CEI 64-8',
        severity: 'warning',
        title: `${tag}Punti luce sotto Livello 1 in "${room.name}"`,
        description: `Presenti ${lights.length} punti luce su almeno ${req.minLights} consigliati per "${room.name}".`,
        floorId: floor.id,
        floorLabel,
        target: { kind: 'room', id: room.id },
      });
    }

    if (room.type === 'bathroom') {
      const bathroomElec = roomNodes.filter(
        (n) => n.subtype === 'socket_503' || n.subtype === 'switch',
      );
      if (bathroomElec.length > 0) {
        const roomWet = wetFixtures.filter(
          (w) => findRoomAtPoint(w.position, [room]) !== null,
        );
        let closeNode: (typeof bathroomElec)[number] | undefined;
        let closeDistCm = Infinity;
        for (const n of bathroomElec) {
          for (const w of roomWet) {
            const d = distancePointToFurniture2D(n.position, w);
            if (d < 60 && d < closeDistCm) {
              closeDistCm = d;
              closeNode = n;
            }
          }
        }

        if (closeNode) {
          issues.push({
            id: `cei_bath_zones_${floor.id}_${room.id}`,
            standard: 'CEI 64-8',
            severity: 'warning',
            title: `${tag}Punto elettrico in Zona 0/1/2 nel bagno "${room.name}"`,
            description: `Nodo "${closeNode.label || closeNode.subtype}" a ${Math.round(closeDistCm)} cm (< 60 cm) dal bordo doccia/vasca. Allontanare fuori Zona 2 e proteggere con differenziale Idn <= 30 mA (CEI 64-8 sez. 701).`,
            floorId: floor.id,
            floorLabel,
            target: { kind: 'mep_node', id: closeNode.id },
          });
        } else {
          issues.push({
            id: `cei_bath_zones_${floor.id}_${room.id}`,
            standard: 'CEI 64-8',
            severity: 'info',
            title: `${tag}Promemoria Zone 0, 1, 2 nel locale bagno "${room.name}"`,
            description: `Presenti ${bathroomElec.length} punti elettrici in bagno a distanza >= 60 cm da doccia/vasca. Verificare in cantiere protezione differenziale Idn <= 30 mA (CEI 64-8 sez. 701).`,
            floorId: floor.id,
            floorLabel,
            target: { kind: 'room', id: room.id },
          });
        }
      }
    }
  }

  return issues;
}

/**
 * Pure real-time Italian regulatory compliance evaluator across ALL floors of the house.
 */
export function evaluateCompliance(
  project: KantierProject,
  options?: { includeFurnitureClashes?: boolean },
): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];
  const includeFurnitureClashes = options?.includeFurnitureClashes ?? true;
  const hasGas = project.meta.hasGas === true;

  // Per-floor checks
  project.floors.forEach((floor, idx) => {
    const label = getFloorShortLabel(floor, idx);
    issues.push(...evaluateFloorCompliance(floor, label, includeFurnitureClashes, hasGas));
  });

  // Inter-floor vertical drain stack clash checks (multi-floor projects)
  issues.push(...evaluateInterFloorDrainStacks(project, getFloorShortLabel));

  // Building-wide electrical panel & circuit separation checks (CEI 64-8)
  const allElecNodes = project.floors.flatMap((f, idx) =>
    f.mepNodes
      .filter((n) => n.layer === 'electrical')
      .map((n) => ({ node: n, floorId: f.id, floorLabel: getFloorShortLabel(f, idx) })),
  );
  const allElecRoutes = project.floors.flatMap((f) =>
    f.mepRoutes.filter((r) => r.layer === 'electrical'),
  );
  const panels = allElecNodes.filter((e) => e.node.subtype === 'panel');

  if (allElecNodes.length > 0 || allElecRoutes.length > 0) {
    if (panels.length === 0) {
      issues.push({
        id: 'cei_missing_panel',
        standard: 'CEI 64-8',
        severity: 'error',
        title: 'Quadro Generale Elettrico assente nell\'edificio',
        description:
          'Sono presenti elementi elettrici ma nessun Quadro Generale (QG). Inserire un nodo "Quadro Generale" (quota standard 150 cm) per la distribuzione dei circuiti.',
      });
    } else {
      const firstPanel = panels[0]!;
      issues.push({
        id: 'cei_panel_ok',
        standard: 'CEI 64-8',
        severity: 'ok',
        title: `[${firstPanel.floorLabel}] Quadro Generale Elettrico presente`,
        description: `Rilevato Quadro Generale (${panels.length} unità) a servizio dell'edificio.`,
        floorId: firstPanel.floorId,
        floorLabel: firstPanel.floorLabel,
        target: { kind: 'mep_node', id: firstPanel.node.id },
      });
    }

    const distinctCircuits = new Set<string>();
    for (const e of allElecNodes) {
      const c = e.node.circuit?.trim();
      if (c && c.toUpperCase() !== 'QG') distinctCircuits.add(c.toUpperCase());
    }
    for (const r of allElecRoutes) {
      const c = r.circuit?.trim();
      if (c) distinctCircuits.add(c.toUpperCase());
    }

    if (distinctCircuits.size < 2) {
      issues.push({
        id: 'cei_circuit_separation',
        standard: 'CEI 64-8',
        severity: 'warning',
        title: 'Separazione circuiti elettrici da completare',
        description:
          'La CEI 64-8 Cap. 37 prevede la suddivisione su almeno due circuiti distinti (es. L1 Luci e P1 Prese / C1 Cucina) con protezioni differenziali dedicate.',
      });
    } else {
      issues.push({
        id: 'cei_circuit_separation_ok',
        standard: 'CEI 64-8',
        severity: 'ok',
        title: `Separazione circuiti rilevata (${distinctCircuits.size} circuiti)`,
        description: `Circuiti attivi: ${Array.from(distinctCircuits).join(', ')}.`,
      });
    }
  }

  // CEI 64-8: Dedicated Induction Hob Line check (all-electric kitchen safety)
  const hobFurniture = project.floors.flatMap((f, idx) =>
    f.furniture
      .filter((item) => item.presetKey === 'kitchen_hob')
      .map((item) => ({ item, floorId: f.id, floorLabel: getFloorShortLabel(f, idx) })),
  );
  const inductionNodes = project.floors.flatMap((f, idx) =>
    f.mepNodes
      .filter((n) => n.subtype === 'induction_hob')
      .map((node) => ({ node, floorId: f.id, floorLabel: getFloorShortLabel(f, idx) })),
  );

  if (hobFurniture.length > 0 && inductionNodes.length === 0) {
    const first = hobFurniture[0]!;
    issues.push({
      id: 'cei_induction_missing_node',
      standard: 'CEI 64-8',
      severity: 'warning',
      title: `[${first.floorLabel}] Piano a induzione privo di linea dedicata 6 mm²`,
      description:
        'È presente un piano cottura a induzione ma nessun nodo "Attacco Piano Induzione (6 mm²)". La CEI 64-8 raccomanda una linea dedicata dal Quadro Generale con protezione magnetotermica dedicata (es. 25A/32A).',
      floorId: first.floorId,
      floorLabel: first.floorLabel,
      target: { kind: 'furniture', id: first.item.id },
    });
  } else if (inductionNodes.length > 0) {
    const isDedicatedPowerCircuit = (circuit: string | undefined): boolean => {
      const trimmed = circuit?.trim() ?? '';
      if (!trimmed) return false;
      if (/^(p1|l1|d1|tv|citofono|clima|t1)\b/i.test(trimmed)) return false;
      return /induz|i1|forza|c1|dedicat|6\s*mm|cottura|forno/i.test(trimmed);
    };
    const invalidNode = inductionNodes.find((entry) => !isDedicatedPowerCircuit(entry.node.circuit));
    const targetNode = invalidNode ?? inductionNodes[0]!;
    const isDedicated = !invalidNode;
    const circuitLabel = targetNode.node.circuit?.trim() || 'non assegnato';

    issues.push({
      id: 'cei_induction_dedicated_check',
      standard: 'CEI 64-8',
      severity: isDedicated ? 'ok' : 'warning',
      title: isDedicated
        ? `[${targetNode.floorLabel}] Linea dedicata piano a induzione predisposta`
        : `[${targetNode.floorLabel}] Piano a induzione senza circuito forza dedicato`,
      description: isDedicated
        ? `Attacco induzione configurato su circuito dedicato (${circuitLabel}, 6 mm²).`
        : `Il nodo induzione ha circuito "${circuitLabel}". Assegnare un circuito forza dedicato (es. "I1 Induzione", 6 mm²) distinto da luci (L1) e prese generiche (P1).`,
      floorId: targetNode.floorId,
      floorLabel: targetNode.floorLabel,
      target: { kind: 'mep_node', id: targetNode.node.id },
    });
  }

  // Building-wide UNI 7129 Gas checks
  const allGasNodes = project.floors.flatMap((f, idx) =>
    f.mepNodes
      .filter((n) => n.layer === 'gas')
      .map((n) => ({ node: n, floorId: f.id, floorLabel: getFloorShortLabel(f, idx) })),
  );
  const allGasRoutes = project.floors.flatMap((f) =>
    f.mepRoutes.filter((r) => r.layer === 'gas'),
  );
  const allBoilers = project.floors.flatMap((f, idx) =>
    f.mepNodes
      .filter((n) => n.subtype === 'boiler')
      .map((n) => ({ node: n, floorId: f.id, floorLabel: getFloorShortLabel(f, idx) })),
  );

  if (!hasGas) {
    if (allGasNodes.length > 0 || allGasRoutes.length > 0 || allBoilers.length > 0) {
      const firstOffender = allGasNodes[0] ?? allBoilers[0];
      issues.push({
        id: 'uni7129_gas_in_all_electric',
        standard: 'UNI 7129',
        severity: 'warning',
        title: 'Elementi gas o caldaia presenti con modalità Tutto Elettrico',
        description: `Il progetto è impostato senza gas (hasGas = false), ma risultano ${allGasNodes.length} nodi gas, ${allGasRoutes.length} tubazioni gas e ${allBoilers.length} caldaie. Rimuovere tali elementi oppure attivare l'impianto gas per applicare le verifiche UNI 7129.`,
        floorId: firstOffender?.floorId,
        floorLabel: firstOffender?.floorLabel,
        target: firstOffender ? { kind: 'mep_node', id: firstOffender.node.id } : undefined,
      });
    } else {
      issues.push({
        id: 'uni7129_all_electric_ok',
        standard: 'UNI 7129',
        severity: 'ok',
        title: 'Impianto tutto elettrico: nessun allacciamento gas',
        description:
          'Modalità Tutto Elettrico attiva (hasGas = false). Le prescrizioni UNI 7129 per impianti gas non si applicano; verifica la potenza contrattuale e le linee dedicate (induzione, pompa di calore).',
      });
    }
  } else {
    const allValves = allGasNodes.filter((g) => g.node.subtype === 'gas_valve');

    if (allGasNodes.length > 0 || allGasRoutes.length > 0 || allBoilers.length > 0) {
      if (allValves.length === 0) {
        const b = allBoilers[0];
        issues.push({
          id: 'uni7129_missing_valve',
          standard: 'UNI 7129',
          severity: 'error',
          title: 'Valvola di intercettazione gas assente',
          description:
            'In presenza di caldaia o impianto gas, la UNI 7129 prescrive una valvola di intercettazione manuale accessibile in prossimità di ciascun apparecchio utilizzatore.',
          floorId: b?.floorId,
          floorLabel: b?.floorLabel,
          target: b ? { kind: 'mep_node', id: b.node.id } : undefined,
        });
      } else {
        const v = allValves[0]!;
        issues.push({
          id: 'uni7129_valve_ok',
          standard: 'UNI 7129',
          severity: 'ok',
          title: `[${v.floorLabel}] Valvola di intercettazione gas presente (${allValves.length})`,
          description:
            'Verificare in cantiere che ogni valvola sia facilmente accessibile a monte del collegamento flessibile.',
          floorId: v.floorId,
          floorLabel: v.floorLabel,
          target: { kind: 'mep_node', id: v.node.id },
        });
      }

      issues.push({
        id: 'uni7129_ventilation_general',
        standard: 'UNI 7129',
        severity: 'warning',
        title: 'Verifica ventilazione e areazione locali con apparecchi a gas',
        description:
          'Assicurarsi secondo UNI 7129-2 che i locali con caldaia o piano cottura a gas dispongano dei fori permanenti di ventilazione verso l\'esterno e cappa di areazione.',
      });
    }
  }

  return issues;
}

export interface ComplianceSummary {
  errors: number;
  warnings: number;
  info: number;
  ok: number;
}

export function summarizeCompliance(issues: ComplianceIssue[]): ComplianceSummary {
  let errors = 0;
  let warnings = 0;
  let info = 0;
  let ok = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') errors += 1;
    else if (issue.severity === 'warning') warnings += 1;
    else if (issue.severity === 'info') info += 1;
    else ok += 1;
  }
  return { errors, warnings, info, ok };
}
