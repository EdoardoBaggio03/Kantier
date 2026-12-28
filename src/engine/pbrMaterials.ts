import * as THREE from 'three';
import type { FinishMaterial, WallFaceFinish, WallFinishPreset } from '@/types/project';

export interface MaterialOption {
  id: FinishMaterial;
  label: string;
  baseColor: string;
  roughness: number;
  metalness: number;
}

export interface PbrMaterialSpec {
  color: string;
  roughness: number;
  metalness: number;
  map: THREE.CanvasTexture | null;
  roughnessMap: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
  bumpScale: number;
  envMapIntensity: number;
}

interface RealisticTextureBundle {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

export const FLOOR_MATERIAL_OPTIONS: MaterialOption[] = [
  { id: 'raw_plaster', label: 'Intonaco / Grezzo', baseColor: '#DFDCD2', roughness: 0.92, metalness: 0 },
  { id: 'wood_oak', label: 'Parquet Rovere', baseColor: '#C9AE89', roughness: 0.82, metalness: 0 },
  { id: 'gres_stone', label: 'Gres Chiaro', baseColor: '#DDDAD2', roughness: 0.78, metalness: 0.02 },
  { id: 'gres_dark', label: 'Gres Scuro / Antracite', baseColor: '#66696D', roughness: 0.8, metalness: 0.03 },
  { id: 'concrete', label: 'Calcestruzzo / Garage', baseColor: '#B8B8B3', roughness: 0.94, metalness: 0 },
  { id: 'outdoor_stone', label: 'Esterno / Pietra', baseColor: '#C5C0B5', roughness: 0.92, metalness: 0 },
  { id: 'ceramic_white', label: 'Ceramica Bagno', baseColor: '#E8E9E6', roughness: 0.74, metalness: 0.02 },
];

export const WALL_MATERIAL_OPTIONS: MaterialOption[] = [
  { id: 'raw_plaster', label: 'Intonaco Grezzo', baseColor: '#D6D2C8', roughness: 0.93, metalness: 0 },
  { id: 'white_plaster', label: 'Intonaco Bianco', baseColor: '#EFECE6', roughness: 0.88, metalness: 0 },
  { id: 'concrete', label: 'Cemento a vista', baseColor: '#B6B5AF', roughness: 0.95, metalness: 0 },
];

type ExtendedMaterialKey = FinishMaterial | 'bleached_wood' | 'fabric';

const simpleTextureCache = new Map<string, THREE.CanvasTexture>();
const realisticBundleCache = new Map<string, RealisticTextureBundle>();
let currentMaxAnisotropy = 4;

/** Configures texture anisotropy from WebGL capabilities (capped at 8 for crisp grazing angles). */
export function setPbrMaxAnisotropy(maxAnisotropy: number): void {
  const clamped = Math.max(1, Math.min(8, Math.floor(maxAnisotropy)));
  if (clamped === currentMaxAnisotropy) return;
  currentMaxAnisotropy = clamped;
  for (const tex of simpleTextureCache.values()) {
    tex.anisotropy = Math.min(4, clamped);
    tex.needsUpdate = true;
  }
  for (const bundle of realisticBundleCache.values()) {
    bundle.map.anisotropy = clamped;
    bundle.roughnessMap.anisotropy = clamped;
    bundle.bumpMap.anisotropy = clamped;
    bundle.map.needsUpdate = true;
    bundle.roughnessMap.needsUpdate = true;
    bundle.bumpMap.needsUpdate = true;
  }
}

function createNoise(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** Deterministic seamless 2D periodic value noise on a toroidal integer grid of period `period`. */
function hash2DPeriodic(ix: number, iy: number, period: number, seed: number): number {
  const wx = ((ix % period) + period) % period;
  const wy = ((iy % period) + period) % period;
  let n = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0;
  n = ((n ^ (n >>> 13)) * 1274126177) | 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function tileableValueNoise(
  u: number,
  v: number,
  periodX: number,
  periodY: number,
  seed: number,
): number {
  const x = u * periodX;
  const y = v * periodY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const p = Math.max(periodX, periodY);
  const n00 = hash2DPeriodic(ix, iy, p, seed);
  const n10 = hash2DPeriodic(ix + 1, iy, p, seed);
  const n01 = hash2DPeriodic(ix, iy + 1, p, seed);
  const n11 = hash2DPeriodic(ix + 1, iy + 1, p, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function tileableFbm(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let value = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    value += amp * tileableValueNoise(u, v, freq, freq, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return value / norm;
}

function configureTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX: number,
  repeatY: number,
  anisotropy: number,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** Lightweight 256px diffuse-only texture for Simple drafting mode. */
function makeSimpleProceduralTexture(material: FinishMaterial): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cached = simpleTextureCache.get(material);
  if (cached) return cached;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rand = createNoise(material.length * 9973 + material.charCodeAt(0) * 31);

  if (material === 'wood_oak') {
    ctx.fillStyle = '#C9AE89';
    ctx.fillRect(0, 0, size, size);
    const plankH = 32;
    for (let row = 0; row < size / plankH; row++) {
      const y = row * plankH;
      const toneShift = Math.round((rand() - 0.5) * 16);
      ctx.fillStyle = `rgb(${201 + toneShift}, ${174 + toneShift}, ${137 + toneShift})`;
      ctx.fillRect(0, y, size, plankH);

      ctx.strokeStyle = 'rgba(110, 82, 52, 0.10)';
      ctx.lineWidth = 1;
      for (let g = 0; g < 6; g++) {
        const gy = y + 3 + rand() * (plankH - 6);
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(size, gy + (rand() - 0.5) * 2);
        ctx.stroke();
      }

      ctx.strokeStyle = 'rgba(92, 68, 44, 0.25)';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
      const jointX = (row * 97 + 40) % size;
      ctx.beginPath();
      ctx.moveTo(jointX, y);
      ctx.lineTo(jointX, y + plankH);
      ctx.stroke();
    }
  } else if (
    material === 'gres_stone' ||
    material === 'gres_dark' ||
    material === 'ceramic_white'
  ) {
    const base =
      material === 'gres_dark'
        ? [102, 105, 109]
        : material === 'ceramic_white'
          ? [234, 235, 232]
          : [220, 217, 209];
    ctx.fillStyle = `rgb(${base[0]}, ${base[1]}, ${base[2]})`;
    ctx.fillRect(0, 0, size, size);

    const tile = material === 'ceramic_white' ? 64 : 128;
    for (let tx = 0; tx < size; tx += tile) {
      for (let ty = 0; ty < size; ty += tile) {
        const delta = Math.round((rand() - 0.5) * 8);
        ctx.fillStyle = `rgb(${base[0]! + delta}, ${base[1]! + delta}, ${base[2]! + delta})`;
        ctx.fillRect(tx + 1, ty + 1, tile - 2, tile - 2);
      }
    }
    ctx.strokeStyle =
      material === 'gres_dark' ? 'rgba(40, 42, 46, 0.45)' : 'rgba(145, 142, 134, 0.35)';
    ctx.lineWidth = 2;
    for (let p = 0; p <= size; p += tile) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }
  } else if (material === 'outdoor_stone') {
    ctx.fillStyle = '#C5C0B5';
    ctx.fillRect(0, 0, size, size);
    const tile = 64;
    for (let row = 0; row < size / tile; row++) {
      const offset = (row % 2) * (tile / 2);
      for (let col = -1; col <= size / tile; col++) {
        const x = col * tile + offset;
        const y = row * tile;
        const d = Math.round((rand() - 0.5) * 16);
        ctx.fillStyle = `rgb(${197 + d}, ${192 + d}, ${181 + d})`;
        ctx.fillRect(x + 1, y + 1, tile - 2, tile - 2);
      }
    }
    for (let i = 0; i < 450; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(90,85,75,0.12)' : 'rgba(255,255,255,0.14)';
      ctx.fillRect(rand() * size, rand() * size, 2, 2);
    }
  } else {
    const base =
      material === 'white_plaster'
        ? [239, 236, 230]
        : material === 'concrete'
          ? [182, 181, 175]
          : [216, 212, 202];
    ctx.fillStyle = `rgb(${base[0]}, ${base[1]}, ${base[2]})`;
    ctx.fillRect(0, 0, size, size);

    const speckles = material === 'concrete' ? 900 : 500;
    for (let i = 0; i < speckles; i++) {
      const alpha = material === 'concrete' ? 0.1 : 0.06;
      ctx.fillStyle = rand() > 0.5 ? `rgba(60,60,55,${alpha})` : `rgba(255,255,255,${alpha})`;
      ctx.fillRect(rand() * size, rand() * size, 2 + rand() * 2, 2 + rand() * 2);
    }
    if (material === 'concrete') {
      ctx.strokeStyle = 'rgba(90, 90, 86, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 128);
      ctx.lineTo(size, 128);
      ctx.stroke();
    }
  }

  const texture = configureTexture(canvas, true, 0.85, 0.85, Math.min(4, currentMaxAnisotropy));
  simpleTextureCache.set(material, texture);
  return texture;
}

/**
 * Generates seamless 512px paired PBR maps (`map` + `roughnessMap` + `bumpMap`)
 * 100% offline using periodic toroidal noise so tiling seams never appear.
 */
function makeRealisticPbrBundle(material: ExtendedMaterialKey): RealisticTextureBundle | null {
  if (typeof document === 'undefined') return null;
  const cached = realisticBundleCache.get(material);
  if (cached) return cached;

  const size = material === 'fabric' ? 256 : 512;
  const albedoCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  albedoCanvas.width = roughCanvas.width = bumpCanvas.width = size;
  albedoCanvas.height = roughCanvas.height = bumpCanvas.height = size;

  const aCtx = albedoCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  if (!aCtx || !rCtx || !bCtx) return null;

  const aImg = aCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const aData = aImg.data;
  const rData = rImg.data;
  const bData = bImg.data;

  const seedBase = material.length * 131 + material.charCodeAt(0) * 17;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      let r = 220;
      let g = 216;
      let b = 208;
      let rough = 0.9;
      let bump = 0.5;

      if (material === 'wood_oak' || material === 'bleached_wood') {
        const isBleached = material === 'bleached_wood';
        const plankRows = isBleached ? 8 : 8;
        const row = Math.floor(v * plankRows);
        const rowLocalV = (v * plankRows) - row;
        const jointShift = ((row * 37 + 19) % 100) / 100;
        const shiftedU = (u + jointShift) % 1;
        const col = Math.floor(shiftedU * 2);
        const colLocalU = (shiftedU * 2) - col;

        const plankSeed = hash2DPeriodic(col, row, 16, seedBase + 11);
        const tone = (plankSeed - 0.5) * (isBleached ? 10 : 22);

        // Seamless anisotropic wood grain stretched along plank length (U)
        const warp = tileableValueNoise(u, v, 4, 12, seedBase + 3) * 0.14;
        const ringWave = Math.sin(((rowLocalV + warp) * 14 + plankSeed * 10) * Math.PI * 2) * 0.5 + 0.5;
        const fineFiber = tileableValueNoise(u, v, 8, 64, seedBase + 19);
        const pore = tileableValueNoise(u, v, 32, 64, seedBase + 29);

        const grainMix = ringWave * 0.45 + fineFiber * 0.4 + pore * 0.15;
        const seamH = Math.min(rowLocalV, 1 - rowLocalV) * (size / plankRows);
        const seamV = isBleached ? 99 : Math.min(colLocalU, 1 - colLocalU) * (size / 2);
        const seamDist = Math.min(seamH, seamV);
        const seamFactor = seamDist < 2.2 ? 1 - seamDist / 2.2 : 0;

        if (isBleached) {
          r = 240 + tone - grainMix * 13 - seamFactor * 36;
          g = 235 + tone - grainMix * 13 - seamFactor * 36;
          b = 227 + tone - grainMix * 11 - seamFactor * 34;
          rough = 0.76 + (1 - fineFiber) * 0.1 + seamFactor * 0.16;
          bump = 0.58 + (fineFiber - 0.5) * 0.14 - seamFactor * 0.48;
        } else {
          r = 202 + tone - grainMix * 28 - seamFactor * 52;
          g = 173 + tone * 0.9 - grainMix * 26 - seamFactor * 48;
          b = 135 + tone * 0.8 - grainMix * 22 - seamFactor * 42;
          rough = 0.58 + pore * 0.16 + (1 - ringWave) * 0.08 + seamFactor * 0.24;
          bump = 0.58 + (fineFiber - 0.5) * 0.18 - pore * 0.08 - seamFactor * 0.48;
        }
      } else if (
        material === 'gres_stone' ||
        material === 'gres_dark' ||
        material === 'ceramic_white'
      ) {
        const tiles = material === 'ceramic_white' ? 4 : 2;
        const tx = Math.floor(u * tiles);
        const ty = Math.floor(v * tiles);
        const lu = (u * tiles) - tx;
        const lv = (v * tiles) - ty;

        const groutPx = material === 'ceramic_white' ? 2.6 : 2.2;
        const distU = Math.min(lu, 1 - lu) * (size / tiles);
        const distV = Math.min(lv, 1 - lv) * (size / tiles);
        const edgeDist = Math.min(distU, distV);
        const grout = edgeDist < groutPx ? 1 - edgeDist / groutPx : 0;

        const tileVar = (hash2DPeriodic(tx, ty, tiles, seedBase + 7) - 0.5) * 8;
        const mineral = tileableFbm(u, v, 8, 3, seedBase + 23);
        const micro = tileableValueNoise(u, v, 48, 48, seedBase + 41);

        if (material === 'gres_dark') {
          const base = 98 + tileVar + (mineral - 0.5) * 16 + (micro - 0.5) * 6;
          r = base - grout * 34;
          g = base + 3 - grout * 34;
          b = base + 7 - grout * 32;
          rough = 0.56 + mineral * 0.14 + grout * 0.32;
        } else if (material === 'ceramic_white') {
          const base = 236 + tileVar * 0.5 + (mineral - 0.5) * 5;
          r = base - grout * 38;
          g = base + 1 - grout * 38;
          b = base - 1 - grout * 36;
          rough = 0.36 + micro * 0.08 + grout * 0.54;
        } else {
          const base = 219 + tileVar + (mineral - 0.5) * 14 + (micro - 0.5) * 5;
          r = base - grout * 40;
          g = base - 3 - grout * 40;
          b = base - 10 - grout * 38;
          rough = 0.54 + mineral * 0.14 + grout * 0.36;
        }
        bump = 0.65 + (mineral - 0.5) * 0.08 - grout * 0.55;
      } else if (material === 'outdoor_stone') {
        const rows = 8;
        const cols = 4;
        const row = Math.floor(v * rows);
        const lv = (v * rows) - row;
        const offset = (row % 2) * 0.5;
        const su = (u * cols + offset) % cols;
        const col = Math.floor(su);
        const lu = su - col;

        const distU = Math.min(lu, 1 - lu) * (size / cols);
        const distV = Math.min(lv, 1 - lv) * (size / rows);
        const joint = Math.min(distU, distV) < 2.8 ? 1 - Math.min(distU, distV) / 2.8 : 0;

        const stoneTint = (hash2DPeriodic(col, row, 16, seedBase + 13) - 0.5) * 20;
        const fbm = tileableFbm(u, v, 8, 4, seedBase + 31);
        const grit = tileableValueNoise(u, v, 64, 64, seedBase + 53);

        r = 197 + stoneTint + (fbm - 0.5) * 22 + (grit - 0.5) * 14 - joint * 48;
        g = 192 + stoneTint + (fbm - 0.5) * 20 + (grit - 0.5) * 14 - joint * 46;
        b = 181 + stoneTint * 0.9 + (fbm - 0.5) * 18 + (grit - 0.5) * 12 - joint * 42;
        rough = 0.8 + fbm * 0.13 + joint * 0.14;
        bump = 0.62 + (fbm - 0.5) * 0.22 + (grit - 0.5) * 0.12 - joint * 0.52;
      } else if (material === 'concrete') {
        const cloud = tileableFbm(u, v, 4, 4, seedBase + 5);
        const pores = tileableValueNoise(u, v, 64, 64, seedBase + 17);
        const pit = pores < 0.12 ? (0.12 - pores) * 3.5 : 0;
        const seamDist = Math.min(Math.abs(v - 0.5), Math.min(v, 1 - v)) * size;
        const seam = seamDist < 1.8 ? 1 - seamDist / 1.8 : 0;

        const base = 182 + (cloud - 0.5) * 22 - pit * 22 - seam * 26;
        r = base + 1;
        g = base;
        b = base - 5;
        rough = 0.84 + cloud * 0.1 + pit * 0.12 + seam * 0.08;
        bump = 0.58 + (cloud - 0.5) * 0.16 - pit * 0.35 - seam * 0.38;
      } else if (material === 'fabric') {
        // Neutral white weave so mesh material `color` tints upholstery cleanly
        const warp = Math.sin(u * 48 * Math.PI * 2) * 0.5 + 0.5;
        const weft = Math.sin(v * 48 * Math.PI * 2) * 0.5 + 0.5;
        const weave = (Math.floor(u * 48) + Math.floor(v * 48)) % 2 === 0 ? warp : weft;
        const slub = tileableFbm(u, v, 8, 3, seedBase + 37);
        const shade = 236 + (weave - 0.5) * 16 + (slub - 0.5) * 14;
        r = shade;
        g = shade;
        b = shade;
        rough = 0.9 + (1 - weave) * 0.06 + (slub - 0.5) * 0.03;
        bump = 0.5 + (weave - 0.5) * 0.34 + (slub - 0.5) * 0.12;
      } else {
        // white_plaster / raw_plaster: ultra-fine seamless mineral plaster (strictly matte)
        const isWhite = material === 'white_plaster';
        const trowel = tileableFbm(u, v, 4, 3, seedBase + 9);
        const microGrain = tileableValueNoise(u, v, 64, 64, seedBase + 27);
        const fineSand = tileableValueNoise(u, v, 128, 128, seedBase + 61);
        const delta = (trowel - 0.5) * (isWhite ? 7 : 12) + (microGrain - 0.5) * 5 + (fineSand - 0.5) * 4;

        if (isWhite) {
          r = 240 + delta;
          g = 237 + delta;
          b = 231 + delta;
          rough = 0.87 + trowel * 0.05 + microGrain * 0.03;
        } else {
          r = 216 + delta;
          g = 212 + delta;
          b = 202 + delta;
          rough = 0.89 + trowel * 0.05 + microGrain * 0.03;
        }
        bump = 0.52 + (trowel - 0.5) * 0.12 + (microGrain - 0.5) * 0.18 + (fineSand - 0.5) * 0.14;
      }

      aData[idx] = clampByte(r);
      aData[idx + 1] = clampByte(g);
      aData[idx + 2] = clampByte(b);
      aData[idx + 3] = 255;

      const rByte = clampByte(rough * 255);
      rData[idx] = rByte;
      rData[idx + 1] = rByte;
      rData[idx + 2] = rByte;
      rData[idx + 3] = 255;

      const bByte = clampByte(bump * 255);
      bData[idx] = bByte;
      bData[idx + 1] = bByte;
      bData[idx + 2] = bByte;
      bData[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const rep =
    material === 'fabric'
      ? 3.2
      : material === 'bleached_wood'
        ? 1.0
        : material === 'wood_oak'
          ? 0.72
          : 0.85;

  const bundle: RealisticTextureBundle = {
    map: configureTexture(albedoCanvas, true, rep, rep, currentMaxAnisotropy),
    roughnessMap: configureTexture(roughCanvas, false, rep, rep, currentMaxAnisotropy),
    bumpMap: configureTexture(bumpCanvas, false, rep, rep, currentMaxAnisotropy),
  };

  realisticBundleCache.set(material, bundle);
  return bundle;
}

/** Disposes and clears all cached procedural CanvasTextures (simple + realistic bundles). */
export function clearPbrTextureCache(): void {
  for (const tex of simpleTextureCache.values()) {
    tex.dispose();
  }
  simpleTextureCache.clear();

  for (const bundle of realisticBundleCache.values()) {
    bundle.map.dispose();
    bundle.roughnessMap.dispose();
    bundle.bumpMap.dispose();
  }
  realisticBundleCache.clear();
}

function getBumpScaleForMaterial(material: FinishMaterial): number {
  switch (material) {
    case 'white_plaster':
      return 0.003;
    case 'raw_plaster':
      return 0.0045;
    case 'wood_oak':
      return 0.006;
    case 'gres_stone':
    case 'gres_dark':
      return 0.007;
    case 'ceramic_white':
      return 0.0075;
    case 'concrete':
      return 0.007;
    case 'outdoor_stone':
      return 0.009;
    default:
      return 0.004;
  }
}

function getEnvIntensityForMaterial(material: FinishMaterial): number {
  switch (material) {
    case 'ceramic_white':
      return 1.1;
    case 'gres_stone':
    case 'gres_dark':
      return 0.95;
    case 'wood_oak':
      return 0.88;
    case 'outdoor_stone':
      return 0.65;
    case 'concrete':
      return 0.6;
    default:
      return 0.55;
  }
}

export function getPbrMaterialSpec(
  material: FinishMaterial | undefined,
  fallbackColor: string,
  realistic = false,
): PbrMaterialSpec {
  if (!material) {
    if (!realistic) {
      return {
        color: fallbackColor,
        roughness: 0.9,
        metalness: 0.01,
        map: null,
        roughnessMap: null,
        bumpMap: null,
        bumpScale: 0,
        envMapIntensity: 1,
      };
    }
    // In realistic mode, even untyped matte walls/floors get ultra-fine mineral plaster micro-roughness
    const plasterBundle = makeRealisticPbrBundle('white_plaster');
    return {
      color: fallbackColor,
      roughness: plasterBundle ? 1.0 : 0.9,
      metalness: 0,
      map: null,
      roughnessMap: plasterBundle?.roughnessMap ?? null,
      bumpMap: plasterBundle?.bumpMap ?? null,
      bumpScale: plasterBundle ? 0.0025 : 0,
      envMapIntensity: 0.55,
    };
  }

  const opt =
    FLOOR_MATERIAL_OPTIONS.find((m) => m.id === material) ??
    WALL_MATERIAL_OPTIONS.find((m) => m.id === material);

  if (realistic) {
    const bundle = makeRealisticPbrBundle(material);
    if (bundle) {
      return {
        color: '#FFFFFF',
        // Roughness is encoded directly in roughnessMap; multiplier = 1.0 avoids double attenuation
        roughness: 1.0,
        metalness: opt?.metalness ?? 0.01,
        map: bundle.map,
        roughnessMap: bundle.roughnessMap,
        bumpMap: bundle.bumpMap,
        bumpScale: getBumpScaleForMaterial(material),
        envMapIntensity: getEnvIntensityForMaterial(material),
      };
    }
  }

  const map = makeSimpleProceduralTexture(material);
  return {
    color: map ? '#FFFFFF' : (opt?.baseColor ?? fallbackColor),
    roughness: opt?.roughness ?? 0.9,
    metalness: opt?.metalness ?? 0.01,
    map,
    roughnessMap: null,
    bumpMap: null,
    bumpScale: 0,
    envMapIntensity: 1,
  };
}

/** Shared paired PBR maps for bleached spruce roof planks & rafters (cached & disposed centrally). */
export function getBleachedWoodPbrSpec(realistic: boolean): PbrMaterialSpec {
  if (!realistic) {
    return {
      color: '#F1ECE4',
      roughness: 0.86,
      metalness: 0,
      map: null,
      roughnessMap: null,
      bumpMap: null,
      bumpScale: 0,
      envMapIntensity: 1,
    };
  }
  const bundle = makeRealisticPbrBundle('bleached_wood');
  if (!bundle) {
    return {
      color: '#F1ECE4',
      roughness: 0.84,
      metalness: 0,
      map: null,
      roughnessMap: null,
      bumpMap: null,
      bumpScale: 0,
      envMapIntensity: 0.65,
    };
  }
  return {
    color: '#FFFFFF',
    roughness: 1.0,
    metalness: 0,
    map: bundle.map,
    roughnessMap: bundle.roughnessMap,
    bumpMap: bundle.bumpMap,
    bumpScale: 0.0055,
    envMapIntensity: 0.65,
  };
}

/** Shared paired woven-fabric PBR maps for furniture upholstery (beds, sofas, cushions). */
export function getFabricPbrSpec(baseColor: string, realistic: boolean): PbrMaterialSpec {
  if (!realistic) {
    return {
      color: baseColor,
      roughness: 0.92,
      metalness: 0,
      map: null,
      roughnessMap: null,
      bumpMap: null,
      bumpScale: 0,
      envMapIntensity: 1,
    };
  }
  const bundle = makeRealisticPbrBundle('fabric');
  if (!bundle) {
    return {
      color: baseColor,
      roughness: 0.93,
      metalness: 0,
      map: null,
      roughnessMap: null,
      bumpMap: null,
      bumpScale: 0,
      envMapIntensity: 0.45,
    };
  }
  return {
    color: baseColor,
    roughness: 1.0,
    metalness: 0,
    map: bundle.map,
    roughnessMap: bundle.roughnessMap,
    bumpMap: bundle.bumpMap,
    bumpScale: 0.004,
    envMapIntensity: 0.45,
  };
}

// ---------------------------------------------------------------------------
// Per-Face Wall Finishes (Lato A / Lato B) — 100% offline world-scale PBR
// ---------------------------------------------------------------------------

export interface WallFinishCatalogItem {
  id: WallFinishPreset;
  label: string;
  swatchHex: string;
  roughness: number;
  metalness: number;
  bumpScale: number;
  envMapIntensity: number;
  /** True when diffuse map is neutral/white so Three.js `color` tints it cleanly */
  tintable: boolean;
}

export const WALL_FINISH_CATALOG: WallFinishCatalogItem[] = [
  { id: 'default', label: 'Predefinito', swatchHex: '#E5E2D9', roughness: 0.9, metalness: 0, bumpScale: 0.003, envMapIntensity: 0.55, tintable: true },
  { id: 'plaster_white', label: 'Bianco Caldo', swatchHex: '#F4F1EA', roughness: 0.9, metalness: 0, bumpScale: 0.003, envMapIntensity: 0.52, tintable: true },
  { id: 'plaster_warm', label: 'Panna / Crema', swatchHex: '#EAE2D3', roughness: 0.9, metalness: 0, bumpScale: 0.0032, envMapIntensity: 0.52, tintable: true },
  { id: 'plaster_sand', label: 'Sabbia', swatchHex: '#D8CCB8', roughness: 0.91, metalness: 0, bumpScale: 0.0035, envMapIntensity: 0.52, tintable: true },
  { id: 'plaster_sage', label: 'Verde Salvia', swatchHex: '#B6C1B0', roughness: 0.91, metalness: 0, bumpScale: 0.0035, envMapIntensity: 0.5, tintable: true },
  { id: 'plaster_terracotta', label: 'Terracotta', swatchHex: '#C57B5E', roughness: 0.92, metalness: 0, bumpScale: 0.0038, envMapIntensity: 0.48, tintable: true },
  { id: 'plaster_charcoal', label: 'Antracite', swatchHex: '#43464A', roughness: 0.89, metalness: 0.02, bumpScale: 0.0035, envMapIntensity: 0.55, tintable: true },
  { id: 'limewash_beige', label: 'Calce Spatolata', swatchHex: '#DDD3C2', roughness: 0.92, metalness: 0, bumpScale: 0.0045, envMapIntensity: 0.52, tintable: true },
  { id: 'wood_slats_oak', label: 'Listelli Rovere', swatchHex: '#B88E62', roughness: 0.78, metalness: 0, bumpScale: 0.014, envMapIntensity: 0.72, tintable: false },
  { id: 'wood_slats_walnut', label: 'Listelli Noce', swatchHex: '#6F4E37', roughness: 0.76, metalness: 0, bumpScale: 0.014, envMapIntensity: 0.72, tintable: false },
  { id: 'boiserie_cream', label: 'Boiserie Crema', swatchHex: '#ECE6DA', roughness: 0.84, metalness: 0, bumpScale: 0.0095, envMapIntensity: 0.62, tintable: true },
  { id: 'wallpaper_linen', label: 'Carta Lino', swatchHex: '#E4DDD0', roughness: 0.93, metalness: 0, bumpScale: 0.0042, envMapIntensity: 0.45, tintable: true },
  { id: 'microcement_grey', label: 'Microcemento', swatchHex: '#A6A49E', roughness: 0.72, metalness: 0.03, bumpScale: 0.0055, envMapIntensity: 0.72, tintable: true },
];

const WALL_FINISH_MAP = new Map<WallFinishPreset, WallFinishCatalogItem>(
  WALL_FINISH_CATALOG.map((item) => [item.id, item]),
);

export function getWallFinishCatalogItem(preset: WallFinishPreset): WallFinishCatalogItem {
  return WALL_FINISH_MAP.get(preset) ?? WALL_FINISH_CATALOG[0]!;
}

/**
 * Generates world-scale procedural CanvasTexture PBR bundles for per-face wall finishes.
 * Wall cap UVs are in exact meters (`1 UV = 1 m`), so repeat factors represent tiles per meter!
 * Stored in `realisticBundleCache` and disposed automatically by `clearPbrTextureCache()`.
 */
function makeWallFinishPbrBundle(preset: WallFinishPreset): RealisticTextureBundle | null {
  if (typeof document === 'undefined' || preset === 'default') return null;

  // Group matte monochrome plasters onto a shared neutral plaster grain texture to keep VRAM tiny
  const cacheKey = preset.startsWith('plaster_') ? 'wf_plaster_matte' : `wf_${preset}`;
  const cached = realisticBundleCache.get(cacheKey);
  if (cached) return cached;

  const size = 512;
  const colCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  colCanvas.width = roughCanvas.width = bumpCanvas.width = size;
  colCanvas.height = roughCanvas.height = bumpCanvas.height = size;

  const colCtx = colCanvas.getContext('2d');
  const roughCtx = roughCanvas.getContext('2d');
  const bumpCtx = bumpCanvas.getContext('2d');
  if (!colCtx || !roughCtx || !bumpCtx) return null;

  const colImg = colCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const bumpImg = bumpCtx.createImageData(size, size);

  let repeatX = 1.0; // tiles per meter
  let repeatY = 1.0;

  if (cacheKey === 'wf_plaster_matte') {
    repeatX = 1.2;
    repeatY = 1.2;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = (y * size + x) * 4;
        const cloud = tileableFbm(u, v, 4, 3, 101);
        const grain = tileableValueNoise(u, v, 64, 64, 107);
        const lum = clampByte(244 + (cloud - 0.5) * 14 + (grain - 0.5) * 8);
        colImg.data[idx] = lum;
        colImg.data[idx + 1] = lum;
        colImg.data[idx + 2] = lum;
        colImg.data[idx + 3] = 255;

        const rVal = clampByte(232 + (grain - 0.5) * 18);
        roughImg.data[idx] = roughImg.data[idx + 1] = roughImg.data[idx + 2] = rVal;
        roughImg.data[idx + 3] = 255;

        const bVal = clampByte(128 + (grain - 0.5) * 42 + (cloud - 0.5) * 18);
        bumpImg.data[idx] = bumpImg.data[idx + 1] = bumpImg.data[idx + 2] = bVal;
        bumpImg.data[idx + 3] = 255;
      }
    }
  } else if (preset === 'limewash_beige') {
    repeatX = 0.65;
    repeatY = 0.65;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = (y * size + x) * 4;
        const brush = tileableFbm(u * 1.4, v * 0.85, 3, 4, 211);
        const veil = tileableFbm(u + brush * 0.12, v, 5, 3, 223);
        const fine = tileableValueNoise(u, v, 48, 48, 227);
        const lum = clampByte(235 + (veil - 0.5) * 34 + (fine - 0.5) * 10);
        colImg.data[idx] = lum;
        colImg.data[idx + 1] = clampByte(lum - 2);
        colImg.data[idx + 2] = clampByte(lum - 5);
        colImg.data[idx + 3] = 255;

        const rVal = clampByte(228 + (veil - 0.5) * 28);
        roughImg.data[idx] = roughImg.data[idx + 1] = roughImg.data[idx + 2] = rVal;
        roughImg.data[idx + 3] = 255;

        const bVal = clampByte(128 + (veil - 0.5) * 58 + (fine - 0.5) * 24);
        bumpImg.data[idx] = bumpImg.data[idx + 1] = bumpImg.data[idx + 2] = bVal;
        bumpImg.data[idx + 3] = 255;
      }
    }
  } else if (preset === 'wood_slats_oak' || preset === 'wood_slats_walnut') {
    // 1 tile = 60 cm wide (~10 vertical slats of 4.2 cm + 1.8 cm dark acoustic felt groove)
    repeatX = 1.65;
    repeatY = 0.55;
    const isWalnut = preset === 'wood_slats_walnut';
    const baseR = isWalnut ? 112 : 186;
    const baseG = isWalnut ? 79 : 144;
    const baseB = isWalnut ? 56 : 98;
    const slatCount = 10;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = (y * size + x) * 4;
        const slatPos = (u * slatCount) % 1;
        const slatId = Math.floor(u * slatCount);
        const isGroove = slatPos < 0.28;

        if (isGroove) {
          // Dark matte acoustic felt backing between vertical wood slats
          const felt = tileableValueNoise(u, v, 64, 64, 307);
          const fLum = clampByte(34 + (felt - 0.5) * 10);
          colImg.data[idx] = fLum;
          colImg.data[idx + 1] = clampByte(fLum - 1);
          colImg.data[idx + 2] = clampByte(fLum - 2);
          colImg.data[idx + 3] = 255;

          roughImg.data[idx] = roughImg.data[idx + 1] = roughImg.data[idx + 2] = 246;
          roughImg.data[idx + 3] = 255;

          bumpImg.data[idx] = bumpImg.data[idx + 1] = bumpImg.data[idx + 2] = 22;
          bumpImg.data[idx + 3] = 255;
        } else {
          // Subtle bevel along slat edges + vertical wood grain
          const localSlat = (slatPos - 0.28) / 0.72;
          const edgeShadow = Math.min(localSlat, 1 - localSlat) < 0.08 ? 0.88 : 1.0;
          const plankShift = (hash2DPeriodic(slatId, 3, slatCount, 311) - 0.5) * 20;
          const grain = tileableFbm(u * 4.5, v * 0.5, 4, 4, 317 + slatId);
          const streaks = Math.sin((localSlat * 10 + grain * 5) * Math.PI) * 0.5 + 0.5;
          const delta = plankShift + (streaks - 0.5) * 20;

          colImg.data[idx] = clampByte((baseR + delta) * edgeShadow);
          colImg.data[idx + 1] = clampByte((baseG + delta * 0.85) * edgeShadow);
          colImg.data[idx + 2] = clampByte((baseB + delta * 0.65) * edgeShadow);
          colImg.data[idx + 3] = 255;

          const rVal = clampByte(188 + (streaks - 0.5) * 28);
          roughImg.data[idx] = roughImg.data[idx + 1] = roughImg.data[idx + 2] = rVal;
          roughImg.data[idx + 3] = 255;

          const bVal = clampByte((edgeShadow < 1 ? 180 : 225) + (streaks - 0.5) * 18);
          bumpImg.data[idx] = bumpImg.data[idx + 1] = bumpImg.data[idx + 2] = bVal;
          bumpImg.data[idx + 3] = 255;
        }
      }
    }
  } else if (preset === 'boiserie_cream') {
    // Classic architectural wall paneling: 1 tile = 1.0 m wide × 1.35 m tall framed moldings
    repeatX = 1.0;
    repeatY = 0.74;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = (y * size + x) * 4;
        const fine = tileableValueNoise(u, v, 40, 40, 401);

        // Recessed framed rectangle inside each panel tile
        const inOuterX = u > 0.1 && u < 0.9;
        const inOuterY = v > 0.1 && v < 0.9;
        const inInnerX = u > 0.15 && u < 0.85;
        const inInnerY = v > 0.15 && v < 0.85;
        const onOuterBorder = inOuterX && inOuterY && !(u > 0.125 && u < 0.875 && v > 0.125 && v < 0.875);
        const onInnerBead = inInnerX && inInnerY && !(u > 0.175 && u < 0.825 && v > 0.175 && v < 0.825);

        let heightVal = 128;
        let shade = 244;
        if (onOuterBorder) {
          heightVal = 220;
          shade = 232;
        } else if (onInnerBead) {
          heightVal = 195;
          shade = 238;
        } else if (inOuterX && inOuterY && !inInnerX) {
          heightVal = 105;
          shade = 248;
        }

        const lum = clampByte(shade + (fine - 0.5) * 6);
        colImg.data[idx] = lum;
        colImg.data[idx + 1] = lum;
        colImg.data[idx + 2] = lum;
        colImg.data[idx + 3] = 255;

        const rVal = clampByte(208 + (fine - 0.5) * 14);
        roughImg.data[idx] = roughImg.data[idx + 1] = roughImg.data[idx + 2] = rVal;
        roughImg.data[idx + 3] = 255;

        const bVal = clampByte(heightVal + (fine - 0.5) * 10);
        bumpImg.data[idx] = bumpImg.data[idx + 1] = bumpImg.data[idx + 2] = bVal;
        bumpImg.data[idx + 3] = 255;
      }
    }
  } else if (preset === 'wallpaper_linen') {
    repeatX = 2.4;
    repeatY = 2.4;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = (y * size + x) * 4;
        const warp = Math.sin(u * 96 * Math.PI) * 0.5 + 0.5;
        const weft = Math.sin(v * 88 * Math.PI) * 0.5 + 0.5;
        const weave = (warp * 0.55 + weft * 0.45);
        const slub = tileableFbm(u, v, 6, 3, 503);
        const lum = clampByte(238 + (weave - 0.5) * 18 + (slub - 0.5) * 14);
        colImg.data[idx] = lum;
        colImg.data[idx + 1] = clampByte(lum - 1);
        colImg.data[idx + 2] = clampByte(lum - 3);
        colImg.data[idx + 3] = 255;

        const rVal = clampByte(236 + (weave - 0.5) * 16);
        roughImg.data[idx] = roughImg.data[idx + 1] = roughImg.data[idx + 2] = rVal;
        roughImg.data[idx + 3] = 255;

        const bVal = clampByte(128 + (weave - 0.5) * 54 + (slub - 0.5) * 20);
        bumpImg.data[idx] = bumpImg.data[idx + 1] = bumpImg.data[idx + 2] = bVal;
        bumpImg.data[idx + 3] = 255;
      }
    }
  } else {
    // microcement_grey: soft troweled clouds & satin-matte micro-sheen
    repeatX = 0.7;
    repeatY = 0.7;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = (y * size + x) * 4;
        const cloudA = tileableFbm(u, v, 3, 4, 607);
        const cloudB = tileableFbm(u + cloudA * 0.15, v - cloudA * 0.1, 6, 3, 613);
        const fine = tileableValueNoise(u, v, 56, 56, 619);
        const lum = clampByte(226 + (cloudB - 0.5) * 38 + (fine - 0.5) * 10);
        colImg.data[idx] = lum;
        colImg.data[idx + 1] = lum;
        colImg.data[idx + 2] = lum;
        colImg.data[idx + 3] = 255;

        // Satin-matte trowel variation (roughness ~0.65 - 0.82)
        const rVal = clampByte(186 + (cloudA - 0.5) * 42);
        roughImg.data[idx] = roughImg.data[idx + 1] = roughImg.data[idx + 2] = rVal;
        roughImg.data[idx + 3] = 255;

        const bVal = clampByte(128 + (cloudB - 0.5) * 46 + (fine - 0.5) * 20);
        bumpImg.data[idx] = bumpImg.data[idx + 1] = bumpImg.data[idx + 2] = bVal;
        bumpImg.data[idx + 3] = 255;
      }
    }
  }

  colCtx.putImageData(colImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);

  const bundle: RealisticTextureBundle = {
    map: configureTexture(colCanvas, true, repeatX, repeatY, currentMaxAnisotropy),
    roughnessMap: configureTexture(roughCanvas, false, repeatX, repeatY, currentMaxAnisotropy),
    bumpMap: configureTexture(bumpCanvas, false, repeatX, repeatY, currentMaxAnisotropy),
  };

  realisticBundleCache.set(cacheKey, bundle);
  return bundle;
}

/**
 * Resolves a per-face wall finish (`finishSideA` / `finishSideB`) into a PbrMaterialSpec.
 * Falls back cleanly to the wall's base `material`/`fallbackColor` when unset or `'default'`.
 */
export function getWallFaceFinishPbrSpec(
  finish: WallFaceFinish | undefined,
  fallbackMaterial: FinishMaterial | undefined,
  fallbackColor: string,
  realistic: boolean,
): PbrMaterialSpec {
  if (!finish || (finish.preset === 'default' && !finish.color)) {
    return getPbrMaterialSpec(fallbackMaterial, fallbackColor, realistic);
  }

  const meta = getWallFinishCatalogItem(finish.preset);
  const resolvedColor = finish.color || meta.swatchHex;

  if (!realistic) {
    return {
      color: resolvedColor,
      roughness: meta.roughness,
      metalness: meta.metalness,
      map: null,
      roughnessMap: null,
      bumpMap: null,
      bumpScale: 0,
      envMapIntensity: 1,
    };
  }

  const bundle =
    finish.preset === 'default'
      ? makeWallFinishPbrBundle('plaster_white')
      : makeWallFinishPbrBundle(finish.preset);
  if (!bundle) {
    return {
      color: resolvedColor,
      roughness: meta.roughness,
      metalness: meta.metalness,
      map: null,
      roughnessMap: null,
      bumpMap: null,
      bumpScale: 0,
      envMapIntensity: meta.envMapIntensity,
    };
  }

  return {
    color: meta.tintable || finish.color ? resolvedColor : '#FFFFFF',
    roughness: 1.0,
    metalness: meta.metalness,
    map: bundle.map,
    roughnessMap: bundle.roughnessMap,
    bumpMap: bundle.bumpMap,
    bumpScale: meta.bumpScale,
    envMapIntensity: meta.envMapIntensity,
  };
}
