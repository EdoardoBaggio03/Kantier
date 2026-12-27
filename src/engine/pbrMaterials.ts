import * as THREE from 'three';
import type { FinishMaterial } from '@/types/project';

export interface MaterialOption {
  id: FinishMaterial;
  label: string;
  baseColor: string;
  roughness: number;
  metalness: number;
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

const textureCache = new Map<string, THREE.CanvasTexture>();

function createNoise(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function makeProceduralTexture(material: FinishMaterial): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cached = textureCache.get(material);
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

      // Subtle wood grain fibers
      ctx.strokeStyle = 'rgba(110, 82, 52, 0.10)';
      ctx.lineWidth = 1;
      for (let g = 0; g < 6; g++) {
        const gy = y + 3 + rand() * (plankH - 6);
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(size, gy + (rand() - 0.5) * 2);
        ctx.stroke();
      }

      // Plank seams
      ctx.strokeStyle = 'rgba(92, 68, 44, 0.25)';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
      const jointX = ((row * 97 + 40) % size);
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
    // Fine matte grout lines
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
    // Mineral speckles
    for (let i = 0; i < 450; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(90,85,75,0.12)' : 'rgba(255,255,255,0.14)';
      ctx.fillRect(rand() * size, rand() * size, 2, 2);
    }
  } else {
    // raw_plaster / white_plaster / concrete: subtle matte architectural mineral grain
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
      // Subtle formwork seam
      ctx.strokeStyle = 'rgba(90, 90, 86, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 128);
      ctx.lineTo(size, 128);
      ctx.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(0.85, 0.85);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  textureCache.set(material, texture);
  return texture;
}

/** Disposes and clears cached procedural CanvasTextures (e.g. before recreating a WebGL context). */
export function clearPbrTextureCache(): void {
  for (const tex of textureCache.values()) {
    tex.dispose();
  }
  textureCache.clear();
}

export function getPbrMaterialSpec(
  material: FinishMaterial | undefined,
  fallbackColor: string,
): {
  color: string;
  roughness: number;
  metalness: number;
  map: THREE.CanvasTexture | null;
} {
  if (!material) {
    return { color: fallbackColor, roughness: 0.9, metalness: 0.01, map: null };
  }
  const opt =
    FLOOR_MATERIAL_OPTIONS.find((m) => m.id === material) ??
    WALL_MATERIAL_OPTIONS.find((m) => m.id === material);
  const map = makeProceduralTexture(material);
  return {
    color: map ? '#FFFFFF' : (opt?.baseColor ?? fallbackColor),
    roughness: opt?.roughness ?? 0.9,
    metalness: opt?.metalness ?? 0.01,
    map,
  };
}
