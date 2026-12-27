import { Component, Suspense, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { useThree } from '@react-three/fiber';

const PBR_TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
] as const;

let sharedDracoLoader: DRACOLoader | null = null;
let sharedGltfLoader: GLTFLoader | null = null;

/** Returns a singleton GLTFLoader configured with 100% offline Draco decoder (`./draco/`). */
function getOfflineGltfLoader(): GLTFLoader {
  if (sharedGltfLoader) return sharedGltfLoader;
  const draco = new DRACOLoader();
  draco.setDecoderPath('./draco/');
  draco.setDecoderConfig({ type: 'wasm' });
  const gltf = new GLTFLoader();
  gltf.setDRACOLoader(draco);
  sharedDracoLoader = draco;
  sharedGltfLoader = gltf;
  return gltf;
}

interface CachedTemplate {
  scene: THREE.Group;
  refCount: number;
}

const loadedTemplateCache = new Map<string, CachedTemplate>();
const inFlightLoads = new Map<string, Promise<THREE.Group>>();

function disposeSceneResources(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry?.dispose();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (!m) continue;
        const rec = m as unknown as Record<string, unknown>;
        for (const key of PBR_TEXTURE_KEYS) {
          const tex = rec[key];
          if (tex instanceof THREE.Texture) tex.dispose();
        }
        m.dispose();
      }
    }
  });
}

function loadCachedTemplate(cacheKey: string, url: string): Promise<THREE.Group> {
  const existing = loadedTemplateCache.get(cacheKey);
  if (existing) {
    existing.refCount += 1;
    return Promise.resolve(existing.scene);
  }

  const pending = inFlightLoads.get(cacheKey);
  if (pending) return pending;

  const loader = getOfflineGltfLoader();
  const promise = new Promise<THREE.Group>((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        const root = gltf.scene;
        root.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = true;
            child.receiveShadow = true;
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (const mat of mats) {
              if (
                mat instanceof THREE.MeshStandardMaterial ||
                mat instanceof THREE.MeshPhysicalMaterial
              ) {
                mat.envMapIntensity = Math.min(1.25, Math.max(0.55, mat.envMapIntensity || 0.85));
              }
            }
          }
        });
        loadedTemplateCache.set(cacheKey, { scene: root, refCount: 1 });
        inFlightLoads.delete(cacheKey);
        resolve(root);
      },
      undefined,
      (err) => {
        inFlightLoads.delete(cacheKey);
        reject(err instanceof Error ? err : new Error('Errore caricamento modello .glb'));
      },
    );
  });

  inFlightLoads.set(cacheKey, promise);
  return promise;
}

/** Disposes all cached GLB templates & Draco worker pool (call on Canvas unmount). */
export function clearGlbTemplateCache(): void {
  for (const entry of loadedTemplateCache.values()) {
    disposeSceneResources(entry.scene);
  }
  loadedTemplateCache.clear();
  inFlightLoads.clear();
  if (sharedDracoLoader) {
    sharedDracoLoader.dispose();
    sharedDracoLoader = null;
  }
  sharedGltfLoader = null;
}

/** Evicts a single custom model entry from the template cache (e.g. when replaced or deleted). */
export function evictGlbTemplate(cacheKey: string): void {
  const entry = loadedTemplateCache.get(cacheKey);
  if (!entry) return;
  disposeSceneResources(entry.scene);
  loadedTemplateCache.delete(cacheKey);
}

interface GlbBoundaryProps {
  resetKey: string;
  fallback: ReactNode;
  children: ReactNode;
}

interface GlbBoundaryState {
  failed: boolean;
  lastResetKey: string;
}

class GlbErrorBoundary extends Component<GlbBoundaryProps, GlbBoundaryState> {
  state: GlbBoundaryState = { failed: false, lastResetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<GlbBoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: GlbBoundaryProps,
    state: GlbBoundaryState,
  ): Partial<GlbBoundaryState> | null {
    if (props.resetKey !== state.lastResetKey) {
      return { failed: false, lastResetKey: props.resetKey };
    }
    return null;
  }

  render(): ReactNode {
    if (this.state.failed) return this.props.fallback;
    return this.props.children;
  }
}

export interface GlbFurnitureModelProps {
  /** Stable cache key (e.g. bundled path or customModelId). */
  cacheKey: string;
  /** Resolved URL to fetch (`./models/...glb` or `blob:...`). */
  url: string;
  /** Target bounding dimensions in meters. */
  targetW: number;
  targetD: number;
  targetH: number;
  /** Extra Y-axis alignment rotation in degrees (0 | 90 | 180 | 270). */
  rotationYDeg?: number;
  /** Fine uniform scale multiplier (default 1.0). */
  scaleMultiplier?: number;
  /** Optional opacity override (when furniture layer is translucent). */
  opacity?: number;
  /** Fallback node rendered while loading or if the GLB fails. */
  fallback: ReactNode;
  /** Selection/clash highlight box overlay rendered on top. */
  highlightOverlay?: ReactNode;
}

function GlbFurnitureModelInner({
  cacheKey,
  url,
  targetW,
  targetD,
  targetH,
  rotationYDeg = 0,
  scaleMultiplier = 1,
  opacity = 1,
  fallback,
  highlightOverlay,
}: GlbFurnitureModelProps) {
  const invalidate = useThree((s) => s.invalidate);
  const [template, setTemplate] = useState<THREE.Group | null>(
    () => loadedTemplateCache.get(cacheKey)?.scene ?? null,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);

    const cached = loadedTemplateCache.get(cacheKey);
    if (cached) {
      setTemplate(cached.scene);
      invalidate();
      return;
    }

    loadCachedTemplate(cacheKey, url)
      .then((scene) => {
        if (cancelled) return;
        setTemplate(scene);
        invalidate();
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        invalidate();
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, url, invalidate]);

  // Build an aligned, uniformly fitted clone resting cleanly on local Y = 0
  const fittedGroup = useMemo(() => {
    if (!template) return null;

    const clone = template.clone(true);
    const rotRad = (rotationYDeg * Math.PI) / 180;
    const pivot = new THREE.Group();
    clone.rotation.set(0, rotRad, 0);
    clone.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const sx = Math.max(0.001, size.x);
    const sy = Math.max(0.001, size.y);
    const sz = Math.max(0.001, size.z);

    // Proportional uniform fit (never distorts proportions)
    const clampedMult = Math.max(0.5, Math.min(1.5, scaleMultiplier));
    const uniformScale = Math.min(targetW / sx, targetD / sz, targetH / sy) * clampedMult;

    clone.position.set(-center.x, -box.min.y, -center.z);
    pivot.add(clone);
    pivot.scale.setScalar(uniformScale);

    // Apply layer translucency safely on cloned materials only when needed
    if (opacity < 0.99) {
      pivot.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material) {
          const cloneMat = (m: THREE.Material) => {
            const c = m.clone();
            c.transparent = true;
            c.opacity = opacity;
            c.depthWrite = false;
            c.userData.__kantierClonedMat = true;
            return c;
          };
          child.material = Array.isArray(child.material)
            ? child.material.map(cloneMat)
            : cloneMat(child.material);
        }
      });
    }

    return pivot;
  }, [template, targetW, targetD, targetH, rotationYDeg, scaleMultiplier, opacity]);

  useEffect(() => {
    if (fittedGroup) invalidate();
    return () => {
      // Only dispose per-instance translucent cloned materials; shared geometries/textures remain cached
      fittedGroup?.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) {
            if (m.userData?.__kantierClonedMat) m.dispose();
          }
        }
      });
    };
  }, [fittedGroup, invalidate]);

  if (failed || !fittedGroup) {
    return <>{fallback}</>;
  }

  return (
    <group>
      <primitive object={fittedGroup} />
      {highlightOverlay}
    </group>
  );
}

export function GlbFurnitureModel(props: GlbFurnitureModelProps) {
  return (
    <GlbErrorBoundary resetKey={`${props.cacheKey}:${props.url}`} fallback={props.fallback}>
      <Suspense fallback={props.fallback}>
        <GlbFurnitureModelInner {...props} />
      </Suspense>
    </GlbErrorBoundary>
  );
}
