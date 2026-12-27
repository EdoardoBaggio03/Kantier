import type {
  FloorLevel,
  MepNode,
  MepRoute,
  Point2D,
  Point3D,
  Room,
} from '@/types/project';
import {
  computePolygonAreaSqm,
  createId,
  distance2D,
  distance3D,
} from '@/engine/geometry';
import { isPointInPolygon } from '@/engine/mepRouting';
import { buildSmartOrthogonalPoints } from '@/engine/autoRouting';

export interface RadiantHeatingOptions {
  /** Pipe spacing in habitable rooms in cm (default 15 cm) */
  livingPitchCm?: number;
  /** Pipe spacing in bathrooms in cm (default 10 cm) */
  bathroomPitchCm?: number;
  /** Perimeter margin from walls in cm (default 15 cm) */
  wallMarginCm?: number;
  /** Radiant loop installation elevation Z in cm (default 2.5 cm, below electrical/plumbing) */
  loopZCm?: number;
}

export interface RadiantHeatingResult {
  newRoutes: MepRoute[];
  warnings: string[];
  stats: {
    circuitsCreated: number;
    heatedRoomsCount: number;
    heatedAreaSqm: number;
    totalPexMeters: number;
    backboneMeters: number;
  };
}

/**
 * Determines whether a room is an interior heated space served by radiant floor heating.
 * Explicitly excludes Garage, Portico, Terrazzo, and under-stair Ripostiglio.
 */
export function isHeatedRoom(room: Room): boolean {
  const n = room.name.toLowerCase();
  if (/garage|portico|terrazz|ripostigl|balcon|esterno|cantin/.test(n)) {
    return false;
  }
  return (
    room.type === 'living' ||
    room.type === 'kitchen' ||
    room.type === 'bedroom' ||
    room.type === 'bathroom' ||
    room.type === 'hallway' ||
    room.type === 'utility'
  );
}

/** Tests whether point (x, y) lies safely inside `room.points` with at least `margin` cm clearance from all edges. */
function isInsideWithMargin(x: number, y: number, poly: Point2D[], margin: number): boolean {
  if (!isPointInPolygon({ x, y }, poly)) return false;
  if (margin <= 0) return true;
  // Probe 4 cardinal offsets at `margin` distance to guarantee wall clearance
  return (
    isPointInPolygon({ x: x + margin, y }, poly) &&
    isPointInPolygon({ x: x - margin, y }, poly) &&
    isPointInPolygon({ x, y: y + margin }, poly) &&
    isPointInPolygon({ x, y: y - margin }, poly)
  );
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

/**
 * Generates an orthogonal radiant meander serpentine inside a horizontal slice [xLo..xHi]
 * of `room.points`, clipping every row strictly inside the room with `marginCm` wall setback.
 */
function buildRoomSliceSerpentine(
  room: Room,
  xLo: number,
  xHi: number,
  yMin: number,
  yMax: number,
  pitchCm: number,
  marginCm: number,
  zCm: number,
): Point3D[] {
  const sampleStep = 4; // 4 cm horizontal scan precision
  const rows: { y: number; xStart: number; xEnd: number }[] = [];

  for (let y = yMin + marginCm; y <= yMax - marginCm; y += pitchCm) {
    // Find longest continuous valid horizontal span within [xLo..xHi]
    let bestStart = -1;
    let bestEnd = -1;
    let curStart = -1;

    for (let x = xLo; x <= xHi; x += sampleStep) {
      const ok = isInsideWithMargin(x, y, room.points, marginCm);
      if (ok) {
        if (curStart < 0) curStart = x;
      } else if (curStart >= 0) {
        const curEnd = x - sampleStep;
        if (curEnd - curStart > bestEnd - bestStart) {
          bestStart = curStart;
          bestEnd = curEnd;
        }
        curStart = -1;
      }
    }
    if (curStart >= 0) {
      const curEnd = xHi;
      if (curEnd - curStart > bestEnd - bestStart) {
        bestStart = curStart;
        bestEnd = curEnd;
      }
    }

    if (bestStart >= 0 && bestEnd - bestStart >= 25) {
      rows.push({ y: Math.round(y * 10) / 10, xStart: bestStart, xEnd: bestEnd });
    }
  }

  if (rows.length < 2) return [];

  // Connect rows as a clean orthogonal alternating meander
  const pts: Point3D[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const forward = i % 2 === 0;
    const xA = forward ? row.xStart : row.xEnd;
    const xB = forward ? row.xEnd : row.xStart;

    // Maintain strict 90° corner when step width changes on L-shaped rooms
    const prev = pts[pts.length - 1];
    if (prev && Math.abs(prev.x - xA) > 1) {
      pts.push({ x: prev.x, y: row.y, z: zCm });
    }
    pts.push({ x: xA, y: row.y, z: zCm });
    pts.push({ x: xB, y: row.y, z: zCm });
  }

  return deduplicate3D(pts);
}

function doesSegmentEnterPolygon(a: Point2D, b: Point2D, poly: Point2D[]): boolean {
  const len = distance2D(a, b);
  const steps = Math.max(2, Math.ceil(len / 15));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (isPointInPolygon({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, poly)) {
      return true;
    }
  }
  return false;
}

/**
 * Connects two 3D points at `runZ` while avoiding slab cutouts (stairwells) on upper floors.
 */
function buildCutoutSafeOrthogonal(
  from: Point3D,
  to: Point3D,
  runZ: number,
  floor: FloorLevel,
): Point3D[] {
  const cutouts = floor.slabCutouts ?? [];
  if (cutouts.length === 0) {
    return buildSmartOrthogonalPoints(from, to, runZ, floor.walls);
  }

  const candidateA: Point3D[] = [
    from,
    { x: from.x, y: from.y, z: runZ },
    { x: to.x, y: from.y, z: runZ },
    { x: to.x, y: to.y, z: runZ },
    to,
  ];
  const candidateB: Point3D[] = [
    from,
    { x: from.x, y: from.y, z: runZ },
    { x: from.x, y: to.y, z: runZ },
    { x: to.x, y: to.y, z: runZ },
    to,
  ];

  const hitsCutout = (pts: Point3D[]): boolean => {
    for (const cut of cutouts) {
      for (let i = 0; i < pts.length - 1; i++) {
        if (doesSegmentEnterPolygon(pts[i]!, pts[i + 1]!, cut)) return true;
      }
    }
    return false;
  };

  const aHits = hitsCutout(candidateA);
  const bHits = hitsCutout(candidateB);
  if (!aHits && bHits) return deduplicate3D(candidateA);
  if (!bHits && aHits) return deduplicate3D(candidateB);
  return buildSmartOrthogonalPoints(from, to, runZ, floor.walls);
}

/**
 * Pure Radiant Underfloor Heating Generator (`layer: 'heating'`).
 * - Generates orthogonal PEX Ø16 mm serpentines at Z = 2.5 cm in every heated room
 *   (15 cm pitch habitable, 10 cm pitch bathrooms, 15 cm wall margin).
 * - Automatically splits large rooms (> 16 mq) into 2–3 balanced circuits (< ~110 m each).
 * - Connects supply & return of every circuit back to the floor's `floor_manifold`.
 * - Connects `heat_pump` → `floor_manifold` via Ø25 mm insulated multilayer backbone.
 */
export function generateRadiantHeatingRoutes(
  floor: FloorLevel,
  options: RadiantHeatingOptions = {},
): RadiantHeatingResult {
  const livingPitch = options.livingPitchCm ?? 15;
  const bathPitch = options.bathroomPitchCm ?? 10;
  const marginCm = options.wallMarginCm ?? 15;
  const loopZ = options.loopZCm ?? 2.5;

  const warnings: string[] = [];
  const newRoutes: MepRoute[] = [];

  const manifolds = floor.mepNodes.filter((n) => n.subtype === 'floor_manifold');
  const heatPumps = floor.mepNodes.filter((n) => n.subtype === 'heat_pump');

  if (manifolds.length === 0) {
    return {
      newRoutes: [],
      warnings: [
        'Collettore riscaldamento a pavimento assente su questo piano. Posiziona un "Collettore Riscaldamento a Pavimento" (strumento N → Termico).',
      ],
      stats: {
        circuitsCreated: 0,
        heatedRoomsCount: 0,
        heatedAreaSqm: 0,
        totalPexMeters: 0,
        backboneMeters: 0,
      },
    };
  }

  const heatedRooms = floor.rooms.filter(isHeatedRoom);
  let totalHeatedAreaSqm = 0;
  let totalPexCm = 0;
  let backboneCm = 0;
  let circuitsCreated = 0;

  // Pick nearest floor_manifold for any room center
  const pickManifold = (pt: Point2D): MepNode => {
    let best = manifolds[0]!;
    let bestD = Infinity;
    for (const mf of manifolds) {
      const d = distance2D(mf.position, pt);
      if (d < bestD) {
        bestD = d;
        best = mf;
      }
    }
    return best;
  };

  // 1. Backbone Ø25 mm from Heat Pump -> Floor Manifold(s) (supply & return pair)
  if (heatPumps.length > 0) {
    const hp = heatPumps[0]!;
    const hpAnchor: Point3D = {
      x: hp.position.x,
      y: hp.position.y,
      z: Math.max(45, hp.position.z),
    };
    for (const mf of manifolds) {
      const pts = buildSmartOrthogonalPoints(hpAnchor, mf.position, 4.5, floor.walls);
      newRoutes.push({
        id: createId('rte'),
        layer: 'heating',
        materialType: 'heating_multilayer_25',
        diameterMm: 25,
        points: pts,
        circuit: 'RAD Dorsale PdC (M/R)',
        fromNodeId: hp.id,
        toNodeId: mf.id,
        autoGenerated: true,
        routeZone: 'floor_screed',
      });
      for (let i = 0; i < pts.length - 1; i++) {
        backboneCm += distance3D(pts[i]!, pts[i + 1]!);
      }
    }
  }

  // 2. Radiant loops per heated room
  for (const room of heatedRooms) {
    const areaSqm = computePolygonAreaSqm(room.points);
    if (areaSqm < 1.0) continue;
    totalHeatedAreaSqm += areaSqm;

    const xs = room.points.map((p) => p.x);
    const ys = room.points.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    const pitch = room.type === 'bathroom' ? bathPitch : livingPitch;
    // Split large rooms (> 16 mq) into 2 or 3 hydraulic circuits so each stays <= ~100–120 m
    const sliceCount = areaSqm > 28 ? 3 : areaSqm > 16 ? 2 : 1;
    const spanX = maxX - minX;
    const sliceW = spanX / sliceCount;
    const mf = pickManifold({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });

    for (let s = 0; s < sliceCount; s++) {
      const xLo = minX + s * sliceW + (s === 0 ? marginCm : 6);
      const xHi = minX + (s + 1) * sliceW - (s === sliceCount - 1 ? marginCm : 6);
      const loopPts = buildRoomSliceSerpentine(
        room,
        xLo,
        xHi,
        minY,
        maxY,
        pitch,
        marginCm,
        loopZ,
      );
      if (loopPts.length < 4) continue;

      const startPt = loopPts[0]!;
      const endPt = loopPts[loopPts.length - 1]!;

      // Orthogonal supply from manifold -> start of serpentine (avoiding stairwell slab cutouts)
      const supplyPts = buildCutoutSafeOrthogonal(mf.position, startPt, loopZ, floor);
      // Orthogonal return from end of serpentine -> back to manifold (offset 6 cm along manifold wall)
      const mfReturnAnchor: Point3D = {
        x: mf.position.x + (mf.normal?.y ?? 0) * 6,
        y: mf.position.y - (mf.normal?.x ?? 1) * 6,
        z: mf.position.z,
      };
      const returnPts = buildCutoutSafeOrthogonal(endPt, mfReturnAnchor, loopZ, floor);

      const fullPts = deduplicate3D([...supplyPts, ...loopPts, ...returnPts]);
      circuitsCreated += 1;

      const labelSuffix = sliceCount > 1 ? ` (Zona ${s + 1}/${sliceCount})` : '';
      newRoutes.push({
        id: createId('rte'),
        layer: 'heating',
        materialType: 'heating_pex_16',
        diameterMm: 16,
        points: fullPts,
        circuit: `RAD · ${room.name}${labelSuffix}`,
        fromNodeId: mf.id,
        toNodeId: mf.id,
        autoGenerated: true,
        routeZone: 'floor_screed',
      });

      for (let i = 0; i < fullPts.length - 1; i++) {
        totalPexCm += distance3D(fullPts[i]!, fullPts[i + 1]!);
      }
    }
  }

  return {
    newRoutes,
    warnings,
    stats: {
      circuitsCreated,
      heatedRoomsCount: heatedRooms.length,
      heatedAreaSqm: Math.round(totalHeatedAreaSqm * 100) / 100,
      totalPexMeters: Math.round((totalPexCm / 100) * 10) / 10,
      backboneMeters: Math.round((backboneCm / 100) * 10) / 10,
    },
  };
}
