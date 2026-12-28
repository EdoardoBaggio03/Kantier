import type { FloorLevel, KantierProject } from '@/types/project';
import { computePolygonAreaSqm } from '@/engine/geometry';
import { computeBom, type BomCategory } from '@/engine/bom';
import { buildShoppingList } from '@/engine/shoppingList';
import { evaluateCompliance, summarizeCompliance } from '@/engine/compliance';
import { resolveCanonicalPresetKey } from '@/data/furnitureCatalog';

export interface FloorMetricSummary {
  floorId: string;
  floorName: string;
  floorIndex: number;
  floorAreaMq: number;
  furnitureAreaMq: number;
  freeAreaMq: number;
}

export interface ProjectMetrics {
  floors: FloorMetricSummary[];
  floorAreaMq: number;
  furnitureAreaMq: number;
  freeAreaMq: number;
  bomNetTotal: number;
  bomGrossTotal: number;
  bomByCategory: Record<BomCategory, number>;
  shoppingTotal: number;
  rooms: number;
  walls: number;
  openings: number;
  furniture: number;
  mepNodes: number;
  openSiteNotes: number;
  complianceErrors: number;
  complianceWarnings: number;
}

export interface MetricDelta {
  a: number;
  b: number;
  delta: number;
  percentDelta: number | null;
}

export interface RoomComparisonRow {
  key: string;
  floorIndex: number;
  floorName: string;
  roomName: string;
  status: 'match' | 'changed' | 'onlyA' | 'onlyB';
  areaA: number | null;
  areaB: number | null;
  deltaArea: number;
}

export interface BomCategoryComparisonRow {
  category: BomCategory;
  totalA: number;
  totalB: number;
  delta: number;
}

export interface VariantComparison {
  metricsA: ProjectMetrics;
  metricsB: ProjectMetrics;
  floorAreaMq: MetricDelta;
  furnitureAreaMq: MetricDelta;
  freeAreaMq: MetricDelta;
  bomNetTotal: MetricDelta;
  bomGrossTotal: MetricDelta;
  shoppingTotal: MetricDelta;
  rooms: MetricDelta;
  walls: MetricDelta;
  openings: MetricDelta;
  furniture: MetricDelta;
  mepNodes: MetricDelta;
  openSiteNotes: MetricDelta;
  complianceErrors: MetricDelta;
  complianceWarnings: MetricDelta;
  roomRows: RoomComparisonRow[];
  bomRows: BomCategoryComparisonRow[];
}

export interface SharedBounds2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function makeDelta(a: number, b: number): MetricDelta {
  const delta = round2(b - a);
  const percentDelta = Math.abs(a) > 1e-6 ? round2(((b - a) / a) * 100) : null;
  return { a: round2(a), b: round2(b), delta, percentDelta };
}

function computeFloorFurnitureFootprintMq(floor: FloorLevel): number {
  let areaCm2 = 0;
  for (const item of floor.furniture) {
    const key = resolveCanonicalPresetKey(item.presetKey);
    // Exclude rugs, ceiling fixtures, and wall-hung suspended items (z >= 100 cm)
    if (key === 'rug') continue;
    if (item.position.z >= 100) continue;
    areaCm2 += Math.max(0, item.dimensions.w) * Math.max(0, item.dimensions.d);
  }
  return round2(areaCm2 / 10_000);
}

/** Computes comprehensive floor, area, BOM, shopping, and compliance metrics for one variant. */
export function computeProjectMetrics(project: KantierProject): ProjectMetrics {
  const floorMetrics: FloorMetricSummary[] = [];
  let totalFloorArea = 0;
  let totalFurnitureArea = 0;
  let rooms = 0;
  let walls = 0;
  let openings = 0;
  let furniture = 0;
  let mepNodes = 0;

  project.floors.forEach((fl, idx) => {
    const flArea = round2(
      fl.rooms.reduce((sum, r) => sum + computePolygonAreaSqm(r.points), 0),
    );
    const furnArea = computeFloorFurnitureFootprintMq(fl);
    const freeArea = round2(Math.max(0, flArea - furnArea));

    floorMetrics.push({
      floorId: fl.id,
      floorName: fl.name,
      floorIndex: idx,
      floorAreaMq: flArea,
      furnitureAreaMq: furnArea,
      freeAreaMq: freeArea,
    });

    totalFloorArea += flArea;
    totalFurnitureArea += furnArea;
    rooms += fl.rooms.length;
    walls += fl.walls.length;
    openings += fl.openings.length;
    furniture += fl.furniture.length;
    mepNodes += fl.mepNodes.length;
  });

  const bom = computeBom(project, 'all', 10);
  const bomByCategory: Record<BomCategory, number> = {
    demolition: 0,
    structure: 0,
    electrical: 0,
    plumbing: 0,
    heating: 0,
    gas: 0,
  };
  for (const cat of bom.categories) {
    bomByCategory[cat.category] = round2(cat.total);
  }

  const shopping = buildShoppingList(project, { includeUnassigned: false });
  const compSummary = summarizeCompliance(
    evaluateCompliance(project, { includeFurnitureClashes: true }),
  );
  const openSiteNotes = (project.siteNotes ?? []).filter((n) => n.status === 'open').length;

  const floorAreaMq = round2(totalFloorArea);
  const furnitureAreaMq = round2(totalFurnitureArea);
  const freeAreaMq = round2(Math.max(0, floorAreaMq - furnitureAreaMq));

  return {
    floors: floorMetrics,
    floorAreaMq,
    furnitureAreaMq,
    freeAreaMq,
    bomNetTotal: round2(bom.subtotalNet),
    bomGrossTotal: round2(bom.grandTotal),
    bomByCategory,
    shoppingTotal: round2(shopping.summary.grandTotal),
    rooms,
    walls,
    openings,
    furniture,
    mepNodes,
    openSiteNotes,
    complianceErrors: compSummary.errors,
    complianceWarnings: compSummary.warnings,
  };
}

function normalizeRoomKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

/** Compares Variant A vs Variant B producing all `B - A` deltas, per-room & per-BOM breakdowns. */
export function compareVariants(
  projectA: KantierProject,
  projectB: KantierProject,
): VariantComparison {
  const metricsA = computeProjectMetrics(projectA);
  const metricsB = computeProjectMetrics(projectB);

  // Per-room matching by floor index + normalized room name
  const roomsA = new Map<string, { floorIndex: number; floorName: string; name: string; area: number }>();
  projectA.floors.forEach((fl, fi) => {
    for (const r of fl.rooms) {
      const key = `${fi}|${normalizeRoomKey(r.name)}`;
      const area = round2(computePolygonAreaSqm(r.points));
      const existing = roomsA.get(key);
      if (existing) existing.area = round2(existing.area + area);
      else roomsA.set(key, { floorIndex: fi, floorName: fl.name, name: r.name, area });
    }
  });

  const roomsB = new Map<string, { floorIndex: number; floorName: string; name: string; area: number }>();
  projectB.floors.forEach((fl, fi) => {
    for (const r of fl.rooms) {
      const key = `${fi}|${normalizeRoomKey(r.name)}`;
      const area = round2(computePolygonAreaSqm(r.points));
      const existing = roomsB.get(key);
      if (existing) existing.area = round2(existing.area + area);
      else roomsB.set(key, { floorIndex: fi, floorName: fl.name, name: r.name, area });
    }
  });

  const allRoomKeys = new Set<string>([...roomsA.keys(), ...roomsB.keys()]);
  const roomRows: RoomComparisonRow[] = [];
  for (const key of allRoomKeys) {
    const a = roomsA.get(key);
    const b = roomsB.get(key);
    if (a && b) {
      const deltaArea = round2(b.area - a.area);
      roomRows.push({
        key,
        floorIndex: a.floorIndex,
        floorName: a.floorName,
        roomName: a.name,
        status: Math.abs(deltaArea) < 0.05 ? 'match' : 'changed',
        areaA: a.area,
        areaB: b.area,
        deltaArea,
      });
    } else if (a) {
      roomRows.push({
        key,
        floorIndex: a.floorIndex,
        floorName: a.floorName,
        roomName: a.name,
        status: 'onlyA',
        areaA: a.area,
        areaB: null,
        deltaArea: round2(-a.area),
      });
    } else if (b) {
      roomRows.push({
        key,
        floorIndex: b.floorIndex,
        floorName: b.floorName,
        roomName: b.name,
        status: 'onlyB',
        areaA: null,
        areaB: b.area,
        deltaArea: b.area,
      });
    }
  }
  roomRows.sort((x, y) =>
    x.floorIndex !== y.floorIndex
      ? x.floorIndex - y.floorIndex
      : x.roomName.localeCompare(y.roomName),
  );

  const bomCategories: BomCategory[] = [
    'demolition',
    'structure',
    'electrical',
    'plumbing',
    'heating',
    'gas',
  ];
  const bomRows: BomCategoryComparisonRow[] = bomCategories
    .map((category) => ({
      category,
      totalA: metricsA.bomByCategory[category],
      totalB: metricsB.bomByCategory[category],
      delta: round2(metricsB.bomByCategory[category] - metricsA.bomByCategory[category]),
    }))
    .filter((row) => row.totalA > 0 || row.totalB > 0);

  return {
    metricsA,
    metricsB,
    floorAreaMq: makeDelta(metricsA.floorAreaMq, metricsB.floorAreaMq),
    furnitureAreaMq: makeDelta(metricsA.furnitureAreaMq, metricsB.furnitureAreaMq),
    freeAreaMq: makeDelta(metricsA.freeAreaMq, metricsB.freeAreaMq),
    bomNetTotal: makeDelta(metricsA.bomNetTotal, metricsB.bomNetTotal),
    bomGrossTotal: makeDelta(metricsA.bomGrossTotal, metricsB.bomGrossTotal),
    shoppingTotal: makeDelta(metricsA.shoppingTotal, metricsB.shoppingTotal),
    rooms: makeDelta(metricsA.rooms, metricsB.rooms),
    walls: makeDelta(metricsA.walls, metricsB.walls),
    openings: makeDelta(metricsA.openings, metricsB.openings),
    furniture: makeDelta(metricsA.furniture, metricsB.furniture),
    mepNodes: makeDelta(metricsA.mepNodes, metricsB.mepNodes),
    openSiteNotes: makeDelta(metricsA.openSiteNotes, metricsB.openSiteNotes),
    complianceErrors: makeDelta(metricsA.complianceErrors, metricsB.complianceErrors),
    complianceWarnings: makeDelta(metricsA.complianceWarnings, metricsB.complianceWarnings),
    roomRows,
    bomRows,
  };
}

/** Computes a unified world-cm bounding box across two floors so both SVG plans share identical scale. */
export function computeSharedBounds(
  floorA: FloorLevel | undefined,
  floorB: FloorLevel | undefined,
  marginCm = 55,
): SharedBounds2D {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includeFloor = (fl: FloorLevel | undefined) => {
    if (!fl) return;
    for (const w of fl.walls) {
      const pad = w.thickness / 2;
      minX = Math.min(minX, w.start.x - pad, w.end.x - pad);
      minY = Math.min(minY, w.start.y - pad, w.end.y - pad);
      maxX = Math.max(maxX, w.start.x + pad, w.end.x + pad);
      maxY = Math.max(maxY, w.start.y + pad, w.end.y + pad);
    }
    for (const r of fl.rooms) {
      for (const p of r.points) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
    }
    for (const f of fl.furniture) {
      const r = Math.hypot(f.dimensions.w, f.dimensions.d) / 2;
      minX = Math.min(minX, f.position.x - r);
      minY = Math.min(minY, f.position.y - r);
      maxX = Math.max(maxX, f.position.x + r);
      maxY = Math.max(maxY, f.position.y + r);
    }
  };

  includeFloor(floorA);
  includeFloor(floorB);

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 800, maxY: 600, width: 800, height: 600 };
  }

  minX -= marginCm;
  minY -= marginCm;
  maxX += marginCm;
  maxY += marginCm;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(100, maxX - minX),
    height: Math.max(100, maxY - minY),
  };
}
