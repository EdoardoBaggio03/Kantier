import type {
  ConstructionPhase,
  FloorLevel,
  KantierProject,
  MepNode,
  MepRoute,
  PhaseViewMode,
  Point2D,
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
  resolveConstructionPhase,
} from '@/engine/constructionPhase';
import { buildAutoDimensions } from '@/engine/autoDimensions';
import { isTvDataNode, isTvDataRoute } from '@/engine/planPdfExport';
import { sanitizeFileName, saveTextFile } from '@/services/fileIO';

export type DxfUnitMode = 'cm' | 'm';

export interface DxfLayerToggles {
  rooms: boolean;
  walls: boolean;
  openings: boolean;
  openingCodes: boolean;
  dimensions: boolean;
  furniture: boolean;
  electrical: boolean;
  plumbing: boolean;
  tvData: boolean;
  siteNotes: boolean;
}

export const DEFAULT_DXF_LAYERS: DxfLayerToggles = {
  rooms: true,
  walls: true,
  openings: true,
  openingCodes: true,
  dimensions: true,
  furniture: true,
  electrical: true,
  plumbing: true,
  tvData: true,
  siteNotes: true,
};

export interface DxfExportOptions {
  project: KantierProject;
  floorId: string;
  phaseView: PhaseViewMode;
  units: DxfUnitMode;
  layers: DxfLayerToggles;
}

export const DXF_LAYER_SPECS: {
  name: string;
  aciColor: number;
  lineType: 'CONTINUOUS' | 'DASHED';
}[] = [
  { name: '0_STANZE', aciColor: 8, lineType: 'CONTINUOUS' },
  { name: '0_TESTI_STANZE', aciColor: 7, lineType: 'CONTINUOUS' },
  { name: '1_MURI_ESISTENTI', aciColor: 7, lineType: 'CONTINUOUS' },
  { name: '1_MURI_DEMOLIRE', aciColor: 2, lineType: 'DASHED' },
  { name: '1_MURI_NUOVI', aciColor: 1, lineType: 'CONTINUOUS' },
  { name: '2_APERTURE', aciColor: 4, lineType: 'CONTINUOUS' },
  { name: '2_CODICI_INFISSI', aciColor: 4, lineType: 'CONTINUOUS' },
  { name: '3_QUOTE', aciColor: 8, lineType: 'CONTINUOUS' },
  { name: '4_ARREDI', aciColor: 9, lineType: 'CONTINUOUS' },
  { name: '5_MEP_ELETTRICO', aciColor: 30, lineType: 'CONTINUOUS' },
  { name: '5_MEP_IDRICO', aciColor: 5, lineType: 'CONTINUOUS' },
  { name: '5_MEP_TV_DATI', aciColor: 6, lineType: 'CONTINUOUS' },
  { name: '6_NOTE_CANTIERE', aciColor: 3, lineType: 'CONTINUOUS' },
];

/**
 * Sanitizes text to safe 7-bit ASCII for AutoCAD R12 compatibility.
 * Prevents broken glyphs or parser errors in AutoCAD / LibreCAD / QCAD.
 */
export function sanitizeDxfText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/€/g, 'EUR')
    .replace(/²/g, '2')
    .replace(/³/g, '3')
    .replace(/°/g, ' deg')
    .replace(/[–—]/g, '-')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
}

function fmtNum(v: number): string {
  const clean = Math.abs(v) < 1e-7 ? 0 : v;
  return Number(clean.toFixed(4)).toString();
}

function normalizeDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function wallLayerForPhase(phase: ConstructionPhase): string {
  if (phase === 'demolish') return '1_MURI_DEMOLIRE';
  if (phase === 'new') return '1_MURI_NUOVI';
  return '1_MURI_ESISTENTI';
}

/**
 * Pure TypeScript ASCII DXF R12 (`AC1009`) generator.
 * - Zero external dependencies, CRLF (`\r\n`) line endings.
 * - Flips Y-axis (`yDxf = -yCanvas`) so plans appear upright in AutoCAD/LibreCAD/QCAD.
 * - Supports `cm` (1:1, `$INSUNITS = 5`) and `m` (`0.01`, `$INSUNITS = 6`).
 */
export function buildFloorDxfString(options: DxfExportOptions): string {
  const floor: FloorLevel | undefined =
    options.project.floors.find((f) => f.id === options.floorId) ??
    options.project.floors[0];
  if (!floor) {
    throw new Error('Nessun piano disponibile per l\'esportazione DXF.');
  }

  const scale = options.units === 'm' ? 0.01 : 1;
  const insUnits = options.units === 'm' ? 6 : 5;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const track = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const toX = (xCm: number) => {
    const v = xCm * scale;
    return v;
  };
  const toY = (yCm: number) => {
    // Flip canvas +Y (down) into CAD +Y (up)
    const v = -yCm * scale;
    return v;
  };

  const entities: string[] = [];
  const pushPair = (code: number, value: string | number) => {
    entities.push(String(code), String(value));
  };

  const emitLine = (layer: string, x1Cm: number, y1Cm: number, x2Cm: number, y2Cm: number) => {
    const x1 = toX(x1Cm);
    const y1 = toY(y1Cm);
    const x2 = toX(x2Cm);
    const y2 = toY(y2Cm);
    track(x1, y1);
    track(x2, y2);
    pushPair(0, 'LINE');
    pushPair(8, layer);
    pushPair(10, fmtNum(x1));
    pushPair(20, fmtNum(y1));
    pushPair(30, 0);
    pushPair(11, fmtNum(x2));
    pushPair(21, fmtNum(y2));
    pushPair(31, 0);
  };

  const emitPolyline = (layer: string, ptsCm: Point2D[], closed: boolean) => {
    if (ptsCm.length < 2) return;
    pushPair(0, 'POLYLINE');
    pushPair(8, layer);
    pushPair(66, 1);
    pushPair(10, 0);
    pushPair(20, 0);
    pushPair(30, 0);
    pushPair(70, closed ? 1 : 0);

    for (const pt of ptsCm) {
      const x = toX(pt.x);
      const y = toY(pt.y);
      track(x, y);
      pushPair(0, 'VERTEX');
      pushPair(8, layer);
      pushPair(10, fmtNum(x));
      pushPair(20, fmtNum(y));
      pushPair(30, 0);
    }

    pushPair(0, 'SEQEND');
    pushPair(8, layer);
  };

  const emitCircle = (layer: string, cxCm: number, cyCm: number, radiusCm: number) => {
    const cx = toX(cxCm);
    const cy = toY(cyCm);
    const r = Math.max(0.001, radiusCm * scale);
    track(cx - r, cy - r);
    track(cx + r, cy + r);
    pushPair(0, 'CIRCLE');
    pushPair(8, layer);
    pushPair(10, fmtNum(cx));
    pushPair(20, fmtNum(cy));
    pushPair(30, 0);
    pushPair(40, fmtNum(r));
  };

  const emitArc = (
    layer: string,
    cxCm: number,
    cyCm: number,
    radiusCm: number,
    startAngleDegDxf: number,
    endAngleDegDxf: number,
  ) => {
    const cx = toX(cxCm);
    const cy = toY(cyCm);
    const r = Math.max(0.001, radiusCm * scale);
    track(cx - r, cy - r);
    track(cx + r, cy + r);
    pushPair(0, 'ARC');
    pushPair(8, layer);
    pushPair(10, fmtNum(cx));
    pushPair(20, fmtNum(cy));
    pushPair(30, 0);
    pushPair(40, fmtNum(r));
    pushPair(50, fmtNum(normalizeDeg(startAngleDegDxf)));
    pushPair(51, fmtNum(normalizeDeg(endAngleDegDxf)));
  };

  const emitText = (
    layer: string,
    xCm: number,
    yCm: number,
    heightCm: number,
    rawText: string,
    rotationDegDxf = 0,
    centered = true,
  ) => {
    const text = sanitizeDxfText(rawText);
    if (!text) return;
    const x = toX(xCm);
    const y = toY(yCm);
    const h = Math.max(0.01, heightCm * scale);
    track(x, y);
    pushPair(0, 'TEXT');
    pushPair(8, layer);
    pushPair(10, fmtNum(x));
    pushPair(20, fmtNum(y));
    pushPair(30, 0);
    pushPair(40, fmtNum(h));
    pushPair(1, text);
    if (Math.abs(rotationDegDxf) > 0.01) {
      pushPair(50, fmtNum(normalizeDeg(rotationDegDxf)));
    }
    if (centered) {
      pushPair(72, 1);
      pushPair(73, 2);
      pushPair(11, fmtNum(x));
      pushPair(21, fmtNum(y));
      pushPair(31, 0);
    }
  };

  // 1. ROOMS
  if (options.layers.rooms) {
    for (const room of floor.rooms) {
      if (room.points.length < 3) continue;
      emitPolyline('0_STANZE', room.points, true);
      const labelPt = computeRoomLabelPoint(room.points);
      const areaSqm = computePolygonAreaSqm(room.points);
      emitText('0_TESTI_STANZE', labelPt.x, labelPt.y - 8, 13, room.name.toUpperCase());
      emitText('0_TESTI_STANZE', labelPt.x, labelPt.y + 10, 10, `${areaSqm.toFixed(1)} mq`);
    }
  }

  // 2. WALLS & OPENINGS (respecting phaseView)
  const { walls: visibleWalls, openings: visibleOpenings, wallMap } =
    getVisibleFloorStructure(floor, options.phaseView);

  if (options.layers.walls) {
    for (const wall of visibleWalls) {
      const poly = getWallPolygon(wall);
      const layer = wallLayerForPhase(resolveConstructionPhase(wall.phase));
      emitPolyline(layer, poly, true);
    }
  }

  if (options.layers.openings) {
    const codeMap = options.layers.openingCodes
      ? getOpeningCodeMap(options.project, options.phaseView)
      : null;

    for (const op of visibleOpenings) {
      const wall = wallMap.get(op.wallId);
      if (!wall) continue;
      const len = wallLength(wall);
      if (len < 1) continue;

      const rad = wallAngleRad(wall);
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const nx = -uy;
      const ny = ux;
      const cx = wall.start.x + ux * op.offsetFromStart;
      const cy = wall.start.y + uy * op.offsetFromStart;
      const halfW = op.width / 2;
      const halfT = wall.thickness / 2;

      const localPt = (lu: number, lv: number): Point2D => ({
        x: cx + ux * lu + nx * lv,
        y: cy + uy * lu + ny * lv,
      });

      // Jamb lines
      const j1a = localPt(-halfW, -halfT);
      const j1b = localPt(-halfW, halfT);
      const j2a = localPt(halfW, -halfT);
      const j2b = localPt(halfW, halfT);
      emitLine('2_APERTURE', j1a.x, j1a.y, j1b.x, j1b.y);
      emitLine('2_APERTURE', j2a.x, j2a.y, j2b.x, j2b.y);

      const isDoor = op.type === 'door' || op.type === 'french_door';
      if (!isDoor) {
        const g1a = localPt(-halfW, -2.5);
        const g1b = localPt(halfW, -2.5);
        const g2a = localPt(-halfW, 2.5);
        const g2b = localPt(halfW, 2.5);
        emitLine('2_APERTURE', g1a.x, g1a.y, g1b.x, g1b.y);
        emitLine('2_APERTURE', g2a.x, g2a.y, g2b.x, g2b.y);
      } else {
        const hingeLeft =
          op.swingDirection === 'left_in' || op.swingDirection === 'left_out';
        const swingIn =
          op.swingDirection === 'left_in' || op.swingDirection === 'right_in';
        const hingeU = hingeLeft ? -halfW : halfW;
        const hingeV = swingIn ? halfT : -halfT;
        const tipV = swingIn ? halfT + op.width : -halfT - op.width;

        const hPt = localPt(hingeU, hingeV);
        const tPt = localPt(hingeU, tipV);
        emitLine('2_APERTURE', hPt.x, hPt.y, tPt.x, tPt.y);

        // Compute world angles in canvas (+Y down), then convert CCW arc to DXF (+Y up)
        const wallDeg = (rad * 180) / Math.PI;
        const closedCanvasDeg = wallDeg + (hingeLeft ? 0 : 180);
        const openCanvasDeg = wallDeg + (swingIn ? 90 : -90);
        let cwDelta = normalizeDeg(openCanvasDeg - closedCanvasDeg);
        // Pick the 90-degree quadrant between closed & open leaf
        let startDxf: number;
        let endDxf: number;
        if (cwDelta <= 180) {
          // Canvas sweeps CW from closed -> open; under Y-flip, DXF sweeps CCW from -open -> -closed
          startDxf = -openCanvasDeg;
          endDxf = -closedCanvasDeg;
        } else {
          // Canvas sweeps CCW from closed -> open; under Y-flip, DXF sweeps CCW from -closed -> -open
          startDxf = -closedCanvasDeg;
          endDxf = -openCanvasDeg;
        }
        emitArc('2_APERTURE', hPt.x, hPt.y, op.width, startDxf, endDxf);

        if (op.type === 'french_door') {
          const fa = localPt(-halfW, 0);
          const fb = localPt(halfW, 0);
          emitLine('2_APERTURE', fa.x, fa.y, fb.x, fb.y);
        }
      }

      if (codeMap) {
        const code = codeMap.get(op.id);
        if (code) {
          const badgePt = localPt(0, -(halfT + 15));
          emitText('2_CODICI_INFISSI', badgePt.x, badgePt.y, 11, code);
        }
      }
    }
  }

  // 3. AUTO DIMENSIONS
  if (options.layers.dimensions) {
    const autoDims = buildAutoDimensions(floor, options.phaseView);
    const tick = 5.5;
    for (const seg of autoDims.all) {
      if (seg.side !== 'interior') {
        if (seg.orientation === 'horizontal') {
          const dir = seg.y1 < seg.ext1From.y ? -1 : 1;
          emitLine('3_QUOTE', seg.x1, seg.ext1From.y + dir * 8, seg.x1, seg.y1 + dir * 6);
          emitLine('3_QUOTE', seg.x2, seg.ext2From.y + dir * 8, seg.x2, seg.y2 + dir * 6);
        } else {
          const dir = seg.x1 < seg.ext1From.x ? -1 : 1;
          emitLine('3_QUOTE', seg.ext1From.x + dir * 8, seg.y1, seg.x1 + dir * 6, seg.y1);
          emitLine('3_QUOTE', seg.ext2From.x + dir * 8, seg.y2, seg.x2 + dir * 6, seg.y2);
        }
      }
      emitLine('3_QUOTE', seg.x1, seg.y1, seg.x2, seg.y2);
      // 45-degree architectural ticks
      emitLine('3_QUOTE', seg.x1 - tick, seg.y1 + tick, seg.x1 + tick, seg.y1 - tick);
      emitLine('3_QUOTE', seg.x2 - tick, seg.y2 + tick, seg.x2 + tick, seg.y2 - tick);

      const mx = (seg.x1 + seg.x2) / 2;
      const my = (seg.y1 + seg.y2) / 2;
      const off = seg.staggered ? 22 : 12;
      if (seg.orientation === 'horizontal') {
        const dy = seg.side === 'bottom' ? off : -off;
        emitText('3_QUOTE', mx, my + dy, 10, seg.label, 0);
      } else {
        const dx = seg.side === 'right' ? off : -off;
        emitText('3_QUOTE', mx + dx, my, 10, seg.label, 90);
      }
    }
  }

  // 4. FURNITURE
  if (options.layers.furniture) {
    for (const item of floor.furniture) {
      const hw = item.dimensions.w / 2;
      const hd = item.dimensions.d / 2;
      const rad = (item.rotation.z * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const corners: Point2D[] = [
        { x: item.position.x + -hw * cos - -hd * sin, y: item.position.y + -hw * sin + -hd * cos },
        { x: item.position.x + hw * cos - -hd * sin, y: item.position.y + hw * sin + -hd * cos },
        { x: item.position.x + hw * cos - hd * sin, y: item.position.y + hw * sin + hd * cos },
        { x: item.position.x + -hw * cos - hd * sin, y: item.position.y + -hw * sin + hd * cos },
      ];
      emitPolyline('4_ARREDI', corners, true);
      emitText('4_ARREDI', item.position.x, item.position.y, 8, item.name);
    }
  }

  // 5. MEP ROUTES & NODES
  const getMepRouteLayer = (r: MepRoute): string | null => {
    if (r.layer === 'electrical') {
      if (isTvDataRoute(r)) return options.layers.tvData ? '5_MEP_TV_DATI' : null;
      return options.layers.electrical ? '5_MEP_ELETTRICO' : null;
    }
    if (r.layer === 'plumbing' || r.layer === 'heating' || r.layer === 'gas') {
      return options.layers.plumbing ? '5_MEP_IDRICO' : null;
    }
    return null;
  };

  for (const route of floor.mepRoutes) {
    const layer = getMepRouteLayer(route);
    if (!layer || route.points.length < 2) continue;
    emitPolyline(layer, route.points, false);
  }

  const getMepNodeLayer = (n: MepNode): string | null => {
    if (isTvDataNode(n)) return options.layers.tvData ? '5_MEP_TV_DATI' : null;
    if (n.layer === 'electrical') return options.layers.electrical ? '5_MEP_ELETTRICO' : null;
    if (n.layer === 'plumbing' || n.layer === 'heating' || n.layer === 'gas') {
      return options.layers.plumbing ? '5_MEP_IDRICO' : null;
    }
    return null;
  };

  for (const node of floor.mepNodes) {
    const layer = getMepNodeLayer(node);
    if (!layer) continue;
    emitCircle(layer, node.position.x, node.position.y, 7);
    if (node.label) {
      emitText(layer, node.position.x, node.position.y - 12, 7, node.label);
    }
  }

  // 6. SITE NOTES
  if (options.layers.siteNotes) {
    const notes = (options.project.siteNotes ?? []).filter((n) => n.floorId === floor.id);
    notes.forEach((note, idx) => {
      emitCircle('6_NOTE_CANTIERE', note.x, note.y, 9);
      emitText('6_NOTE_CANTIERE', note.x, note.y - 14, 8, `N${idx + 1}: ${note.title}`);
    });
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 100 * scale;
    maxY = 100 * scale;
  }

  // Assemble ASCII DXF R12 sections with CRLF
  const out: string[] = [];
  const p = (code: number, value: string | number) => {
    out.push(String(code), String(value));
  };

  // HEADER
  p(0, 'SECTION');
  p(2, 'HEADER');
  p(9, '$ACADVER');
  p(1, 'AC1009');
  p(9, '$INSUNITS');
  p(70, insUnits);
  p(9, '$MEASUREMENT');
  p(70, 1);
  p(9, '$EXTMIN');
  p(10, fmtNum(minX));
  p(20, fmtNum(minY));
  p(30, 0);
  p(9, '$EXTMAX');
  p(10, fmtNum(maxX));
  p(20, fmtNum(maxY));
  p(30, 0);
  p(0, 'ENDSEC');

  // TABLES (LTYPE + LAYER)
  p(0, 'SECTION');
  p(2, 'TABLES');

  // LTYPE table
  p(0, 'TABLE');
  p(2, 'LTYPE');
  p(70, 2);
  p(0, 'LTYPE');
  p(2, 'CONTINUOUS');
  p(70, 0);
  p(3, 'Solid line');
  p(72, 65);
  p(73, 0);
  p(40, 0);
  p(0, 'LTYPE');
  p(2, 'DASHED');
  p(70, 0);
  p(3, 'Dashed line');
  p(72, 65);
  p(73, 2);
  p(40, fmtNum(15 * scale));
  p(49, fmtNum(10 * scale));
  p(49, fmtNum(-5 * scale));
  p(0, 'ENDTAB');

  // LAYER table
  p(0, 'TABLE');
  p(2, 'LAYER');
  p(70, DXF_LAYER_SPECS.length + 1);
  // Standard layer 0
  p(0, 'LAYER');
  p(2, '0');
  p(70, 0);
  p(62, 7);
  p(6, 'CONTINUOUS');
  for (const spec of DXF_LAYER_SPECS) {
    p(0, 'LAYER');
    p(2, spec.name);
    p(70, 0);
    p(62, spec.aciColor);
    p(6, spec.lineType);
  }
  p(0, 'ENDTAB');
  p(0, 'ENDSEC');

  // ENTITIES
  p(0, 'SECTION');
  p(2, 'ENTITIES');
  for (const line of entities) {
    out.push(line);
  }
  p(0, 'ENDSEC');
  p(0, 'EOF');

  return `${out.join('\r\n')}\r\n`;
}

export async function exportFloorDxf(options: DxfExportOptions): Promise<boolean> {
  const dxf = buildFloorDxfString(options);
  const floor =
    options.project.floors.find((f) => f.id === options.floorId) ??
    options.project.floors[0];
  const fileName = `${sanitizeFileName(options.project.meta.name)}_${sanitizeFileName(floor?.name ?? 'piano')}_${options.units}.dxf`;
  return saveTextFile(dxf, fileName, 'Disegno CAD DXF (AutoCAD R12)', ['dxf'], 'application/dxf;charset=ascii');
}
