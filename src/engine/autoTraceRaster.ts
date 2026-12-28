import type { AutoTraceParams, RawWallSegment } from '@/engine/autoTrace';
import { douglasPeucker } from '@/engine/autoTrace';
import { traceFromVectors } from '@/engine/autoTraceVector';
import type { Point2D } from '@/types/project';

const MAX_WORK_EDGE_PX = 1600;

/**
 * Downsamples an RGBA buffer (if max edge > 1600 px) directly into a grayscale luminance buffer.
 * Transparent pixels (alpha < 128) are composited onto pure white (255).
 */
function downsampleToGrayscale(
  rgba: Uint8ClampedArray | Uint8Array,
  origW: number,
  origH: number,
  cmPerPx: number,
): { gray: Uint8Array; workW: number; workH: number; workCmPerPx: number } {
  const maxEdge = Math.max(origW, origH);
  if (maxEdge <= MAX_WORK_EDGE_PX) {
    const gray = new Uint8Array(origW * origH);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      const a = rgba[p + 3] ?? 255;
      if (a < 128) {
        gray[i] = 255;
      } else {
        gray[i] = Math.round(
          0.299 * (rgba[p] ?? 255) +
            0.587 * (rgba[p + 1] ?? 255) +
            0.114 * (rgba[p + 2] ?? 255),
        );
      }
    }
    return { gray, workW: origW, workH: origH, workCmPerPx: cmPerPx };
  }

  const scale = MAX_WORK_EDGE_PX / maxEdge;
  const workW = Math.max(1, Math.round(origW * scale));
  const workH = Math.max(1, Math.round(origH * scale));
  const workCmPerPx = cmPerPx * (origW / workW);
  const gray = new Uint8Array(workW * workH);

  const stepX = origW / workW;
  const stepY = origH / workH;

  for (let wy = 0; wy < workH; wy++) {
    const sy0 = Math.floor(wy * stepY);
    const sy1 = Math.min(origH, Math.max(sy0 + 1, Math.ceil((wy + 1) * stepY)));
    const rowOff = wy * workW;
    for (let wx = 0; wx < workW; wx++) {
      const sx0 = Math.floor(wx * stepX);
      const sx1 = Math.min(origW, Math.max(sx0 + 1, Math.ceil((wx + 1) * stepX)));
      let sum = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        let p = (sy * origW + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx++, p += 4) {
          const a = rgba[p + 3] ?? 255;
          sum +=
            a < 128
              ? 255
              : 0.299 * (rgba[p] ?? 255) +
                0.587 * (rgba[p + 1] ?? 255) +
                0.114 * (rgba[p + 2] ?? 255);
          count++;
        }
      }
      gray[rowOff + wx] = count > 0 ? Math.round(sum / count) : 255;
    }
  }

  return { gray, workW, workH, workCmPerPx };
}

/** O(W*H) separable 1D horizontal box erosion or dilation. */
function morph1DH(
  src: Uint8Array,
  dst: Uint8Array,
  w: number,
  h: number,
  left: number,
  right: number,
  erode: boolean,
): void {
  const k = left + right + 1;
  const target = erode ? k : 1;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let dx = -left; dx <= right; dx++) {
      if (dx >= 0 && dx < w) sum += src[row + dx]!;
    }
    dst[row] = sum >= target ? 1 : 0;

    for (let x = 1; x < w; x++) {
      const outX = x - 1 - left;
      const inX = x + right;
      if (outX >= 0 && outX < w) sum -= src[row + outX]!;
      if (inX >= 0 && inX < w) sum += src[row + inX]!;
      dst[row + x] = sum >= target ? 1 : 0;
    }
  }
}

/** O(W*H) separable 1D vertical box erosion or dilation. */
function morph1DV(
  src: Uint8Array,
  dst: Uint8Array,
  w: number,
  h: number,
  top: number,
  bottom: number,
  erode: boolean,
): void {
  const k = top + bottom + 1;
  const target = erode ? k : 1;

  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let dy = -top; dy <= bottom; dy++) {
      if (dy >= 0 && dy < h) sum += src[dy * w + x]!;
    }
    dst[x] = sum >= target ? 1 : 0;

    for (let y = 1; y < h; y++) {
      const outY = y - 1 - top;
      const inY = y + bottom;
      if (outY >= 0 && outY < h) sum -= src[outY * w + x]!;
      if (inY >= 0 && inY < h) sum += src[inY * w + x]!;
      dst[y * w + x] = sum >= target ? 1 : 0;
    }
  }
}

/**
 * Applies a zero-shift separable box morphological opening (erosion followed by dilation)
 * with kernel size `k × k`, removing thin noise/text/dimensions while preserving walls >= k px.
 */
function morphologicalOpening(binary: Uint8Array, w: number, h: number, k: number): Uint8Array {
  if (k <= 1) return binary;
  const left = Math.floor((k - 1) / 2);
  const right = k - 1 - left;
  const tmp = new Uint8Array(w * h);
  const eroded = new Uint8Array(w * h);
  const opened = new Uint8Array(w * h);

  // Erosion (offset -left..+right)
  morph1DH(binary, tmp, w, h, left, right, true);
  morph1DV(tmp, eroded, w, h, left, right, true);

  // Dilation with reflected offsets (-right..+left) so center stays strictly aligned
  morph1DH(eroded, tmp, w, h, right, left, false);
  morph1DV(tmp, opened, w, h, right, left, false);

  return opened;
}

/** Removes small disconnected foreground components (symbols, punctuation, stray noise). */
function removeSmallComponents(mask: Uint8Array, w: number, h: number, minPixels: number): void {
  if (minPixels <= 1) return;
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);

  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 0 || visited[i] === 1) continue;

    let head = 0;
    let tail = 0;
    visited[i] = 1;
    queue[tail++] = i;

    while (head < tail) {
      const cur = queue[head++]!;
      const x = cur % w;
      const y = (cur - x) / w;

      if (x > 0 && mask[cur - 1] === 1 && visited[cur - 1] === 0) {
        visited[cur - 1] = 1;
        queue[tail++] = cur - 1;
      }
      if (x < w - 1 && mask[cur + 1] === 1 && visited[cur + 1] === 0) {
        visited[cur + 1] = 1;
        queue[tail++] = cur + 1;
      }
      if (y > 0 && mask[cur - w] === 1 && visited[cur - w] === 0) {
        visited[cur - w] = 1;
        queue[tail++] = cur - w;
      }
      if (y < h - 1 && mask[cur + w] === 1 && visited[cur + w] === 0) {
        visited[cur + w] = 1;
        queue[tail++] = cur + w;
      }
    }

    if (tail < minPixels) {
      for (let k = 0; k < tail; k++) {
        mask[queue[k]!] = 0;
      }
    }
  }
}

interface ActiveStrip {
  start: number;
  end: number;
  sumCenter: number;
  sumThick: number;
  count: number;
  lastThick: number;
  lastCenter: number;
  gap: number;
}

interface PixelBand {
  horizontal: boolean;
  start: number;
  end: number;
  center: number;
  thickness: number;
}

/**
 * Extracts horizontal wall bands by finding columns whose vertical foreground run height
 * sits inside [minThickPx, maxThickPx] and tracking continuous strips across X.
 */
function extractAxisBands(
  mask: Uint8Array,
  w: number,
  h: number,
  horizontal: boolean,
  minThickPx: number,
  maxThickPx: number,
  minLenPx: number,
  maxGapPx: number,
): PixelBand[] {
  const outerLen = horizontal ? w : h;
  const innerLen = horizontal ? h : w;

  let active: ActiveStrip[] = [];
  const bands: PixelBand[] = [];

  const flushStrip = (s: ActiveStrip) => {
    const span = s.end - s.start + 1;
    if (span >= minLenPx && s.count >= Math.max(3, minLenPx * 0.6)) {
      bands.push({
        horizontal,
        start: s.start,
        end: s.end + 1,
        center: s.sumCenter / s.count,
        thickness: s.sumThick / s.count,
      });
    }
  };

  for (let u = 0; u < outerLen; u++) {
    // Collect valid perpendicular runs in this slice
    const runs: { center: number; thick: number }[] = [];
    let v = 0;
    while (v < innerLen) {
      const val = horizontal ? mask[v * w + u]! : mask[u * w + v]!;
      if (val === 0) {
        v++;
        continue;
      }
      const vStart = v;
      while (v < innerLen && (horizontal ? mask[v * w + u]! : mask[u * w + v]!) === 1) {
        v++;
      }
      const thick = v - vStart;
      if (thick >= minThickPx && thick <= maxThickPx) {
        runs.push({ center: (vStart + v) * 0.5, thick });
      }
    }

    const matchedRun = new Uint8Array(runs.length);
    const nextActive: ActiveStrip[] = [];

    for (const strip of active) {
      let bestIdx = -1;
      let bestScore = Infinity;
      const centerTol = Math.max(2.5, strip.lastThick * 0.5);
      const thickTol = Math.max(3, strip.lastThick * 0.55);

      for (let r = 0; r < runs.length; r++) {
        if (matchedRun[r]) continue;
        const run = runs[r]!;
        const dc = Math.abs(run.center - strip.lastCenter);
        const dt = Math.abs(run.thick - strip.lastThick);
        if (dc <= centerTol && dt <= thickTol) {
          const score = dc + dt * 0.5;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = r;
          }
        }
      }

      if (bestIdx >= 0) {
        const run = runs[bestIdx]!;
        matchedRun[bestIdx] = 1;
        strip.end = u;
        strip.sumCenter += run.center;
        strip.sumThick += run.thick;
        strip.count++;
        strip.lastCenter = run.center;
        strip.lastThick = run.thick;
        strip.gap = 0;
        nextActive.push(strip);
      } else if (strip.gap < maxGapPx) {
        strip.gap++;
        nextActive.push(strip);
      } else {
        flushStrip(strip);
      }
    }

    for (let r = 0; r < runs.length; r++) {
      if (matchedRun[r]) continue;
      const run = runs[r]!;
      nextActive.push({
        start: u,
        end: u,
        sumCenter: run.center,
        sumThick: run.thick,
        count: 1,
        lastCenter: run.center,
        lastThick: run.thick,
        gap: 0,
      });
    }

    active = nextActive;
  }

  for (const strip of active) {
    flushStrip(strip);
  }

  return bands;
}

/**
 * Extracts main oblique wall segments from residual foreground pixels when `orthogonalOnly === false`,
 * using PCA elongation for straight oblique bars and boundary contour + Douglas-Peucker + vector pairing
 * for polygonal oblique sections.
 */
function extractObliqueWalls(
  mask: Uint8Array,
  w: number,
  h: number,
  axisBands: PixelBand[],
  params: AutoTraceParams,
  workCmPerPx: number,
  minThickPx: number,
  maxThickPx: number,
  minLenPx: number,
): RawWallSegment[] {
  // Subtract already detected H/V bands (with slight padding) to isolate oblique structures
  const residual = new Uint8Array(mask);
  const pad = Math.max(2, Math.ceil(3 / workCmPerPx));

  for (const b of axisBands) {
    const halfT = b.thickness * 0.5 + pad;
    if (b.horizontal) {
      const x0 = Math.max(0, Math.floor(b.start - pad));
      const x1 = Math.min(w - 1, Math.ceil(b.end + pad));
      const y0 = Math.max(0, Math.floor(b.center - halfT));
      const y1 = Math.min(h - 1, Math.ceil(b.center + halfT));
      for (let y = y0; y <= y1; y++) {
        residual.fill(0, y * w + x0, y * w + x1 + 1);
      }
    } else {
      const y0 = Math.max(0, Math.floor(b.start - pad));
      const y1 = Math.min(h - 1, Math.ceil(b.end + pad));
      const x0 = Math.max(0, Math.floor(b.center - halfT));
      const x1 = Math.min(w - 1, Math.ceil(b.center + halfT));
      for (let y = y0; y <= y1; y++) {
        residual.fill(0, y * w + x0, y * w + x1 + 1);
      }
    }
  }

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  const minAreaPx = Math.max(20, Math.round(minLenPx * minThickPx * 0.65));
  const rawOblique: RawWallSegment[] = [];
  const contourSegments: [number, number, number, number][] = [];

  for (let i = 0; i < residual.length; i++) {
    if (residual[i] === 0 || visited[i] === 1) continue;

    let head = 0;
    let tail = 0;
    visited[i] = 1;
    queue[tail++] = i;

    let sumX = 0;
    let sumY = 0;
    while (head < tail) {
      const cur = queue[head++]!;
      const x = cur % w;
      const y = (cur - x) / w;
      sumX += x;
      sumY += y;

      if (x > 0 && residual[cur - 1] === 1 && visited[cur - 1] === 0) {
        visited[cur - 1] = 1;
        queue[tail++] = cur - 1;
      }
      if (x < w - 1 && residual[cur + 1] === 1 && visited[cur + 1] === 0) {
        visited[cur + 1] = 1;
        queue[tail++] = cur + 1;
      }
      if (y > 0 && residual[cur - w] === 1 && visited[cur - w] === 0) {
        visited[cur - w] = 1;
        queue[tail++] = cur - w;
      }
      if (y < h - 1 && residual[cur + w] === 1 && visited[cur + w] === 0) {
        visited[cur + w] = 1;
        queue[tail++] = cur + w;
      }
    }

    if (tail < minAreaPx) continue;

    // 2D PCA to test if component is a straight oblique wall bar
    const meanX = sumX / tail;
    const meanY = sumY / tail;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (let k = 0; k < tail; k++) {
      const idx = queue[k]!;
      const dx = (idx % w) - meanX;
      const dy = Math.floor(idx / w) - meanY;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
    sxx /= tail;
    syy /= tail;
    sxy /= tail;

    const trace = sxx + syy;
    const disc = Math.sqrt(Math.max(0, (sxx - syy) * (sxx - syy) + 4 * sxy * sxy));
    const lam1 = (trace + disc) * 0.5;
    const lam2 = Math.max(1e-4, (trace - disc) * 0.5);

    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const nx = -uy;
    const ny = ux;

    let minU = Infinity;
    let maxU = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    for (let k = 0; k < tail; k++) {
      const idx = queue[k]!;
      const dx = (idx % w) - meanX;
      const dy = Math.floor(idx / w) - meanY;
      const pu = dx * ux + dy * uy;
      const pn = dx * nx + dy * ny;
      if (pu < minU) minU = pu;
      if (pu > maxU) maxU = pu;
      if (pn < minN) minN = pn;
      if (pn > maxN) maxN = pn;
    }

    const barLen = maxU - minU;
    const barThick = maxN - minN;
    const fillRatio = tail / Math.max(1, barLen * barThick);

    if (
      lam1 / lam2 >= 3.5 &&
      fillRatio >= 0.55 &&
      barLen >= minLenPx &&
      barThick >= minThickPx &&
      barThick <= maxThickPx
    ) {
      rawOblique.push({
        x1: (meanX + minU * ux) * workCmPerPx,
        y1: (meanY + minU * uy) * workCmPerPx,
        x2: (meanX + maxU * ux) * workCmPerPx,
        y2: (meanY + maxU * uy) * workCmPerPx,
        thickness: barThick * workCmPerPx,
      });
    } else {
      // Fallback: extract boundary points sorted along contour and simplify with Douglas-Peucker
      const boundary: Point2D[] = [];
      for (let k = 0; k < tail; k++) {
        const idx = queue[k]!;
        const x = idx % w;
        const y = (idx - x) / w;
        if (
          x === 0 ||
          x === w - 1 ||
          y === 0 ||
          y === h - 1 ||
          residual[idx - 1] === 0 ||
          residual[idx + 1] === 0 ||
          residual[idx - w] === 0 ||
          residual[idx + w] === 0
        ) {
          boundary.push({ x, y });
        }
      }
      if (boundary.length >= 6) {
        const dpPts = douglasPeucker(boundary, Math.max(2, 3 / workCmPerPx));
        for (let p = 0; p < dpPts.length - 1; p++) {
          const a = dpPts[p]!;
          const b = dpPts[p + 1]!;
          if (Math.hypot(b.x - a.x, b.y - a.y) >= minLenPx * 0.5) {
            contourSegments.push([a.x, a.y, b.x, b.y]);
          }
        }
      }
    }
  }

  if (contourSegments.length >= 2) {
    const paired = traceFromVectors(
      { segments: contourSegments, filledRects: [] },
      { ...params, orthogonalOnly: false },
      workCmPerPx,
    );
    rawOblique.push(...paired);
  }

  return rawOblique;
}

/**
 * Track B Computer Vision raster pipeline (100% pure TypeScript, zero external deps).
 * Converts an underlay RGBA pixel buffer into raw wall centerlines in unrotated underlay local cm.
 */
export function traceFromRaster(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  params: AutoTraceParams,
  cmPerPx: number,
): RawWallSegment[] {
  if (width < 4 || height < 4 || !Number.isFinite(cmPerPx) || cmPerPx <= 0) {
    return [];
  }

  // 1. Controlled downsampling (max long edge 1600 px) + luminance grayscale
  const { gray, workW, workH, workCmPerPx } = downsampleToGrayscale(rgba, width, height, cmPerPx);

  // 2. Binarization
  const thresh = Math.max(0, Math.min(255, params.threshold));
  const binary = new Uint8Array(workW * workH);
  for (let i = 0; i < gray.length; i++) {
    binary[i] = gray[i]! < thresh ? 1 : 0;
  }

  // 3. Calibrated morphological opening to strip text, dimensions, hatches & thin furniture
  const minPx = Math.max(1, Math.round(params.minWallThicknessCm / workCmPerPx));
  // Choose kernel ~70% of min wall thickness so noise < minPx vanishes while real min-thickness walls survive intact
  const openKernel =
    minPx <= 2 ? Math.max(1, minPx) : Math.max(2, Math.min(minPx - 1, Math.floor(minPx * 0.75)));
  const cleaned = morphologicalOpening(binary, workW, workH, openKernel);

  // Discard isolated small noise blobs
  const minBlobPx = Math.max(
    12,
    Math.round(((20 * params.minWallThicknessCm) / (workCmPerPx * workCmPerPx)) * 0.35),
  );
  removeSmallComponents(cleaned, workW, workH, minBlobPx);

  // 4. Wall strip extraction (H + V RLE bands, plus optional oblique residual pass)
  const minThickPx = Math.max(1, (params.minWallThicknessCm * 0.78) / workCmPerPx);
  const maxThickPx = Math.max(minThickPx + 2, (params.maxWallThicknessCm * 1.15) / workCmPerPx);
  const minLenPx = Math.max(4, 20 / workCmPerPx);
  const maxGapPx = Math.max(1, Math.min(4, Math.round(2.5 / workCmPerPx)));

  const hBands = extractAxisBands(
    cleaned,
    workW,
    workH,
    true,
    minThickPx,
    maxThickPx,
    minLenPx,
    maxGapPx,
  );
  const vBands = extractAxisBands(
    cleaned,
    workW,
    workH,
    false,
    minThickPx,
    maxThickPx,
    minLenPx,
    maxGapPx,
  );

  const rawWalls: RawWallSegment[] = [];

  for (const b of hBands) {
    rawWalls.push({
      x1: b.start * workCmPerPx,
      y1: b.center * workCmPerPx,
      x2: b.end * workCmPerPx,
      y2: b.center * workCmPerPx,
      thickness: b.thickness * workCmPerPx,
    });
  }

  for (const b of vBands) {
    rawWalls.push({
      x1: b.center * workCmPerPx,
      y1: b.start * workCmPerPx,
      x2: b.center * workCmPerPx,
      y2: b.end * workCmPerPx,
      thickness: b.thickness * workCmPerPx,
    });
  }

  if (!params.orthogonalOnly) {
    const oblique = extractObliqueWalls(
      cleaned,
      workW,
      workH,
      hBands.concat(vBands),
      params,
      workCmPerPx,
      minThickPx,
      maxThickPx,
      minLenPx,
    );
    rawWalls.push(...oblique);
  }

  return rawWalls;
}
