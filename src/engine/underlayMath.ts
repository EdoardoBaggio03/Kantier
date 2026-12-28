import type { FloorUnderlay, Point2D } from '@/types/project';
import { distance2D } from '@/engine/geometry';

const MIN_CM_PER_PX = 0.005;
const MAX_CM_PER_PX = 50;

/**
 * Pure 2-point calibration math for a floor underlay.
 * Preserves point `p1` as the world anchor so the survey image never jumps off screen,
 * works identically for any `underlay.rotation`, and locks the underlay afterward.
 */
export function computeUnderlayCalibration(
  underlay: FloorUnderlay,
  p1: Point2D,
  p2: Point2D,
  realCm: number,
): FloorUnderlay | null {
  if (!Number.isFinite(realCm) || realCm <= 0) return null;
  const distWorldCm = distance2D(p1, p2);
  if (distWorldCm < 0.5) return null;

  const currentCmPerPx = underlay.cmPerPx > 0 ? underlay.cmPerPx : 1;
  const distPx = distWorldCm / currentCmPerPx;
  if (distPx <= 1e-6) return null;

  const rawCmPerPx = realCm / distPx;
  const newCmPerPx = Math.max(MIN_CM_PER_PX, Math.min(MAX_CM_PER_PX, rawCmPerPx));
  const scaleFactor = newCmPerPx / currentCmPerPx;

  // Uniform scaling commutes with rotation around (x, y), so keeping p1 fixed yields:
  const nextX = p1.x - (p1.x - underlay.x) * scaleFactor;
  const nextY = p1.y - (p1.y - underlay.y) * scaleFactor;

  return {
    ...underlay,
    cmPerPx: Math.round(newCmPerPx * 100000) / 100000,
    x: Math.round(nextX * 10) / 10,
    y: Math.round(nextY * 10) / 10,
    locked: true,
  };
}

/** Transforms a point in underlay pixel coordinates (px, py) into KANTIER world coordinates (cm). */
export function underlayPixelToWorld(
  underlay: Pick<FloorUnderlay, 'x' | 'y' | 'cmPerPx' | 'rotation'>,
  px: number,
  py: number,
): Point2D {
  const lx = px * underlay.cmPerPx;
  const ly = py * underlay.cmPerPx;
  return underlayLocalCmToWorld(underlay, lx, ly);
}

/** Transforms a point in unrotated underlay local centimeters (lx, ly) into world coordinates (cm). */
export function underlayLocalCmToWorld(
  underlay: Pick<FloorUnderlay, 'x' | 'y' | 'rotation'>,
  lx: number,
  ly: number,
): Point2D {
  const rad = (underlay.rotation * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: Math.round((underlay.x + lx * c - ly * s) * 10) / 10,
    y: Math.round((underlay.y + lx * s + ly * c) * 10) / 10,
  };
}

/** Returns the 4 world-space corners (cm) of a rotated FloorUnderlay. */
export function computeUnderlayWorldCorners(underlay: FloorUnderlay): Point2D[] {
  const w = underlay.widthPx * underlay.cmPerPx;
  const h = underlay.heightPx * underlay.cmPerPx;
  const rad = (underlay.rotation * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);

  const local: Point2D[] = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];

  return local.map((pt) => ({
    x: underlay.x + pt.x * c - pt.y * s,
    y: underlay.y + pt.x * s + pt.y * c,
  }));
}

/** Rotates an underlay by `deltaDeg` (typically +90°) around its visual center. */
export function computeUnderlayRotatedAroundCenter(
  underlay: FloorUnderlay,
  deltaDeg: number,
): FloorUnderlay {
  const corners = computeUnderlayWorldCorners(underlay);
  const cx = (corners[0]!.x + corners[2]!.x) / 2;
  const cy = (corners[0]!.y + corners[2]!.y) / 2;

  const nextRot = ((Math.round(underlay.rotation + deltaDeg) % 360) + 360) % 360;
  const w = underlay.widthPx * underlay.cmPerPx;
  const h = underlay.heightPx * underlay.cmPerPx;
  const rad = (nextRot * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);

  // Center of rotated image relative to its top-left (x, y) is R(nextRot) * (w/2, h/2)
  const halfRotatedX = (w / 2) * c - (h / 2) * s;
  const halfRotatedY = (w / 2) * s + (h / 2) * c;

  return {
    ...underlay,
    rotation: nextRot,
    x: Math.round((cx - halfRotatedX) * 10) / 10,
    y: Math.round((cy - halfRotatedY) * 10) / 10,
  };
}
