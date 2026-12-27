import * as THREE from 'three';
import { getFabricPbrSpec, getPbrMaterialSpec } from '@/engine/pbrMaterials';

/**
 * Shared Organic Natural material palette for Realistic mode sculpted furniture.
 * All materials are lazily created once, cached, and explicitly disposed when
 * the 3D WebGL context unmounts via `disposeOrganicMaterials()`.
 */
export interface OrganicPalette {
  oakNatural: THREE.MeshStandardMaterial;
  walnutWarm: THREE.MeshStandardMaterial;
  travertine: THREE.MeshStandardMaterial;
  linenEcru: THREE.MeshStandardMaterial;
  boucleSand: THREE.MeshStandardMaterial;
  ceramicMatte: THREE.MeshStandardMaterial;
  ceramicSatin: THREE.MeshStandardMaterial;
  terracotta: THREE.MeshStandardMaterial;
  soilDark: THREE.MeshStandardMaterial;
  brassBrushed: THREE.MeshStandardMaterial;
  matteBlack: THREE.MeshStandardMaterial;
  chromeSteel: THREE.MeshStandardMaterial;
  foliageSage: THREE.MeshStandardMaterial;
  foliageOlive: THREE.MeshStandardMaterial;
  glassClear: THREE.MeshPhysicalMaterial;
  glassDark: THREE.MeshPhysicalMaterial;
  oledScreen: THREE.MeshPhysicalMaterial;
  mirrorGlass: THREE.MeshPhysicalMaterial;
  evPearlPaint: THREE.MeshPhysicalMaterial;
  evPanoramicGlass: THREE.MeshPhysicalMaterial;
  tireRubber: THREE.MeshStandardMaterial;
  aeroRimDark: THREE.MeshStandardMaterial;
  ledHeadlight: THREE.MeshStandardMaterial;
  ledTaillight: THREE.MeshStandardMaterial;
}

let cachedPalette: OrganicPalette | null = null;
const tintedFabricCache = new Map<string, THREE.MeshStandardMaterial>();
const tintedCabinetCache = new Map<string, THREE.MeshStandardMaterial>();

/** Harmonizes user-chosen volume hex color toward warm Organic Natural tones when realistic. */
function makeTintedMaterialKey(prefix: string, hex: string, opacity: number): string {
  return `${prefix}:${hex.toLowerCase()}:${Math.round(opacity * 100)}`;
}

export function getOrganicPalette(): OrganicPalette {
  if (cachedPalette) return cachedPalette;

  const oakPbr = getPbrMaterialSpec('wood_oak', '#CBB18D', true);
  const stonePbr = getPbrMaterialSpec('gres_stone', '#DFD8CC', true);
  const fabricEcruPbr = getFabricPbrSpec('#ECE6DB', true);
  const fabricSandPbr = getFabricPbrSpec('#DDD3C3', true);
  const plasterPbr = getPbrMaterialSpec('white_plaster', '#EFECE5', true);

  cachedPalette = {
    oakNatural: new THREE.MeshStandardMaterial({
      color: '#DEC9AA',
      map: oakPbr.map,
      roughnessMap: oakPbr.roughnessMap,
      bumpMap: oakPbr.bumpMap,
      bumpScale: 0.004,
      roughness: oakPbr.roughnessMap ? 1.0 : 0.68,
      metalness: 0,
      envMapIntensity: 0.78,
    }),
    walnutWarm: new THREE.MeshStandardMaterial({
      color: '#8D7258',
      map: oakPbr.map,
      roughnessMap: oakPbr.roughnessMap,
      bumpMap: oakPbr.bumpMap,
      bumpScale: 0.004,
      roughness: oakPbr.roughnessMap ? 1.0 : 0.64,
      metalness: 0,
      envMapIntensity: 0.82,
    }),
    travertine: new THREE.MeshStandardMaterial({
      color: '#E5DDD0',
      roughnessMap: stonePbr.roughnessMap,
      bumpMap: stonePbr.bumpMap,
      bumpScale: 0.0045,
      roughness: stonePbr.roughnessMap ? 0.92 : 0.78,
      metalness: 0.01,
      envMapIntensity: 0.65,
    }),
    linenEcru: new THREE.MeshStandardMaterial({
      color: '#EDE7DC',
      map: fabricEcruPbr.map,
      roughnessMap: fabricEcruPbr.roughnessMap,
      bumpMap: fabricEcruPbr.bumpMap,
      bumpScale: 0.0045,
      roughness: fabricEcruPbr.roughnessMap ? 1.0 : 0.93,
      metalness: 0,
      envMapIntensity: 0.42,
    }),
    boucleSand: new THREE.MeshStandardMaterial({
      color: '#D8CEBD',
      map: fabricSandPbr.map,
      roughnessMap: fabricSandPbr.roughnessMap,
      bumpMap: fabricSandPbr.bumpMap,
      bumpScale: 0.0055,
      roughness: fabricSandPbr.roughnessMap ? 1.0 : 0.95,
      metalness: 0,
      envMapIntensity: 0.4,
    }),
    ceramicMatte: new THREE.MeshStandardMaterial({
      color: '#F4F2ED',
      roughnessMap: plasterPbr.roughnessMap,
      roughness: plasterPbr.roughnessMap ? 0.68 : 0.45,
      metalness: 0.01,
      envMapIntensity: 0.9,
    }),
    ceramicSatin: new THREE.MeshStandardMaterial({
      color: '#F7F7F5',
      roughness: 0.16,
      metalness: 0.02,
      envMapIntensity: 1.25,
    }),
    terracotta: new THREE.MeshStandardMaterial({
      color: '#BD7E60',
      roughnessMap: plasterPbr.roughnessMap,
      bumpMap: plasterPbr.bumpMap,
      bumpScale: 0.004,
      roughness: plasterPbr.roughnessMap ? 0.95 : 0.86,
      metalness: 0,
      envMapIntensity: 0.48,
    }),
    soilDark: new THREE.MeshStandardMaterial({
      color: '#3A2E25',
      roughness: 0.98,
      metalness: 0,
      envMapIntensity: 0.25,
    }),
    brassBrushed: new THREE.MeshStandardMaterial({
      color: '#C7A96B',
      roughness: 0.26,
      metalness: 0.88,
      envMapIntensity: 1.35,
    }),
    matteBlack: new THREE.MeshStandardMaterial({
      color: '#262729',
      roughness: 0.56,
      metalness: 0.28,
      envMapIntensity: 0.85,
    }),
    chromeSteel: new THREE.MeshStandardMaterial({
      color: '#CFD5DC',
      roughness: 0.16,
      metalness: 0.92,
      envMapIntensity: 1.4,
    }),
    foliageSage: new THREE.MeshStandardMaterial({
      color: '#6E8565',
      roughness: 0.72,
      metalness: 0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.52,
    }),
    foliageOlive: new THREE.MeshStandardMaterial({
      color: '#556B4E',
      roughness: 0.68,
      metalness: 0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.52,
    }),
    glassClear: new THREE.MeshPhysicalMaterial({
      color: '#D4E9F4',
      roughness: 0.06,
      metalness: 0.05,
      ior: 1.5,
      reflectivity: 0.9,
      envMapIntensity: 1.45,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    }),
    glassDark: new THREE.MeshPhysicalMaterial({
      color: '#191D23',
      roughness: 0.08,
      metalness: 0.12,
      ior: 1.52,
      reflectivity: 0.92,
      envMapIntensity: 1.35,
    }),
    oledScreen: new THREE.MeshPhysicalMaterial({
      color: '#14171D',
      roughness: 0.12,
      metalness: 0.08,
      reflectivity: 0.85,
      clearcoat: 0.5,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.2,
    }),
    mirrorGlass: new THREE.MeshPhysicalMaterial({
      color: '#E6EEF2',
      roughness: 0.05,
      metalness: 0.92,
      reflectivity: 0.95,
      envMapIntensity: 1.55,
    }),
    evPearlPaint: new THREE.MeshPhysicalMaterial({
      color: '#F4F5F7',
      roughness: 0.22,
      metalness: 0.08,
      clearcoat: 0.7,
      clearcoatRoughness: 0.12,
      reflectivity: 0.9,
      envMapIntensity: 1.3,
    }),
    evPanoramicGlass: new THREE.MeshPhysicalMaterial({
      color: '#131820',
      roughness: 0.05,
      metalness: 0.15,
      ior: 1.52,
      reflectivity: 0.95,
      clearcoat: 0.8,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.55,
    }),
    tireRubber: new THREE.MeshStandardMaterial({
      color: '#222428',
      roughness: 0.86,
      metalness: 0.04,
      envMapIntensity: 0.45,
    }),
    aeroRimDark: new THREE.MeshStandardMaterial({
      color: '#3A3E45',
      roughness: 0.3,
      metalness: 0.8,
      envMapIntensity: 1.25,
    }),
    ledHeadlight: new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      emissive: '#EEF6FF',
      emissiveIntensity: 1.35,
      roughness: 0.15,
    }),
    ledTaillight: new THREE.MeshStandardMaterial({
      color: '#C82828',
      emissive: '#E0342A',
      emissiveIntensity: 1.1,
      roughness: 0.2,
    }),
  };

  return cachedPalette;
}

/** Cached woven bouclé/linen fabric material tinted to the furniture item's color. */
export function getTintedOrganicFabric(
  hexColor: string,
  opacity = 1,
): THREE.MeshStandardMaterial {
  const key = makeTintedMaterialKey('fab', hexColor, opacity);
  const existing = tintedFabricCache.get(key);
  if (existing) return existing;

  const pbr = getFabricPbrSpec(hexColor, true);
  const isTransparent = opacity < 0.99;
  const mat = new THREE.MeshStandardMaterial({
    color: hexColor,
    map: pbr.map,
    roughnessMap: pbr.roughnessMap,
    bumpMap: pbr.bumpMap,
    bumpScale: 0.0045,
    roughness: pbr.roughnessMap ? 1.0 : 0.93,
    metalness: 0,
    envMapIntensity: 0.42,
    transparent: isTransparent,
    opacity,
    depthWrite: !isTransparent,
  });
  tintedFabricCache.set(key, mat);
  return mat;
}

/** Cached architectural matte lacquer / warm wood cabinet material tinted to item color. */
export function getTintedOrganicCabinet(
  hexColor: string,
  opacity = 1,
): THREE.MeshStandardMaterial {
  const key = makeTintedMaterialKey('cab', hexColor, opacity);
  const existing = tintedCabinetCache.get(key);
  if (existing) return existing;

  const isTransparent = opacity < 0.99;
  const mat = new THREE.MeshStandardMaterial({
    color: hexColor,
    roughness: 0.72,
    metalness: 0.01,
    envMapIntensity: 0.65,
    transparent: isTransparent,
    opacity,
    depthWrite: !isTransparent,
  });
  tintedCabinetCache.set(key, mat);
  return mat;
}

/** Explicitly disposes all cached Organic Natural materials (textures owned by pbrMaterials.ts). */
export function disposeOrganicMaterials(): void {
  if (cachedPalette) {
    for (const mat of Object.values(cachedPalette)) {
      mat.dispose();
    }
    cachedPalette = null;
  }
  for (const mat of tintedFabricCache.values()) {
    mat.dispose();
  }
  tintedFabricCache.clear();
  for (const mat of tintedCabinetCache.values()) {
    mat.dispose();
  }
  tintedCabinetCache.clear();
}
