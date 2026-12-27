import type {
  FloorLevel,
  KantierProject,
  LayerId,
  MepLayerId,
  MepMaterialType,
  MepNodeSubtype,
  PriceListItem,
  PriceUnit,
} from '@/types/project';
import {
  MEP_LAYER_SHORT_LABELS,
  MEP_MATERIAL_PRESETS,
  MEP_NODE_PRESETS,
} from '@/data/defaults';
import {
  computePolygonAreaSqm,
  computePolygonPerimeterM,
  distance3D,
  wallLength,
} from '@/engine/geometry';
import { classifySegmentZone } from '@/engine/autoRouting';
import { isHeatedRoom } from '@/engine/radiantHeating';

export type BomCategory = 'structure' | 'electrical' | 'plumbing' | 'heating' | 'gas';

export const BOM_CATEGORY_ORDER: BomCategory[] = [
  'structure',
  'electrical',
  'plumbing',
  'heating',
  'gas',
];

export const BOM_CATEGORY_LABELS: Record<BomCategory, string> = {
  structure: 'Struttura e Finiture',
  electrical: 'Impianto Elettrico e Dati',
  plumbing: 'Impianto Idraulico e Scarichi',
  heating: 'Impianto Termico / Riscaldamento',
  gas: 'Impianto Gas',
};

export type VatRate = 0 | 10 | 22;

export interface BomLineItem {
  id: string;
  category: BomCategory;
  key: string;
  label: string;
  unit: PriceUnit;
  qtyNet: number;
  wastePercent: number;
  qtyGross: number;
  unitCostMaterial: number;
  unitCostLabor: number;
  totalMaterial: number;
  totalLabor: number;
  total: number;
  notes?: string;
}

export interface BomCategorySummary {
  category: BomCategory;
  label: string;
  items: BomLineItem[];
  totalMaterial: number;
  totalLabor: number;
  total: number;
}

export interface BomReport {
  scopeLabel: string;
  vatRate: VatRate;
  categories: BomCategorySummary[];
  allItems: BomLineItem[];
  totalMaterial: number;
  totalLabor: number;
  subtotalNet: number;
  vatAmount: number;
  grandTotal: number;
  metrics: {
    usefulFloorAreaSqm: number;
    totalRoomPerimeterM: number;
    grossWallAreaSqm: number;
    netWallAreaSqm: number;
    totalRouteLengthNetM: number;
    totalElbows90: number;
    electricalWallChaseM: number;
    electricalFloorScreedM: number;
    plumbingWallChaseM: number;
    plumbingFloorScreedM: number;
    totalWallChaseM: number;
  };
}

function findPriceItem(
  priceList: PriceListItem[],
  key: string,
  fallbackLayer: LayerId,
  fallbackUnit: PriceUnit,
): { unitCostMaterial: number; unitCostLabor: number; wastePercent: number; label?: string } {
  const exact = priceList.find((p) => p.key === key);
  if (exact) return exact;
  const sameLayerUnit = priceList.find(
    (p) => p.layer === fallbackLayer && p.unit === fallbackUnit,
  );
  if (sameLayerUnit) return sameLayerUnit;
  return { unitCostMaterial: 0, unitCostLabor: 0, wastePercent: fallbackUnit === 'm' ? 10 : 0 };
}

/**
 * Counts 90° elbows (angle change between 60° and 120°) along a 3D polyline.
 */
function countElbows90(points: { x: number; y: number; z: number }[]): number {
  if (points.length < 3) return 0;
  let count = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const next = points[i + 1]!;
    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v1z = curr.z - prev.z;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const v2z = next.z - curr.z;
    const l1 = Math.hypot(v1x, v1y, v1z);
    const l2 = Math.hypot(v2x, v2y, v2z);
    if (l1 < 0.5 || l2 < 0.5) continue;
    const dot = (v1x * v2x + v1y * v2y + v1z * v2z) / (l1 * l2);
    const clamped = Math.max(-1, Math.min(1, dot));
    const angleDeg = (Math.acos(clamped) * 180) / Math.PI;
    if (angleDeg >= 60 && angleDeg <= 120) {
      count += 1;
    }
  }
  return count;
}

function makeLine(
  id: string,
  category: BomCategory,
  key: string,
  label: string,
  unit: PriceUnit,
  qtyNet: number,
  price: { unitCostMaterial: number; unitCostLabor: number; wastePercent: number },
  notes?: string,
): BomLineItem {
  const wastePercent = Math.max(0, price.wastePercent);
  const qtyGross = qtyNet * (1 + wastePercent / 100);
  const totalMaterial = qtyGross * price.unitCostMaterial;
  const totalLabor = qtyGross * price.unitCostLabor;
  return {
    id,
    category,
    key,
    label,
    unit,
    qtyNet,
    wastePercent,
    qtyGross,
    unitCostMaterial: price.unitCostMaterial,
    unitCostLabor: price.unitCostLabor,
    totalMaterial,
    totalLabor,
    total: totalMaterial + totalLabor,
    notes,
  };
}

/**
 * Pure reactive Bill of Quantities (Computo Metrico) calculator.
 * Supports whole-house aggregation or single-floor filtering.
 */
export function computeBom(
  project: KantierProject,
  scopeFloorId: 'all' | string,
  vatRate: VatRate,
): BomReport {
  const floors: FloorLevel[] =
    scopeFloorId === 'all'
      ? project.floors
      : project.floors.filter((f) => f.id === scopeFloorId);

  const scopeLabel =
    scopeFloorId === 'all'
      ? `Tutta la casa (${project.floors.length} ${project.floors.length === 1 ? 'piano' : 'piani'})`
      : floors[0]?.name ?? 'Piano';

  const items: BomLineItem[] = [];

  // 1. STRUCTURE: Load-bearing & Partition walls (gross & net deducting openings) + Room Floors
  let lbGrossSqm = 0;
  let lbNetSqm = 0;
  let partGrossSqm = 0;
  let partNetSqm = 0;
  let usefulFloorAreaSqm = 0;
  let totalRoomPerimeterM = 0;

  for (const fl of floors) {
    const openingAreaByWall = new Map<string, number>();
    for (const op of fl.openings) {
      const area = (op.width / 100) * (op.height / 100);
      openingAreaByWall.set(op.wallId, (openingAreaByWall.get(op.wallId) ?? 0) + area);
    }

    for (const wall of fl.walls) {
      const gross = (wallLength(wall) / 100) * (wall.height / 100);
      const openingsArea = openingAreaByWall.get(wall.id) ?? 0;
      const net = Math.max(0, gross - openingsArea);
      if (wall.type === 'load_bearing') {
        lbGrossSqm += gross;
        lbNetSqm += net;
      } else {
        partGrossSqm += gross;
        partNetSqm += net;
      }
    }

    for (const room of fl.rooms) {
      usefulFloorAreaSqm += computePolygonAreaSqm(room.points);
      totalRoomPerimeterM += computePolygonPerimeterM(room.points);
    }
  }

  if (lbNetSqm > 0.01) {
    const price = findPriceItem(project.priceList, 'wall_load_bearing', 'structure', 'mq');
    items.push(
      makeLine(
        'bom_wall_lb',
        'structure',
        'wall_load_bearing',
        price.label ?? 'Muratura portante / perimetrale (netta fori)',
        'mq',
        lbNetSqm,
        price,
        `Lorda: ${lbGrossSqm.toFixed(2)} mq`,
      ),
    );
  }

  if (partNetSqm > 0.01) {
    const price = findPriceItem(project.priceList, 'wall_partition', 'structure', 'mq');
    items.push(
      makeLine(
        'bom_wall_part',
        'structure',
        'wall_partition',
        price.label ?? 'Tramezzi interni (netti fori)',
        'mq',
        partNetSqm,
        price,
        `Lorda: ${partGrossSqm.toFixed(2)} mq`,
      ),
    );
  }

  if (usefulFloorAreaSqm > 0.01) {
    const price = findPriceItem(project.priceList, 'floor_finish', 'structure', 'mq');
    items.push(
      makeLine(
        'bom_floor',
        'structure',
        'floor_finish',
        price.label ?? 'Massetto e pavimentazioni locali',
        'mq',
        usefulFloorAreaSqm,
        price,
        `Perimetro totale: ${totalRoomPerimeterM.toFixed(1)} ml`,
      ),
    );
  }

  // 2. MEP ROUTES (3D Euclidean lengths grouped by materialType + diameterMm + plumbing circuit role) & 90° Elbows
  const routeBuckets = new Map<
    string,
    {
      layer: MepLayerId;
      materialType: MepMaterialType;
      diameterMm: number;
      lengthM: number;
      variantTag?: string;
    }
  >();
  const elbowBuckets = new Map<
    string,
    { layer: MepLayerId; diameterMm: number; count: number }
  >();

  let totalRouteLengthNetM = 0;
  let totalElbows90 = 0;
  let electricalWallChaseM = 0;
  let electricalFloorScreedM = 0;
  let electricalCeilingM = 0;
  let plumbingWallChaseM = 0;
  let plumbingFloorScreedM = 0;

  // Electrical conductor estimates by nominal section (1.5 / 2.5 / 4 / 6 mm² -> 3 conductors F+N+PE)
  const cableLengthBySection: Record<'1.5' | '2.5' | '4' | '6', number> = {
    '1.5': 0,
    '2.5': 0,
    '4': 0,
    '6': 0,
  };

  for (const fl of floors) {
    for (const route of fl.mepRoutes) {
      if (route.points.length < 2) continue;
      let lenCm = 0;
      for (let i = 0; i < route.points.length - 1; i++) {
        const a = route.points[i];
        const b = route.points[i + 1];
        if (!a || !b) continue;
        const segCm = distance3D(a, b);
        lenCm += segCm;

        if (route.layer === 'electrical') {
          const zone = classifySegmentZone(a, b);
          if (zone === 'wall_chase') electricalWallChaseM += segCm / 100;
          else if (zone === 'floor_screed') electricalFloorScreedM += segCm / 100;
          else electricalCeilingM += segCm / 100;
        } else if (route.layer === 'plumbing') {
          const zone = classifySegmentZone(a, b);
          if (zone === 'wall_chase') plumbingWallChaseM += segCm / 100;
          else plumbingFloorScreedM += segCm / 100;
        }
      }
      const lenM = lenCm / 100;
      totalRouteLengthNetM += lenM;

      // For electrical power routes, group conduit by corrugated diameter & accumulate FS17 cables separately
      let conduitKey: MepMaterialType = route.materialType;
      if (
        route.layer === 'electrical' &&
        route.materialType !== 'cable_lan_cat6' &&
        route.materialType !== 'cable_tv_coax'
      ) {
        conduitKey =
          route.diameterMm >= 32
            ? 'corrugated_pvc_32'
            : route.diameterMm >= 25
              ? 'corrugated_pvc_25'
              : 'corrugated_pvc_20';

        const sec =
          route.cableSectionMm2 ??
          (route.materialType === 'cable_fs17_6_0'
            ? 6
            : route.materialType === 'cable_fs17_1_5'
              ? 1.5
              : route.materialType === 'cable_fs17_4_0' || route.diameterMm >= 25
                ? 4
                : 2.5);
        if (sec <= 1.5) cableLengthBySection['1.5'] += lenM;
        else if (sec >= 6) cableLengthBySection['6'] += lenM;
        else if (sec >= 4) cableLengthBySection['4'] += lenM;
        else cableLengthBySection['2.5'] += lenM;
      }

      // Distinguish Cold (AF) vs Hot (ACS) multilayer water lines for clear plumbing breakdown
      let variantTag: string | undefined;
      if (
        route.layer === 'plumbing' &&
        (conduitKey === 'multilayer_water_16' || conduitKey === 'multilayer_water_20')
      ) {
        if (/acs|calda/i.test(route.circuit ?? '')) variantTag = 'Acqua Calda ACS';
        else if (/af|fredda/i.test(route.circuit ?? '')) variantTag = 'Acqua Fredda AF';
      }

      const rKey = `${route.layer}__${conduitKey}__${route.diameterMm}${variantTag ? `__${variantTag}` : ''}`;
      const existing = routeBuckets.get(rKey);
      if (existing) {
        existing.lengthM += lenM;
      } else {
        routeBuckets.set(rKey, {
          layer: route.layer,
          materialType: conduitKey,
          diameterMm: route.diameterMm,
          lengthM: lenM,
          variantTag,
        });
      }

      // Count discrete 90° fittings only on rigid/multilayer plumbing, heating trunks & gas pipes
      // (skip flexible PVC electrical/data/TV conduits and PEX radiant floor serpentines)
      const isFlexibleConduit =
        route.layer === 'electrical' || route.materialType === 'heating_pex_16';
      const bends = isFlexibleConduit ? 0 : countElbows90(route.points);
      if (bends > 0) {
        totalElbows90 += bends;
        const eKey = `${route.layer}__${route.diameterMm}`;
        const existingBend = elbowBuckets.get(eKey);
        if (existingBend) existingBend.count += bends;
        else elbowBuckets.set(eKey, { layer: route.layer, diameterMm: route.diameterMm, count: bends });
      }
    }
  }

  for (const [bucketKey, bucket] of routeBuckets.entries()) {
    const price = findPriceItem(project.priceList, bucket.materialType, bucket.layer, 'm');
    const baseLabel =
      price.label ?? MEP_MATERIAL_PRESETS[bucket.materialType]?.label ?? bucket.materialType;
    const diaLabel = baseLabel.includes(`Ø${bucket.diameterMm}`)
      ? baseLabel
      : `${baseLabel} (Ø${bucket.diameterMm} mm)`;
    const fullLabel = bucket.variantTag ? `${diaLabel} — ${bucket.variantTag}` : diaLabel;
    items.push(
      makeLine(
        `bom_route_${bucketKey}`,
        bucket.layer,
        bucket.materialType,
        fullLabel,
        'm',
        bucket.lengthM,
        price,
      ),
    );
  }

  // 2b. Wall chases (scanalature a muro) for Electrical and Plumbing separately so category subtotals stay accurate
  if (electricalWallChaseM > 0.05) {
    const chasePrice = findPriceItem(
      project.priceList,
      'electrical_wall_chase',
      'electrical',
      'm',
    );
    const screedNotes: string[] = [];
    if (electricalFloorScreedM > 0.05) {
      screedNotes.push(`Posa a pavimento (massetto): ${electricalFloorScreedM.toFixed(1)} m`);
    }
    if (electricalCeilingM > 0.05) {
      screedNotes.push(`Posa a soffitto: ${electricalCeilingM.toFixed(1)} m`);
    }
    items.push(
      makeLine(
        'bom_elec_wall_chase',
        'electrical',
        'electrical_wall_chase',
        chasePrice.label ?? 'Tracce / scanalature a muro elettriche e chiusura malta',
        'm',
        electricalWallChaseM,
        chasePrice,
        screedNotes.length > 0 ? screedNotes.join(' · ') : 'Solo tratti in parete (verticali/orizzontali)',
      ),
    );
  }

  if (plumbingWallChaseM > 0.05) {
    const plumbChasePrice = findPriceItem(
      project.priceList,
      'plumbing_wall_chase',
      'plumbing',
      'm',
    );
    items.push(
      makeLine(
        'bom_plumb_wall_chase',
        'plumbing',
        'plumbing_wall_chase',
        plumbChasePrice.label ?? 'Tracce / scanalature a muro idrauliche e chiusura',
        'm',
        plumbingWallChaseM,
        plumbChasePrice,
        plumbingFloorScreedM > 0.05
          ? `Posa a pavimento (massetto): ${plumbingFloorScreedM.toFixed(1)} m`
          : 'Solo tratti verticali / in parete',
      ),
    );
  }

  const cableDefs: {
    sec: '1.5' | '2.5' | '4' | '6';
    key: MepMaterialType;
    fallbackLabel: string;
  }[] = [
    { sec: '1.5', key: 'cable_fs17_1_5', fallbackLabel: 'Cavo FS17 1,5 mm² (Luci)' },
    { sec: '2.5', key: 'cable_fs17_2_5', fallbackLabel: 'Cavo FS17 2,5 mm² (Prese)' },
    { sec: '4', key: 'cable_fs17_4_0', fallbackLabel: 'Cavo FS17 4 mm² (Forza / Dorsali)' },
    { sec: '6', key: 'cable_fs17_6_0', fallbackLabel: 'Cavo FS17 6 mm² (Piano Induzione)' },
  ];

  for (const def of cableDefs) {
    const conduitM = cableLengthBySection[def.sec];
    if (conduitM <= 0.05) continue;
    const price = findPriceItem(project.priceList, def.key, 'electrical', 'm');
    // Preliminary estimate: 3 conductors (Phase + Neutral + Earth) per conduit run
    const conductorsM = conduitM * 3;
    items.push(
      makeLine(
        `bom_cable_${def.sec}`,
        'electrical',
        def.key,
        price.label ?? def.fallbackLabel,
        'm',
        conductorsM,
        price,
        `Stima preliminare: 3 conduttori (F+N+PE) × ${conduitM.toFixed(1)} m di corrugato`,
      ),
    );
  }

  // 2c. Radiant Underfloor Heating Insulation Panel (mq of heated rooms only, excluding Garage/Portico/Terrazzo/Ripostiglio)
  const hasRadiantSystem = floors.some(
    (fl) =>
      fl.mepRoutes.some((r) => r.materialType === 'heating_pex_16') ||
      fl.mepNodes.some((n) => n.subtype === 'floor_manifold'),
  );
  if (hasRadiantSystem) {
    let heatedFloorSqm = 0;
    let heatedRoomCount = 0;
    for (const fl of floors) {
      for (const rm of fl.rooms) {
        if (!isHeatedRoom(rm)) continue;
        heatedFloorSqm += computePolygonAreaSqm(rm.points);
        heatedRoomCount += 1;
      }
    }
    if (heatedFloorSqm > 0.5) {
      const panelPrice = findPriceItem(
        project.priceList,
        'radiant_insulation_panel',
        'heating',
        'mq',
      );
      items.push(
        makeLine(
          'bom_radiant_insulation_panel',
          'heating',
          'radiant_insulation_panel',
          panelPrice.label ?? 'Pannello isolante bugnato per riscaldamento a pavimento',
          'mq',
          heatedFloorSqm,
          panelPrice,
          `${heatedRoomCount} locali riscaldati (esclusi Garage, Portico, Terrazzo, Ripostiglio)`,
        ),
      );
    }
  }

  // 3. MEP NODES (Special pieces grouped by subtype, noting auto-suggested junction boxes)
  const nodeBuckets = new Map<
    MepNodeSubtype,
    { layer: MepLayerId; count: number; autoCount: number }
  >();
  for (const fl of floors) {
    for (const node of fl.mepNodes) {
      const existing = nodeBuckets.get(node.subtype);
      if (existing) {
        existing.count += 1;
        if (node.autoGenerated) existing.autoCount += 1;
      } else {
        nodeBuckets.set(node.subtype, {
          layer: node.layer,
          count: 1,
          autoCount: node.autoGenerated ? 1 : 0,
        });
      }
    }
  }

  for (const [subtype, bucket] of nodeBuckets.entries()) {
    const price = findPriceItem(project.priceList, subtype, bucket.layer, 'pz');
    const label = price.label ?? MEP_NODE_PRESETS[subtype].label;
    const note =
      bucket.autoCount > 0
        ? `Di cui ${bucket.autoCount} suggerite da auto-routing`
        : undefined;
    items.push(
      makeLine(
        `bom_node_${subtype}`,
        bucket.layer,
        subtype,
        label,
        'pz',
        bucket.count,
        price,
        note,
      ),
    );
  }

  // 4. AUTOMATIC 90° ELBOWS grouped by layer & diameter
  const elbowPrice = findPriceItem(project.priceList, 'fitting_elbow_90', 'plumbing', 'pz');
  for (const [eKey, bucket] of elbowBuckets.entries()) {
    items.push(
      makeLine(
        `bom_elbow_${eKey}`,
        bucket.layer,
        'fitting_elbow_90',
        `Curve / raccordi 90° Ø${bucket.diameterMm} mm (${MEP_LAYER_SHORT_LABELS[bucket.layer]})`,
        'pz',
        bucket.count,
        elbowPrice,
        'Stima automatica su cambi direzione 60°–120°',
      ),
    );
  }

  // Group into ordered categories
  const categories: BomCategorySummary[] = [];
  for (const cat of BOM_CATEGORY_ORDER) {
    const catItems = items.filter((it) => it.category === cat);
    if (catItems.length === 0) continue;
    const totalMaterial = catItems.reduce((s, i) => s + i.totalMaterial, 0);
    const totalLabor = catItems.reduce((s, i) => s + i.totalLabor, 0);
    categories.push({
      category: cat,
      label: BOM_CATEGORY_LABELS[cat],
      items: catItems,
      totalMaterial,
      totalLabor,
      total: totalMaterial + totalLabor,
    });
  }

  const totalMaterial = categories.reduce((s, c) => s + c.totalMaterial, 0);
  const totalLabor = categories.reduce((s, c) => s + c.totalLabor, 0);
  const subtotalNet = totalMaterial + totalLabor;
  const vatAmount = subtotalNet * (vatRate / 100);
  const grandTotal = subtotalNet + vatAmount;

  return {
    scopeLabel,
    vatRate,
    categories,
    allItems: items,
    totalMaterial,
    totalLabor,
    subtotalNet,
    vatAmount,
    grandTotal,
    metrics: {
      usefulFloorAreaSqm,
      totalRoomPerimeterM,
      grossWallAreaSqm: lbGrossSqm + partGrossSqm,
      netWallAreaSqm: lbNetSqm + partNetSqm,
      totalRouteLengthNetM,
      totalElbows90,
      electricalWallChaseM,
      electricalFloorScreedM,
      plumbingWallChaseM,
      plumbingFloorScreedM,
      totalWallChaseM: electricalWallChaseM + plumbingWallChaseM,
    },
  };
}

/** Formats number with Italian decimal comma (e.g. 1234,50) for Excel CSV */
export function formatItCsvNumber(value: number, decimals = 2): string {
  return value.toFixed(decimals).replace('.', ',');
}

/** Builds an Italian-Excel-compatible CSV (UTF-8 BOM, semicolon delimiter, decimal comma). */
export function buildBomCsv(project: KantierProject, report: BomReport): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines: string[] = [];

  lines.push([esc('KANTIER — Computo Metrico Preliminare'), esc(project.meta.name)].join(';'));
  lines.push([esc('Ambito'), esc(report.scopeLabel), esc('Data'), esc(new Date().toLocaleDateString('it-IT'))].join(';'));
  lines.push('');
  lines.push(
    [
      'Categoria',
      'Voce',
      'U.M.',
      'Q.tà Netta',
      'Sfrido %',
      'Q.tà Lorda',
      '€/u Materiali',
      '€/u Manodopera',
      'Totale Materiali (€)',
      'Totale Manodopera (€)',
      'Totale Voce (€)',
      'Note',
    ]
      .map(esc)
      .join(';'),
  );

  for (const cat of report.categories) {
    for (const item of cat.items) {
      lines.push(
        [
          esc(cat.label),
          esc(item.label),
          esc(item.unit),
          formatItCsvNumber(item.qtyNet, 2),
          formatItCsvNumber(item.wastePercent, 1),
          formatItCsvNumber(item.qtyGross, 2),
          formatItCsvNumber(item.unitCostMaterial, 2),
          formatItCsvNumber(item.unitCostLabor, 2),
          formatItCsvNumber(item.totalMaterial, 2),
          formatItCsvNumber(item.totalLabor, 2),
          formatItCsvNumber(item.total, 2),
          esc(item.notes ?? ''),
        ].join(';'),
      );
    }
  }

  lines.push('');
  lines.push(['', esc('Totale Materiali'), '', '', '', '', '', '', formatItCsvNumber(report.totalMaterial, 2), '', '', ''].join(';'));
  lines.push(['', esc('Totale Manodopera'), '', '', '', '', '', '', '', formatItCsvNumber(report.totalLabor, 2), '', ''].join(';'));
  lines.push(['', esc('Imponibile Netto'), '', '', '', '', '', '', '', '', formatItCsvNumber(report.subtotalNet, 2), ''].join(';'));
  lines.push(['', esc(`IVA (${report.vatRate}%)`), '', '', '', '', '', '', '', '', formatItCsvNumber(report.vatAmount, 2), ''].join(';'));
  lines.push(['', esc('TOTALE COMPLESSIVO'), '', '', '', '', '', '', '', '', formatItCsvNumber(report.grandTotal, 2), ''].join(';'));
  lines.push('');
  lines.push(
    esc(
      'Nota: stima preliminare basata sul modello geometrico KANTIER; non sostituisce un computo metrico estimativo definitivo né un preventivo vincolante d\'impresa.',
    ),
  );

  // Prepend UTF-8 BOM for direct opening in Italian Excel without encoding corruption
  return `\uFEFF${lines.join('\r\n')}`;
}
