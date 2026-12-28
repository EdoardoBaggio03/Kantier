import type {
  FinishMaterial,
  FloorLevel,
  KantierProject,
  Room,
  WarehouseConfig,
} from '@/types/project';
import type { BomReport } from '@/engine/bom';
import { computePolygonAreaSqm, computePolygonPerimeterM } from '@/engine/geometry';
import { round2 } from '@/engine/pricing';

export const DEFAULT_WAREHOUSE_CONFIG: Required<WarehouseConfig> = {
  tileWastePct: 10,
  tileBoxMq: 1.44,
  wallTileWastePct: 12,
  wallTileBoxMq: 1.2,
  paintCoats: 2,
  paintCoverageMqPerL: 10,
  paintWastePct: 5,
  paintBucketL: 14,
  skirtingWastePct: 10,
  skirtingBarM: 2.4,
  adhesiveKgPerMq: 5,
  adhesiveBagKg: 25,
  groutKgPerMq: 0.4,
  groutBagKg: 5,
};

export type WarehouseCategory =
  | 'flooring'
  | 'wall_tiles'
  | 'paint'
  | 'skirting'
  | 'adhesives';

export interface WarehouseOrderLine {
  id: string;
  category: WarehouseCategory;
  material: string;
  netQty: number;
  unit: 'mq' | 'L' | 'm' | 'kg';
  wastePct: number;
  orderQty: number;
  packs: number;
  packUnitSingular: string;
  packUnitPlural: string;
  packSizeLabel: string;
  calcNote: string;
}

export interface WarehouseOrderReport {
  scopeLabel: string;
  config: Required<WarehouseConfig>;
  lines: WarehouseOrderLine[];
  summary: {
    interiorFloorNetMq: number;
    outdoorFloorNetMq: number;
    totalTiledOrderMq: number;
    wallPaintNetMq: number;
    ceilingPaintNetMq: number;
    skirtingNetM: number;
    floorOpeningsDeductedM: number;
    totalPacksCount: number;
  };
}

const FINISH_MATERIAL_LABELS: Record<FinishMaterial, string> = {
  raw_plaster: 'Intonaco grezzo',
  white_plaster: 'Intonaco bianco',
  concrete: 'Cemento / Resina',
  wood_oak: 'Parquet / Rovere',
  gres_stone: 'Gres effetto pietra',
  gres_dark: 'Gres scuro',
  outdoor_stone: 'Pavimento esterno pietra',
  ceramic_white: 'Ceramica bianca',
};

function clampPositive(value: number | undefined, fallback: number, min = 0.01): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, value);
}

function clampNonNegative(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, value);
}

export function resolveWarehouseConfig(cfg?: WarehouseConfig): Required<WarehouseConfig> {
  return {
    tileWastePct: clampNonNegative(cfg?.tileWastePct, DEFAULT_WAREHOUSE_CONFIG.tileWastePct),
    tileBoxMq: clampPositive(cfg?.tileBoxMq, DEFAULT_WAREHOUSE_CONFIG.tileBoxMq),
    wallTileWastePct: clampNonNegative(
      cfg?.wallTileWastePct,
      DEFAULT_WAREHOUSE_CONFIG.wallTileWastePct,
    ),
    wallTileBoxMq: clampPositive(cfg?.wallTileBoxMq, DEFAULT_WAREHOUSE_CONFIG.wallTileBoxMq),
    paintCoats: Math.max(
      1,
      Math.round(clampPositive(cfg?.paintCoats, DEFAULT_WAREHOUSE_CONFIG.paintCoats, 1)),
    ),
    paintCoverageMqPerL: clampPositive(
      cfg?.paintCoverageMqPerL,
      DEFAULT_WAREHOUSE_CONFIG.paintCoverageMqPerL,
    ),
    paintWastePct: clampNonNegative(cfg?.paintWastePct, DEFAULT_WAREHOUSE_CONFIG.paintWastePct),
    paintBucketL: clampPositive(cfg?.paintBucketL, DEFAULT_WAREHOUSE_CONFIG.paintBucketL),
    skirtingWastePct: clampNonNegative(
      cfg?.skirtingWastePct,
      DEFAULT_WAREHOUSE_CONFIG.skirtingWastePct,
    ),
    skirtingBarM: clampPositive(cfg?.skirtingBarM, DEFAULT_WAREHOUSE_CONFIG.skirtingBarM),
    adhesiveKgPerMq: clampNonNegative(
      cfg?.adhesiveKgPerMq,
      DEFAULT_WAREHOUSE_CONFIG.adhesiveKgPerMq,
    ),
    adhesiveBagKg: clampPositive(cfg?.adhesiveBagKg, DEFAULT_WAREHOUSE_CONFIG.adhesiveBagKg),
    groutKgPerMq: clampNonNegative(cfg?.groutKgPerMq, DEFAULT_WAREHOUSE_CONFIG.groutKgPerMq),
    groutBagKg: clampPositive(cfg?.groutBagKg, DEFAULT_WAREHOUSE_CONFIG.groutBagKg),
  };
}

function isOutdoorRoom(room: Room): boolean {
  if (room.floorMaterial === 'outdoor_stone') return true;
  return /\b(terrazz[oa]?|balcon[ei]?|portic[oa]?|giardin[oa]?|estern[oa]?|loggia|patio|cortile)\b/i.test(
    room.name,
  );
}

function defaultFloorCeilingHeightCm(fl: FloorLevel): number {
  if (fl.rooms.length > 0) {
    const avg =
      fl.rooms.reduce((s, r) => s + (r.ceilingHeight > 0 ? r.ceilingHeight : 270), 0) /
      fl.rooms.length;
    return avg;
  }
  if (fl.walls.length > 0) {
    return fl.walls[0]!.height > 0 ? fl.walls[0]!.height : 270;
  }
  return 270;
}

/**
 * Pure warehouse & supplier ordering calculator.
 * Derives practical box/bucket/bar/bag counts from real room polygons, perimeters,
 * ceiling heights, openings (sillHeight === 0 deducted for skirting), and optional BOM cladding lines.
 */
export function computeWarehouseOrders(
  project: KantierProject,
  bom?: BomReport,
  scopeFloorId: 'all' | string = 'all',
): WarehouseOrderReport {
  const cfg = resolveWarehouseConfig(project.warehouseConfig);
  const floors: FloorLevel[] =
    scopeFloorId === 'all'
      ? project.floors
      : project.floors.filter((f) => f.id === scopeFloorId);

  const scopeLabel =
    scopeFloorId === 'all'
      ? `Tutta la casa (${project.floors.length} ${project.floors.length === 1 ? 'piano' : 'piani'})`
      : floors[0]?.name ?? 'Piano';

  const lines: WarehouseOrderLine[] = [];

  // 1. FLOORING grouped by finish material (separating outdoor zones)
  const interiorFinishMap = new Map<string, { label: string; mq: number; roomNames: string[] }>();
  let interiorFloorNetMq = 0;
  let outdoorFloorNetMq = 0;
  const outdoorRoomNames: string[] = [];

  let grossWallPaintMq = 0;
  let interiorPerimeterM = 0;
  let allOpeningsAreaMq = 0;
  let floorLevelOpeningsWidthM = 0;

  for (const fl of floors) {
    const fallbackH = defaultFloorCeilingHeightCm(fl);

    for (const room of fl.rooms) {
      const areaMq = computePolygonAreaSqm(room.points);
      if (areaMq <= 0.01) continue;

      if (isOutdoorRoom(room)) {
        outdoorFloorNetMq += areaMq;
        outdoorRoomNames.push(room.name);
        continue;
      }

      interiorFloorNetMq += areaMq;
      const perimM = computePolygonPerimeterM(room.points);
      const heightM = (room.ceilingHeight > 0 ? room.ceilingHeight : fallbackH) / 100;
      interiorPerimeterM += perimM;
      grossWallPaintMq += perimM * heightM;

      const matKey = room.floorMaterial ?? '__default__';
      const label =
        room.floorMaterial && FINISH_MATERIAL_LABELS[room.floorMaterial]
          ? `Pavimento — ${FINISH_MATERIAL_LABELS[room.floorMaterial]}`
          : 'Pavimentazione interna';
      const existing = interiorFinishMap.get(matKey);
      if (existing) {
        existing.mq += areaMq;
        existing.roomNames.push(room.name);
      } else {
        interiorFinishMap.set(matKey, {
          label,
          mq: areaMq,
          roomNames: [room.name],
        });
      }
    }

    for (const op of fl.openings) {
      const widthM = Math.max(0, op.width) / 100;
      const heightM = Math.max(0, op.height) / 100;
      allOpeningsAreaMq += widthM * heightM;
      // Only openings reaching the finished floor (doors, french doors, passages: sillHeight === 0) interrupt skirting
      if ((op.sillHeight ?? 0) <= 0) {
        floorLevelOpeningsWidthM += widthM;
      }
    }
  }

  let totalTiledOrderMq = 0;

  for (const [matKey, bucket] of interiorFinishMap.entries()) {
    const netMq = round2(bucket.mq);
    if (netMq <= 0.01) continue;
    const orderMq = round2(netMq * (1 + cfg.tileWastePct / 100));
    const boxes = Math.ceil(orderMq / cfg.tileBoxMq);
    totalTiledOrderMq += orderMq;
    lines.push({
      id: `wh_floor_${matKey}`,
      category: 'flooring',
      material: bucket.label,
      netQty: netMq,
      unit: 'mq',
      wastePct: cfg.tileWastePct,
      orderQty: orderMq,
      packs: boxes,
      packUnitSingular: 'scatola',
      packUnitPlural: 'scatole',
      packSizeLabel: `${cfg.tileBoxMq.toFixed(2).replace('.', ',')} mq/scatola`,
      calcNote: `${bucket.roomNames.length} ${bucket.roomNames.length === 1 ? 'locale' : 'locali'} (${bucket.roomNames.slice(0, 4).join(', ')}${bucket.roomNames.length > 4 ? '…' : ''})`,
    });
  }

  if (outdoorFloorNetMq > 0.01) {
    const netMq = round2(outdoorFloorNetMq);
    const orderMq = round2(netMq * (1 + cfg.tileWastePct / 100));
    const boxes = Math.ceil(orderMq / cfg.tileBoxMq);
    totalTiledOrderMq += orderMq;
    lines.push({
      id: 'wh_floor_outdoor',
      category: 'flooring',
      material: 'Pavimentazione esterni (terrazzi/balconi)',
      netQty: netMq,
      unit: 'mq',
      wastePct: cfg.tileWastePct,
      orderQty: orderMq,
      packs: boxes,
      packUnitSingular: 'scatola',
      packUnitPlural: 'scatole',
      packSizeLabel: `${cfg.tileBoxMq.toFixed(2).replace('.', ',')} mq/scatola`,
      calcNote: `Esterni: ${outdoorRoomNames.join(', ')}`,
    });
  }

  // 2. WALL TILES / CLADDING (if present in BOM)
  if (bom) {
    const wallTileItems = bom.allItems.filter(
      (it) =>
        it.unit === 'mq' &&
        (/wall_tile|tile_wall|cladding|rivestiment/i.test(it.key) ||
          /rivestiment|piastrell.*paret/i.test(it.label)),
    );
    const wallTileNetMq = round2(wallTileItems.reduce((s, it) => s + it.qtyNet, 0));
    if (wallTileNetMq > 0.01) {
      const orderMq = round2(wallTileNetMq * (1 + cfg.wallTileWastePct / 100));
      const boxes = Math.ceil(orderMq / cfg.wallTileBoxMq);
      totalTiledOrderMq += orderMq;
      lines.push({
        id: 'wh_wall_tiles',
        category: 'wall_tiles',
        material: 'Rivestimenti ceramici pareti',
        netQty: wallTileNetMq,
        unit: 'mq',
        wastePct: cfg.wallTileWastePct,
        orderQty: orderMq,
        packs: boxes,
        packUnitSingular: 'scatola',
        packUnitPlural: 'scatole',
        packSizeLabel: `${cfg.wallTileBoxMq.toFixed(2).replace('.', ',')} mq/scatola`,
        calcNote: `Da ${wallTileItems.length} ${wallTileItems.length === 1 ? 'voce' : 'voci'} rivestimento nel computo`,
      });
    }
  }

  // 3. INTERIOR WALL PAINT + CEILING PAINT
  const wallPaintNetMq = round2(Math.max(0, grossWallPaintMq - allOpeningsAreaMq));
  if (wallPaintNetMq > 0.01) {
    const wallLiters = round2(
      (wallPaintNetMq * cfg.paintCoats * (1 + cfg.paintWastePct / 100)) /
        cfg.paintCoverageMqPerL,
    );
    const wallBuckets = Math.ceil(wallLiters / cfg.paintBucketL);
    lines.push({
      id: 'wh_paint_walls',
      category: 'paint',
      material: `Pittura pareti interne (${cfg.paintCoats} ${cfg.paintCoats === 1 ? 'mano' : 'mani'})`,
      netQty: wallPaintNetMq,
      unit: 'L',
      wastePct: cfg.paintWastePct,
      orderQty: wallLiters,
      packs: wallBuckets,
      packUnitSingular: 'latta',
      packUnitPlural: 'latte',
      packSizeLabel: `${cfg.paintBucketL} L/latta`,
      calcNote: `${wallPaintNetMq.toFixed(1).replace('.', ',')} mq netti (perimetri × h − ${allOpeningsAreaMq.toFixed(1).replace('.', ',')} mq aperture) · resa ${cfg.paintCoverageMqPerL} mq/L`,
    });
  }

  const ceilingPaintNetMq = round2(interiorFloorNetMq);
  if (ceilingPaintNetMq > 0.01) {
    const ceilingLiters = round2(
      (ceilingPaintNetMq * cfg.paintCoats * (1 + cfg.paintWastePct / 100)) /
        cfg.paintCoverageMqPerL,
    );
    const ceilingBuckets = Math.ceil(ceilingLiters / cfg.paintBucketL);
    lines.push({
      id: 'wh_paint_ceilings',
      category: 'paint',
      material: `Pittura soffitti (${cfg.paintCoats} ${cfg.paintCoats === 1 ? 'mano' : 'mani'})`,
      netQty: ceilingPaintNetMq,
      unit: 'L',
      wastePct: cfg.paintWastePct,
      orderQty: ceilingLiters,
      packs: ceilingBuckets,
      packUnitSingular: 'latta',
      packUnitPlural: 'latte',
      packSizeLabel: `${cfg.paintBucketL} L/latta`,
      calcNote: `${ceilingPaintNetMq.toFixed(1).replace('.', ',')} mq soffitti × ${cfg.paintCoats} mani · resa ${cfg.paintCoverageMqPerL} mq/L`,
    });
  }

  // 4. SKIRTING BOARD (perimeters minus floor-level openings sillHeight === 0)
  const skirtingNetM = round2(Math.max(0, interiorPerimeterM - floorLevelOpeningsWidthM));
  if (skirtingNetM > 0.01) {
    const skirtingOrderM = round2(skirtingNetM * (1 + cfg.skirtingWastePct / 100));
    const bars = Math.ceil(skirtingOrderM / cfg.skirtingBarM);
    lines.push({
      id: 'wh_skirting',
      category: 'skirting',
      material: 'Battiscopa / zoccolino perimetrale',
      netQty: skirtingNetM,
      unit: 'm',
      wastePct: cfg.skirtingWastePct,
      orderQty: skirtingOrderM,
      packs: bars,
      packUnitSingular: 'asta',
      packUnitPlural: 'aste',
      packSizeLabel: `${cfg.skirtingBarM.toFixed(2).replace('.', ',')} m/asta`,
      calcNote: `Perimetro ${interiorPerimeterM.toFixed(1).replace('.', ',')} m − ${floorLevelOpeningsWidthM.toFixed(2).replace('.', ',')} m porte/varchi a pavimento`,
    });
  }

  // 5. ADHESIVE & GROUT (based on total tiled order mq)
  totalTiledOrderMq = round2(totalTiledOrderMq);
  if (totalTiledOrderMq > 0.01) {
    const adhesiveKg = round2(totalTiledOrderMq * cfg.adhesiveKgPerMq);
    if (adhesiveKg > 0) {
      const bags = Math.ceil(adhesiveKg / cfg.adhesiveBagKg);
      lines.push({
        id: 'wh_adhesive',
        category: 'adhesives',
        material: 'Colla cementizia / adesivo pavimenti e rivestimenti',
        netQty: totalTiledOrderMq,
        unit: 'kg',
        wastePct: 0,
        orderQty: adhesiveKg,
        packs: bags,
        packUnitSingular: 'sacco',
        packUnitPlural: 'sacchi',
        packSizeLabel: `${cfg.adhesiveBagKg} kg/sacco`,
        calcNote: `${totalTiledOrderMq.toFixed(2).replace('.', ',')} mq da posare × ${cfg.adhesiveKgPerMq} kg/mq`,
      });
    }

    const groutKg = round2(totalTiledOrderMq * cfg.groutKgPerMq);
    if (groutKg > 0) {
      const bags = Math.ceil(groutKg / cfg.groutBagKg);
      lines.push({
        id: 'wh_grout',
        category: 'adhesives',
        material: 'Stucco cementizio fughe',
        netQty: totalTiledOrderMq,
        unit: 'kg',
        wastePct: 0,
        orderQty: groutKg,
        packs: bags,
        packUnitSingular: 'sacco',
        packUnitPlural: 'sacchi',
        packSizeLabel: `${cfg.groutBagKg} kg/sacco`,
        calcNote: `${totalTiledOrderMq.toFixed(2).replace('.', ',')} mq da posare × ${cfg.groutKgPerMq.toFixed(2).replace('.', ',')} kg/mq`,
      });
    }
  }

  return {
    scopeLabel,
    config: cfg,
    lines,
    summary: {
      interiorFloorNetMq: round2(interiorFloorNetMq),
      outdoorFloorNetMq: round2(outdoorFloorNetMq),
      totalTiledOrderMq,
      wallPaintNetMq,
      ceilingPaintNetMq,
      skirtingNetM,
      floorOpeningsDeductedM: round2(floorLevelOpeningsWidthM),
      totalPacksCount: lines.reduce((s, l) => s + l.packs, 0),
    },
  };
}

/**
 * Exports warehouse ordering table to Italian Excel CSV (`\uFEFF` BOM, `;`, decimal comma).
 */
export function exportWarehouseCsv(report: WarehouseOrderReport): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const fmt = (n: number, d = 2) => n.toFixed(d).replace('.', ',');

  const rows: string[] = [
    [esc('KANTIER — Ordine Materiali da Magazzino'), esc(report.scopeLabel)].join(';'),
    '',
    [
      'Materiale',
      'QuantitaNetta',
      'SfridoPct',
      'DaOrdinare',
      'UM',
      'Confezioni',
      'TipoConfezione',
      'FormatoConfezione',
      'NotaCalcolo',
    ]
      .map(esc)
      .join(';'),
  ];

  for (const line of report.lines) {
    const packLabel = line.packs === 1 ? line.packUnitSingular : line.packUnitPlural;
    rows.push(
      [
        esc(line.material),
        fmt(line.netQty, 2),
        fmt(line.wastePct, 1),
        fmt(line.orderQty, 2),
        esc(line.unit),
        String(line.packs),
        esc(packLabel),
        esc(line.packSizeLabel),
        esc(line.calcNote),
      ].join(';'),
    );
  }

  return `\uFEFF${rows.join('\r\n')}`;
}
