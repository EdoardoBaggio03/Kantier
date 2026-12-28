import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentRef, RefObject } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { TransformControls, type OrbitControls } from '@react-three/drei';
import { getFabricPbrSpec } from '@/engine/pbrMaterials';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { isRightClickCrisp3D, markMeshContextHandled3D } from '@/services/editorActions';
import { CM_TO_M, toWorld3D } from '@/engine/wallExtrusion';
import { detectFurnitureClashes } from '@/engine/mepRouting';
import { resolveCanonicalPresetKey } from '@/data/furnitureCatalog';
import { getBundledModelForFurniture } from '@/data/bundledModels';
import { loadGlbAssetUrl } from '@/services/assetStore';
import { getCustomModelUrl, releaseUnusedUrls } from '@/services/customModelStore';
import { GlbFurnitureModel } from '@/components/viewport3d/furniture/GlbFurnitureModel';
import { OrganicFurniture3D } from '@/components/viewport3d/furniture/OrganicFurniture3D';
import type { FloorLevel, FurnitureItem } from '@/types/project';

const PBR_TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
] as const;

function disposeObject3D(obj: THREE.Object3D) {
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

function GlbFurnitureContent({
  item,
  opacity,
  selected,
  clashing,
}: {
  item: FurnitureItem;
  opacity: number;
  selected: boolean;
  clashing: boolean;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const [loadedScene, setLoadedScene] = useState<THREE.Group | null>(null);
  const [missingAsset, setMissingAsset] = useState(false);

  const wM = Math.max(0.05, item.dimensions.w * CM_TO_M);
  const hM = Math.max(0.05, item.dimensions.h * CM_TO_M);
  const dM = Math.max(0.05, item.dimensions.d * CM_TO_M);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    let sceneInstance: THREE.Group | null = null;

    if (!item.glbAssetId) {
      setMissingAsset(true);
      setLoadedScene(null);
      return;
    }

    (async () => {
      objectUrl = await loadGlbAssetUrl(item.glbAssetId!);
      if (cancelled) {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        return;
      }
      if (!objectUrl) {
        setMissingAsset(true);
        setLoadedScene(null);
        return;
      }

      const loader = new GLTFLoader();
      loader.load(
        objectUrl,
        (gltf) => {
          if (cancelled) {
            disposeObject3D(gltf.scene);
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            return;
          }
          const root = gltf.scene.clone(true);
          const box = new THREE.Box3().setFromObject(root);
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);

          // Wrap normalized scene so bottom rests exactly on local Y=0 and X/Z centered
          const wrapper = new THREE.Group();
          root.position.set(-center.x, -box.min.y, -center.z);
          root.traverse((c) => {
            if (c instanceof THREE.Mesh) {
              c.castShadow = true;
              c.receiveShadow = true;
            }
          });
          wrapper.add(root);

          // Store native size on userData for live parametric scaling
          wrapper.userData.nativeSize = {
            x: Math.max(0.01, size.x),
            y: Math.max(0.01, size.y),
            z: Math.max(0.01, size.z),
          };
          sceneInstance = wrapper;
          setMissingAsset(false);
          setLoadedScene(wrapper);
          invalidate();
          if (objectUrl) {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
          }
        },
        undefined,
        () => {
          if (!cancelled) {
            setMissingAsset(true);
            setLoadedScene(null);
          }
          if (objectUrl) {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
          }
        },
      );
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (sceneInstance) disposeObject3D(sceneInstance);
    };
  }, [item.glbAssetId]);

  const boxGeom = useMemo(() => new THREE.BoxGeometry(wM, hM, dM), [wM, hM, dM]);
  const edgesGeom = useMemo(() => new THREE.EdgesGeometry(boxGeom, 15), [boxGeom]);
  useEffect(() => () => boxGeom.dispose(), [boxGeom]);
  useEffect(() => () => edgesGeom.dispose(), [edgesGeom]);

  if (loadedScene && !missingAsset) {
    const ns = loadedScene.userData.nativeSize as { x: number; y: number; z: number } | undefined;
    const sx = ns ? wM / ns.x : 1;
    const sy = ns ? hM / ns.y : 1;
    const sz = ns ? dM / ns.z : 1;

    return (
      <group>
        <primitive object={loadedScene} scale={[sx, sy, sz]} />
        {(selected || clashing) && (
          <lineSegments geometry={edgesGeom} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={clashing ? '#DC2626' : '#0284C7'} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Clean fallback bounding box when .glb asset is missing on another machine
  return (
    <group position={[0, hM / 2, 0]}>
      <mesh geometry={boxGeom}>
        <meshStandardMaterial
          color={selected ? '#93C5FD' : item.color}
          roughness={0.85}
          transparent
          opacity={Math.min(0.45, opacity)}
          depthWrite={false}
        />
      </mesh>
      <lineSegments geometry={edgesGeom}>
        <lineBasicMaterial color={clashing ? '#DC2626' : selected ? '#0284C7' : '#57534E'} />
      </lineSegments>
    </group>
  );
}

function ParametricFurnitureContent({
  item,
  opacity,
  selected,
  clashing,
}: {
  item: FurnitureItem;
  opacity: number;
  selected: boolean;
  clashing: boolean;
}) {
  const wM = Math.max(0.05, item.dimensions.w * CM_TO_M);
  const hM = Math.max(0.05, item.dimensions.h * CM_TO_M);
  const dM = Math.max(0.05, item.dimensions.d * CM_TO_M);

  const renderRealistic = useUiStore((s) => s.renderQuality === 'realistic');
  const isTransparent = opacity < 0.99;
  const color = selected ? '#93C5FD' : item.color;
  const edgeColor = clashing ? '#DC2626' : selected ? '#0284C7' : '#52544F';
  const preset = resolveCanonicalPresetKey(item.presetKey);

  const outerBox = useMemo(() => new THREE.BoxGeometry(wM, hM, dM), [wM, hM, dM]);
  const outerEdges = useMemo(() => new THREE.EdgesGeometry(outerBox, 15), [outerBox]);
  useEffect(() => () => outerBox.dispose(), [outerBox]);
  useEffect(() => () => outerEdges.dispose(), [outerEdges]);

  const isTextilePreset =
    preset.startsWith('bed_') ||
    preset.startsWith('sofa_') ||
    preset === 'armchair' ||
    preset === 'pouf' ||
    preset === 'rug';
  const isCeramicPreset =
    preset === 'toilet' ||
    preset === 'bidet' ||
    preset === 'bathtub' ||
    preset === 'sink_bathroom';

  const fabricPbr = useMemo(
    () => (isTextilePreset && !selected ? getFabricPbrSpec(color, renderRealistic) : null),
    [isTextilePreset, selected, color, renderRealistic],
  );

  const matProps = {
    color: fabricPbr ? fabricPbr.color : color,
    map: fabricPbr?.map ?? null,
    roughnessMap: fabricPbr?.roughnessMap ?? null,
    bumpMap: fabricPbr?.bumpMap ?? null,
    bumpScale: fabricPbr?.bumpScale ?? 0,
    roughness: fabricPbr
      ? fabricPbr.roughness
      : renderRealistic && isCeramicPreset
        ? 0.16
        : 0.86,
    metalness: renderRealistic && isCeramicPreset ? 0.02 : 0.02,
    envMapIntensity: fabricPbr
      ? fabricPbr.envMapIntensity
      : renderRealistic && isCeramicPreset
        ? 1.25
        : renderRealistic
          ? 0.72
          : 1,
    transparent: isTransparent,
    opacity,
    depthWrite: !isTransparent,
  };

  // Bunk Bed: 4 corner posts + 2 stacked mattresses + slim side ladder
  if (preset === 'bed_bunk') {
    const postW = 0.055;
    const lx = wM / 2 - postW / 2;
    const lz = dM / 2 - postW / 2;
    const lowerY = 0.34;
    const upperY = Math.max(1.05, hM - 0.38);
    return (
      <group>
        {[
          [-lx, -lz],
          [lx, -lz],
          [-lx, lz],
          [lx, lz],
        ].map(([x, z], idx) => (
          <mesh key={idx} position={[x!, hM / 2, z!]} castShadow={!isTransparent}>
            <boxGeometry args={[postW, hM, postW]} />
            <meshStandardMaterial {...matProps} color={selected ? '#60A5FA' : '#78716C'} />
          </mesh>
        ))}
        {/* Lower mattress & pillow */}
        <mesh position={[0, lowerY, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[wM - postW * 1.4, 0.2, dM - postW * 1.4]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[0, lowerY + 0.14, -dM / 2 + 0.28]}>
          <boxGeometry args={[wM * 0.68, 0.1, 0.32]} />
          <meshStandardMaterial {...matProps} color="#F4F3EF" />
        </mesh>
        {/* Upper mattress, guardrail & pillow */}
        <mesh position={[0, upperY, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[wM - postW * 1.4, 0.2, dM - postW * 1.4]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[0, upperY + 0.14, -dM / 2 + 0.28]}>
          <boxGeometry args={[wM * 0.68, 0.1, 0.32]} />
          <meshStandardMaterial {...matProps} color="#F4F3EF" />
        </mesh>
        <mesh position={[wM / 2 - 0.02, upperY + 0.2, -0.15]}>
          <boxGeometry args={[0.03, 0.16, dM * 0.68]} />
          <meshStandardMaterial {...matProps} color={selected ? '#60A5FA' : '#78716C'} />
        </mesh>
        {/* Side ladder on front-right */}
        <mesh position={[wM / 2 + 0.02, hM * 0.48, dM * 0.28]}>
          <boxGeometry args={[0.03, hM * 0.92, 0.32]} />
          <meshStandardMaterial {...matProps} color="#57534E" />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Standard Beds (Double / Queen / Single): frame + upholstered headboard + distinct pillows
  if (preset.startsWith('bed_')) {
    const baseH = Math.min(0.45, hM * 0.5);
    const headDepth = Math.min(0.13, dM * 0.08);
    const isDouble = preset === 'bed_double' || preset === 'bed_queen' || wM >= 1.25;
    return (
      <group>
        {/* Bed frame & mattress */}
        <mesh position={[0, baseH / 2, headDepth / 2]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, baseH, dM - headDepth]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Folded duvet top sheet detail */}
        <mesh position={[0, baseH + 0.015, headDepth / 2 + dM * 0.12]}>
          <boxGeometry args={[wM * 0.96, 0.03, dM * 0.66]} />
          <meshStandardMaterial {...matProps} color={selected ? '#BFDBFE' : '#DDD9D0'} />
        </mesh>
        {/* Headboard on back (-Z) */}
        <mesh position={[0, hM / 2, -dM / 2 + headDepth / 2]} castShadow={!isTransparent}>
          <boxGeometry args={[wM + 0.04, hM, headDepth]} />
          <meshStandardMaterial {...matProps} color={selected ? '#60A5FA' : '#8A8377'} />
        </mesh>
        {/* Pillows (2 for double/queen, 1 for single) */}
        {isDouble ? (
          <>
            <mesh position={[-wM * 0.23, baseH + 0.065, -dM / 2 + headDepth + 0.23]}>
              <boxGeometry args={[wM * 0.39, 0.12, 0.34]} />
              <meshStandardMaterial {...matProps} color="#F8F7F4" />
            </mesh>
            <mesh position={[wM * 0.23, baseH + 0.065, -dM / 2 + headDepth + 0.23]}>
              <boxGeometry args={[wM * 0.39, 0.12, 0.34]} />
              <meshStandardMaterial {...matProps} color="#F8F7F4" />
            </mesh>
          </>
        ) : (
          <mesh position={[0, baseH + 0.065, -dM / 2 + headDepth + 0.23]}>
            <boxGeometry args={[wM * 0.68, 0.12, 0.34]} />
            <meshStandardMaterial {...matProps} color="#F8F7F4" />
          </mesh>
        )}
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // L-Shaped Sofas (Penisola SX / DX / Corner): TRUE L geometry with open leg space
  if (preset === 'sofa_l_left' || preset === 'sofa_l_right' || preset === 'sofa_corner') {
    const seatH = Math.min(0.43, hM * 0.54);
    const backD = Math.min(0.24, dM * 0.18);
    const mainDepth = Math.min(0.95, dM * 0.56);
    const chaiseW = Math.min(1.0, wM * 0.38);
    const armW = 0.15;
    const armH = Math.min(0.64, hM * 0.78);
    const isLeft = preset === 'sofa_l_left';
    const isCorner = preset === 'sofa_corner';
    const chaiseX = isLeft ? -wM / 2 + chaiseW / 2 : wM / 2 - chaiseW / 2;
    const chaiseLen = dM - mainDepth;
    const chaiseCenterZ = -dM / 2 + mainDepth + chaiseLen / 2;
    const mainCenterZ = -dM / 2 + mainDepth / 2;

    return (
      <group>
        {/* Main back sofa seat */}
        <mesh position={[0, seatH / 2, mainCenterZ + backD * 0.25]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, seatH, mainDepth - backD * 0.5]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Main backrest along -Z */}
        <mesh position={[0, hM / 2, -dM / 2 + backD / 2]} castShadow={!isTransparent}>
          <boxGeometry args={[wM, hM, backD]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Chaise / Peninsula extension along left or right side */}
        <mesh position={[chaiseX, seatH / 2, chaiseCenterZ]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[chaiseW, seatH, chaiseLen]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Side backrest for full corner sofa, or outer armrest for peninsula */}
        <mesh
          position={[
            isLeft ? -wM / 2 + (isCorner ? backD : armW) / 2 : wM / 2 - (isCorner ? backD : armW) / 2,
            (isCorner ? hM : armH) / 2,
            0,
          ]}
          castShadow={!isTransparent}
        >
          <boxGeometry args={[isCorner ? backD : armW, isCorner ? hM : armH, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Opposite outer armrest on main section */}
        <mesh
          position={[
            isLeft ? wM / 2 - armW / 2 : -wM / 2 + armW / 2,
            armH / 2,
            mainCenterZ,
          ]}
          castShadow={!isTransparent}
        >
          <boxGeometry args={[armW, armH, mainDepth]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // U-Shaped Panoramic Sofa: TRUE U geometry (back bar + left & right chaises)
  if (preset === 'sofa_u') {
    const seatH = Math.min(0.43, hM * 0.54);
    const backD = Math.min(0.24, dM * 0.16);
    const mainDepth = Math.min(0.95, dM * 0.54);
    const wingW = Math.min(0.92, wM * 0.3);
    const wingLen = dM - mainDepth;
    const wingZ = -dM / 2 + mainDepth + wingLen / 2;
    const armW = 0.15;
    const armH = Math.min(0.64, hM * 0.78);

    return (
      <group>
        {/* Main back sofa */}
        <mesh position={[0, seatH / 2, -dM / 2 + mainDepth / 2]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, seatH, mainDepth]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[0, hM / 2, -dM / 2 + backD / 2]} castShadow={!isTransparent}>
          <boxGeometry args={[wM, hM, backD]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Left & Right chaise wings */}
        <mesh position={[-wM / 2 + wingW / 2, seatH / 2, wingZ]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wingW, seatH, wingLen]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[wM / 2 - wingW / 2, seatH / 2, wingZ]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wingW, seatH, wingLen]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Outer left & right armrests */}
        <mesh position={[-wM / 2 + armW / 2, armH / 2, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[armW, armH, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[wM / 2 - armW / 2, armH / 2, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[armW, armH, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Pouf / Ottoman
  if (preset === 'pouf') {
    return (
      <group>
        <mesh position={[0, hM * 0.45, 0]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, hM * 0.82, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[0, hM * 0.91, 0]}>
          <boxGeometry args={[wM * 0.94, hM * 0.14, dM * 0.94]} />
          <meshStandardMaterial {...matProps} color={selected ? '#BFDBFE' : '#B8B1A6'} />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Decorative Rug (flat textile mat on floor, supports round or rectangular)
  if (preset === 'rug') {
    const isRoundRug = Math.abs(wM - dM) < 0.02;
    return (
      <group>
        {isRoundRug ? (
          <mesh position={[0, 0.01, 0]} receiveShadow>
            <cylinderGeometry args={[wM / 2, wM / 2, 0.016, 32]} />
            <meshStandardMaterial {...matProps} roughness={0.96} />
          </mesh>
        ) : (
          <mesh position={[0, 0.01, 0]} receiveShadow>
            <boxGeometry args={[wM, 0.016, dM]} />
            <meshStandardMaterial {...matProps} roughness={0.96} />
          </mesh>
        )}
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Potted Decorative Plant (ceramic pot + stylized architectural foliage)
  if (preset === 'plant_pot') {
    const potR = Math.min(wM, dM) * 0.36;
    const potH = Math.min(0.42, hM * 0.34);
    const canopyR = Math.min(wM, dM) * 0.48;
    const canopyH = Math.max(0.3, hM - potH);
    return (
      <group>
        <mesh position={[0, potH / 2, 0]} castShadow={!isTransparent}>
          <cylinderGeometry args={[potR, potR * 0.78, potH, 16]} />
          <meshStandardMaterial color={selected ? '#93C5FD' : '#C2A58C'} roughness={0.8} />
        </mesh>
        <mesh position={[0, potH + canopyH * 0.48, 0]} castShadow={!isTransparent}>
          <sphereGeometry args={[canopyR, 14, 12]} />
          <meshStandardMaterial color={selected ? '#60A5FA' : '#5F7F5A'} roughness={0.9} />
        </mesh>
        <mesh position={[canopyR * 0.28, potH + canopyH * 0.7, -canopyR * 0.18]} castShadow={!isTransparent}>
          <sphereGeometry args={[canopyR * 0.65, 12, 10]} />
          <meshStandardMaterial color={selected ? '#60A5FA' : '#6E9168'} roughness={0.9} />
        </mesh>
      </group>
    );
  }

  // Bathroom LED Mirror
  if (preset === 'bath_mirror') {
    return (
      <group>
        <mesh position={[0, hM / 2, 0]}>
          <boxGeometry args={[wM, hM, Math.max(0.03, dM)]} />
          <meshStandardMaterial color={selected ? '#38BDF8' : '#E2E8F0'} roughness={0.18} metalness={0.55} />
        </mesh>
        <mesh position={[0, hM - 0.05, Math.max(0.03, dM) / 2 + 0.005]}>
          <boxGeometry args={[wM * 0.82, 0.03, 0.006]} />
          <meshStandardMaterial color="#FFFBEB" emissive="#FDE68A" emissiveIntensity={0.65} />
        </mesh>
      </group>
    );
  }

  // Dining Chair / Outdoor Chair: seat + 4 slim legs + backrest (-Z)
  if (preset === 'dining_chair' || preset === 'outdoor_chair') {
    const seatH = 0.45;
    const legW = 0.032;
    const lx = wM / 2 - 0.04;
    const lz = dM / 2 - 0.04;
    return (
      <group>
        <mesh position={[0, seatH, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[wM, 0.05, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[0, seatH + (hM - seatH) / 2, -dM / 2 + 0.025]} castShadow={!isTransparent}>
          <boxGeometry args={[wM, hM - seatH, 0.045]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {[
          [-lx, -lz],
          [lx, -lz],
          [-lx, lz],
          [lx, lz],
        ].map(([x, z], idx) => (
          <mesh key={idx} position={[x!, seatH / 2, z!]}>
            <boxGeometry args={[legW, seatH, legW]} />
            <meshStandardMaterial color="#373A36" roughness={0.6} />
          </mesh>
        ))}
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Bar Stool: round seat + slender central pedestal + footrest ring
  if (preset === 'bar_stool') {
    const r = Math.min(wM, dM) / 2;
    const seatY = hM - 0.04;
    return (
      <group>
        <mesh position={[0, seatY, 0]} castShadow={!isTransparent}>
          <cylinderGeometry args={[r, r * 0.92, 0.06, 18]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[0, seatY / 2, 0]}>
          <cylinderGeometry args={[0.025, 0.03, seatY, 12]} />
          <meshStandardMaterial color="#373A36" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.015, 0]}>
          <cylinderGeometry args={[r * 0.85, r * 0.88, 0.025, 18]} />
          <meshStandardMaterial color="#373A36" roughness={0.5} />
        </mesh>
      </group>
    );
  }

  // Standard 2/3-seat Sofa / Armchair / Outdoor Lounge: seat + backrest (-Z) + side armrests
  if (preset.startsWith('sofa') || preset === 'armchair' || preset === 'outdoor_lounge') {
    const seatH = Math.min(0.44, hM * 0.55);
    const backD = Math.min(0.24, dM * 0.26);
    const armW = Math.min(0.16, wM * 0.12);
    const armH = Math.min(0.64, hM * 0.78);
    return (
      <group>
        <mesh position={[0, seatH / 2, backD / 2]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM - armW * 2, seatH, dM - backD]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[0, hM / 2, -dM / 2 + backD / 2]} castShadow={!isTransparent}>
          <boxGeometry args={[wM, hM, backD]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[-wM / 2 + armW / 2, armH / 2, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[armW, armH, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[wM / 2 - armW / 2, armH / 2, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[armW, armH, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // EV Wallbox Charger: compact wall unit + glowing teal/cyan LED bar + cable port
  if (preset === 'ev_wallbox') {
    return (
      <group>
        <mesh position={[0, hM / 2, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[wM, hM, dM]} />
          <meshStandardMaterial {...matProps} color={selected ? '#99F6E4' : '#F1F5F9'} roughness={0.42} />
        </mesh>
        {/* Glowing cyan/teal status LED strip */}
        <mesh position={[0, hM * 0.72, dM / 2 + 0.005]}>
          <boxGeometry args={[wM * 0.68, hM * 0.1, 0.008]} />
          <meshStandardMaterial color="#14B8A6" emissive="#0D9488" emissiveIntensity={0.75} roughness={0.25} />
        </mesh>
        {/* Type-2 charging socket */}
        <mesh position={[0, hM * 0.36, dM / 2 + 0.008]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.042, 0.042, 0.016, 16]} />
          <meshStandardMaterial color="#1E293B" roughness={0.5} />
        </mesh>
        {/* Side cable holster */}
        <mesh position={[wM / 2 + 0.025, hM * 0.4, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.04, 0.04, 0.05, 12]} />
          <meshStandardMaterial color="#1E293B" roughness={0.6} />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Standalone Wall / Console Flat-Screen TV
  if (preset === 'tv_standalone') {
    return (
      <group>
        <mesh position={[0, hM / 2, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[wM, hM, Math.max(0.035, dM)]} />
          <meshStandardMaterial color={selected ? '#38BDF8' : '#111827'} roughness={0.25} metalness={0.25} />
        </mesh>
        {/* Subtle rear wall bracket */}
        <mesh position={[0, hM / 2, -Math.max(0.035, dM) / 2 - 0.012]}>
          <boxGeometry args={[wM * 0.32, hM * 0.35, 0.024]} />
          <meshStandardMaterial color="#475569" roughness={0.5} />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // PC Workstation: Desk + 1 or 2 thin monitors + PC tower + tucked ergonomic office chair
  if (preset === 'pc_workstation') {
    const deskH = 0.75;
    const topThick = 0.04;
    const legW = 0.05;
    const lx = wM / 2 - 0.06;
    const lz = dM / 2 - 0.06;
    const dualMonitor = wM >= 1.4;
    return (
      <group>
        {/* Desk tabletop & 4 legs */}
        <mesh position={[0, deskH - topThick / 2, 0]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, topThick, dM]} />
          <meshStandardMaterial {...matProps} color={selected ? '#93C5FD' : '#C4A882'} />
        </mesh>
        {[
          [-lx, -lz],
          [lx, -lz],
          [-lx, lz],
          [lx, lz],
        ].map(([x, z], idx) => (
          <mesh key={idx} position={[x!, (deskH - topThick) / 2, z!]} castShadow={!isTransparent}>
            <boxGeometry args={[legW, deskH - topThick, legW]} />
            <meshStandardMaterial color="#373A36" roughness={0.55} />
          </mesh>
        ))}
        {/* Single or Dual 27" monitors */}
        {(dualMonitor ? [-0.32, 0.32] : [0]).map((mx, idx) => (
          <group key={idx} position={[mx, deskH, -dM * 0.24]}>
            <mesh position={[0, 0.08, 0]}>
              <boxGeometry args={[0.04, 0.16, 0.04]} />
              <meshStandardMaterial color="#373A36" roughness={0.5} />
            </mesh>
            <mesh position={[0, 0.27, 0.015]} castShadow>
              <boxGeometry args={[0.58, 0.34, 0.025]} />
              <meshStandardMaterial color="#111827" roughness={0.25} />
            </mesh>
          </group>
        ))}
        {/* Keyboard & PC Tower Case */}
        <mesh position={[0, deskH + 0.01, dM * 0.06]}>
          <boxGeometry args={[0.42, 0.018, 0.14]} />
          <meshStandardMaterial color="#334155" roughness={0.5} />
        </mesh>
        <mesh position={[wM / 2 - 0.16, deskH + 0.22, -dM * 0.12]} castShadow>
          <boxGeometry args={[0.21, 0.44, 0.42]} />
          <meshStandardMaterial color="#1E293B" roughness={0.4} />
        </mesh>
        {/* Office chair in front (+Z) */}
        <group position={[0, 0, dM / 2 + 0.22]}>
          <mesh position={[0, 0.23, 0]}>
            <cylinderGeometry args={[0.03, 0.03, 0.44, 10]} />
            <meshStandardMaterial color="#373A36" roughness={0.5} />
          </mesh>
          <mesh position={[0, 0.03, 0]}>
            <cylinderGeometry args={[0.25, 0.26, 0.04, 16]} />
            <meshStandardMaterial color="#373A36" roughness={0.5} />
          </mesh>
          <mesh position={[0, 0.46, 0]} castShadow>
            <boxGeometry args={[0.46, 0.07, 0.44]} />
            <meshStandardMaterial color="#475569" roughness={0.7} />
          </mesh>
          <mesh position={[0, 0.72, 0.19]} castShadow>
            <boxGeometry args={[0.44, 0.48, 0.06]} />
            <meshStandardMaterial color="#475569" roughness={0.7} />
          </mesh>
        </group>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // L-Shaped Desk & Corner Kitchen Unit: TRUE L-geometry with open bay
  if (preset === 'desk_l' || preset === 'kitchen_corner') {
    const isKitchen = preset === 'kitchen_corner';
    const wingD = Math.min(isKitchen ? 0.6 : 0.7, dM * 0.52);
    const wingW = Math.min(isKitchen ? 0.6 : 0.7, wM * 0.48);
    const returnLen = dM - wingD;
    const topThick = isKitchen ? hM : 0.045;
    const topY = isKitchen ? hM / 2 : hM - topThick / 2;

    return (
      <group>
        {/* Main back bar along -Z */}
        <mesh position={[0, topY, -dM / 2 + wingD / 2]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, topThick, wingD]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Right return wing */}
        <mesh position={[wM / 2 - wingW / 2, topY, -dM / 2 + wingD + returnLen / 2]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wingW, topThick, returnLen]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Legs for L-desk */}
        {!isKitchen &&
          [
            [-wM / 2 + 0.05, -dM / 2 + 0.05],
            [-wM / 2 + 0.05, -dM / 2 + wingD - 0.05],
            [wM / 2 - 0.05, -dM / 2 + 0.05],
            [wM / 2 - 0.05, dM / 2 - 0.05],
            [wM / 2 - wingW + 0.05, dM / 2 - 0.05],
          ].map(([lx, lz], idx) => (
            <mesh key={idx} position={[lx!, (hM - topThick) / 2, lz!]}>
              <boxGeometry args={[0.05, hM - topThick, 0.05]} />
              <meshStandardMaterial color="#57534E" roughness={0.6} />
            </mesh>
          ))}
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Office Chair
  if (preset === 'office_chair') {
    return (
      <group>
        <mesh position={[0, 0.03, 0]}>
          <cylinderGeometry args={[0.26, 0.28, 0.04, 16]} />
          <meshStandardMaterial color="#373A36" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.24, 0]}>
          <cylinderGeometry args={[0.035, 0.035, 0.42, 10]} />
          <meshStandardMaterial color="#373A36" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.46, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[wM * 0.78, 0.08, dM * 0.74]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[0, hM * 0.72, -dM * 0.34]} castShadow={!isTransparent}>
          <boxGeometry args={[wM * 0.74, hM * 0.5, 0.07]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Refrigerator (Single door or American Double-Door when W >= 80 cm)
  if (preset === 'kitchen_fridge') {
    const isAmerican = wM >= 0.8;
    return (
      <group>
        <mesh position={[0, hM / 2, 0]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, hM, dM]} />
          <meshStandardMaterial {...matProps} metalness={0.18} roughness={0.45} />
        </mesh>
        {isAmerican ? (
          <>
            {/* Center vertical door split + dual stainless handles */}
            <mesh position={[0, hM / 2, dM / 2 + 0.004]}>
              <boxGeometry args={[0.012, hM * 0.96, 0.008]} />
              <meshStandardMaterial color="#334155" roughness={0.5} />
            </mesh>
            <mesh position={[-0.045, hM * 0.55, dM / 2 + 0.02]}>
              <boxGeometry args={[0.018, 0.45, 0.025]} />
              <meshStandardMaterial color="#64748B" metalness={0.5} roughness={0.3} />
            </mesh>
            <mesh position={[0.045, hM * 0.55, dM / 2 + 0.02]}>
              <boxGeometry args={[0.018, 0.45, 0.025]} />
              <meshStandardMaterial color="#64748B" metalness={0.5} roughness={0.3} />
            </mesh>
            {/* Water/ice dispenser recess on left door */}
            <mesh position={[-wM * 0.24, hM * 0.62, dM / 2 + 0.005]}>
              <boxGeometry args={[0.16, 0.26, 0.008]} />
              <meshStandardMaterial color="#1E293B" roughness={0.35} />
            </mesh>
          </>
        ) : (
          <>
            <mesh position={[0, hM * 0.34, dM / 2 + 0.004]}>
              <boxGeometry args={[wM * 0.96, 0.01, 0.008]} />
              <meshStandardMaterial color="#475569" roughness={0.5} />
            </mesh>
            <mesh position={[-wM * 0.38, hM * 0.56, dM / 2 + 0.018]}>
              <boxGeometry args={[0.018, 0.34, 0.022]} />
              <meshStandardMaterial color="#64748B" metalness={0.5} roughness={0.3} />
            </mesh>
          </>
        )}
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Washing Machine / Dryer / Stacked Laundry Tower (with circular front portholes)
  if (preset === 'washing_machine' || preset === 'dryer' || preset === 'laundry_tower') {
    const isTower = preset === 'laundry_tower';
    const portholeR = Math.min(0.19, wM * 0.32);
    const portholeHeights = isTower ? [0.46, 1.3] : [hM * 0.5];
    return (
      <group>
        <mesh position={[0, hM / 2, 0]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, hM, dM]} />
          <meshStandardMaterial {...matProps} roughness={0.48} />
        </mesh>
        {portholeHeights.map((py, idx) => (
          <group key={idx} position={[0, py, dM / 2 + 0.012]}>
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[portholeR, portholeR, 0.022, 22]} />
              <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.2} />
            </mesh>
            <mesh position={[0, 0, 0.006]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[portholeR * 0.72, portholeR * 0.72, 0.016, 20]} />
              <meshStandardMaterial color="#0F172A" roughness={0.2} metalness={0.3} />
            </mesh>
          </group>
        ))}
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Round Dining Table / Round Coffee Table: circular tabletop + central pedestal
  if (
    preset === 'dining_table_round' ||
    (preset === 'coffee_table' && Math.abs(wM - dM) < 0.02)
  ) {
    const r = Math.min(wM, dM) / 2;
    const topThick = 0.045;
    const legH = Math.max(0.1, hM - topThick - 0.03);
    return (
      <group>
        <mesh position={[0, hM - topThick / 2, 0]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <cylinderGeometry args={[r, r, topThick, 28]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[0, legH / 2 + 0.03, 0]} castShadow={!isTransparent}>
          <cylinderGeometry args={[0.06, 0.08, legH, 16]} />
          <meshStandardMaterial {...matProps} color={selected ? '#60A5FA' : '#57534E'} />
        </mesh>
        <mesh position={[0, 0.015, 0]} receiveShadow>
          <cylinderGeometry args={[r * 0.45, r * 0.48, 0.03, 22]} />
          <meshStandardMaterial {...matProps} color={selected ? '#60A5FA' : '#57534E'} />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Induction Hob Base: kitchen cabinet + black glass hob + 4 cooking zone rings
  if (preset === 'kitchen_hob') {
    return (
      <group>
        <mesh position={[0, hM / 2, 0]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, hM, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Black vitroceramic glass top */}
        <mesh position={[0, hM + 0.008, 0]}>
          <boxGeometry args={[wM * 0.82, 0.014, dM * 0.82]} />
          <meshStandardMaterial color="#18191B" roughness={0.25} metalness={0.2} />
        </mesh>
        {/* 4 subtle induction zone rings */}
        {[
          [-wM * 0.19, -dM * 0.16, 0.085],
          [wM * 0.19, -dM * 0.16, 0.1],
          [-wM * 0.19, dM * 0.16, 0.1],
          [wM * 0.19, dM * 0.16, 0.08],
        ].map(([bx, bz, br], idx) => (
          <mesh key={idx} position={[bx!, hM + 0.016, bz!]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[br! * 0.78, br!, 20]} />
            <meshBasicMaterial color="#94A3B8" />
          </mesh>
        ))}
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Sink / Vanity / Laundry Sink: base cabinet + recessed basin + L-shaped faucet
  if (preset === 'kitchen_sink' || preset === 'laundry_sink' || preset === 'vanity_sink') {
    return (
      <group>
        <mesh position={[0, hM / 2, 0]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, hM, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Stainless / ceramic basin recess */}
        <mesh position={[0, hM + 0.005, 0.02]}>
          <boxGeometry args={[wM * 0.68, 0.012, dM * 0.66]} />
          <meshStandardMaterial
            color={preset === 'vanity_sink' ? '#F5F6F7' : '#CBD5E1'}
            roughness={renderRealistic ? (preset === 'vanity_sink' ? 0.15 : 0.22) : 0.35}
            metalness={renderRealistic ? (preset === 'vanity_sink' ? 0.02 : 0.72) : 0.35}
            envMapIntensity={renderRealistic ? 1.3 : 1}
          />
        </mesh>
        <mesh position={[0, hM + 0.012, 0.02]}>
          <boxGeometry args={[wM * 0.56, 0.006, dM * 0.52]} />
          <meshStandardMaterial
            color="#64748B"
            roughness={renderRealistic ? 0.25 : 0.45}
            metalness={renderRealistic ? 0.75 : 0.3}
            envMapIntensity={renderRealistic ? 1.25 : 1}
          />
        </mesh>
        {/* Minimal L-faucet */}
        <mesh position={[0, hM + 0.12, -dM * 0.34]}>
          <cylinderGeometry args={[0.014, 0.016, 0.24, 12]} />
          <meshStandardMaterial
            color="#B8C2CC"
            roughness={renderRealistic ? 0.16 : 0.25}
            metalness={renderRealistic ? 0.9 : 0.7}
            envMapIntensity={renderRealistic ? 1.4 : 1}
          />
        </mesh>
        <mesh position={[0, hM + 0.23, -dM * 0.24]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.012, 0.012, 0.18, 12]} />
          <meshStandardMaterial
            color="#B8C2CC"
            roughness={renderRealistic ? 0.16 : 0.25}
            metalness={renderRealistic ? 0.9 : 0.7}
            envMapIntensity={renderRealistic ? 1.4 : 1}
          />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Oven Base or Tall Oven/Microwave Column: cabinet + dark glass oven door (+ microwave if tall)
  if (preset === 'kitchen_oven' || preset === 'kitchen_oven_column') {
    const isTall = hM >= 1.5;
    return (
      <group>
        <mesh position={[0, hM / 2, 0]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, hM, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* Oven dark glass door */}
        <mesh position={[0, isTall ? 1.05 : hM * 0.46, dM / 2 + 0.006]}>
          <boxGeometry args={[wM * 0.88, Math.min(0.56, hM * 0.62), 0.012]} />
          <meshStandardMaterial color="#1E293B" roughness={0.25} metalness={0.25} />
        </mesh>
        {/* Handle bar */}
        <mesh position={[0, isTall ? 1.28 : hM * 0.7, dM / 2 + 0.022]}>
          <boxGeometry args={[wM * 0.68, 0.018, 0.018]} />
          <meshStandardMaterial color="#94A3B8" metalness={0.6} roughness={0.3} />
        </mesh>
        {/* Upper microwave door on tall column */}
        {isTall && (
          <mesh position={[0, 1.54, dM / 2 + 0.006]}>
            <boxGeometry args={[wM * 0.88, 0.36, 0.012]} />
            <meshStandardMaterial color="#1E293B" roughness={0.25} metalness={0.25} />
          </mesh>
        )}
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Kitchen Hood: canopy box + narrow vertical chimney flue
  if (preset === 'kitchen_hood') {
    const canopyH = Math.min(0.14, hM * 0.35);
    const flueH = Math.max(0.2, hM - canopyH);
    return (
      <group>
        <mesh position={[0, canopyH / 2, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[wM, canopyH, dM]} />
          <meshStandardMaterial {...matProps} metalness={0.2} roughness={0.45} />
        </mesh>
        <mesh position={[0, canopyH + flueH / 2, -dM * 0.2]} castShadow={!isTransparent}>
          <boxGeometry args={[wM * 0.34, flueH, dM * 0.52]} />
          <meshStandardMaterial {...matProps} metalness={0.2} roughness={0.45} />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // TV Console with 55" Flat-Screen TV
  if (preset === 'tv_unit_with_tv') {
    const consoleH = 0.46;
    const tvW = Math.min(wM * 0.72, 1.24);
    const tvH = Math.max(0.45, Math.min(0.72, hM - consoleH - 0.08));
    return (
      <group>
        {/* Low media console */}
        <mesh position={[0, consoleH / 2, 0]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, consoleH, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {/* TV stand pedestal */}
        <mesh position={[0, consoleH + 0.05, -dM * 0.08]}>
          <boxGeometry args={[0.24, 0.1, 0.08]} />
          <meshStandardMaterial color="#373A36" roughness={0.5} />
        </mesh>
        {/* Flat-screen 55" TV panel */}
        <mesh position={[0, consoleH + 0.08 + tvH / 2, -dM * 0.08]} castShadow={!isTransparent}>
          <boxGeometry args={[tvW, tvH, 0.035]} />
          <meshStandardMaterial color="#111827" roughness={0.25} metalness={0.2} />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Rectangular / Square / Outdoor Tables, Coffee Table & Standard Desk: thin top + 4 corner legs
  if (
    preset.startsWith('dining_table') ||
    preset === 'outdoor_table' ||
    preset === 'coffee_table' ||
    preset === 'desk'
  ) {
    const topThick = 0.05;
    const legW = 0.055;
    const legH = Math.max(0.1, hM - topThick);
    const lx = wM / 2 - legW / 2 - 0.04;
    const lz = dM / 2 - legW / 2 - 0.04;
    return (
      <group>
        <mesh position={[0, hM - topThick / 2, 0]} castShadow={!isTransparent} receiveShadow={!isTransparent}>
          <boxGeometry args={[wM, topThick, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        {[
          [-lx, -lz],
          [lx, -lz],
          [-lx, lz],
          [lx, lz],
        ].map(([x, z], idx) => (
          <mesh key={idx} position={[x!, legH / 2, z!]} castShadow={!isTransparent}>
            <boxGeometry args={[legW, legH, legW]} />
            <meshStandardMaterial {...matProps} color={selected ? '#60A5FA' : '#57534E'} />
          </mesh>
        ))}
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={edgeColor} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Walk-in Shower: low tray + single fixed translucent glass screen on front-left
  if (preset === 'shower_walkin') {
    const glassW = wM * 0.62;
    return (
      <group>
        <mesh position={[0, 0.025, 0]} receiveShadow>
          <boxGeometry args={[wM, 0.05, dM]} />
          <meshStandardMaterial
            color="#F8FAFC"
            roughness={renderRealistic ? 0.2 : 0.55}
            envMapIntensity={renderRealistic ? 1.15 : 1}
          />
        </mesh>
        {/* Fixed walk-in glass pane along front-left (+Z), open walk-in entry on right */}
        <mesh position={[-wM / 2 + glassW / 2, hM / 2 + 0.025, dM / 2 - 0.015]}>
          <boxGeometry args={[glassW, hM - 0.05, 0.016]} />
          {renderRealistic ? (
            <meshPhysicalMaterial
              color={selected ? '#38BDF8' : '#D4E9F4'}
              roughness={0.06}
              metalness={0.05}
              ior={1.5}
              reflectivity={0.9}
              envMapIntensity={1.4}
              transparent
              opacity={0.24 * opacity}
              depthWrite={false}
            />
          ) : (
            <meshStandardMaterial
              color={selected ? '#38BDF8' : '#7DD3FC'}
              roughness={0.15}
              transparent
              opacity={0.32 * opacity}
              depthWrite={false}
            />
          )}
        </mesh>
        {/* Top dark stabilizing bar */}
        <mesh position={[-wM / 2 + glassW, hM - 0.04, 0]}>
          <boxGeometry args={[0.02, 0.02, dM]} />
          <meshStandardMaterial
            color="#373A36"
            roughness={renderRealistic ? 0.24 : 0.4}
            metalness={renderRealistic ? 0.78 : 0.5}
          />
        </mesh>
        {(selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={clashing ? '#DC2626' : '#0284C7'} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Standard Shower enclosure: white tray + subtle translucent glass box
  if (preset.startsWith('shower_')) {
    return (
      <group>
        <mesh position={[0, 0.03, 0]} receiveShadow>
          <boxGeometry args={[wM, 0.06, dM]} />
          <meshStandardMaterial
            color="#F8FAFC"
            roughness={renderRealistic ? 0.2 : 0.6}
            envMapIntensity={renderRealistic ? 1.15 : 1}
          />
        </mesh>
        <mesh position={[0, hM / 2 + 0.03, 0]}>
          <boxGeometry args={[wM - 0.02, hM - 0.06, dM - 0.02]} />
          {renderRealistic ? (
            <meshPhysicalMaterial
              color={selected ? '#38BDF8' : '#D4E9F4'}
              roughness={0.06}
              metalness={0.05}
              ior={1.5}
              reflectivity={0.9}
              envMapIntensity={1.4}
              transparent
              opacity={0.22 * opacity}
              depthWrite={false}
            />
          ) : (
            <meshStandardMaterial
              color={selected ? '#38BDF8' : '#BAE6FD'}
              roughness={0.2}
              transparent
              opacity={0.22 * opacity}
              depthWrite={false}
            />
          )}
        </mesh>
        {(!renderRealistic || selected || clashing) && (
          <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
            <lineBasicMaterial color={clashing ? '#DC2626' : selected ? '#0284C7' : '#64748B'} />
          </lineSegments>
        )}
      </group>
    );
  }

  // Car silhouette (for garage clearance check)
  if (preset === 'car_sedan') {
    const bodyH = hM * 0.52;
    const cabinH = hM * 0.44;
    return (
      <group>
        <mesh position={[0, bodyH / 2 + 0.14, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[wM, bodyH, dM]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
        <mesh position={[-wM * 0.04, bodyH + cabinH / 2 + 0.14, 0]} castShadow={!isTransparent}>
          <boxGeometry args={[wM * 0.54, cabinH, dM * 0.84]} />
          <meshStandardMaterial {...matProps} color={selected ? '#60A5FA' : '#A1A6AE'} />
        </mesh>
        <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
          <lineBasicMaterial color={edgeColor} />
        </lineSegments>
      </group>
    );
  }

  // Default crisp architectural block + subtle front indicator bar (+Z face)
  return (
    <group position={[0, hM / 2, 0]}>
      <mesh geometry={outerBox} castShadow={!isTransparent} receiveShadow={!isTransparent}>
        <meshStandardMaterial {...matProps} />
      </mesh>
      <lineSegments geometry={outerEdges}>
        <lineBasicMaterial
          color={edgeColor}
          transparent
          opacity={selected || clashing ? 1 : 0.4}
        />
      </lineSegments>
    </group>
  );
}

/**
 * Realistic-mode hybrid furniture renderer:
 * Precedence: 1) User local IndexedDB custom `.glb` -> 2) Bundled CC0 Poly Haven `.glb`
 * -> 3) Sculpted Organic Natural procedural model.
 * Always falls back cleanly to the Organic Natural procedural model while loading or on error.
 */
function RealisticFurnitureContent({
  item,
  opacity,
  selected,
  clashing,
}: {
  item: FurnitureItem;
  opacity: number;
  selected: boolean;
  clashing: boolean;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const wM = Math.max(0.05, item.dimensions.w * CM_TO_M);
  const hM = Math.max(0.05, item.dimensions.h * CM_TO_M);
  const dM = Math.max(0.05, item.dimensions.d * CM_TO_M);
  const preset = resolveCanonicalPresetKey(item.presetKey);

  const [customUrl, setCustomUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!item.customModelId) {
      setCustomUrl(null);
      return;
    }
    getCustomModelUrl(item.customModelId).then((url) => {
      if (cancelled) return;
      setCustomUrl(url);
      invalidate();
    });
    return () => {
      cancelled = true;
    };
  }, [item.customModelId, invalidate]);

  const outerBox = useMemo(() => new THREE.BoxGeometry(wM, hM, dM), [wM, hM, dM]);
  const outerEdges = useMemo(() => new THREE.EdgesGeometry(outerBox, 15), [outerBox]);
  useEffect(() => () => outerBox.dispose(), [outerBox]);
  useEffect(() => () => outerEdges.dispose(), [outerEdges]);

  const highlightOverlay =
    selected || clashing ? (
      <lineSegments geometry={outerEdges} position={[0, hM / 2, 0]}>
        <lineBasicMaterial color={clashing ? '#DC2626' : '#0284C7'} />
      </lineSegments>
    ) : null;

  const organicFallback = (
    <group>
      <OrganicFurniture3D
        preset={preset}
        wM={wM}
        dM={dM}
        hM={hM}
        color={item.color}
        opacity={opacity}
        selected={selected}
      />
      {highlightOverlay}
    </group>
  );

  // 1. User custom .glb from local IndexedDB
  if (item.customModelId && customUrl) {
    return (
      <GlbFurnitureModel
        cacheKey={`custom:${item.customModelId}`}
        url={customUrl}
        targetW={wM}
        targetD={dM}
        targetH={hM}
        rotationYDeg={item.customModelRotationY ?? 0}
        scaleMultiplier={item.customModelScale ?? 1}
        opacity={opacity}
        fallback={organicFallback}
        highlightOverlay={highlightOverlay}
      />
    );
  }

  // 2. Bundled CC0 Poly Haven hero .glb
  const bundled = getBundledModelForFurniture(preset, item.dimensions);
  if (bundled) {
    return (
      <GlbFurnitureModel
        cacheKey={`bundled:${bundled.url}`}
        url={bundled.url}
        targetW={wM}
        targetD={dM}
        targetH={hM}
        rotationYDeg={bundled.rotationYDeg + (item.customModelRotationY ?? 0)}
        scaleMultiplier={bundled.scaleHint * (item.customModelScale ?? 1)}
        opacity={opacity}
        fallback={organicFallback}
        highlightOverlay={highlightOverlay}
      />
    );
  }

  // 3. Sculpted Organic Natural procedural model
  return organicFallback;
}

function SingleFurnitureItem3D({
  item,
  floorId,
  selected,
  clashing,
  layerOpacity,
  renderRealistic,
  transformMode,
  orbitRef,
  onSelect,
}: {
  item: FurnitureItem;
  floorId: string;
  selected: boolean;
  clashing: boolean;
  layerOpacity: number;
  renderRealistic: boolean;
  transformMode: 'translate' | 'rotate';
  orbitRef: RefObject<ComponentRef<typeof OrbitControls>>;
  onSelect: () => void;
}) {
  const groupRef = useRef<THREE.Group | null>(null);
  const invalidate = useThree((s) => s.invalidate);
  const updateFurniture = useProjectStore((s) => s.updateFurniture);
  const [targetObj, setTargetObj] = useState<THREE.Object3D | null>(null);

  useEffect(() => {
    setTargetObj(groupRef.current);
  }, []);

  const pos = toWorld3D(item.position.x, item.position.y, item.position.z);
  const rotY = -(item.rotation.z * Math.PI) / 180;

  const commitTransform = () => {
    const g = groupRef.current;
    if (!g) return;
    const nextX = Math.round(g.position.x * 100);
    const nextY = Math.round(g.position.z * 100);
    const nextZ = Math.max(0, Math.round(g.position.y * 100));
    const rawDeg = ((-g.rotation.y * 180) / Math.PI) % 360;
    const nextRotZ = Math.round((rawDeg < 0 ? rawDeg + 360 : rawDeg));

    updateFurniture(
      item.id,
      {
        position: { x: nextX, y: nextY, z: nextZ },
        rotation: { ...item.rotation, z: nextRotZ },
      },
      floorId,
    );
  };

  return (
    <>
      <group
        ref={groupRef}
        position={pos}
        rotation={[0, rotY, 0]}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          onSelect();
        }}
        onContextMenu={(e: ThreeEvent<MouseEvent>) => {
          if (useUiStore.getState().walkMode3D) return;
          e.stopPropagation();
          e.nativeEvent.preventDefault();
          if (!isRightClickCrisp3D(e.nativeEvent.clientX, e.nativeEvent.clientY)) return;
          markMeshContextHandled3D();
          onSelect();
          useUiStore.getState().openContextMenu({
            x: e.nativeEvent.clientX,
            y: e.nativeEvent.clientY,
            target: { kind: 'furniture', id: item.id },
            source: '3d',
          });
        }}
      >
        {item.mode === 'glb' && !item.customModelId ? (
          <GlbFurnitureContent
            item={item}
            opacity={layerOpacity}
            selected={selected}
            clashing={clashing}
          />
        ) : renderRealistic ? (
          <RealisticFurnitureContent
            item={item}
            opacity={layerOpacity}
            selected={selected}
            clashing={clashing}
          />
        ) : (
          <ParametricFurnitureContent
            item={item}
            opacity={layerOpacity}
            selected={selected}
            clashing={clashing}
          />
        )}
      </group>

      {selected && targetObj && (
        <TransformControls
          object={targetObj}
          mode={transformMode}
          size={0.75}
          showX={transformMode === 'translate'}
          showZ={transformMode === 'translate'}
          showY={true}
          onChange={() => invalidate()}
          onMouseDown={() => {
            if (orbitRef.current) orbitRef.current.enabled = false;
            invalidate();
          }}
          onMouseUp={() => {
            if (orbitRef.current) orbitRef.current.enabled = true;
            commitTransform();
            invalidate();
          }}
        />
      )}
    </>
  );
}

export function Furniture3D({
  floor,
  isActiveFloor,
  orbitRef,
}: {
  floor: FloorLevel;
  isActiveFloor: boolean;
  orbitRef: RefObject<ComponentRef<typeof OrbitControls>>;
}) {
  const furnitureLayer = useProjectStore((s) => s.project.layers.furniture);
  const allFloors = useProjectStore((s) => s.project.floors);
  const selection = useUiStore((s) => s.selection);
  const setSelection = useUiStore((s) => s.setSelection);
  const setActiveFloorId = useUiStore((s) => s.setActiveFloorId);
  const transformMode3D = useUiStore((s) => s.transformMode3D);
  const checkFurnitureClashes = useUiStore((s) => s.checkFurnitureClashes);
  const renderMode3D = useUiStore((s) => s.renderMode3D);
  const renderRealistic = useUiStore((s) => s.renderQuality === 'realistic');
  const walkMode3D = useUiStore((s) => s.walkMode3D);

  // Release any ObjectURLs for custom .glb models no longer referenced in the project
  useEffect(() => {
    if (!isActiveFloor) return;
    const activeIds: string[] = [];
    for (const fl of allFloors) {
      for (const it of fl.furniture) {
        if (it.customModelId) activeIds.push(it.customModelId);
      }
    }
    releaseUnusedUrls(activeIds);
  }, [allFloors, isActiveFloor]);

  const clashingIds = useMemo(() => {
    if (!checkFurnitureClashes || renderMode3D || floor.furniture.length === 0) {
      return new Set<string>();
    }
    return detectFurnitureClashes(floor).clashingFurnitureIds;
  }, [checkFurnitureClashes, renderMode3D, floor]);

  if (!furnitureLayer.visible || floor.furniture.length === 0) return null;

  return (
    <group>
      {floor.furniture.map((item) => (
        <SingleFurnitureItem3D
          key={item.id}
          item={item}
          floorId={floor.id}
          selected={
            !walkMode3D &&
            isActiveFloor &&
            selection?.kind === 'furniture' &&
            selection.id === item.id
          }
          clashing={clashingIds.has(item.id)}
          layerOpacity={furnitureLayer.opacity}
          renderRealistic={renderRealistic}
          transformMode={transformMode3D}
          orbitRef={orbitRef}
          onSelect={() => {
            if (useUiStore.getState().walkMode3D) return;
            if (!isActiveFloor) setActiveFloorId(floor.id);
            setSelection({ kind: 'furniture', id: item.id });
          }}
        />
      ))}
    </group>
  );
}
