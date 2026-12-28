import type { AutoTraceParams, RawWallSegment, VectorPrimitives } from '@/engine/autoTrace';

/** Minimum number of useful vector primitives required to auto-select Track A (Vector). */
export const MIN_VECTOR_PRIMITIVES = 12;

/** Hard cap for stored vector primitives per PDF page in IndexedDB. */
export const MAX_STORED_VECTOR_PRIMITIVES = 20_000;

/** Subset of pdfjs-dist OPS opcodes needed for pure vector path extraction. */
export interface PdfOpsMap {
  save: number;
  restore: number;
  transform: number;
  moveTo: number;
  lineTo: number;
  curveTo: number;
  curveTo2: number;
  curveTo3: number;
  closePath: number;
  rectangle: number;
  stroke: number;
  closeStroke: number;
  fill: number;
  eoFill: number;
  fillStroke: number;
  eoFillStroke: number;
  closeFillStroke: number;
  closeEOFillStroke: number;
  endPath: number;
  constructPath: number;
  setFillGray?: number;
  setFillRGBColor?: number;
  setFillCMYKColor?: number;
  paintFormXObjectBegin?: number;
  paintFormXObjectEnd?: number;
}

export interface PdfOperatorListLike {
  fnArray: number[];
  argsArray: unknown[];
}

type Matrix6 = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix6, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

interface SubPath {
  points: [number, number][];
  closed: boolean;
  isRect: boolean;
}

/**
 * Extracts linear segments and filled rectangles from a pdfjs-dist page operator list,
 * applying the full CTM stack + viewport transform into rasterized image pixel coordinates.
 */
export function extractPdfVectorPrimitives(
  opList: PdfOperatorListLike,
  viewportTransform: number[],
  ops: PdfOpsMap,
  maxPrimitives = MAX_STORED_VECTOR_PRIMITIVES,
): VectorPrimitives {
  const segments: [number, number, number, number][] = [];
  const filledRects: [number, number, number, number][] = [];

  const baseCtm: Matrix6 = [
    viewportTransform[0] ?? 1,
    viewportTransform[1] ?? 0,
    viewportTransform[2] ?? 0,
    viewportTransform[3] ?? 1,
    viewportTransform[4] ?? 0,
    viewportTransform[5] ?? 0,
  ];

  let ctm: Matrix6 = [...baseCtm];
  let fillLuminance = 0; // 0 = black (default PDF fill)
  const stateStack: { ctm: Matrix6; fillLuminance: number }[] = [];

  let subPaths: SubPath[] = [];
  let currentSub: SubPath | null = null;

  const isCapReached = () => segments.length + filledRects.length >= maxPrimitives;

  const pushSegment = (x1: number, y1: number, x2: number, y2: number) => {
    if (isCapReached()) return;
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
      return;
    }
    if (Math.hypot(x2 - x1, y2 - y1) < 1.5) return;
    segments.push([
      Math.round(x1 * 100) / 100,
      Math.round(y1 * 100) / 100,
      Math.round(x2 * 100) / 100,
      Math.round(y2 * 100) / 100,
    ]);
  };

  const pushFilledRect = (x1: number, y1: number, x2: number, y2: number) => {
    if (isCapReached()) return;
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    if (maxX - minX < 1 || maxY - minY < 1) return;
    filledRects.push([
      Math.round(minX * 100) / 100,
      Math.round(minY * 100) / 100,
      Math.round(maxX * 100) / 100,
      Math.round(maxY * 100) / 100,
    ]);
  };

  const appendRect = (x: number, y: number, w: number, h: number) => {
    const p0 = applyMatrix(ctm, x, y);
    const p1 = applyMatrix(ctm, x + w, y);
    const p2 = applyMatrix(ctm, x + w, y + h);
    const p3 = applyMatrix(ctm, x, y + h);
    subPaths.push({
      points: [p0, p1, p2, p3],
      closed: true,
      isRect: true,
    });
    currentSub = null;
  };

  const processPathOp = (subOp: number, coords: number[], offset: number): number => {
    if (subOp === ops.moveTo) {
      const p = applyMatrix(ctm, coords[offset] ?? 0, coords[offset + 1] ?? 0);
      currentSub = { points: [p], closed: false, isRect: false };
      subPaths.push(currentSub);
      return offset + 2;
    }
    if (subOp === ops.lineTo) {
      const p = applyMatrix(ctm, coords[offset] ?? 0, coords[offset + 1] ?? 0);
      if (!currentSub) {
        currentSub = { points: [p], closed: false, isRect: false };
        subPaths.push(currentSub);
      } else {
        currentSub.points.push(p);
      }
      return offset + 2;
    }
    if (subOp === ops.curveTo) {
      // Skip curve control points, advance pen to curve endpoint without falsely drawing a wall line
      const p = applyMatrix(ctm, coords[offset + 4] ?? 0, coords[offset + 5] ?? 0);
      currentSub = { points: [p], closed: false, isRect: false };
      subPaths.push(currentSub);
      return offset + 6;
    }
    if (subOp === ops.curveTo2 || subOp === ops.curveTo3) {
      const p = applyMatrix(ctm, coords[offset + 2] ?? 0, coords[offset + 3] ?? 0);
      currentSub = { points: [p], closed: false, isRect: false };
      subPaths.push(currentSub);
      return offset + 4;
    }
    if (subOp === ops.closePath) {
      if (currentSub) currentSub.closed = true;
      return offset;
    }
    if (subOp === ops.rectangle) {
      appendRect(
        coords[offset] ?? 0,
        coords[offset + 1] ?? 0,
        coords[offset + 2] ?? 0,
        coords[offset + 3] ?? 0,
      );
      return offset + 4;
    }
    return offset;
  };

  const emitSubPathEdges = (sp: SubPath, forceClose: boolean) => {
    const pts = sp.points;
    if (pts.length < 2) return;
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k]!;
      const b = pts[k + 1]!;
      pushSegment(a[0], a[1], b[0], b[1]);
    }
    if ((sp.closed || forceClose) && pts.length >= 3) {
      const last = pts[pts.length - 1]!;
      const first = pts[0]!;
      pushSegment(last[0], last[1], first[0], first[1]);
    }
  };

  const commitPath = (doStroke: boolean, doFill: boolean, forceClose: boolean) => {
    const isDarkFill = doFill && fillLuminance < 238;

    for (const sp of subPaths) {
      if (isCapReached()) break;

      let emittedAsFilledRect = false;
      if (isDarkFill && sp.points.length >= 4) {
        // Check if subpath is an axis-aligned 4-vertex rectangle (common in CAD PDF wall fills)
        const pts = sp.points;
        const isClosedQuad =
          pts.length === 4 ||
          (pts.length === 5 &&
            Math.hypot(pts[4]![0] - pts[0]![0], pts[4]![1] - pts[0]![1]) < 1.5);

        if (isClosedQuad) {
          const p0 = pts[0]!;
          const p1 = pts[1]!;
          const p2 = pts[2]!;
          const p3 = pts[3]!;
          const xs = [p0[0], p1[0], p2[0], p3[0]];
          const ys = [p0[1], p1[1], p2[1], p3[1]];
          const minX = Math.min(...xs);
          const maxX = Math.max(...xs);
          const minY = Math.min(...ys);
          const maxY = Math.max(...ys);

          const e01Axis = Math.abs(p1[0] - p0[0]) < 1.5 || Math.abs(p1[1] - p0[1]) < 1.5;
          const e12Axis = Math.abs(p2[0] - p1[0]) < 1.5 || Math.abs(p2[1] - p1[1]) < 1.5;
          if (e01Axis && e12Axis) {
            pushFilledRect(minX, minY, maxX, maxY);
            emittedAsFilledRect = true;
          }
        }

        // For non-axis-aligned or L/T-shaped filled polygons, emit boundary edges for parallel-pair detection
        if (!emittedAsFilledRect) {
          emitSubPathEdges(sp, true);
        }
      }

      if (doStroke && !emittedAsFilledRect) {
        emitSubPathEdges(sp, forceClose);
      }
    }

    subPaths = [];
    currentSub = null;
  };

  const { fnArray, argsArray } = opList;
  for (let i = 0; i < fnArray.length; i++) {
    if (isCapReached()) break;
    const fn = fnArray[i]!;
    const args = argsArray[i] as unknown[] | null | undefined;

    if (fn === ops.save) {
      stateStack.push({ ctm: [...ctm], fillLuminance });
    } else if (fn === ops.restore) {
      const popped = stateStack.pop();
      if (popped) {
        ctm = popped.ctm;
        fillLuminance = popped.fillLuminance;
      }
    } else if (fn === ops.transform && Array.isArray(args) && args.length >= 6) {
      const m: Matrix6 = [
        Number(args[0]) || 0,
        Number(args[1]) || 0,
        Number(args[2]) || 0,
        Number(args[3]) || 0,
        Number(args[4]) || 0,
        Number(args[5]) || 0,
      ];
      ctm = multiplyMatrix(ctm, m);
    } else if (fn === ops.paintFormXObjectBegin) {
      stateStack.push({ ctm: [...ctm], fillLuminance });
      if (Array.isArray(args) && Array.isArray(args[0]) && args[0].length >= 6) {
        const fm = args[0] as number[];
        ctm = multiplyMatrix(ctm, [
          fm[0] ?? 1,
          fm[1] ?? 0,
          fm[2] ?? 0,
          fm[3] ?? 1,
          fm[4] ?? 0,
          fm[5] ?? 0,
        ]);
      }
    } else if (fn === ops.paintFormXObjectEnd) {
      const popped = stateStack.pop();
      if (popped) {
        ctm = popped.ctm;
        fillLuminance = popped.fillLuminance;
      }
    } else if (ops.setFillGray !== undefined && fn === ops.setFillGray && Array.isArray(args)) {
      const g = Number(args[0]);
      fillLuminance = Number.isFinite(g) ? (g <= 1 ? g * 255 : g) : 0;
    } else if (
      ops.setFillRGBColor !== undefined &&
      fn === ops.setFillRGBColor &&
      args &&
      typeof args === 'object'
    ) {
      // pdfjs-dist v4 passes Uint8ClampedArray([r,g,b]) or string '#rrggbb' or array [r,g,b]
      const raw = args as ArrayLike<number> | [string];
      if (typeof raw[0] === 'string' && raw[0].startsWith('#') && raw[0].length === 7) {
        const r = parseInt(raw[0].slice(1, 3), 16);
        const g = parseInt(raw[0].slice(3, 5), 16);
        const b = parseInt(raw[0].slice(5, 7), 16);
        fillLuminance = 0.299 * r + 0.587 * g + 0.114 * b;
      } else {
        const r = Number(raw[0] ?? 0);
        const g = Number(raw[1] ?? 0);
        const b = Number(raw[2] ?? 0);
        const scale = r <= 1 && g <= 1 && b <= 1 ? 255 : 1;
        fillLuminance = (0.299 * r + 0.587 * g + 0.114 * b) * scale;
      }
    } else if (ops.setFillCMYKColor !== undefined && fn === ops.setFillCMYKColor && Array.isArray(args)) {
      const c = Number(args[0] ?? 0);
      const m = Number(args[1] ?? 0);
      const y = Number(args[2] ?? 0);
      const k = Number(args[3] ?? 0);
      const r = 255 * (1 - c) * (1 - k);
      const g = 255 * (1 - m) * (1 - k);
      const b = 255 * (1 - y) * (1 - k);
      fillLuminance = 0.299 * r + 0.587 * g + 0.114 * b;
    } else if (fn === ops.constructPath && Array.isArray(args) && args.length >= 2) {
      const subOps = args[0] as number[] | null;
      const coords = args[1] as number[] | null;
      if (Array.isArray(subOps) && Array.isArray(coords)) {
        let off = 0;
        for (let k = 0; k < subOps.length; k++) {
          off = processPathOp(subOps[k]!, coords, off);
        }
      }
    } else if (fn === ops.moveTo && Array.isArray(args) && args.length >= 2) {
      processPathOp(ops.moveTo, [Number(args[0]), Number(args[1])], 0);
    } else if (fn === ops.lineTo && Array.isArray(args) && args.length >= 2) {
      processPathOp(ops.lineTo, [Number(args[0]), Number(args[1])], 0);
    } else if (fn === ops.rectangle && Array.isArray(args) && args.length >= 4) {
      appendRect(Number(args[0]), Number(args[1]), Number(args[2]), Number(args[3]));
    } else if (fn === ops.closePath) {
      const sub = currentSub as SubPath | null;
      if (sub) sub.closed = true;
    } else if (fn === ops.stroke) {
      commitPath(true, false, false);
    } else if (fn === ops.closeStroke) {
      commitPath(true, false, true);
    } else if (fn === ops.fill || fn === ops.eoFill) {
      commitPath(false, true, true);
    } else if (fn === ops.fillStroke || fn === ops.eoFillStroke) {
      commitPath(true, true, false);
    } else if (fn === ops.closeFillStroke || fn === ops.closeEOFillStroke) {
      commitPath(true, true, true);
    } else if (fn === ops.endPath) {
      subPaths = [];
      currentSub = null;
    }
  }

  return { segments, filledRects };
}

/** Returns true when cached PDF vector data has enough primitives to activate Track A automatically. */
export function hasUsableVectorPrimitives(primitives?: VectorPrimitives | null): boolean {
  if (!primitives) return false;
  return primitives.segments.length + primitives.filledRects.length >= MIN_VECTOR_PRIMITIVES;
}

interface OrientedSegmentCm {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  len: number;
  angle: number; // [0, Math.PI)
  ux: number;
  uy: number;
  nx: number;
  ny: number;
  perp: number;
  tMin: number;
  tMax: number;
}

const ANGLE_TOL_RAD = (3 * Math.PI) / 180;
const MIN_OVERLAP_CM = 25;

/**
 * Track A wall recognizer: converts PDF vector filled rectangles and paired parallel line segments
 * into raw wall centerlines in unrotated underlay local centimeters.
 */
export function traceFromVectors(
  primitives: VectorPrimitives,
  params: AutoTraceParams,
  cmPerPx: number,
): RawWallSegment[] {
  if (!Number.isFinite(cmPerPx) || cmPerPx <= 0) return [];

  const minT = params.minWallThicknessCm;
  const maxT = params.maxWallThicknessCm;
  const rawWalls: RawWallSegment[] = [];

  // 1. Filled thin rectangles -> direct wall segments with exact thickness
  for (const rect of primitives.filledRects) {
    const x1 = Math.min(rect[0], rect[2]) * cmPerPx;
    const x2 = Math.max(rect[0], rect[2]) * cmPerPx;
    const y1 = Math.min(rect[1], rect[3]) * cmPerPx;
    const y2 = Math.max(rect[1], rect[3]) * cmPerPx;
    const w = x2 - x1;
    const h = y2 - y1;
    const shortSide = Math.min(w, h);
    const longSide = Math.max(w, h);

    if (shortSide < minT || shortSide > maxT || longSide < MIN_OVERLAP_CM) continue;

    if (w >= h) {
      const cy = (y1 + y2) * 0.5;
      rawWalls.push({ x1, y1: cy, x2, y2: cy, thickness: shortSide });
    } else {
      const cx = (x1 + x2) * 0.5;
      rawWalls.push({ x1: cx, y1, x2: cx, y2, thickness: shortSide });
    }
  }

  // 2. Parallel segment pairing (filters out single thin lines: dimensions, text, furniture)
  const oriented: OrientedSegmentCm[] = [];
  for (const s of primitives.segments) {
    const x1 = s[0] * cmPerPx;
    const y1 = s[1] * cmPerPx;
    const x2 = s[2] * cmPerPx;
    const y2 = s[3] * cmPerPx;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 15) continue;

    let angle = Math.atan2(y2 - y1, x2 - x1);
    if (angle < 0) angle += Math.PI;
    if (angle >= Math.PI - 1e-6) angle = 0;

    if (params.orthogonalOnly) {
      const nearH = angle <= ANGLE_TOL_RAD || Math.PI - angle <= ANGLE_TOL_RAD;
      const nearV = Math.abs(angle - Math.PI / 2) <= ANGLE_TOL_RAD;
      if (!nearH && !nearV) continue;
    }

    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const nx = -uy;
    const ny = ux;
    const p1 = x1 * ux + y1 * uy;
    const p2 = x2 * ux + y2 * uy;
    const perp = ((x1 + x2) * 0.5) * nx + ((y1 + y2) * 0.5) * ny;

    oriented.push({
      x1,
      y1,
      x2,
      y2,
      len,
      angle,
      ux,
      uy,
      nx,
      ny,
      perp,
      tMin: Math.min(p1, p2),
      tMax: Math.max(p1, p2),
    });
  }

  // Deduplicate near-identical overlapping strokes from CAD exports
  oriented.sort((a, b) => b.len - a.len);
  const deduped: OrientedSegmentCm[] = [];
  for (const seg of oriented) {
    let duplicate = false;
    for (const kept of deduped) {
      let dAng = Math.abs(seg.angle - kept.angle);
      if (dAng > Math.PI / 2) dAng = Math.PI - dAng;
      if (dAng > (1.5 * Math.PI) / 180) continue;
      if (Math.abs(seg.perp - kept.perp) > 1.5) continue;
      const ov = Math.min(seg.tMax, kept.tMax) - Math.max(seg.tMin, kept.tMin);
      if (ov >= seg.len * 0.85) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) deduped.push(seg);
  }

  // Bucket segments by 3° angle bins for fast pairing
  const NUM_BINS = 60;
  const bins: number[][] = Array.from({ length: NUM_BINS }, () => []);
  for (let i = 0; i < deduped.length; i++) {
    const bin = Math.min(NUM_BINS - 1, Math.floor((deduped[i]!.angle / Math.PI) * NUM_BINS));
    bins[bin]!.push(i);
  }

  interface CandidatePair {
    i: number;
    j: number;
    dist: number;
    ovStart: number;
    ovEnd: number;
    ux: number;
    uy: number;
    nx: number;
    ny: number;
    midPerp: number;
  }

  const candidates: CandidatePair[] = [];
  const visitedPairs = new Set<number>();
  const nSeg = deduped.length;

  for (let bin = 0; bin < NUM_BINS; bin++) {
    const listA = bins[bin]!;
    if (listA.length === 0) continue;
    const neighborBins = [bin, (bin + 1) % NUM_BINS];

    for (const nb of neighborBins) {
      const listB = bins[nb]!;
      for (const i of listA) {
        const a = deduped[i]!;
        for (const j of listB) {
          if (i >= j) continue;
          const pairKey = i * nSeg + j;
          if (visitedPairs.has(pairKey)) continue;
          visitedPairs.add(pairKey);

          const b = deduped[j]!;
          let dAng = Math.abs(a.angle - b.angle);
          if (dAng > Math.PI / 2) dAng = Math.PI - dAng;
          if (dAng > ANGLE_TOL_RAD) continue;

          // Project B onto A's canonical frame
          const bPerp = ((b.x1 + b.x2) * 0.5) * a.nx + ((b.y1 + b.y2) * 0.5) * a.ny;
          const dist = Math.abs(bPerp - a.perp);
          if (dist < minT || dist > maxT) continue;

          const bT1 = b.x1 * a.ux + b.y1 * a.uy;
          const bT2 = b.x2 * a.ux + b.y2 * a.uy;
          const ovStart = Math.max(a.tMin, Math.min(bT1, bT2));
          const ovEnd = Math.min(a.tMax, Math.max(bT1, bT2));
          if (ovEnd - ovStart < MIN_OVERLAP_CM) continue;

          candidates.push({
            i,
            j,
            dist,
            ovStart,
            ovEnd,
            ux: a.ux,
            uy: a.uy,
            nx: a.nx,
            ny: a.ny,
            midPerp: (a.perp + bPerp) * 0.5,
          });
        }
      }
    }
  }

  // Greedily accept closest parallel pairs first while avoiding double-pairing the same edge interval
  candidates.sort((a, b) => a.dist - b.dist);
  const covered: [number, number][][] = Array.from({ length: nSeg }, () => []);

  const isIntervalCovered = (segIdx: number, start: number, end: number): boolean => {
    const intervals = covered[segIdx]!;
    const len = end - start;
    if (len <= 0) return true;
    let coveredLen = 0;
    for (const [cs, ce] of intervals) {
      const ov = Math.min(end, ce) - Math.max(start, cs);
      if (ov > 0) coveredLen += ov;
    }
    return coveredLen >= len * 0.7;
  };

  for (const cand of candidates) {
    if (
      isIntervalCovered(cand.i, cand.ovStart, cand.ovEnd) &&
      isIntervalCovered(cand.j, cand.ovStart, cand.ovEnd)
    ) {
      continue;
    }

    covered[cand.i]!.push([cand.ovStart, cand.ovEnd]);
    covered[cand.j]!.push([cand.ovStart, cand.ovEnd]);

    rawWalls.push({
      x1: cand.ux * cand.ovStart + cand.nx * cand.midPerp,
      y1: cand.uy * cand.ovStart + cand.ny * cand.midPerp,
      x2: cand.ux * cand.ovEnd + cand.nx * cand.midPerp,
      y2: cand.uy * cand.ovEnd + cand.ny * cand.midPerp,
      thickness: cand.dist,
    });
  }

  return rawWalls;
}
