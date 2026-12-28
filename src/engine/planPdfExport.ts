import type {
  FloorLevel,
  FurnitureItem,
  KantierProject,
  MepNode,
  MepNodeSubtype,
  MepRoute,
  Opening,
  PhaseViewMode,
  Wall,
} from '@/types/project';
import {
  computePolygonAreaSqm,
  getWallPolygon,
  wallAngleRad,
  wallLength,
} from '@/engine/geometry';
import { computeRoomLabelPoint } from '@/engine/roomGeometry';
import { getOpeningCodeMap } from '@/engine/openingsSchedule';
import {
  getVisibleFloorStructure,
  hasRenovationPhases,
  resolveOpeningEffectivePhase,
} from '@/engine/constructionPhase';
import {
  buildAutoDimensions,
  type DimensionBounds,
  type DimensionSegment,
} from '@/engine/autoDimensions';
import { LAYER_META, MEP_NODE_PRESETS } from '@/data/defaults';
import {
  EMPTY_COMPANY_PROFILE,
  type CompanyLogoDataUrl,
  type CompanyProfile,
} from '@/services/companyProfileStore';
import { sanitizeFileName, saveBinaryFile } from '@/services/fileIO';

export type PdfPaperFormat = 'A4' | 'A3';
export type PdfOrientation = 'landscape' | 'portrait' | 'auto';
export type PdfScaleOption = 50 | 100 | 200 | 'fit';

export type BookletSheetId =
  | 'comparative'
  | 'architecture'
  | 'electrical'
  | 'plumbing'
  | 'radiant'
  | 'furniture';

export interface PlanLayerToggles {
  dimensions: boolean;
  furniture: boolean;
  electrical: boolean;
  plumbing: boolean;
  tvData: boolean;
  radiant: boolean;
  openingCodes: boolean;
  siteNotes: boolean;
}

export const DEFAULT_PLAN_LAYERS: PlanLayerToggles = {
  dimensions: true,
  furniture: true,
  electrical: false,
  plumbing: false,
  tvData: false,
  radiant: false,
  openingCodes: true,
  siteNotes: false,
};

export interface DrawingFitResult {
  fits: boolean;
  resolvedOrientation: 'landscape' | 'portrait';
  pageW: number;
  pageH: number;
  marginMm: number;
  footerBandH: number;
  usableW: number;
  usableH: number;
  drawingW: number;
  drawingH: number;
  mmPerCm: number;
  effectiveScale: number;
  scaleLabel: string;
  recommendedScale: 50 | 100 | 200 | 'fit';
  recommendedPaper: PdfPaperFormat;
}

export interface SinglePlanPdfOptions {
  project: KantierProject;
  floorId: string;
  phaseView: PhaseViewMode;
  paper: PdfPaperFormat;
  orientation: PdfOrientation;
  scale: PdfScaleOption;
  layers: PlanLayerToggles;
  company?: CompanyProfile;
  logo?: CompanyLogoDataUrl | null;
  drawingTitle?: string;
  sheetCode?: string;
}

export interface TradeBookletPdfOptions {
  project: KantierProject;
  scope: 'active' | 'all';
  activeFloorId: string;
  paper: PdfPaperFormat;
  orientation: PdfOrientation;
  scale: PdfScaleOption;
  sheets: BookletSheetId[];
  company?: CompanyProfile;
  logo?: CompanyLogoDataUrl | null;
}

export const BOOKLET_SHEET_DEFS: {
  id: BookletSheetId;
  shortTitle: string;
  title: string;
  description: string;
  phaseView: PhaseViewMode;
  attenuateArchitecture: boolean;
  sanitaryOnlyFurniture?: boolean;
  layers: PlanLayerToggles;
}[] = [
  {
    id: 'comparative',
    shortTitle: 'Gialli e Rossi',
    title: 'Tavola Comparativa — Gialli e Rossi',
    description: 'Esistenti grigio/nero, demolizioni in giallo, nuove costruzioni in rosso',
    phaseView: 'comparative',
    attenuateArchitecture: false,
    layers: {
      dimensions: true,
      furniture: false,
      electrical: false,
      plumbing: false,
      tvData: false,
      radiant: false,
      openingCodes: false,
      siteNotes: false,
    },
  },
  {
    id: 'architecture',
    shortTitle: 'Tav. 1 — Murature',
    title: 'Murature, Quote e Infissi',
    description: 'Muri, aperture con codici abaco, catene di quote e superfici stanze',
    phaseView: 'proposed',
    attenuateArchitecture: false,
    layers: {
      dimensions: true,
      furniture: false,
      electrical: false,
      plumbing: false,
      tvData: false,
      radiant: false,
      openingCodes: true,
      siteNotes: false,
    },
  },
  {
    id: 'electrical',
    shortTitle: 'Tav. 2 — Elettrico',
    title: 'Impianto Elettrico & TV/Dati',
    description: 'Pianta attenuata, punti luce, prese, quadri, LAN/TV e legenda simboli',
    phaseView: 'proposed',
    attenuateArchitecture: true,
    layers: {
      dimensions: true,
      furniture: false,
      electrical: true,
      plumbing: false,
      tvData: true,
      radiant: false,
      openingCodes: false,
      siteNotes: false,
    },
  },
  {
    id: 'plumbing',
    shortTitle: 'Tav. 3 — Idrico/Termo',
    title: 'Impianto Idrico, Scarichi & Termo',
    description: 'Pianta attenuata, sanitari tratteggiati, punti idrici, scarichi e termo',
    phaseView: 'proposed',
    attenuateArchitecture: true,
    sanitaryOnlyFurniture: true,
    layers: {
      dimensions: false,
      furniture: true,
      electrical: false,
      plumbing: true,
      tvData: false,
      radiant: false,
      openingCodes: false,
      siteNotes: false,
    },
  },
  {
    id: 'radiant',
    shortTitle: 'Tav. 4 — Radiante',
    title: 'Impianto Radiante a Pavimento',
    description: 'Pianta attenuata, circuiti PEX e collettori radianti',
    phaseView: 'proposed',
    attenuateArchitecture: true,
    layers: {
      dimensions: false,
      furniture: false,
      electrical: false,
      plumbing: false,
      tvData: false,
      radiant: true,
      openingCodes: false,
      siteNotes: false,
    },
  },
  {
    id: 'furniture',
    shortTitle: 'Tav. 5 — Arredi',
    title: 'Layout Arredi',
    description: 'Muri, aperture, arredi e superfici stanze (senza simboli MEP)',
    phaseView: 'proposed',
    attenuateArchitecture: false,
    layers: {
      dimensions: false,
      furniture: true,
      electrical: false,
      plumbing: false,
      tvData: false,
      radiant: false,
      openingCodes: false,
      siteNotes: false,
    },
  },
];

const PAPER_SIZES_MM: Record<PdfPaperFormat, { short: number; long: number }> = {
  A4: { short: 210, long: 297 },
  A3: { short: 297, long: 420 },
};

const MARGIN_MM = 10;
const FOOTER_BAND_H_MM = 36;
const DRAWING_INNER_PAD_MM = 4;

const TV_DATA_SUBTYPES = new Set<MepNodeSubtype>([
  'lan',
  'wifi_ap',
  'tv_antenna',
  'intercom',
]);

const SANITARY_FURNITURE_REGEX =
  /wc|bidet|lavab|docci|vasc|lavand|lavell|cucin|lavatric|lavastovigl|caldai/i;

export function isTvDataNode(node: Pick<MepNode, 'subtype'>): boolean {
  return TV_DATA_SUBTYPES.has(node.subtype);
}

export function isTvDataRoute(route: Pick<MepRoute, 'materialType'>): boolean {
  return (
    route.materialType === 'cable_lan_cat6' ||
    route.materialType === 'cable_tv_coax'
  );
}

function isSanitaryFurniture(item: FurnitureItem): boolean {
  return (
    item.category === 'bathroom' ||
    item.category === 'kitchen' ||
    SANITARY_FURNITURE_REGEX.test(item.name) ||
    (item.presetKey ? SANITARY_FURNITURE_REGEX.test(item.presetKey) : false)
  );
}

/** Computes drawing bounds in cm for a floor, optionally expanding for exterior auto-dimensions. */
export function computePlanDrawingBoundsCm(
  floor: FloorLevel,
  phaseView: PhaseViewMode,
  includeDimensions: boolean,
): DimensionBounds {
  const autoDims = buildAutoDimensions(floor, phaseView);
  if (includeDimensions && autoDims.outerBounds) {
    return autoDims.outerBounds;
  }
  if (autoDims.bounds) {
    const pad = 30;
    return {
      minX: autoDims.bounds.minX - pad,
      minY: autoDims.bounds.minY - pad,
      maxX: autoDims.bounds.maxX + pad,
      maxY: autoDims.bounds.maxY + pad,
      width: autoDims.bounds.width + pad * 2,
      height: autoDims.bounds.height + pad * 2,
    };
  }
  return { minX: 0, minY: 0, maxX: 600, maxY: 400, width: 600, height: 400 };
}

function getPaperDims(
  paper: PdfPaperFormat,
  orientation: 'landscape' | 'portrait',
): { pageW: number; pageH: number; usableW: number; usableH: number } {
  const spec = PAPER_SIZES_MM[paper];
  const pageW = orientation === 'landscape' ? spec.long : spec.short;
  const pageH = orientation === 'landscape' ? spec.short : spec.long;
  const usableW = pageW - MARGIN_MM * 2 - DRAWING_INNER_PAD_MM * 2;
  const usableH = pageH - MARGIN_MM * 2 - FOOTER_BAND_H_MM - DRAWING_INNER_PAD_MM * 2;
  return { pageW, pageH, usableW, usableH };
}

/**
 * Exact architectural scale checker:
 * `mmPerCm = 10 / scaleDenominator` (1:100 => 0.1 mm/cm, 1:50 => 0.2 mm/cm, 1:200 => 0.05 mm/cm).
 */
export function checkDrawingFits(
  boundsCm: Pick<DimensionBounds, 'width' | 'height'>,
  paper: PdfPaperFormat,
  orientation: PdfOrientation,
  scale: PdfScaleOption,
): DrawingFitResult {
  const safeW = Math.max(10, boundsCm.width);
  const safeH = Math.max(10, boundsCm.height);

  const resolvedOrientation: 'landscape' | 'portrait' =
    orientation === 'auto'
      ? safeW >= safeH
        ? 'landscape'
        : 'portrait'
      : orientation;

  const { pageW, pageH, usableW, usableH } = getPaperDims(paper, resolvedOrientation);

  let mmPerCm: number;
  let effectiveScale: number;
  let scaleLabel: string;

  if (scale === 'fit') {
    mmPerCm = Math.min(usableW / safeW, usableH / safeH);
    effectiveScale = Math.max(1, Math.ceil(10 / Math.max(1e-5, mmPerCm)));
    scaleLabel = `1:${effectiveScale} (Adatta)`;
  } else {
    mmPerCm = 10 / scale;
    effectiveScale = scale;
    scaleLabel = `1:${scale}`;
  }

  const drawingW = safeW * mmPerCm;
  const drawingH = safeH * mmPerCm;
  const fits = scale === 'fit' || (drawingW <= usableW + 0.05 && drawingH <= usableH + 0.05);

  // Recommend best standard scale / paper when current choice overflows
  const stdScales: (50 | 100 | 200)[] = [50, 100, 200];
  let recommendedScale: 50 | 100 | 200 | 'fit' = 'fit';
  for (const s of stdScales) {
    const mm = 10 / s;
    if (safeW * mm <= usableW + 0.05 && safeH * mm <= usableH + 0.05) {
      recommendedScale = s;
      break;
    }
  }

  let recommendedPaper: PdfPaperFormat = paper;
  if (!fits && paper === 'A4') {
    const a3Dims = getPaperDims('A3', resolvedOrientation);
    if (drawingW <= a3Dims.usableW + 0.05 && drawingH <= a3Dims.usableH + 0.05) {
      recommendedPaper = 'A3';
    }
  }

  return {
    fits,
    resolvedOrientation,
    pageW,
    pageH,
    marginMm: MARGIN_MM,
    footerBandH: FOOTER_BAND_H_MM,
    usableW,
    usableH,
    drawingW,
    drawingH,
    mmPerCm,
    effectiveScale,
    scaleLabel,
    recommendedScale,
    recommendedPaper,
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return [30, 31, 29];
}

function drawClosedPolygon(
  doc: import('jspdf').jsPDF,
  pts: [number, number][],
  style: 'F' | 'S' | 'FD',
): void {
  if (pts.length < 3) return;
  const p0 = pts[0]!;
  const deltas: [number, number][] = [];
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1]!;
    const curr = pts[i]!;
    deltas.push([curr[0] - prev[0], curr[1] - prev[1]]);
  }
  doc.lines(deltas, p0[0], p0[1], [1, 1], style, true);
}

/** Draws clipped vector diagonal (and optional cross) hatch lines inside a wall rectangle. */
function drawWallHatchVector(
  doc: import('jspdf').jsPDF,
  wall: Wall,
  toX: (xCm: number) => number,
  toY: (yCm: number) => number,
  cross: boolean,
  rgb: [number, number, number],
): void {
  const len = wallLength(wall);
  if (len < 6) return;
  const rad = wallAngleRad(wall);
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const nx = -uy;
  const ny = ux;
  const halfT = wall.thickness / 2;
  const step = Math.max(10, Math.min(20, wall.thickness * 0.8));

  const toWorld = (u: number, v: number): [number, number] => [
    toX(wall.start.x + ux * u + nx * v),
    toY(wall.start.y + uy * u + ny * v),
  ];

  // Intersect line v = s * (u - c) with rectangle [0, len] x [-halfT, halfT]
  const clipDiagonal = (c: number, slope: 1 | -1) => {
    const pts: [number, number][] = [];
    // v = -halfT -> u = c + slope * (-halfT)
    const uBot = c + slope * -halfT;
    if (uBot >= 0 && uBot <= len) pts.push([uBot, -halfT]);
    // v = +halfT -> u = c + slope * halfT
    const uTop = c + slope * halfT;
    if (uTop >= 0 && uTop <= len) pts.push([uTop, halfT]);
    // u = 0 -> v = slope * (-c)
    const vLeft = slope * -c;
    if (vLeft > -halfT && vLeft < halfT) pts.push([0, vLeft]);
    // u = len -> v = slope * (len - c)
    const vRight = slope * (len - c);
    if (vRight > -halfT && vRight < halfT) pts.push([len, vRight]);

    if (pts.length >= 2) {
      const a = toWorld(pts[0]![0], pts[0]![1]);
      const b = toWorld(pts[1]![0], pts[1]![1]);
      doc.line(a[0], a[1], b[0], b[1]);
    }
  };

  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.16);
  for (let c = -halfT; c <= len + halfT; c += step) {
    clipDiagonal(c, 1);
    if (cross) clipDiagonal(c, -1);
  }
}

function drawOpeningVector(
  doc: import('jspdf').jsPDF,
  opening: Opening,
  wall: Wall,
  toX: (xCm: number) => number,
  toY: (yCm: number) => number,
  mmPerCm: number,
  phaseView: PhaseViewMode,
  attenuated: boolean,
  codeBadge?: string,
): void {
  const len = wallLength(wall);
  if (len < 1) return;
  const rad = wallAngleRad(wall);
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const nx = -uy;
  const ny = ux;

  const cx = wall.start.x + ux * opening.offsetFromStart;
  const cy = wall.start.y + uy * opening.offsetFromStart;
  const halfW = opening.width / 2;
  const halfT = wall.thickness / 2;

  const localToMm = (lu: number, lv: number): [number, number] => [
    toX(cx + ux * lu + nx * lv),
    toY(cy + uy * lu + ny * lv),
  ];

  const effPhase =
    phaseView === 'comparative'
      ? resolveOpeningEffectivePhase(opening, wall)
      : 'existing';
  const isDemolish = effPhase === 'demolish';
  const isNew = effPhase === 'new';

  // White/tinted wall opening break polygon
  const breakFill: [number, number, number] = isDemolish
    ? [254, 240, 138]
    : isNew
      ? [254, 202, 202]
      : [255, 255, 255];
  const strokeRgb: [number, number, number] = isDemolish
    ? [161, 98, 7]
    : isNew
      ? [185, 28, 28]
      : attenuated
        ? [156, 163, 175]
        : [30, 31, 29];
  const glassRgb: [number, number, number] = isDemolish
    ? [202, 138, 4]
    : isNew
      ? [220, 38, 38]
      : attenuated
        ? [148, 163, 184]
        : [2, 132, 199];

  doc.setFillColor(...breakFill);
  doc.setDrawColor(...strokeRgb);
  doc.setLineWidth(0.18);
  drawClosedPolygon(
    doc,
    [
      localToMm(-halfW, -halfT - 0.5),
      localToMm(halfW, -halfT - 0.5),
      localToMm(halfW, halfT + 0.5),
      localToMm(-halfW, halfT + 0.5),
    ],
    'F',
  );

  // Jamb lines
  doc.setDrawColor(...strokeRgb);
  doc.setLineWidth(0.26);
  const j1a = localToMm(-halfW, -halfT);
  const j1b = localToMm(-halfW, halfT);
  const j2a = localToMm(halfW, -halfT);
  const j2b = localToMm(halfW, halfT);
  doc.line(j1a[0], j1a[1], j1b[0], j1b[1]);
  doc.line(j2a[0], j2a[1], j2b[0], j2b[1]);

  const isDoor = opening.type === 'door' || opening.type === 'french_door';
  if (!isDoor) {
    // Window double glazing lines
    doc.setDrawColor(...glassRgb);
    doc.setLineWidth(0.22);
    const g1a = localToMm(-halfW, -2.5);
    const g1b = localToMm(halfW, -2.5);
    const g2a = localToMm(-halfW, 2.5);
    const g2b = localToMm(halfW, 2.5);
    doc.line(g1a[0], g1a[1], g1b[0], g1b[1]);
    doc.line(g2a[0], g2a[1], g2b[0], g2b[1]);
  } else {
    const hingeLeft =
      opening.swingDirection === 'left_in' || opening.swingDirection === 'left_out';
    const swingIn =
      opening.swingDirection === 'left_in' || opening.swingDirection === 'right_in';
    const hingeU = hingeLeft ? -halfW : halfW;
    const hingeV = swingIn ? halfT : -halfT;
    const tipV = swingIn ? halfT + opening.width : -halfT - opening.width;

    // Door leaf
    doc.setDrawColor(...strokeRgb);
    doc.setLineWidth(0.26);
    const hPt = localToMm(hingeU, hingeV);
    const tPt = localToMm(hingeU, tipV);
    doc.line(hPt[0], hPt[1], tPt[0], tPt[1]);

    // 90-degree swing arc approximated with 14 crisp vector segments
    const startAng = hingeLeft ? 0 : Math.PI;
    const endAng = swingIn ? Math.PI / 2 : -Math.PI / 2;
    let delta = endAng - startAng;
    if (delta > Math.PI) delta -= Math.PI * 2;
    if (delta < -Math.PI) delta += Math.PI * 2;

    doc.setDrawColor(
      isDemolish ? 202 : isNew ? 239 : attenuated ? 180 : 126,
      isDemolish ? 138 : isNew ? 68 : attenuated ? 185 : 128,
      isDemolish ? 4 : isNew ? 68 : attenuated ? 192 : 120,
    );
    doc.setLineWidth(0.15);
    const steps = 14;
    let prevArc = localToMm(
      hingeU + Math.cos(startAng) * opening.width,
      hingeV + Math.sin(startAng) * opening.width,
    );
    for (let i = 1; i <= steps; i++) {
      const a = startAng + (delta * i) / steps;
      const curArc = localToMm(
        hingeU + Math.cos(a) * opening.width,
        hingeV + Math.sin(a) * opening.width,
      );
      doc.line(prevArc[0], prevArc[1], curArc[0], curArc[1]);
      prevArc = curArc;
    }

    if (opening.type === 'french_door') {
      doc.setDrawColor(...glassRgb);
      doc.setLineWidth(0.18);
      const fa = localToMm(-halfW, 0);
      const fb = localToMm(halfW, 0);
      doc.line(fa[0], fa[1], fb[0], fb[1]);
    }
  }

  // Opening code badge (F1 / P1 / PF1)
  if (codeBadge && mmPerCm >= 0.04) {
    const [bx, by] = localToMm(0, -(halfT + 14));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.5);
    const tw = doc.getTextWidth(codeBadge) + 2;
    const th = 3.2;
    doc.setFillColor(30, 31, 29);
    doc.rect(bx - tw / 2, by - th / 2, tw, th, 'F');
    doc.setTextColor(255, 255, 255);
    doc.text(codeBadge, bx, by + 0.9, { align: 'center' });
  }
}

function drawDimensionsVector(
  doc: import('jspdf').jsPDF,
  segments: DimensionSegment[],
  toX: (xCm: number) => number,
  toY: (yCm: number) => number,
): void {
  const tickMm = 1.1;
  const extOvershootMm = 1.2;

  doc.setFont('helvetica', 'normal');

  for (const seg of segments) {
    const isInterior = seg.side === 'interior';
    const x1 = toX(seg.x1);
    const y1 = toY(seg.y1);
    const x2 = toX(seg.x2);
    const y2 = toY(seg.y2);

    // Extension lines for exterior chains
    if (!isInterior) {
      doc.setDrawColor(190, 196, 204);
      doc.setLineWidth(0.12);
      const ex1 = toX(seg.ext1From.x);
      const ey1 = toY(seg.ext1From.y);
      const ex2 = toX(seg.ext2From.x);
      const ey2 = toY(seg.ext2From.y);

      if (seg.orientation === 'horizontal') {
        const dir = y1 < ey1 ? -1 : 1;
        doc.line(x1, ey1 + dir * 1.2, x1, y1 + dir * extOvershootMm);
        doc.line(x2, ey2 + dir * 1.2, x2, y2 + dir * extOvershootMm);
      } else {
        const dir = x1 < ex1 ? -1 : 1;
        doc.line(ex1 + dir * 1.2, y1, x1 + dir * extOvershootMm, y1);
        doc.line(ex2 + dir * 1.2, y2, x2 + dir * extOvershootMm, y2);
      }
    }

    // Main dimension line
    if (seg.tier === 3) {
      doc.setDrawColor(30, 31, 29);
      doc.setLineWidth(0.22);
    } else if (isInterior) {
      doc.setDrawColor(110, 120, 132);
      doc.setLineWidth(0.14);
    } else {
      doc.setDrawColor(71, 85, 105);
      doc.setLineWidth(0.16);
    }
    doc.line(x1, y1, x2, y2);

    // 45-degree architectural ticks
    doc.setLineWidth(0.26);
    doc.line(x1 - tickMm, y1 + tickMm, x1 + tickMm, y1 - tickMm);
    doc.line(x2 - tickMm, y2 + tickMm, x2 + tickMm, y2 - tickMm);

    // Text label
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const offsetMm = seg.staggered ? 3.4 : 1.7;
    doc.setFontSize(seg.tier === 3 ? 6.2 : 5.4);
    doc.setTextColor(isInterior ? 85 : 30, isInterior ? 95 : 31, isInterior ? 105 : 29);

    if (seg.orientation === 'horizontal') {
      const ty = seg.side === 'bottom' ? my + offsetMm + 1.2 : my - offsetMm;
      doc.text(seg.label, mx, ty, { align: 'center' });
    } else {
      const tx = seg.side === 'right' ? mx + offsetMm + 1.2 : mx - offsetMm;
      doc.text(seg.label, tx, my, { align: 'center', angle: 90 });
    }
  }
}

function drawFurnitureVector(
  doc: import('jspdf').jsPDF,
  items: FurnitureItem[],
  toX: (xCm: number) => number,
  toY: (yCm: number) => number,
  dashedOnly: boolean,
): void {
  for (const item of items) {
    const hw = item.dimensions.w / 2;
    const hd = item.dimensions.d / 2;
    const rad = (item.rotation.z * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const corners: [number, number][] = (
      [
        [-hw, -hd],
        [hw, -hd],
        [hw, hd],
        [-hw, hd],
      ] as [number, number][]
    ).map(([lx, ly]) => [
      toX(item.position.x + lx * cos - ly * sin),
      toY(item.position.y + lx * sin + ly * cos),
    ]);

    if (dashedOnly) {
      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.18);
      doc.setLineDashPattern([1.2, 1.0], 0);
      drawClosedPolygon(doc, corners, 'S');
      doc.setLineDashPattern([], 0);
    } else {
      doc.setFillColor(242, 240, 234);
      doc.setDrawColor(100, 108, 118);
      doc.setLineWidth(0.2);
      drawClosedPolygon(doc, corners, 'FD');

      const cx = toX(item.position.x);
      const cy = toY(item.position.y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(4.6);
      doc.setTextColor(71, 85, 105);
      const shortName = item.name.length > 14 ? `${item.name.slice(0, 13)}…` : item.name;
      doc.text(shortName, cx, cy + 0.8, { align: 'center' });
    }
  }
}

type MepSymbolShape = 'circle' | 'square' | 'diamond' | 'triangle' | 'cross';

function getMepSymbolShape(subtype: MepNodeSubtype): MepSymbolShape {
  switch (subtype) {
    case 'panel':
    case 'junction_box':
    case 'floor_manifold':
    case 'manifold':
    case 'boiler':
    case 'heat_pump':
      return 'square';
    case 'light_point':
      return 'cross';
    case 'lan':
    case 'wifi_ap':
    case 'tv_antenna':
    case 'intercom':
      return 'triangle';
    case 'switch':
    case 'shutter_switch':
    case 'thermostat':
      return 'diamond';
    default:
      return 'circle';
  }
}

function getMepNodeRgb(node: Pick<MepNode, 'layer' | 'subtype'>): [number, number, number] {
  if (isTvDataNode(node)) return [147, 51, 234]; // magenta/purple TV & Data
  return hexToRgb(LAYER_META[node.layer]?.color ?? '#1E1F1D');
}

function drawMepSymbol(
  doc: import('jspdf').jsPDF,
  cx: number,
  cy: number,
  r: number,
  shape: MepSymbolShape,
  rgb: [number, number, number],
): void {
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setFillColor(255, 255, 255);
  doc.setLineWidth(0.28);

  if (shape === 'circle') {
    doc.circle(cx, cy, r, 'FD');
    doc.setFillColor(rgb[0], rgb[1], rgb[2]);
    doc.circle(cx, cy, r * 0.35, 'F');
  } else if (shape === 'square') {
    doc.rect(cx - r, cy - r, r * 2, r * 2, 'FD');
    doc.line(cx - r, cy - r, cx + r, cy + r);
  } else if (shape === 'cross') {
    doc.circle(cx, cy, r * 0.85, 'FD');
    doc.line(cx - r * 1.15, cy - r * 1.15, cx + r * 1.15, cy + r * 1.15);
    doc.line(cx + r * 1.15, cy - r * 1.15, cx - r * 1.15, cy + r * 1.15);
  } else if (shape === 'diamond') {
    drawClosedPolygon(
      doc,
      [
        [cx, cy - r * 1.15],
        [cx + r * 1.15, cy],
        [cx, cy + r * 1.15],
        [cx - r * 1.15, cy],
      ],
      'FD',
    );
  } else if (shape === 'triangle') {
    drawClosedPolygon(
      doc,
      [
        [cx, cy - r * 1.15],
        [cx + r * 1.1, cy + r * 0.95],
        [cx - r * 1.1, cy + r * 0.95],
      ],
      'FD',
    );
  }
}

function drawNorthArrow(
  doc: import('jspdf').jsPDF,
  cx: number,
  cy: number,
  radius: number,
  angleDeg: number,
): void {
  const rad = ((angleDeg - 90) * Math.PI) / 180; // 0 deg = North UP (-Y in PDF)
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const px = -uy;
  const py = ux;

  // Outer compass circle
  doc.setDrawColor(30, 31, 29);
  doc.setLineWidth(0.25);
  doc.circle(cx, cy, radius, 'S');

  // Tip, tail, wings
  const tip: [number, number] = [cx + ux * radius * 0.92, cy + uy * radius * 0.92];
  const tail: [number, number] = [cx - ux * radius * 0.45, cy - uy * radius * 0.45];
  const wingL: [number, number] = [
    cx - ux * radius * 0.25 + px * radius * 0.42,
    cy - uy * radius * 0.25 + py * radius * 0.42,
  ];
  const wingR: [number, number] = [
    cx - ux * radius * 0.25 - px * radius * 0.42,
    cy - uy * radius * 0.25 - py * radius * 0.42,
  ];

  // Filled half & open half
  doc.setFillColor(30, 31, 29);
  drawClosedPolygon(doc, [tip, wingL, tail], 'F');
  doc.setFillColor(255, 255, 255);
  drawClosedPolygon(doc, [tip, wingR, tail], 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(30, 31, 29);
  doc.text('N', cx + ux * (radius + 2.8), cy + uy * (radius + 2.8) + 1.1, { align: 'center' });
}

function drawGraphicScaleBar(
  doc: import('jspdf').jsPDF,
  x: number,
  y: number,
  mmPerCm: number,
  maxWidthMm: number,
): void {
  // Choose a clean architectural bar length in meters
  const candidatesM = [10, 5, 2, 1];
  let totalM = 1;
  for (const m of candidatesM) {
    if (m * 100 * mmPerCm <= maxWidthMm && m * 100 * mmPerCm >= 16) {
      totalM = m;
      break;
    }
  }
  const barW = Math.min(maxWidthMm, totalM * 100 * mmPerCm);
  const segCount = totalM === 5 ? 5 : 4;
  const segW = barW / segCount;
  const barH = 2.2;

  doc.setDrawColor(30, 31, 29);
  doc.setLineWidth(0.2);

  for (let i = 0; i < segCount; i++) {
    if (i % 2 === 0) {
      doc.setFillColor(30, 31, 29);
      doc.rect(x + i * segW, y, segW, barH, 'FD');
    } else {
      doc.setFillColor(255, 255, 255);
      doc.rect(x + i * segW, y, segW, barH, 'FD');
    }
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.5);
  doc.setTextColor(30, 31, 29);
  doc.text('0', x, y + barH + 2.6, { align: 'center' });
  const midM = totalM / 2;
  doc.text(`${Number.isInteger(midM) ? midM : midM.toFixed(1)}`, x + barW / 2, y + barH + 2.6, {
    align: 'center',
  });
  doc.text(`${totalM} m`, x + barW, y + barH + 2.6, { align: 'center' });
}

interface RenderPageParams {
  doc: import('jspdf').jsPDF;
  project: KantierProject;
  floor: FloorLevel;
  phaseView: PhaseViewMode;
  paper: PdfPaperFormat;
  orientation: PdfOrientation;
  scale: PdfScaleOption;
  layers: PlanLayerToggles;
  attenuateArchitecture: boolean;
  sanitaryOnlyFurniture?: boolean;
  emptyRadiantNotice?: boolean;
  drawingTitle: string;
  sheetCode: string;
  company: CompanyProfile;
  logo?: CompanyLogoDataUrl | null;
  openingCodeMap: Map<string, string>;
}

function renderPlanPage(params: RenderPageParams): void {
  const {
    doc,
    project,
    floor,
    phaseView,
    paper,
    orientation,
    scale,
    layers,
    attenuateArchitecture,
    sanitaryOnlyFurniture,
    emptyRadiantNotice,
    drawingTitle,
    sheetCode,
    company,
    logo,
    openingCodeMap,
  } = params;

  const bounds = computePlanDrawingBoundsCm(floor, phaseView, layers.dimensions);
  const fit = checkDrawingFits(bounds, paper, orientation, scale);

  const { pageW, pageH, marginMm, footerBandH, usableW, usableH, mmPerCm } = fit;
  const frameX = marginMm;
  const frameY = marginMm;
  const frameW = pageW - marginMm * 2;
  const frameH = pageH - marginMm * 2;
  const footerY = pageH - marginMm - footerBandH;

  // Center drawing inside usable drawing viewport above footer band
  const drawAreaX = frameX + DRAWING_INNER_PAD_MM;
  const drawAreaY = frameY + DRAWING_INNER_PAD_MM;
  const drawOriginX = drawAreaX + (usableW - bounds.width * mmPerCm) / 2;
  const drawOriginY = drawAreaY + (usableH - bounds.height * mmPerCm) / 2;

  const toX = (xCm: number) => drawOriginX + (xCm - bounds.minX) * mmPerCm;
  const toY = (yCm: number) => drawOriginY + (yCm - bounds.minY) * mmPerCm;

  // Clip drawing viewport strictly inside the architectural frame above the footer band
  doc.saveGraphicsState();
  doc.rect(frameX + 0.3, frameY + 0.3, frameW - 0.6, footerY - frameY - 0.6, null);
  doc.clip();
  doc.discardPath();

  // 1. ROOMS
  for (const room of floor.rooms) {
    if (room.points.length < 3) continue;
    const pts = room.points.map<[number, number]>((p) => [toX(p.x), toY(p.y)]);
    if (attenuateArchitecture) {
      doc.setFillColor(250, 250, 248);
      doc.setDrawColor(218, 222, 228);
    } else {
      doc.setFillColor(246, 245, 240);
      doc.setDrawColor(200, 202, 198);
    }
    doc.setLineWidth(0.14);
    drawClosedPolygon(doc, pts, 'FD');

    const labelPt = computeRoomLabelPoint(room.points);
    const lx = toX(labelPt.x);
    const ly = toY(labelPt.y);
    const areaSqm = computePolygonAreaSqm(room.points);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(attenuateArchitecture ? 5.8 : 6.4);
    doc.setTextColor(attenuateArchitecture ? 130 : 45, attenuateArchitecture ? 138 : 47, attenuateArchitecture ? 148 : 44);
    doc.text(room.name.toUpperCase(), lx, ly - 0.8, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.2);
    doc.setTextColor(110, 116, 124);
    doc.text(`${areaSqm.toFixed(1)} mq`, lx, ly + 1.8, { align: 'center' });
  }

  // 2. RADIANT ROUTES (under furniture/walls)
  let radiantCount = 0;
  if (layers.radiant) {
    const radiantRoutes = floor.mepRoutes.filter((r) => r.layer === 'heating');
    radiantCount = radiantRoutes.length;
    doc.setDrawColor(220, 38, 38);
    doc.setLineWidth(0.22);
    for (const route of radiantRoutes) {
      for (let i = 0; i < route.points.length - 1; i++) {
        const a = route.points[i]!;
        const b = route.points[i + 1]!;
        doc.line(toX(a.x), toY(a.y), toX(b.x), toY(b.y));
      }
    }
  }

  // 3. FURNITURE
  if (layers.furniture && floor.furniture.length > 0) {
    const furnItems = sanitaryOnlyFurniture
      ? floor.furniture.filter(isSanitaryFurniture)
      : floor.furniture;
    drawFurnitureVector(doc, furnItems, toX, toY, Boolean(sanitaryOnlyFurniture));
  }

  // 4. WALLS (real thickness + Gialli/Rossi comparative hatch)
  const { walls: visibleWalls, openings: visibleOpenings, wallMap } =
    getVisibleFloorStructure(floor, phaseView);

  for (const wall of visibleWalls) {
    const poly = getWallPolygon(wall);
    const pts = poly.map<[number, number]>((p) => [toX(p.x), toY(p.y)]);

    const isCompDem = phaseView === 'comparative' && wall.phase === 'demolish';
    const isCompNew = phaseView === 'comparative' && wall.phase === 'new';

    if (isCompDem) {
      doc.setFillColor(254, 240, 138);
      doc.setDrawColor(161, 98, 7);
      doc.setLineWidth(0.28);
      drawClosedPolygon(doc, pts, 'FD');
      drawWallHatchVector(doc, wall, toX, toY, false, [161, 98, 7]);
    } else if (isCompNew) {
      doc.setFillColor(254, 202, 202);
      doc.setDrawColor(185, 28, 28);
      doc.setLineWidth(0.28);
      drawClosedPolygon(doc, pts, 'FD');
      drawWallHatchVector(doc, wall, toX, toY, true, [185, 28, 28]);
    } else if (attenuateArchitecture) {
      doc.setFillColor(229, 231, 235);
      doc.setDrawColor(156, 163, 175);
      doc.setLineWidth(0.18);
      drawClosedPolygon(doc, pts, 'FD');
    } else {
      if (wall.type === 'load_bearing') {
        doc.setFillColor(55, 58, 54);
      } else {
        doc.setFillColor(115, 118, 112);
      }
      doc.setDrawColor(30, 31, 29);
      doc.setLineWidth(0.24);
      drawClosedPolygon(doc, pts, 'FD');
    }
  }

  // 5. OPENINGS
  for (const op of visibleOpenings) {
    const hostWall = wallMap.get(op.wallId);
    if (!hostWall) continue;
    drawOpeningVector(
      doc,
      op,
      hostWall,
      toX,
      toY,
      mmPerCm,
      phaseView,
      attenuateArchitecture,
      layers.openingCodes ? openingCodeMap.get(op.id) : undefined,
    );
  }

  // 6. MEP ROUTES (Electrical / TV-Data / Plumbing-Gas)
  const routeWanted = (r: MepRoute): boolean => {
    if (r.layer === 'electrical') {
      return isTvDataRoute(r) ? layers.tvData : layers.electrical;
    }
    if (r.layer === 'plumbing' || r.layer === 'gas') {
      return layers.plumbing;
    }
    return false;
  };

  for (const route of floor.mepRoutes) {
    if (!routeWanted(route) || route.points.length < 2) continue;
    const rgb: [number, number, number] = isTvDataRoute(route)
      ? [147, 51, 234]
      : hexToRgb(LAYER_META[route.layer]?.color ?? '#1E1F1D');
    doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
    doc.setLineWidth(0.26);
    if (route.layer === 'plumbing' || route.layer === 'gas') {
      doc.setLineDashPattern([1.6, 0.8], 0);
    }
    for (let i = 0; i < route.points.length - 1; i++) {
      const a = route.points[i]!;
      const b = route.points[i + 1]!;
      doc.line(toX(a.x), toY(a.y), toX(b.x), toY(b.y));
    }
    doc.setLineDashPattern([], 0);
  }

  // 7. MEP NODES + Collect legend entries
  const legendMap = new Map<
    MepNodeSubtype,
    { label: string; shape: MepSymbolShape; rgb: [number, number, number]; count: number }
  >();

  const nodeWanted = (n: MepNode): boolean => {
    if (isTvDataNode(n)) return layers.tvData;
    if (n.layer === 'electrical') return layers.electrical;
    if (n.layer === 'plumbing' || n.layer === 'gas') return layers.plumbing;
    if (n.layer === 'heating') {
      if (n.subtype === 'floor_manifold') return layers.radiant || layers.plumbing;
      return layers.plumbing;
    }
    return false;
  };

  for (const node of floor.mepNodes) {
    if (!nodeWanted(node)) continue;
    const rgb = getMepNodeRgb(node);
    const shape = getMepSymbolShape(node.subtype);
    drawMepSymbol(doc, toX(node.position.x), toY(node.position.y), 1.35, shape, rgb);

    const existing = legendMap.get(node.subtype);
    if (existing) {
      existing.count += 1;
    } else {
      legendMap.set(node.subtype, {
        label: MEP_NODE_PRESETS[node.subtype]?.label ?? node.subtype,
        shape,
        rgb,
        count: 1,
      });
    }
  }

  // 8. AUTO DIMENSIONS
  if (layers.dimensions) {
    const autoDims = buildAutoDimensions(floor, phaseView);
    if (autoDims.all.length > 0) {
      drawDimensionsVector(doc, autoDims.all, toX, toY);
    }
  }

  // 9. SITE NOTES (optional)
  if (layers.siteNotes) {
    const notes = (project.siteNotes ?? []).filter((n) => n.floorId === floor.id);
    notes.forEach((note, idx) => {
      const nx = toX(note.x);
      const ny = toY(note.y);
      doc.setFillColor(note.status === 'resolved' ? 16 : 234, note.status === 'resolved' ? 185 : 88, note.status === 'resolved' ? 129 : 12);
      doc.setDrawColor(255, 255, 255);
      doc.setLineWidth(0.25);
      doc.circle(nx, ny, 2.0, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.4);
      doc.setTextColor(255, 255, 255);
      doc.text(String(idx + 1), nx, ny + 0.9, { align: 'center' });
    });
  }

  // Discrete notice on Radiant sheet when no radiant circuits exist on this floor
  if (emptyRadiantNotice && radiantCount === 0) {
    const cx = frameX + frameW / 2;
    const cy = frameY + (footerY - frameY) / 2;
    const boxW = 74;
    const boxH = 9;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.rect(cx - boxW / 2, cy - boxH / 2, boxW, boxH, 'FD');
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Nessun circuito radiante su questo piano', cx, cy + 1.2, { align: 'center' });
  }

  doc.restoreGraphicsState();

  // === TECHNICAL BORDER & BOTTOM BAND ===
  doc.setDrawColor(30, 31, 29);
  doc.setLineWidth(0.5);
  doc.rect(frameX, frameY, frameW, frameH, 'S');
  doc.setLineWidth(0.35);
  doc.line(frameX, footerY, frameX + frameW, footerY);

  // Title block width on bottom-right
  const titleBlockW = paper === 'A3' ? 148 : Math.min(118, frameW * 0.62);
  const titleBlockX = frameX + frameW - titleBlockW;
  doc.line(titleBlockX, footerY, titleBlockX, frameY + frameH);

  // LEFT OF FOOTER BAND: North Arrow + Graphic Scale Bar + Dynamic Legend
  const leftBandX = frameX + 4;
  const leftBandW = titleBlockX - frameX - 8;

  // North Arrow (far left)
  const northCx = leftBandX + 7;
  const northCy = footerY + 12;
  drawNorthArrow(doc, northCx, northCy, 5.2, project.northAngle ?? 0);

  // Graphic Scale Bar (below North arrow)
  drawGraphicScaleBar(doc, leftBandX, footerY + 25.5, mmPerCm, Math.min(44, leftBandW * 0.48));

  // Legend area (between North/Scale and Title Block)
  const legX = leftBandX + 20;
  const legMaxW = titleBlockX - legX - 3;

  if (legMaxW >= 28) {
    if (phaseView === 'comparative') {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6);
      doc.setTextColor(30, 31, 29);
      doc.text('LEGENDA GIALLI E ROSSI', legX, footerY + 5);

      const phaseLegend: { label: string; fill: [number, number, number]; stroke: [number, number, number] }[] = [
        { label: 'Esistente', fill: [80, 82, 78], stroke: [30, 31, 29] },
        { label: 'Da demolire (Giallo)', fill: [254, 240, 138], stroke: [161, 98, 7] },
        { label: 'Nuova costruzione (Rosso)', fill: [254, 202, 202], stroke: [185, 28, 28] },
      ];
      phaseLegend.forEach((item, idx) => {
        const ry = footerY + 9.5 + idx * 5.2;
        doc.setFillColor(...item.fill);
        doc.setDrawColor(...item.stroke);
        doc.setLineWidth(0.25);
        doc.rect(legX, ry - 2.2, 5.5, 3, 'FD');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.8);
        doc.setTextColor(30, 31, 29);
        doc.text(item.label, legX + 7.5, ry);
      });
    } else if (legendMap.size > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6);
      doc.setTextColor(30, 31, 29);
      doc.text('LEGENDA SIMBOLI IMPIANTI', legX, footerY + 5);

      const entries = Array.from(legendMap.values()).slice(0, 10);
      const colW = legMaxW >= 78 ? legMaxW / 2 : legMaxW;
      const rowsPerCol = 5;
      entries.forEach((entry, idx) => {
        const col = Math.floor(idx / rowsPerCol);
        const row = idx % rowsPerCol;
        if (col > 0 && legMaxW < 78) return;
        const ex = legX + col * colW;
        const ey = footerY + 9.2 + row * 4.7;
        drawMepSymbol(doc, ex + 1.5, ey - 0.8, 1.15, entry.shape, entry.rgb);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.3);
        doc.setTextColor(55, 65, 81);
        const txt = `${entry.label} (${entry.count})`;
        doc.text(txt.length > 26 ? `${txt.slice(0, 25)}…` : txt, ex + 4.5, ey);
      });
    }
  }

  // RIGHT OF FOOTER BAND: PROFESSIONAL CARTIGLIO (Title Block)
  const tbX = titleBlockX;
  const tbY = footerY;
  const tbW = titleBlockW;
  const tbH = footerBandH;
  const tbMeta = project.titleBlock ?? {};
  const qMeta = project.quoteMeta ?? {};

  // Grid subdivisions inside cartiglio
  const row1H = 12;
  const row2H = 13;
  doc.setDrawColor(160, 165, 172);
  doc.setLineWidth(0.2);
  doc.line(tbX, tbY + row1H, tbX + tbW, tbY + row1H);
  doc.line(tbX, tbY + row1H + row2H, tbX + tbW, tbY + row1H + row2H);

  // Row 1: Optional logo + Company/Technician + Sheet Code
  let brandTextX = tbX + 2.5;
  if (logo?.dataUrl && logo.widthPx > 0 && logo.heightPx > 0) {
    const maxLW = 22;
    const maxLH = 8.5;
    const ratio = Math.min(maxLW / logo.widthPx, maxLH / logo.heightPx);
    const drawW = Math.max(3, logo.widthPx * ratio);
    const drawH = Math.max(3, logo.heightPx * ratio);
    try {
      doc.addImage(logo.dataUrl, logo.format, tbX + 2.2, tbY + 1.8, drawW, drawH);
      brandTextX = tbX + 2.2 + drawW + 2.5;
    } catch {
      // Skip malformed logo
    }
  }

  const sheetBoxW = 24;
  doc.line(tbX + tbW - sheetBoxW, tbY, tbX + tbW - sheetBoxW, tbY + row1H);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(30, 31, 29);
  const companyLabel = company.name.trim() || 'KANTIER';
  doc.text(companyLabel.slice(0, 34), brandTextX, tbY + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.6);
  doc.setTextColor(100, 116, 139);
  const techLine = [
    tbMeta.technician?.trim() ? `Tecnico: ${tbMeta.technician.trim()}` : '',
    company.city.trim(),
  ]
    .filter(Boolean)
    .join(' · ');
  if (techLine) {
    doc.text(techLine.slice(0, 44), brandTextX, tbY + 9.2);
  }

  // Sheet code box (top-right of cartiglio)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(234, 88, 12);
  doc.text(sheetCode, tbX + tbW - sheetBoxW / 2, tbY + 7.2, { align: 'center' });

  // Row 2: Project / Drawing Title + Client / Site
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(30, 31, 29);
  const titleLine = `${project.meta.name} — ${drawingTitle}`;
  doc.text(titleLine.slice(0, 62), tbX + 2.5, tbY + row1H + 4.4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.7);
  doc.setTextColor(71, 85, 105);
  const floorPhaseLine = `Piano: ${floor.name} (+${(floor.elevationCm / 100).toFixed(2)} m) · Vista: ${
    phaseView === 'existing'
      ? 'Stato di Fatto'
      : phaseView === 'comparative'
        ? 'Gialli e Rossi'
        : 'Progetto'
  }`;
  doc.text(floorPhaseLine, tbX + 2.5, tbY + row1H + 8.1);

  const clientParts = [
    qMeta.clientName?.trim() ? `Committente: ${qMeta.clientName.trim()}` : '',
    qMeta.siteAddress?.trim() ? `Cantiere: ${qMeta.siteAddress.trim()}` : '',
  ].filter(Boolean);
  if (clientParts.length > 0) {
    doc.text(clientParts.join(' · ').slice(0, 68), tbX + 2.5, tbY + row1H + 11.4);
  }

  // Row 3: Scale | Paper | Date | Rev | Practice Ref
  const row3Y = tbY + row1H + row2H;
  const row3H = tbH - row1H - row2H;
  const cols = [
    { label: 'SCALA', val: tbMeta.scaleLabel?.trim() || fit.scaleLabel, w: 0.24 },
    { label: 'FORMATO', val: `${paper} ${fit.resolvedOrientation === 'landscape' ? 'Orizz.' : 'Vert.'}`, w: 0.2 },
    {
      label: 'DATA',
      val: new Date().toLocaleDateString('it-IT'),
      w: 0.18,
    },
    { label: 'REV.', val: tbMeta.revision?.trim() || '00', w: 0.12 },
    { label: 'RIF. PRATICA', val: tbMeta.practiceRef?.trim() || '—', w: 0.26 },
  ];

  let cx = tbX;
  cols.forEach((col, i) => {
    const cw = tbW * col.w;
    if (i > 0) {
      doc.setDrawColor(180, 185, 192);
      doc.line(cx, row3Y, cx, row3Y + row3H);
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(4.6);
    doc.setTextColor(120, 128, 138);
    doc.text(col.label, cx + 1.8, row3Y + 3.4);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(30, 31, 29);
    doc.text(col.val.slice(0, 20), cx + 1.8, row3Y + 8.3);
    cx += cw;
  });
}

/**
 * Generates a single-page 100% vector PDF drawing in real architectural scale (1:50 / 1:100 / 1:200 / fit).
 * Lazy-loads `jspdf` so initial bundle stays lean and 100% offline.
 */
export async function buildSinglePlanPdfBytes(
  options: SinglePlanPdfOptions,
): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf');
  const floor =
    options.project.floors.find((f) => f.id === options.floorId) ??
    options.project.floors[0];
  if (!floor) {
    throw new Error('Nessun piano disponibile per l\'esportazione PDF.');
  }

  const bounds = computePlanDrawingBoundsCm(floor, options.phaseView, options.layers.dimensions);
  const fit = checkDrawingFits(bounds, options.paper, options.orientation, options.scale);

  const doc = new jsPDF({
    orientation: fit.resolvedOrientation,
    unit: 'mm',
    format: options.paper.toLowerCase() as 'a4' | 'a3',
    compress: true,
  });

  const openingCodeMap = getOpeningCodeMap(options.project, options.phaseView);
  const title =
    options.drawingTitle?.trim() ||
    options.project.titleBlock?.drawingTitle?.trim() ||
    (options.phaseView === 'comparative'
      ? 'Tavola Comparativa Gialli e Rossi'
      : options.phaseView === 'existing'
        ? 'Pianta Stato di Fatto'
        : 'Pianta di Progetto');

  renderPlanPage({
    doc,
    project: options.project,
    floor,
    phaseView: options.phaseView,
    paper: options.paper,
    orientation: fit.resolvedOrientation,
    scale: options.scale,
    layers: options.layers,
    attenuateArchitecture: false,
    drawingTitle: title,
    sheetCode: options.sheetCode?.trim() || options.project.titleBlock?.sheetCode?.trim() || 'Tav. 1/1',
    company: options.company ?? EMPTY_COMPANY_PROFILE,
    logo: options.logo ?? null,
    openingCodeMap,
  });

  return new Uint8Array(doc.output('arraybuffer'));
}

/**
 * Generates a multi-page vector PDF Trade Booklet (Fascicolo per Mestiere) with up to 5 trade sheets
 * (+ optional Gialli & Rossi comparative sheet) for the active floor or all floors.
 */
export async function buildTradeBookletPdfBytes(
  options: TradeBookletPdfOptions,
): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf');

  const targetFloors =
    options.scope === 'all'
      ? options.project.floors
      : options.project.floors.filter((f) => f.id === options.activeFloorId);
  const floorsToRender =
    targetFloors.length > 0
      ? targetFloors
      : options.project.floors.slice(0, 1);

  const selectedDefs = BOOKLET_SHEET_DEFS.filter((def) => options.sheets.includes(def.id));
  if (selectedDefs.length === 0 || floorsToRender.length === 0) {
    throw new Error('Seleziona almeno una tavola per generare il fascicolo PDF.');
  }

  const totalPages = floorsToRender.length * selectedDefs.length;
  const firstFloor = floorsToRender[0]!;
  const firstDef = selectedDefs[0]!;
  const firstBounds = computePlanDrawingBoundsCm(
    firstFloor,
    firstDef.phaseView,
    firstDef.layers.dimensions,
  );
  const firstFit = checkDrawingFits(
    firstBounds,
    options.paper,
    options.orientation,
    options.scale,
  );

  const doc = new jsPDF({
    orientation: firstFit.resolvedOrientation,
    unit: 'mm',
    format: options.paper.toLowerCase() as 'a4' | 'a3',
    compress: true,
  });

  const codeMapCache = new Map<PhaseViewMode, Map<string, string>>();
  const getCodeMap = (pv: PhaseViewMode) => {
    let m = codeMapCache.get(pv);
    if (!m) {
      m = getOpeningCodeMap(options.project, pv);
      codeMapCache.set(pv, m);
    }
    return m;
  };

  let pageIndex = 0;
  for (const floor of floorsToRender) {
    for (const def of selectedDefs) {
      const bounds = computePlanDrawingBoundsCm(floor, def.phaseView, def.layers.dimensions);
      const fit = checkDrawingFits(bounds, options.paper, options.orientation, options.scale);

      if (pageIndex > 0) {
        doc.addPage(options.paper.toLowerCase() as 'a4' | 'a3', fit.resolvedOrientation);
      }

      renderPlanPage({
        doc,
        project: options.project,
        floor,
        phaseView: def.phaseView,
        paper: options.paper,
        orientation: fit.resolvedOrientation,
        scale: options.scale,
        layers: def.layers,
        attenuateArchitecture: def.attenuateArchitecture,
        sanitaryOnlyFurniture: def.sanitaryOnlyFurniture,
        emptyRadiantNotice: def.id === 'radiant',
        drawingTitle: def.title,
        sheetCode: `Tav. ${pageIndex + 1}/${totalPages}`,
        company: options.company ?? EMPTY_COMPANY_PROFILE,
        logo: options.logo ?? null,
        openingCodeMap: getCodeMap(def.phaseView),
      });

      pageIndex += 1;
    }
  }

  return new Uint8Array(doc.output('arraybuffer'));
}

export async function exportSinglePlanPdf(
  options: SinglePlanPdfOptions,
): Promise<boolean> {
  const bytes = await buildSinglePlanPdfBytes(options);
  const floor =
    options.project.floors.find((f) => f.id === options.floorId) ??
    options.project.floors[0];
  const scaleTag = options.scale === 'fit' ? 'adatta' : `1-${options.scale}`;
  const fileName = `${sanitizeFileName(options.project.meta.name)}_${sanitizeFileName(floor?.name ?? 'piano')}_${scaleTag}.pdf`;
  return saveBinaryFile(bytes, fileName, 'Tavola PDF vettoriale', ['pdf'], 'application/pdf');
}

export async function exportTradeBookletPdf(
  options: TradeBookletPdfOptions,
): Promise<boolean> {
  const bytes = await buildTradeBookletPdfBytes(options);
  const fileName = `${sanitizeFileName(options.project.meta.name)}_fascicolo_mestieri.pdf`;
  return saveBinaryFile(bytes, fileName, 'Fascicolo PDF Mestieri', ['pdf'], 'application/pdf');
}

export function getDefaultBookletSheets(project: KantierProject): BookletSheetId[] {
  const base: BookletSheetId[] = [
    'architecture',
    'electrical',
    'plumbing',
    'radiant',
    'furniture',
  ];
  return hasRenovationPhases(project.floors) ? ['comparative', ...base] : base;
}
