import type {
  FloorLevel,
  KantierProject,
  MepNode,
  Wall,
} from '@/types/project';
import {
  LAYER_META,
  MEP_MATERIAL_PRESETS,
  MEP_NODE_PRESETS,
} from '@/data/defaults';
import {
  computePolygonAreaSqm,
  computePolygonCentroid,
  getWallPolygon,
  projectPointOntoSegment,
  wallAngleRad,
  wallLength,
  wallMidpoint,
} from '@/engine/geometry';
import { classifySegmentZone } from '@/engine/autoRouting';
import { sanitizeFileName, savePngDataUrl } from '@/services/fileIO';

export type WallFace = 'A' | 'B';

function drawDimLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  label: string,
  color = '#373A36',
  labelOffset = -8,
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.2;

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  // Architectural diagonal ticks
  const tick = 5;
  const drawTick = (x: number, y: number) => {
    ctx.beginPath();
    ctx.moveTo(x - tick, y + tick);
    ctx.lineTo(x + tick, y - tick);
    ctx.stroke();
  };
  drawTick(x1, y1);
  drawTick(x2, y2);

  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const readableAngle = angle > Math.PI / 2 || angle < -Math.PI / 2 ? angle + Math.PI : angle;

  ctx.translate(mx, my);
  ctx.rotate(readableAngle);
  ctx.font = '600 13px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const metrics = ctx.measureText(label);
  const padX = 4;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(-metrics.width / 2 - padX, labelOffset - 8, metrics.width + padX * 2, 16);
  ctx.fillStyle = color;
  ctx.fillText(label, 0, labelOffset);
  ctx.restore();
}

function drawTitleBlock(
  ctx: CanvasRenderingContext2D,
  sheetW: number,
  sheetH: number,
  title: string,
  subtitle: string,
  pxPerMeter: number,
) {
  const bw = 460;
  const bh = 108;
  const x = sheetW - bw - 36;
  const y = sheetH - bh - 36;

  ctx.save();
  ctx.fillStyle = '#FAF9F5';
  ctx.strokeStyle = '#1E1F1D';
  ctx.lineWidth = 1.6;
  ctx.fillRect(x, y, bw, bh);
  ctx.strokeRect(x, y, bw, bh);

  // Header band
  ctx.fillStyle = '#1E1F1D';
  ctx.fillRect(x, y, bw, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 12px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('KANTIER — ELABORATO TECNICO DI CANTIERE', x + 10, y + 12);

  ctx.fillStyle = '#1E1F1D';
  ctx.font = '700 14px Inter, "Segoe UI", sans-serif';
  ctx.fillText(title, x + 10, y + 42);

  ctx.fillStyle = '#52544F';
  ctx.font = '500 11px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(subtitle, x + 10, y + 60);

  // Graphic scale bar (1.00 m)
  const barLen = Math.min(180, Math.max(40, pxPerMeter));
  const barMeters = barLen / pxPerMeter;
  const bx = x + 10;
  const by = y + 80;
  ctx.strokeStyle = '#1E1F1D';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(bx + barLen, by);
  ctx.moveTo(bx, by - 5);
  ctx.lineTo(bx, by + 5);
  ctx.moveTo(bx + barLen, by - 5);
  ctx.lineTo(bx + barLen, by + 5);
  ctx.stroke();

  ctx.fillStyle = '#1E1F1D';
  ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(`Scala grafica: ${barMeters.toFixed(2)} m`, bx + barLen + 10, by + 1);

  ctx.fillStyle = '#7E8078';
  ctx.font = '400 9px Inter, "Segoe UI", sans-serif';
  ctx.fillText(
    `Data: ${new Date().toLocaleDateString('it-IT')} · Quote preliminari da verificare in cantiere.`,
    x + 10,
    y + 98,
  );
  ctx.restore();
}

/**
 * Generates an offscreen orthographic front elevation PNG for a single wall
 * showing openings, MEP nodes (exact X/Z dimensions), projected MEP runs, and title block.
 */
export async function exportWallElevationPng(
  project: KantierProject,
  floor: FloorLevel,
  wall: Wall,
  face: WallFace = 'A',
): Promise<boolean> {
  const sheetW = 1920;
  const sheetH = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = sheetW;
  canvas.height = sheetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  // Clean drafting sheet background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, sheetW, sheetH);
  ctx.strokeStyle = '#D4D1C7';
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, sheetW - 40, sheetH - 40);

  const wLen = Math.max(20, wallLength(wall));
  const wHeight = Math.max(50, wall.height);

  // Drawing viewport margins
  const marginLeft = 170;
  const marginRight = 150;
  const marginTop = 140;
  const marginBottom = 220;
  const availW = sheetW - marginLeft - marginRight;
  const availH = sheetH - marginTop - marginBottom;

  const scale = Math.min(availW / wLen, availH / wHeight); // px per cm
  const drawW = wLen * scale;
  const drawH = wHeight * scale;
  const originX = marginLeft + (availW - drawW) / 2;
  const floorY = marginTop + availH - (availH - drawH) / 2;

  // Map wall local (uCm along viewed face left->right, zCm above floor) -> canvas px
  const uToX = (uCm: number) => originX + (face === 'A' ? uCm : wLen - uCm) * scale;
  const zToY = (zCm: number) => floorY - zCm * scale;

  // Header label top-left
  ctx.fillStyle = '#1E1F1D';
  ctx.font = '700 18px Inter, "Segoe UI", sans-serif';
  ctx.fillText(
    `PROSPETTO PARETE — FACCIA ${face} (${wall.type === 'load_bearing' ? 'Portante' : 'Tramezzo'} sp. ${wall.thickness} cm)`,
    44,
    56,
  );
  ctx.fillStyle = '#52544F';
  ctx.font = '500 12px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(
    `${project.meta.name} · ${floor.name} (+${(floor.elevationCm / 100).toFixed(2)} m) · ID: ${wall.id} · Dimensioni: ${Math.round(wLen)} × ${Math.round(wHeight)} cm`,
    44,
    78,
  );

  // Metric background grid inside wall bounds (every 50 cm)
  ctx.save();
  ctx.strokeStyle = '#EFECE4';
  ctx.lineWidth = 1;
  for (let u = 0; u <= wLen; u += 50) {
    const gx = originX + u * scale;
    ctx.beginPath();
    ctx.moveTo(gx, floorY);
    ctx.lineTo(gx, floorY - drawH);
    ctx.stroke();
  }
  for (let z = 0; z <= wHeight; z += 50) {
    const gy = zToY(z);
    ctx.beginPath();
    ctx.moveTo(originX, gy);
    ctx.lineTo(originX + drawW, gy);
    ctx.stroke();
  }
  ctx.restore();

  // Floor datum baseline
  ctx.strokeStyle = '#1E1F1D';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(originX - 50, floorY);
  ctx.lineTo(originX + drawW + 50, floorY);
  ctx.stroke();

  // Wall elevation rectangle
  ctx.fillStyle = wall.type === 'load_bearing' ? '#F3F2ED' : '#FAF9F6';
  ctx.strokeStyle = '#1E1F1D';
  ctx.lineWidth = 2.2;
  ctx.fillRect(originX, floorY - drawH, drawW, drawH);
  ctx.strokeRect(originX, floorY - drawH, drawW, drawH);

  // Outer wall total dimensions (width & height)
  drawDimLine(ctx, originX, floorY - drawH - 42, originX + drawW, floorY - drawH - 42, `L = ${Math.round(wLen)} cm`);
  drawDimLine(ctx, originX - 48, floorY, originX - 48, floorY - drawH, `H = ${Math.round(wHeight)} cm`, '#373A36', -12);

  // Openings attached to this wall
  const wallOpenings = floor.openings.filter((o) => o.wallId === wall.id);
  for (const op of wallOpenings) {
    const uLeftRaw = op.offsetFromStart - op.width / 2;
    const uRightRaw = op.offsetFromStart + op.width / 2;
    const xA = uToX(uLeftRaw);
    const xB = uToX(uRightRaw);
    const rx = Math.min(xA, xB);
    const rw = Math.abs(xB - xA);
    const ry = zToY(op.sillHeight + op.height);
    const rh = op.height * scale;

    ctx.save();
    ctx.fillStyle = op.type === 'window' ? '#E0F2FE' : '#E7E5DF';
    ctx.strokeStyle = '#1E1F1D';
    ctx.lineWidth = 2;
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeRect(rx, ry, rw, rh);

    // Inner frame border
    ctx.strokeStyle = '#52544F';
    ctx.lineWidth = 1;
    ctx.strokeRect(rx + 4, ry + 4, Math.max(2, rw - 8), Math.max(2, rh - 8));

    // Label inside opening
    ctx.fillStyle = '#1E1F1D';
    ctx.font = '600 12px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const typeText =
      op.type === 'window' ? 'FINESTRA' : op.type === 'french_door' ? 'PORTAFINESTRA' : 'PORTA';
    ctx.fillText(typeText, rx + rw / 2, ry + rh / 2 - 10);
    ctx.fillText(`${Math.round(op.width)} × ${Math.round(op.height)} cm`, rx + rw / 2, ry + rh / 2 + 8);
    if (op.sillHeight > 0) {
      ctx.fillStyle = '#0284C7';
      ctx.fillText(`Dav. Z=${Math.round(op.sillHeight)} cm`, rx + rw / 2, ry + rh / 2 + 26);
    }

    // Distance from left edge of viewed face to opening left jamb
    const leftEdgeCm = Math.round((rx - originX) / scale);
    drawDimLine(ctx, originX, floorY + 26, rx, floorY + 26, `${leftEdgeCm} cm`, '#52544F', 12);
    drawDimLine(ctx, rx, floorY + 26, rx + rw, floorY + 26, `${Math.round(op.width)} cm`, '#0284C7', 12);
    ctx.restore();
  }

  // Projected MEP routes running along/near this wall + explicit vertical wall-chase X markers
  const nearThreshold = wall.thickness / 2 + 18;
  const verticalChases: { uFaceCm: number; zMin: number; zMax: number; color: string }[] = [];

  for (const route of floor.mepRoutes) {
    if (!project.layers[route.layer].visible || route.points.length < 2) continue;
    const isLan = route.materialType === 'cable_lan_cat6';
    const baseColor = isLan
      ? '#06B6D4'
      : MEP_MATERIAL_PRESETS[route.materialType]?.color ?? LAYER_META[route.layer].color;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < route.points.length - 1; i++) {
      const a = route.points[i]!;
      const b = route.points[i + 1]!;
      const pa = projectPointOntoSegment(a, wall.start, wall.end);
      const pb = projectPointOntoSegment(b, wall.start, wall.end);
      if (pa.distance <= nearThreshold && pb.distance <= nearThreshold) {
        const zone = classifySegmentZone(a, b);
        const isWallChase = route.layer === 'electrical' && zone === 'wall_chase';
        const xa = uToX(pa.offsetFromStart);
        const ya = zToY(a.z);
        const xb = uToX(pb.offsetFromStart);
        const yb = zToY(b.z);

        // Highlight wall chases with translucent orange-red band behind the conduit
        if (isWallChase) {
          ctx.strokeStyle = isLan ? 'rgba(6, 182, 212, 0.28)' : 'rgba(234, 88, 12, 0.28)';
          ctx.lineWidth = Math.max(12, (route.diameterMm / 10) * scale * 1.4);
          ctx.beginPath();
          ctx.moveTo(xa, ya);
          ctx.lineTo(xb, yb);
          ctx.stroke();
        }

        ctx.strokeStyle = isWallChase && !isLan ? '#EA580C' : baseColor;
        ctx.lineWidth = Math.max(2.5, (route.diameterMm / 10) * scale * 0.45);
        ctx.setLineDash(zone === 'floor_screed' ? [8, 6] : []);
        ctx.beginPath();
        ctx.moveTo(xa, ya);
        ctx.lineTo(xb, yb);
        ctx.stroke();
        ctx.setLineDash([]);

        // Record vertical chases for explicit X dimension callouts for the wall-chaser
        if (
          Math.abs(b.z - a.z) >= 10 &&
          Math.abs(pa.offsetFromStart - pb.offsetFromStart) <= 6
        ) {
          const uFaceCm =
            face === 'A' ? pa.offsetFromStart : wLen - pa.offsetFromStart;
          if (!verticalChases.some((vc) => Math.abs(vc.uFaceCm - uFaceCm) < 8)) {
            verticalChases.push({
              uFaceCm,
              zMin: Math.min(a.z, b.z),
              zMax: Math.max(a.z, b.z),
              color: isLan ? '#06B6D4' : '#EA580C',
            });
          }
        }
      }
    }
    ctx.restore();
  }

  // Label exact X coordinates of vertical wall chases along top margin for site electrician
  verticalChases
    .sort((a, b) => a.uFaceCm - b.uFaceCm)
    .forEach((vc, idx) => {
      const cx = originX + vc.uFaceCm * scale;
      const topY = floorY - drawH - 16 - (idx % 2) * 18;
      ctx.save();
      ctx.strokeStyle = vc.color;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, zToY(vc.zMax));
      ctx.lineTo(cx, topY + 6);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = vc.color;
      ctx.font = '700 10px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`TRACCIA X=${Math.round(vc.uFaceCm)}`, cx, topY);
      ctx.restore();
    });

  // MEP Nodes on this wall with exact X (from left edge) & Z (from floor) callouts
  const wallNodes: { node: MepNode; uFaceCm: number }[] = [];
  for (const node of floor.mepNodes) {
    if (!project.layers[node.layer].visible) continue;
    const proj = projectPointOntoSegment(node.position, wall.start, wall.end);
    if (node.wallId === wall.id || proj.distance <= wall.thickness / 2 + 15) {
      const uFaceCm = face === 'A' ? proj.offsetFromStart : wLen - proj.offsetFromStart;
      wallNodes.push({ node, uFaceCm });
    }
  }
  wallNodes.sort((a, b) => a.uFaceCm - b.uFaceCm);

  wallNodes.forEach(({ node, uFaceCm }, idx) => {
    const nx = originX + uFaceCm * scale;
    const ny = zToY(node.position.z);
    const color = LAYER_META[node.layer].color;

    ctx.save();
    // Hairline X & Z projection guides to floor & left edge
    ctx.strokeStyle = 'rgba(126, 128, 120, 0.45)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(nx, ny);
    ctx.lineTo(nx, floorY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Vector CAD box/marker
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    if (node.subtype === 'boiler') {
      ctx.fillRect(nx - 21 * scale, ny - 36 * scale, 42 * scale, 72 * scale);
      ctx.strokeRect(nx - 21 * scale, ny - 36 * scale, 42 * scale, 72 * scale);
    } else if (node.subtype === 'radiator') {
      ctx.fillRect(nx - 40 * scale, ny - 60 * scale, 80 * scale, 60 * scale);
      ctx.strokeRect(nx - 40 * scale, ny - 60 * scale, 80 * scale, 60 * scale);
    } else if (node.subtype === 'panel') {
      ctx.fillRect(nx - 17 * scale, ny - 21 * scale, 34 * scale, 42 * scale);
      ctx.strokeRect(nx - 17 * scale, ny - 21 * scale, 34 * scale, 42 * scale);
    } else {
      ctx.beginPath();
      ctx.arc(nx, ny, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Staggered callout tag (X from left edge, Z from floor)
    const labelText = `${node.label || MEP_NODE_PRESETS[node.subtype].label}`;
    const coordText = `X=${Math.round(uFaceCm)} cm · Z=${Math.round(node.position.z)} cm${node.circuit ? ` [${node.circuit}]` : ''}`;
    const calloutY = ny - 26 - (idx % 3) * 28;

    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(nx, ny - 9);
    ctx.lineTo(nx, calloutY + 12);
    ctx.stroke();

    ctx.font = '700 11px Inter, "Segoe UI", sans-serif';
    const w1 = ctx.measureText(labelText).width;
    ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
    const w2 = ctx.measureText(coordText).width;
    const boxW = Math.max(w1, w2) + 12;
    const boxX = Math.max(30, Math.min(sheetW - boxW - 30, nx - boxW / 2));

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(boxX, calloutY - 14, boxW, 28);
    ctx.strokeStyle = color;
    ctx.strokeRect(boxX, calloutY - 14, boxW, 28);

    ctx.fillStyle = '#1E1F1D';
    ctx.textAlign = 'left';
    ctx.font = '700 11px Inter, "Segoe UI", sans-serif';
    ctx.fillText(labelText, boxX + 6, calloutY - 3);
    ctx.fillStyle = color;
    ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
    ctx.fillText(coordText, boxX + 6, calloutY + 9);
    ctx.restore();
  });

  // Title block bottom-right
  drawTitleBlock(
    ctx,
    sheetW,
    sheetH,
    `${project.meta.name} — ${floor.name}`,
    `Prospetto Parete ${wall.id} · Faccia ${face} · Nodi MEP: ${wallNodes.length}`,
    scale * 100,
  );

  const dataUrl = canvas.toDataURL('image/png');
  const fileName = `${sanitizeFileName(project.meta.name)}_${sanitizeFileName(floor.name)}_prospetto_${wall.id}_faccia${face}.png`;
  return savePngDataUrl(dataUrl, fileName);
}

/**
 * Exports a crisp high-resolution 2D technical floorplan PNG of the active floor
 * on a clean white drafting background (works from any tab including Computo Metrico).
 */
export async function exportFloorPlanPng(
  project: KantierProject,
  floor: FloorLevel,
): Promise<boolean> {
  const sheetW = 2400;
  const sheetH = 1600;
  const canvas = document.createElement('canvas');
  canvas.width = sheetW;
  canvas.height = sheetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, sheetW, sheetH);
  ctx.strokeStyle = '#D4D1C7';
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, sheetW - 40, sheetH - 40);

  // Compute bounding box of active floor
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const w of floor.walls) {
    minX = Math.min(minX, w.start.x - w.thickness, w.end.x - w.thickness);
    minY = Math.min(minY, w.start.y - w.thickness, w.end.y - w.thickness);
    maxX = Math.max(maxX, w.start.x + w.thickness, w.end.x + w.thickness);
    maxY = Math.max(maxY, w.start.y + w.thickness, w.end.y + w.thickness);
  }
  for (const r of floor.rooms) {
    for (const p of r.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 1000;
    maxY = 800;
  }

  const pad = 130;
  const availW = sheetW - pad * 2;
  const availH = sheetH - pad * 2 - 80;
  const bw = Math.max(200, maxX - minX);
  const bh = Math.max(200, maxY - minY);
  const scale = Math.min(availW / bw, availH / bh); // px per cm

  const ox = pad + (availW - bw * scale) / 2 - minX * scale;
  const oy = pad + (availH - bh * scale) / 2 - minY * scale;
  const tx = (cm: number) => ox + cm * scale;
  const ty = (cm: number) => oy + cm * scale;

  // Header
  ctx.fillStyle = '#1E1F1D';
  ctx.font = '700 20px Inter, "Segoe UI", sans-serif';
  ctx.fillText(`PIANTA QUOTATA 2D — ${floor.name.toUpperCase()}`, 48, 60);
  ctx.fillStyle = '#52544F';
  ctx.font = '500 13px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(
    `${project.meta.name} · Quota pavimento +${(floor.elevationCm / 100).toFixed(2)} m · ${floor.walls.length} muri · ${floor.rooms.length} stanze · ${floor.mepNodes.length} nodi MEP`,
    48,
    84,
  );

  // Subtle 1m metric grid
  ctx.save();
  ctx.strokeStyle = '#F0EEE8';
  ctx.lineWidth = 1;
  for (let x = Math.floor(minX / 100) * 100; x <= maxX + 100; x += 100) {
    ctx.beginPath();
    ctx.moveTo(tx(x), ty(minY - 50));
    ctx.lineTo(tx(x), ty(maxY + 50));
    ctx.stroke();
  }
  for (let y = Math.floor(minY / 100) * 100; y <= maxY + 100; y += 100) {
    ctx.beginPath();
    ctx.moveTo(tx(minX - 50), ty(y));
    ctx.lineTo(tx(maxX + 50), ty(y));
    ctx.stroke();
  }
  ctx.restore();

  // Rooms + labels
  if (project.layers.structure.visible) {
    for (const room of floor.rooms) {
      if (room.points.length < 3) continue;
      ctx.save();
      ctx.fillStyle = 'rgba(234, 232, 225, 0.55)';
      ctx.strokeStyle = '#B4B0A4';
      ctx.lineWidth = 1;
      ctx.beginPath();
      room.points.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(tx(p.x), ty(p.y));
        else ctx.lineTo(tx(p.x), ty(p.y));
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const c = computePolygonCentroid(room.points);
      const sqm = computePolygonAreaSqm(room.points);
      ctx.fillStyle = '#1E1F1D';
      ctx.font = '700 14px Inter, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(room.name, tx(c.x), ty(c.y) - 6);
      ctx.fillStyle = '#52544F';
      ctx.font = '600 12px "JetBrains Mono", Consolas, monospace';
      ctx.fillText(`${sqm.toFixed(2)} mq · H ${(room.ceilingHeight / 100).toFixed(2)} m`, tx(c.x), ty(c.y) + 12);
      ctx.restore();
    }

    // Walls
    const wallMap = new Map<string, Wall>();
    for (const wall of floor.walls) {
      wallMap.set(wall.id, wall);
      const poly = getWallPolygon(wall);
      ctx.save();
      ctx.fillStyle = wall.type === 'load_bearing' ? '#373A36' : '#63665E';
      ctx.strokeStyle = '#1E1F1D';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      poly.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(tx(p.x), ty(p.y));
        else ctx.lineTo(tx(p.x), ty(p.y));
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const len = wallLength(wall);
      if (len >= 50) {
        const mid = wallMidpoint(wall);
        const ang = wallAngleRad(wall);
        const readable = ang > Math.PI / 2 || ang < -Math.PI / 2 ? ang + Math.PI : ang;
        ctx.translate(tx(mid.x), ty(mid.y));
        ctx.rotate(readable);
        ctx.fillStyle = '#1E1F1D';
        ctx.font = '600 11px "JetBrains Mono", Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${Math.round(len)} cm`, 0, -(wall.thickness / 2) * scale - 10);
      }
      ctx.restore();
    }

    // Openings
    for (const op of floor.openings) {
      const wall = wallMap.get(op.wallId);
      if (!wall) continue;
      const ang = wallAngleRad(wall);
      const cx = wall.start.x + Math.cos(ang) * op.offsetFromStart;
      const cy = wall.start.y + Math.sin(ang) * op.offsetFromStart;
      ctx.save();
      ctx.translate(tx(cx), ty(cy));
      ctx.rotate(ang);
      const rw = op.width * scale;
      const rt = (wall.thickness + 3) * scale;
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = op.type === 'window' ? '#0284C7' : '#1E1F1D';
      ctx.lineWidth = 1.6;
      ctx.fillRect(-rw / 2, -rt / 2, rw, rt);
      ctx.strokeRect(-rw / 2, -rt / 2, rw, rt);
      ctx.restore();
    }
  }

  // MEP Routes
  for (const route of floor.mepRoutes) {
    if (!project.layers[route.layer].visible || route.points.length < 2) continue;
    const color =
      MEP_MATERIAL_PRESETS[route.materialType]?.color ?? LAYER_META[route.layer].color;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2.5, (route.diameterMm / 10) * scale * 0.5);
    ctx.lineCap = 'round';
    ctx.beginPath();
    route.points.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(tx(p.x), ty(p.y));
      else ctx.lineTo(tx(p.x), ty(p.y));
    });
    ctx.stroke();
    ctx.restore();
  }

  // MEP Nodes
  for (const node of floor.mepNodes) {
    if (!project.layers[node.layer].visible) continue;
    const color = LAYER_META[node.layer].color;
    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(tx(node.position.x), ty(node.position.y), 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  drawTitleBlock(
    ctx,
    sheetW,
    sheetH,
    `${project.meta.name} — ${floor.name}`,
    `Pianta Quotata 2D · Quota +${(floor.elevationCm / 100).toFixed(2)} m`,
    scale * 100,
  );

  const dataUrl = canvas.toDataURL('image/png');
  const fileName = `${sanitizeFileName(project.meta.name)}_${sanitizeFileName(floor.name)}_pianta2d.png`;
  return savePngDataUrl(dataUrl, fileName);
}
