import type {
  FloorLevel,
  KantierProject,
  MepLayerId,
  MepMaterialType,
  MepNodeSubtype,
  PriceUnit,
  VatRate,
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
import {
  DEFAULT_VAT_RATE,
  resolvePriceForCode,
  round2,
  VALID_VAT_RATES,
} from '@/engine/pricing';

export type BomCategory =
  | 'demolition'
  | 'structure'
  | 'electrical'
  | 'plumbing'
  | 'heating'
  | 'gas';

export const BOM_CATEGORY_ORDER: BomCategory[] = [
  'demolition',
  'structure',
  'electrical',
  'plumbing',
  'heating',
  'gas',
];

export const BOM_CATEGORY_LABELS: Record<BomCategory, string> = {
  demolition: 'Demolizioni e Smaltimenti',
  structure: 'Struttura e Finiture',
  electrical: 'Impianto Elettrico e Dati',
  plumbing: 'Impianto Idraulico e Scarichi',
  heating: 'Impianto Termico / Riscaldamento',
  gas: 'Impianto Gas',
};

export const BOM_CATEGORY_COLORS: Record<BomCategory, string> = {
  demolition: '#CA8A04',
  structure: '#373A36',
  electrical: '#EA580C',
  plumbing: '#0284C7',
  heating: '#DC2626',
  gas: '#D97706',
};

export type { VatRate };

export interface VatBreakdownRow {
  rate: VatRate;
  taxable: number;
  vat: number;
  gross: number;
}

export interface BomLineItem {
  id: string;
  category: BomCategory;
  /** Stable price list key / code */
  key: string;
  /** Alias of `key` for listino / PDF / XPWE exports */
  code: string;
  label: string;
  unit: PriceUnit;
  qtyNet: number;
  wastePercent: number;
  qtyGross: number;
  /** Internal material unit cost (EUR/unit) */
  unitCostMaterial: number;
  /** Internal labor unit cost (EUR/unit) */
  unitCostLabor: number;
  /** Total internal unit cost = round2(unitCostMaterial + unitCostLabor) */
  unitCost: number;
  /** Markup percentage over unitCost */
  markupPct: number;
  /** Client unit sale price = round2(unitCost * (1 + markupPct / 100)) */
  unitSalePrice: number;
  /** Applicable VAT rate for this line */
  vatRate: VatRate | 0;
  totalMaterial: number;
  totalLabor: number;
  /** Internal total line cost = round2(qtyGross * unitCost) */
  lineCost: number;
  /** Client net sale amount = round2(qtyGross * unitSalePrice) */
  lineSaleNet: number;
  /** Internal margin = round2(lineSaleNet - lineCost) */
  lineMargin: number;
  /** Line VAT amount = round2(lineSaleNet * (vatRate / 100)) */
  lineVat: number;
  /** Client gross amount = round2(lineSaleNet + lineVat) */
  lineGross: number;
  /** Net sale total (equals `lineSaleNet`; equals `lineCost` when markupPct === 0) */
  total: number;
  notes?: string;
}

export interface BomCategorySummary {
  category: BomCategory;
  label: string;
  items: BomLineItem[];
  totalMaterial: number;
  totalLabor: number;
  totalCost: number;
  totalSaleNet: number;
  totalMargin: number;
  totalVat: number;
  totalGross: number;
  total: number;
}

export interface BomReport {
  scopeLabel: string;
  vatRate: VatRate | 0;
  categories: BomCategorySummary[];
  allItems: BomLineItem[];
  totalMaterial: number;
  totalLabor: number;
  totalCost: number;
  totalSaleNet: number;
  totalMargin: number;
  totalMarginPct: number;
  vatBreakdown: VatBreakdownRow[];
  totalVat: number;
  totalGross: number;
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
  price: {
    materialCost: number;
    laborCost: number;
    unitCost: number;
    markupPct: number;
    unitSalePrice: number;
    vatRate: VatRate | 0;
    wastePercent: number;
    unit?: PriceUnit;
  },
  notes?: string,
): BomLineItem {
  const wastePercent = Math.max(0, price.wastePercent);
  const qtyGross = qtyNet * (1 + wastePercent / 100);
  const totalMaterial = round2(qtyGross * price.materialCost);
  const totalLabor = round2(qtyGross * price.laborCost);
  const lineCost = round2(qtyGross * price.unitCost);
  const lineSaleNet = round2(qtyGross * price.unitSalePrice);
  const lineMargin = round2(lineSaleNet - lineCost);
  const lineVat = round2(lineSaleNet * (price.vatRate / 100));
  const lineGross = round2(lineSaleNet + lineVat);
  return {
    id,
    category,
    key,
    code: key,
    label,
    unit: price.unit ?? unit,
    qtyNet,
    wastePercent,
    qtyGross,
    unitCostMaterial: price.materialCost,
    unitCostLabor: price.laborCost,
    unitCost: price.unitCost,
    markupPct: price.markupPct,
    unitSalePrice: price.unitSalePrice,
    vatRate: price.vatRate,
    totalMaterial,
    totalLabor,
    lineCost,
    lineSaleNet,
    lineMargin,
    lineVat,
    lineGross,
    total: lineSaleNet,
    notes,
  };
}

/**
 * Pure reactive Bill of Quantities (Computo Metrico) calculator.
 * Supports whole-house aggregation or single-floor filtering, dual Cost/Sale pricing,
 * and per-item / per-category / project differentiated VAT (4% / 10% / 22%).
 */
export function computeBom(
  project: KantierProject,
  scopeFloorId: 'all' | string = 'all',
  fallbackVatRate: VatRate | 0 = DEFAULT_VAT_RATE,
): BomReport {
  const resolveItemPrice = (
    key: string,
    category: BomCategory,
    fallbackUnit: PriceUnit,
  ) => resolvePriceForCode(project, key, category, fallbackUnit, fallbackVatRate);
  const floors: FloorLevel[] =
    scopeFloorId === 'all'
      ? project.floors
      : project.floors.filter((f) => f.id === scopeFloorId);

  const scopeLabel =
    scopeFloorId === 'all'
      ? `Tutta la casa (${project.floors.length} ${project.floors.length === 1 ? 'piano' : 'piani'})`
      : floors[0]?.name ?? 'Piano';

  const items: BomLineItem[] = [];

  // 1. STRUCTURE & DEMOLITIONS: Load-bearing & Partition walls (gross & net deducting openings) + Room Floors
  let lbGrossSqm = 0;
  let lbNetSqm = 0;
  let partGrossSqm = 0;
  let partNetSqm = 0;
  let demTramSqm = 0;
  let demMurSqm = 0;
  let demRubbleMc = 0;
  let demOpeningsCount = 0;
  let usefulFloorAreaSqm = 0;
  let totalRoomPerimeterM = 0;

  for (const fl of floors) {
    const wallById = new Map<string, (typeof fl.walls)[number]>();
    for (const w of fl.walls) wallById.set(w.id, w);

    const activeOpeningAreaByWall = new Map<string, number>();
    const allOpeningAreaByWall = new Map<string, number>();
    for (const op of fl.openings) {
      const area = (op.width / 100) * (op.height / 100);
      allOpeningAreaByWall.set(op.wallId, (allOpeningAreaByWall.get(op.wallId) ?? 0) + area);
      if (op.phase !== 'demolish') {
        activeOpeningAreaByWall.set(
          op.wallId,
          (activeOpeningAreaByWall.get(op.wallId) ?? 0) + area,
        );
      } else {
        const host = wallById.get(op.wallId);
        if (!host || host.phase !== 'demolish') {
          demOpeningsCount += 1;
        }
      }
    }

    for (const wall of fl.walls) {
      const gross = (wallLength(wall) / 100) * (wall.height / 100);
      if (wall.phase === 'demolish') {
        const openingsArea = allOpeningAreaByWall.get(wall.id) ?? 0;
        const net = Math.max(0, gross - openingsArea);
        if (wall.thickness <= 15) {
          demTramSqm += net;
        } else {
          demMurSqm += net;
        }
        demRubbleMc += net * (wall.thickness / 100);
        continue;
      }

      const openingsArea = activeOpeningAreaByWall.get(wall.id) ?? 0;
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

  // 1a. DEMOLITIONS & DISPOSAL (emitted ONLY when quantities > 0)
  if (demTramSqm > 0.01) {
    const price = resolveItemPrice('DEM_TRAM', 'demolition', 'mq');
    items.push(
      makeLine(
        'bom_dem_tram',
        'demolition',
        'DEM_TRAM',
        price.label ?? 'Demolizione tramezzi (spessore ≤ 15 cm)',
        'mq',
        demTramSqm,
        price,
        'Superficie netta detratta di eventuali fori',
      ),
    );
  }

  if (demMurSqm > 0.01) {
    const price = resolveItemPrice('DEM_MUR', 'demolition', 'mq');
    items.push(
      makeLine(
        'bom_dem_mur',
        'demolition',
        'DEM_MUR',
        price.label ?? 'Demolizione muratura portante / spessa (> 15 cm)',
        'mq',
        demMurSqm,
        price,
        'Superficie netta detratta di eventuali fori',
      ),
    );
  }

  if (demOpeningsCount > 0) {
    const price = resolveItemPrice('DEM_INF', 'demolition', 'pz');
    items.push(
      makeLine(
        'bom_dem_inf',
        'demolition',
        'DEM_INF',
        price.label ?? 'Rimozione infissi esistenti (porte / finestre)',
        'pz',
        demOpeningsCount,
        price,
        'Aperture marcate da demolire su murature esistenti',
      ),
    );
  }

  if (demRubbleMc > 0.005) {
    const price = resolveItemPrice('DEM_SMALT', 'demolition', 'mc');
    items.push(
      makeLine(
        'bom_dem_smalt',
        'demolition',
        'DEM_SMALT',
        price.label ?? 'Trasporto e smaltimento macerie a discarica autorizzata',
        'mc',
        demRubbleMc,
        price,
        `Volume stimato da ${(demTramSqm + demMurSqm).toFixed(2)} mq di muratura demolita`,
      ),
    );
  }

  if (lbNetSqm > 0.01) {
    const price = resolveItemPrice('wall_load_bearing', 'structure', 'mq');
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
    const price = resolveItemPrice('wall_partition', 'structure', 'mq');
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
    const price = resolveItemPrice('floor_finish', 'structure', 'mq');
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
    const price = resolveItemPrice(bucket.materialType, bucket.layer, 'm');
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
    const chasePrice = resolveItemPrice('electrical_wall_chase', 'electrical', 'm');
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
    const plumbChasePrice = resolveItemPrice('plumbing_wall_chase', 'plumbing', 'm');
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
    const price = resolveItemPrice(def.key, 'electrical', 'm');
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
      const panelPrice = resolveItemPrice('radiant_insulation_panel', 'heating', 'mq');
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
    const price = resolveItemPrice(subtype, bucket.layer, 'pz');
    const label = price.label ?? MEP_NODE_PRESETS[subtype].label;
    const note =
      bucket.autoCount > 0
        ? `Di cui ${bucket.autoCount} generati automaticamente`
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
  for (const [eKey, bucket] of elbowBuckets.entries()) {
    const elbowPrice = resolveItemPrice('fitting_elbow_90', bucket.layer, 'pz');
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
    const totalMaterial = round2(catItems.reduce((s, i) => s + i.totalMaterial, 0));
    const totalLabor = round2(catItems.reduce((s, i) => s + i.totalLabor, 0));
    const totalCost = round2(catItems.reduce((s, i) => s + i.lineCost, 0));
    const totalSaleNet = round2(catItems.reduce((s, i) => s + i.lineSaleNet, 0));
    const totalMargin = round2(totalSaleNet - totalCost);
    const totalVat = round2(catItems.reduce((s, i) => s + i.lineVat, 0));
    const totalGross = round2(totalSaleNet + totalVat);
    categories.push({
      category: cat,
      label: BOM_CATEGORY_LABELS[cat],
      items: catItems,
      totalMaterial,
      totalLabor,
      totalCost,
      totalSaleNet,
      totalMargin,
      totalVat,
      totalGross,
      total: totalSaleNet,
    });
  }

  const totalMaterial = round2(categories.reduce((s, c) => s + c.totalMaterial, 0));
  const totalLabor = round2(categories.reduce((s, c) => s + c.totalLabor, 0));
  const totalCost = round2(categories.reduce((s, c) => s + c.totalCost, 0));
  const totalSaleNet = round2(categories.reduce((s, c) => s + c.totalSaleNet, 0));
  const totalMargin = round2(totalSaleNet - totalCost);
  const totalMarginPct =
    totalSaleNet > 0 ? round2((totalMargin / totalSaleNet) * 100) : 0;

  // VAT breakdown (Castelletto IVA) grouped by rate 4% / 10% / 22%
  const vatBreakdown: VatBreakdownRow[] = [];
  for (const rate of VALID_VAT_RATES) {
    const taxable = round2(
      items
        .filter((it) => it.vatRate === rate)
        .reduce((s, it) => s + it.lineSaleNet, 0),
    );
    if (taxable > 0) {
      const vat = round2(taxable * (rate / 100));
      vatBreakdown.push({
        rate,
        taxable,
        vat,
        gross: round2(taxable + vat),
      });
    }
  }

  const totalVat = round2(vatBreakdown.reduce((s, r) => s + r.vat, 0));
  const totalGross = round2(totalSaleNet + totalVat);
  const effectiveDefaultVat: VatRate | 0 =
    project.pricing?.defaultVatRate ?? fallbackVatRate;

  return {
    scopeLabel,
    vatRate: effectiveDefaultVat,
    categories,
    allItems: items,
    totalMaterial,
    totalLabor,
    totalCost,
    totalSaleNet,
    totalMargin,
    totalMarginPct,
    vatBreakdown,
    totalVat,
    totalGross,
    subtotalNet: totalSaleNet,
    vatAmount: totalVat,
    grandTotal: totalGross,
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

/**
 * Builds an Italian-Excel-compatible CSV (UTF-8 BOM, semicolon delimiter, decimal comma).
 * In `'client'` mode, strictly omits all internal cost, markup, and margin columns.
 */
export function buildBomCsv(
  project: KantierProject,
  report: BomReport,
  viewMode: 'internal' | 'client' = 'internal',
): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines: string[] = [];

  lines.push([esc('KANTIER — Computo Metrico Preliminare'), esc(project.meta.name)].join(';'));
  lines.push(
    [
      esc('Ambito'),
      esc(report.scopeLabel),
      esc('Data'),
      esc(new Date().toLocaleDateString('it-IT')),
    ].join(';'),
  );
  lines.push('');

  if (viewMode === 'client') {
    lines.push(
      [
        'Categoria',
        'Codice',
        'Descrizione',
        'U.M.',
        'Quantità',
        'Prezzo Unit. (€)',
        'IVA %',
        'Importo Netto (€)',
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
            esc(item.code),
            esc(item.label),
            esc(item.unit),
            formatItCsvNumber(item.qtyGross, 2),
            formatItCsvNumber(item.unitSalePrice, 2),
            `${item.vatRate}%`,
            formatItCsvNumber(item.lineSaleNet, 2),
            esc(item.notes ?? ''),
          ].join(';'),
        );
      }
    }

    lines.push('');
    lines.push(
      ['', '', esc('Imponibile Netto'), '', '', '', '', formatItCsvNumber(report.totalSaleNet, 2), ''].join(
        ';',
      ),
    );
    for (const row of report.vatBreakdown) {
      lines.push(
        [
          '',
          '',
          esc(`IVA ${row.rate}% (su ${formatItCsvNumber(row.taxable, 2)} €)`),
          '',
          '',
          '',
          `${row.rate}%`,
          formatItCsvNumber(row.vat, 2),
          '',
        ].join(';'),
      );
    }
    lines.push(
      ['', '', esc('Totale IVA'), '', '', '', '', formatItCsvNumber(report.totalVat, 2), ''].join(
        ';',
      ),
    );
    lines.push(
      [
        '',
        '',
        esc('TOTALE COMPLESSIVO'),
        '',
        '',
        '',
        '',
        formatItCsvNumber(report.totalGross, 2),
        '',
      ].join(';'),
    );
  } else {
    lines.push(
      [
        'Categoria',
        'Codice',
        'Voce',
        'U.M.',
        'Q.tà Netta',
        'Sfrido %',
        'Q.tà Lorda',
        '€/u Materiali',
        '€/u Manodopera',
        '€/u Costo',
        'Ricarico %',
        '€/u Vendita',
        'IVA %',
        'Costo Tot. (€)',
        'Vendita Netto (€)',
        'Margine (€)',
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
            esc(item.code),
            esc(item.label),
            esc(item.unit),
            formatItCsvNumber(item.qtyNet, 2),
            formatItCsvNumber(item.wastePercent, 1),
            formatItCsvNumber(item.qtyGross, 2),
            formatItCsvNumber(item.unitCostMaterial, 2),
            formatItCsvNumber(item.unitCostLabor, 2),
            formatItCsvNumber(item.unitCost, 2),
            formatItCsvNumber(item.markupPct, 2),
            formatItCsvNumber(item.unitSalePrice, 2),
            `${item.vatRate}%`,
            formatItCsvNumber(item.lineCost, 2),
            formatItCsvNumber(item.lineSaleNet, 2),
            formatItCsvNumber(item.lineMargin, 2),
            esc(item.notes ?? ''),
          ].join(';'),
        );
      }
    }

    lines.push('');
    lines.push(
      [
        '',
        '',
        esc('Totale Costo Interno'),
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        formatItCsvNumber(report.totalCost, 2),
        '',
        '',
        '',
      ].join(';'),
    );
    lines.push(
      [
        '',
        '',
        esc('Imponibile Vendita Netto'),
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        formatItCsvNumber(report.totalSaleNet, 2),
        formatItCsvNumber(report.totalMargin, 2),
        '',
      ].join(';'),
    );
    for (const row of report.vatBreakdown) {
      lines.push(
        [
          '',
          '',
          esc(`IVA ${row.rate}% (su ${formatItCsvNumber(row.taxable, 2)} €)`),
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          `${row.rate}%`,
          '',
          formatItCsvNumber(row.vat, 2),
          '',
          '',
        ].join(';'),
      );
    }
    lines.push(
      [
        '',
        '',
        esc('TOTALE COMPLESSIVO IVA INCL.'),
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        formatItCsvNumber(report.totalGross, 2),
        '',
        '',
      ].join(';'),
    );
  }

  lines.push('');
  lines.push(
    esc(
      'Nota: stima preliminare basata sul modello geometrico KANTIER; non sostituisce un computo metrico estimativo definitivo né un preventivo vincolante d\'impresa.',
    ),
  );

  // Prepend UTF-8 BOM for direct opening in Italian Excel without encoding corruption
  return `\uFEFF${lines.join('\r\n')}`;
}
