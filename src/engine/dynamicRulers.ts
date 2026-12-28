import type { FurnitureItem, Point2D, Wall } from '@/types/project';
import { getWallPolygon } from '@/engine/geometry';
import { resolveCanonicalPresetKey } from '@/data/furnitureCatalog';

export type RulerSide = 'left' | 'right' | 'top' | 'bottom';

export interface DynamicRulerSegment {
  side: RulerSide;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  distanceCm: number;
  targetKind: 'wall' | 'furniture';
}

export interface DraggedFurnitureBox {
  id: string;
  x: number;
  y: number;
  w: number;
  d: number;
  rotZ: number;
  z: number;
  h: number;
}

export interface Aabb2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Exact axis-aligned world bounding box of a 2D rotated rectangle. */
export function getRotatedBoxAabb(
  x: number,
  y: number,
  w: number,
  d: number,
  rotZDeg: number,
): Aabb2D {
  const rad = (rotZDeg * Math.PI) / 180;
  const absC = Math.abs(Math.cos(rad));
  const absS = Math.abs(Math.sin(rad));
  const hx = (w / 2) * absC + (d / 2) * absS;
  const hy = (w / 2) * absS + (d / 2) * absC;
  return {
    minX: x - hx,
    maxX: x + hx,
    minY: y - hy,
    maxY: y + hy,
  };
}

function isIgnoredForDynamicRulers(item: FurnitureItem): boolean {
  const key = resolveCanonicalPresetKey(item.presetKey);
  if (key === 'rug' || key === 'plant_pot') return true;
  if (Math.max(item.dimensions.w, item.dimensions.d) < 20) return true;
  return false;
}

/**
 * Clips segment (p1 -> p2) to the band `coord ∈ [bandMin, bandMax]` on axis `isYBand ? 'y' : 'x'`.
 * Returns clipped parameter interval [t0, t1] or null if disjoint.
 */
function clipSegmentToBand(
  c1: number,
  c2: number,
  bandMin: number,
  bandMax: number,
): [number, number] | null {
  const dc = c2 - c1;
  if (Math.abs(dc) < 1e-6) {
    if (c1 < bandMin || c1 > bandMax) return null;
    return [0, 1];
  }
  const ta = (bandMin - c1) / dc;
  const tb = (bandMax - c1) / dc;
  const t0 = Math.max(0, Math.min(ta, tb));
  const t1 = Math.min(1, Math.max(ta, tb));
  if (t1 < t0) return null;
  return [t0, t1];
}

/**
 * Computes up to 4 orthogonal clearance rulers (left, right, top, bottom) from a dragged
 * rotated furniture item to the nearest wall face or adjacent furniture item within `maxRangeCm`.
 */
export function computeDynamicRulers(
  dragged: DraggedFurnitureBox,
  walls: Wall[],
  furniture: FurnitureItem[],
  maxRangeCm = 400,
): DynamicRulerSegment[] {
  const box = getRotatedBoxAabb(dragged.x, dragged.y, dragged.w, dragged.d, dragged.rotZ);
  const centerX = (box.minX + box.maxX) / 2;
  const centerY = (box.minY + box.maxY) / 2;

  const best: Record<RulerSide, DynamicRulerSegment | null> = {
    left: null,
    right: null,
    top: null,
    bottom: null,
  };

  const tryLeft = (wallX: number, y: number, targetKind: 'wall' | 'furniture') => {
    const gap = box.minX - wallX;
    if (gap < 1 || gap > maxRangeCm) return;
    if (!best.left || gap < best.left.distanceCm) {
      best.left = {
        side: 'left',
        x1: wallX,
        y1: y,
        x2: box.minX,
        y2: y,
        distanceCm: gap,
        targetKind,
      };
    }
  };

  const tryRight = (wallX: number, y: number, targetKind: 'wall' | 'furniture') => {
    const gap = wallX - box.maxX;
    if (gap < 1 || gap > maxRangeCm) return;
    if (!best.right || gap < best.right.distanceCm) {
      best.right = {
        side: 'right',
        x1: box.maxX,
        y1: y,
        x2: wallX,
        y2: y,
        distanceCm: gap,
        targetKind,
      };
    }
  };

  const tryTop = (wallY: number, x: number, targetKind: 'wall' | 'furniture') => {
    const gap = box.minY - wallY;
    if (gap < 1 || gap > maxRangeCm) return;
    if (!best.top || gap < best.top.distanceCm) {
      best.top = {
        side: 'top',
        x1: x,
        y1: wallY,
        x2: x,
        y2: box.minY,
        distanceCm: gap,
        targetKind,
      };
    }
  };

  const tryBottom = (wallY: number, x: number, targetKind: 'wall' | 'furniture') => {
    const gap = wallY - box.maxY;
    if (gap < 1 || gap > maxRangeCm) return;
    if (!best.bottom || gap < best.bottom.distanceCm) {
      best.bottom = {
        side: 'bottom',
        x1: x,
        y1: box.maxY,
        x2: x,
        y2: wallY,
        distanceCm: gap,
        targetKind,
      };
    }
  };

  // 1. Check wall face polygons
  for (let wIdx = 0; wIdx < walls.length; wIdx++) {
    const wall = walls[wIdx]!;
    const poly: Point2D[] = getWallPolygon(wall);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;

      // Horizontal rays (left / right): clip edge to Y band [box.minY, box.maxY]
      const yClip = clipSegmentToBand(a.y, b.y, box.minY, box.maxY);
      if (yClip) {
        const [t0, t1] = yClip;
        const x0 = a.x + (b.x - a.x) * t0;
        const y0 = a.y + (b.y - a.y) * t0;
        const x1 = a.x + (b.x - a.x) * t1;
        const y1 = a.y + (b.y - a.y) * t1;
        const midY = (y0 + y1) / 2;

        // If edge lies entirely to the left of box.minX
        if (Math.max(x0, x1) <= box.minX + 0.5) {
          const isVertical = Math.abs(x1 - x0) < 1;
          const closestX = Math.max(x0, x1);
          const anchorY = isVertical ? midY : x0 >= x1 ? y0 : y1;
          tryLeft(closestX, anchorY, 'wall');
        }
        // If edge lies entirely to the right of box.maxX
        if (Math.min(x0, x1) >= box.maxX - 0.5) {
          const isVertical = Math.abs(x1 - x0) < 1;
          const closestX = Math.min(x0, x1);
          const anchorY = isVertical ? midY : x0 <= x1 ? y0 : y1;
          tryRight(closestX, anchorY, 'wall');
        }
      }

      // Vertical rays (top / bottom): clip edge to X band [box.minX, box.maxX]
      const xClip = clipSegmentToBand(a.x, b.x, box.minX, box.maxX);
      if (xClip) {
        const [t0, t1] = xClip;
        const x0 = a.x + (b.x - a.x) * t0;
        const y0 = a.y + (b.y - a.y) * t0;
        const x1 = a.x + (b.x - a.x) * t1;
        const y1 = a.y + (b.y - a.y) * t1;
        const midX = (x0 + x1) / 2;

        // Entirely above box.minY
        if (Math.max(y0, y1) <= box.minY + 0.5) {
          const isHorizontal = Math.abs(y1 - y0) < 1;
          const closestY = Math.max(y0, y1);
          const anchorX = isHorizontal ? midX : y0 >= y1 ? x0 : x1;
          tryTop(closestY, anchorX, 'wall');
        }
        // Entirely below box.maxY
        if (Math.min(y0, y1) >= box.maxY - 0.5) {
          const isHorizontal = Math.abs(y1 - y0) < 1;
          const closestY = Math.min(y0, y1);
          const anchorX = isHorizontal ? midX : y0 <= y1 ? x0 : x1;
          tryBottom(closestY, anchorX, 'wall');
        }
      }
    }
  }

  // 2. Check adjacent furniture items (overlapping Z band)
  const dragZMin = dragged.z;
  const dragZMax = dragged.z + dragged.h;
  for (let i = 0; i < furniture.length; i++) {
    const other = furniture[i]!;
    if (other.id === dragged.id) continue;
    if (isIgnoredForDynamicRulers(other)) continue;
    const oZMin = other.position.z;
    const oZMax = other.position.z + other.dimensions.h;
    if (oZMax <= dragZMin + 5 || dragZMax <= oZMin + 5) continue;

    const ob = getRotatedBoxAabb(
      other.position.x,
      other.position.y,
      other.dimensions.w,
      other.dimensions.d,
      other.rotation.z,
    );

    const yOverlapMin = Math.max(box.minY, ob.minY);
    const yOverlapMax = Math.min(box.maxY, ob.maxY);
    if (yOverlapMax - yOverlapMin > 2) {
      const anchorY = (yOverlapMin + yOverlapMax) / 2;
      if (ob.maxX <= box.minX + 0.5) {
        tryLeft(ob.maxX, anchorY, 'furniture');
      } else if (ob.minX >= box.maxX - 0.5) {
        tryRight(ob.minX, anchorY, 'furniture');
      }
    }

    const xOverlapMin = Math.max(box.minX, ob.minX);
    const xOverlapMax = Math.min(box.maxX, ob.maxX);
    if (xOverlapMax - xOverlapMin > 2) {
      const anchorX = (xOverlapMin + xOverlapMax) / 2;
      if (ob.maxY <= box.minY + 0.5) {
        tryTop(ob.maxY, anchorX, 'furniture');
      } else if (ob.minY >= box.maxY - 0.5) {
        tryBottom(ob.minY, anchorX, 'furniture');
      }
    }
  }

  // Clamp anchor lines neatly inside dragged box extents
  const out: DynamicRulerSegment[] = [];
  for (const seg of [best.left, best.right, best.top, best.bottom]) {
    if (!seg) continue;
    if (seg.side === 'left' || seg.side === 'right') {
      const y = Math.max(box.minY + 4, Math.min(box.maxY - 4, Number.isFinite(seg.y1) ? seg.y1 : centerY));
      out.push({ ...seg, y1: y, y2: y });
    } else {
      const x = Math.max(box.minX + 4, Math.min(box.maxX - 4, Number.isFinite(seg.x1) ? seg.x1 : centerX));
      out.push({ ...seg, x1: x, x2: x });
    }
  }
  return out;
}
