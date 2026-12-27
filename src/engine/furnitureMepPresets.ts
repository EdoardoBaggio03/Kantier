import type { FloorLevel, FurnitureItem, MepNode, MepNodeSubtype, Point2D } from '@/types/project';
import { MEP_NODE_PRESETS } from '@/data/defaults';
import { resolveCanonicalPresetKey } from '@/data/furnitureCatalog';
import { distance2D } from '@/engine/geometry';
import { findRoomAtPoint, snapMepNodeToWall } from '@/engine/mepRouting';

interface MepAttachmentSpec {
  subtype: MepNodeSubtype;
  zCm: number;
  /** Lateral offset along furniture local X axis (cm, 0 = center) */
  offsetXCm: number;
  /** 'wall' snaps to nearest wall behind furniture; 'floor' stays at furniture center */
  mount: 'wall' | 'floor';
  circuit?: string;
  label?: string;
}

const DUPLICATE_RADIUS_CM = 25;

/**
 * Standard Italian residential MEP attachment mapping per technical furniture preset.
 */
function getSpecsForFurniture(item: FurnitureItem): MepAttachmentSpec[] {
  const key = resolveCanonicalPresetKey(item.presetKey);
  const nameLower = item.name.toLowerCase();

  // EV Wallbox charger -> dedicated 6/10 mm² EV1 line directly from main panel
  if (key === 'ev_wallbox' || nameLower.includes('wallbox') || nameLower.includes('ricarica')) {
    return [
      {
        subtype: 'ev_charger',
        zCm: 120,
        offsetXCm: 0,
        mount: 'wall',
        circuit: 'EV1 Ricarica',
        label: 'Wallbox EV (6/10 mm²)',
      },
    ];
  }

  // PC Workstation / Desks -> 2× socket_503 (spaced 40 cm) + 1× LAN at Z=30
  if (
    key === 'pc_workstation' ||
    key === 'desk' ||
    key === 'desk_l' ||
    nameLower.includes('computer') ||
    nameLower.includes('scrivania')
  ) {
    return [
      {
        subtype: 'socket_503',
        zCm: 30,
        offsetXCm: -20,
        mount: 'wall',
        circuit: 'P1 Prese',
        label: 'Presa 503 PC SX',
      },
      {
        subtype: 'lan',
        zCm: 30,
        offsetXCm: 0,
        mount: 'wall',
        circuit: 'D1 Dati/LAN',
        label: 'Presa LAN Scrivania',
      },
      {
        subtype: 'socket_503',
        zCm: 30,
        offsetXCm: 20,
        mount: 'wall',
        circuit: 'P1 Prese',
        label: 'Presa 503 PC DX',
      },
    ];
  }

  // Standalone wall-mounted TV -> TV + LAN + 503 at Z=110 cm
  if (key === 'tv_standalone' || (nameLower.includes('televisione') && !nameLower.includes('mobile'))) {
    return [
      {
        subtype: 'tv_antenna',
        zCm: 110,
        offsetXCm: -18,
        mount: 'wall',
        circuit: 'TV',
        label: 'Presa TV parete',
      },
      {
        subtype: 'lan',
        zCm: 110,
        offsetXCm: 0,
        mount: 'wall',
        circuit: 'D1 Dati/LAN',
        label: 'Presa LAN TV',
      },
      {
        subtype: 'socket_503',
        zCm: 110,
        offsetXCm: 18,
        mount: 'wall',
        circuit: 'P1 Prese',
        label: 'Presa 503 TV',
      },
    ];
  }

  // TV Unit (low console / console + integrated TV) -> TV + LAN + 503 at Z=50 cm
  if (key === 'tv_unit' || key === 'tv_unit_with_tv' || nameLower.includes('mobile tv')) {
    return [
      {
        subtype: 'tv_antenna',
        zCm: 50,
        offsetXCm: -18,
        mount: 'wall',
        circuit: 'TV',
        label: 'Presa TV',
      },
      {
        subtype: 'lan',
        zCm: 50,
        offsetXCm: 0,
        mount: 'wall',
        circuit: 'D1 Dati/LAN',
        label: 'Presa LAN TV',
      },
      {
        subtype: 'socket_503',
        zCm: 50,
        offsetXCm: 18,
        mount: 'wall',
        circuit: 'P1 Prese',
        label: 'Presa 503 TV',
      },
    ];
  }

  // Stacked Laundry Tower (Washer + Dryer) -> cold water + drain + 2× dedicated appliance points (spaced 30 cm)
  if (key === 'laundry_tower' || (nameLower.includes('lavatrice') && nameLower.includes('asciug'))) {
    return [
      { subtype: 'water_cold', zCm: 60, offsetXCm: -12, mount: 'wall', label: 'Rubinetto lavatrice' },
      { subtype: 'drain', zCm: 60, offsetXCm: 12, mount: 'wall', label: 'Scarico lavatrice' },
      {
        subtype: 'appliance_point',
        zCm: 110,
        offsetXCm: -15,
        mount: 'wall',
        circuit: 'C1 Forza/Elettrodomestici',
        label: 'Presa lavatrice',
      },
      {
        subtype: 'appliance_point',
        zCm: 110,
        offsetXCm: 15,
        mount: 'wall',
        circuit: 'C1 Forza/Elettrodomestici',
        label: 'Presa asciugatrice',
      },
    ];
  }

  // Bathroom LED Mirror -> wall light point above mirror (Z = 195 cm)
  if (key === 'bath_mirror' || nameLower.includes('specchiera')) {
    return [
      {
        subtype: 'light_point',
        zCm: 195,
        offsetXCm: 0,
        mount: 'wall',
        circuit: 'L1 Luci',
        label: 'Luce specchiera bagno',
      },
    ];
  }

  // Kitchen sink / bathroom vanity / laundry sink
  if (
    key === 'kitchen_sink' ||
    key === 'vanity_sink' ||
    key === 'laundry_sink' ||
    nameLower.includes('lavello') ||
    nameLower.includes('lavabo') ||
    nameLower.includes('pilozzo')
  ) {
    return [
      { subtype: 'water_cold', zCm: 55, offsetXCm: 10, mount: 'wall', label: 'Acqua fredda' },
      { subtype: 'water_hot', zCm: 55, offsetXCm: -10, mount: 'wall', label: 'Acqua calda' },
      { subtype: 'drain', zCm: 50, offsetXCm: 0, mount: 'wall', label: 'Scarico lavello' },
    ];
  }

  // Shower / Bathtub
  if (
    key === 'shower_box' ||
    key === 'shower_walkin' ||
    key.startsWith('shower_') ||
    key === 'bathtub' ||
    nameLower.includes('doccia') ||
    nameLower.includes('vasca')
  ) {
    return [
      { subtype: 'water_cold', zCm: 110, offsetXCm: 8, mount: 'wall', label: 'Fredda miscelatore' },
      { subtype: 'water_hot', zCm: 110, offsetXCm: -8, mount: 'wall', label: 'Calda miscelatore' },
      { subtype: 'drain', zCm: 0, offsetXCm: 0, mount: 'floor', label: 'Piletta scarico' },
    ];
  }

  // WC
  if (key === 'wc' || /\bwc\b/.test(nameLower)) {
    return [
      { subtype: 'water_cold', zCm: 35, offsetXCm: 12, mount: 'wall', label: 'Carico cassetta WC' },
      { subtype: 'drain', zCm: 18, offsetXCm: 0, mount: 'wall', label: 'Scarico WC Ø110' },
    ];
  }

  // Bidet
  if (key === 'bidet' || nameLower.includes('bidet')) {
    return [
      { subtype: 'water_cold', zCm: 20, offsetXCm: 8, mount: 'wall', label: 'Fredda bidet' },
      { subtype: 'water_hot', zCm: 20, offsetXCm: -8, mount: 'wall', label: 'Calda bidet' },
      { subtype: 'drain', zCm: 15, offsetXCm: 0, mount: 'wall', label: 'Scarico bidet' },
    ];
  }

  // Washing machine
  if (key === 'washing_machine' || nameLower.includes('lavatrice')) {
    return [
      { subtype: 'water_cold', zCm: 60, offsetXCm: -12, mount: 'wall', label: 'Rubinetto lavatrice' },
      { subtype: 'drain', zCm: 60, offsetXCm: 0, mount: 'wall', label: 'Scarico lavatrice' },
      {
        subtype: 'appliance_point',
        zCm: 110,
        offsetXCm: 14,
        mount: 'wall',
        circuit: 'C1 Forza/Elettrodomestici',
        label: 'Presa lavatrice',
      },
    ];
  }

  // Dishwasher
  if (key === 'kitchen_dishwasher' || nameLower.includes('lavastoviglie')) {
    return [
      { subtype: 'water_cold', zCm: 50, offsetXCm: -12, mount: 'wall', label: 'Carico lavastoviglie' },
      { subtype: 'drain', zCm: 50, offsetXCm: 0, mount: 'wall', label: 'Scarico lavastoviglie' },
      {
        subtype: 'appliance_point',
        zCm: 50,
        offsetXCm: 14,
        mount: 'wall',
        circuit: 'C1 Forza/Elettrodomestici',
        label: 'Presa lavastoviglie',
      },
    ];
  }

  // Induction hob
  if (key === 'kitchen_hob' || nameLower.includes('induzione') || nameLower.includes('piano cottura')) {
    return [
      {
        subtype: 'induction_hob',
        zCm: 60,
        offsetXCm: 0,
        mount: 'wall',
        circuit: 'I1 Induzione',
        label: 'Attacco piano induzione',
      },
    ];
  }

  // Oven / Oven column
  if (key === 'kitchen_oven' || nameLower.includes('forno')) {
    return [
      {
        subtype: 'appliance_point',
        zCm: 60,
        offsetXCm: 0,
        mount: 'wall',
        circuit: 'C1 Forza/Elettrodomestici',
        label: 'Presa forno',
      },
    ];
  }

  // Fridge
  if (key === 'kitchen_fridge' || nameLower.includes('frigo')) {
    return [
      {
        subtype: 'appliance_point',
        zCm: 50,
        offsetXCm: 0,
        mount: 'wall',
        circuit: 'C1 Forza/Elettrodomestici',
        label: 'Presa frigorifero',
      },
    ];
  }

  // Dryer
  if (key === 'dryer' || nameLower.includes('asciugatrice')) {
    return [
      {
        subtype: 'appliance_point',
        zCm: 110,
        offsetXCm: 0,
        mount: 'wall',
        circuit: 'C1 Forza/Elettrodomestici',
        label: 'Presa asciugatrice',
      },
    ];
  }

  return [];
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

export function hasFurnitureMepPreset(item: FurnitureItem): boolean {
  return getSpecsForFurniture(item).length > 0;
}

/**
 * Generates standard MEP nodes for a single furniture item, snapping wall-mounted
 * attachments to the nearest wall behind the back edge (-d/2) and skipping duplicates
 * of the same subtype within 25 cm.
 */
export function generateMepNodesForFurniture(
  item: FurnitureItem,
  floor: FloorLevel,
  existingNodes: Pick<MepNode, 'subtype' | 'position'>[] = floor.mepNodes,
): Omit<MepNode, 'id'>[] {
  const specs = getSpecsForFurniture(item);
  if (specs.length === 0) return [];

  const created: Omit<MepNode, 'id'>[] = [];
  const referencePool: Pick<MepNode, 'subtype' | 'position'>[] = [...existingNodes];
  const backY = -(item.dimensions.d / 2);

  for (const spec of specs) {
    let pos2D: Point2D;
    let wallId: string | undefined;
    let normal: Point2D | undefined;

    if (spec.mount === 'wall') {
      const targetPt = furnitureLocalToWorld(item, spec.offsetXCm, backY);
      const snap = snapMepNodeToWall(targetPt, floor.walls, 65);
      pos2D = snap.snapped ? snap.position2D : targetPt;
      wallId = snap.wallId;
      normal = snap.normal;
    } else {
      pos2D = furnitureLocalToWorld(item, spec.offsetXCm, 0);
    }

    // Deduplicate same subtype within 25 cm
    const alreadyExists = referencePool.some(
      (n) => n.subtype === spec.subtype && distance2D(n.position, pos2D) <= DUPLICATE_RADIUS_CM,
    );
    if (alreadyExists) continue;

    const preset = MEP_NODE_PRESETS[spec.subtype];
    const room = findRoomAtPoint(pos2D, floor.rooms, normal);

    const newNode: Omit<MepNode, 'id'> = {
      layer: preset.layer,
      subtype: spec.subtype,
      label: spec.label ?? preset.label,
      position: {
        x: Math.round(pos2D.x * 10) / 10,
        y: Math.round(pos2D.y * 10) / 10,
        z: spec.zCm,
      },
      wallId,
      normal,
      circuit: spec.circuit ?? preset.defaultCircuit,
      roomId: room?.id,
    };

    created.push(newNode);
    referencePool.push(newNode);
  }

  return created;
}

/**
 * Generates all missing MEP attachments for every compatible furniture item on `floor`
 * in one deduplicated batch (ready for a single atomic Undo/Redo store commit).
 */
export function generateMepNodesForAllFloorFurniture(
  floor: FloorLevel,
): Omit<MepNode, 'id'>[] {
  const allNew: Omit<MepNode, 'id'>[] = [];
  const runningPool: Pick<MepNode, 'subtype' | 'position'>[] = [...floor.mepNodes];

  for (const item of floor.furniture) {
    const batch = generateMepNodesForFurniture(item, floor, runningPool);
    for (const node of batch) {
      allNew.push(node);
      runningPool.push(node);
    }
  }

  return allNew;
}
