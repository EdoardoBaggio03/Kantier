import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentRef, MutableRefObject, RefObject } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { ContactShadows, Grid, OrbitControls, Sky } from '@react-three/drei';
import type { EffectComposer as EffectComposerImpl } from 'postprocessing';
import {
  ScanEye,
  Grid3x3,
  RotateCcw,
  Map as MapIcon,
  Layers2,
  Move,
  RotateCw,
  ShieldAlert,
  Tag,
  Zap,
  Flame,
  Gauge,
  Footprints,
  Home,
  X,
  Sun,
  Moon,
  Lightbulb,
  Camera,
  Sparkles,
  DoorOpen,
  DoorClosed,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import {
  consumeMeshContextHandled3D,
  isRightClickCrisp3D,
  markMeshContextHandled3D,
  markRightPointerDown3D,
} from '@/services/editorActions';
import {
  CM_TO_M,
  buildFloorSlabGeometry,
  buildRoomFloorGeometry,
  computeMultiFloorBounds3D,
  computeStairArrivalCutouts,
  getInteractiveDoorLabel,
} from '@/engine/wallExtrusion';
import { clearPbrTextureCache, getPbrMaterialSpec } from '@/engine/pbrMaterials';
import { clearGlbTemplateCache } from '@/components/viewport3d/furniture/GlbFurnitureModel';
import { disposeOrganicMaterials } from '@/components/viewport3d/furniture/organicMaterials';
import { releaseAllCustomModelUrls } from '@/services/customModelStore';
import {
  buildRenderSnapshotFileName,
  isTauriRuntime,
  savePngDataUrl,
} from '@/services/fileIO';
import { WallMesh3D } from '@/components/viewport3d/WallMesh3D';
import { isElementVisibleInPhase } from '@/engine/constructionPhase';
import { computeWallJoinPolygons } from '@/engine/wallJoins';
import { Staircase3D } from '@/components/viewport3d/Staircase3D';
import { MepNetwork3D } from '@/components/viewport3d/MepNetwork3D';
import { Furniture3D } from '@/components/viewport3d/Furniture3D';
import { RoofAndCeilings3D } from '@/components/viewport3d/RoofAndCeilings3D';
import { FirstPersonControls } from '@/components/viewport3d/FirstPersonControls';
import {
  PhysicalSkyDome3D,
  ProceduralGrassGround3D,
  ProceduralIblEnvironment3D,
  RealisticPostProcessing3D,
  RealisticSunLights3D,
  RendererSetup3D,
  computeBuildingShadowBounds,
  computeSunAtmosphere,
} from '@/components/viewport3d/RealisticLighting';
import type { SunAtmosphereState } from '@/components/viewport3d/RealisticLighting';
import type { FloorLevel, Opening, Point2D, Room, SavedView3D } from '@/types/project';
import {
  SavedViewsPopover,
  type CameraBridgeApi,
} from '@/components/viewport3d/SavedViewsPopover';
import { PresentationHud } from '@/components/viewport3d/PresentationHud';
import type { RenderQuality3D, RenderStyle3D, RoofMode3D } from '@/types/tools';

const NOOP_RAYCAST = () => {};
const EMPTY_OPENINGS: Opening[] = [];
const EMPTY_CUTOUTS: Point2D[][] = [];

function formatSunTime(hours: number): string {
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

const GroundContactShadows3D = memo(function GroundContactShadows3D({
  cx,
  cz,
  scale,
  resolution,
  opacity = 0.32,
}: {
  cx: number;
  cz: number;
  scale: number;
  resolution: number;
  opacity?: number;
}) {
  return (
    <ContactShadows
      position={[cx, 0.004, cz]}
      scale={scale}
      resolution={resolution}
      frames={1}
      far={0.75}
      blur={2.2}
      opacity={opacity}
      color="#1E2022"
      depthWrite={false}
    />
  );
});

function SnapshotController3D({
  captureRef,
  composerRef,
  renderQuality,
}: {
  captureRef: MutableRefObject<(() => string | null) | null>;
  composerRef: MutableRefObject<EffectComposerImpl | null>;
  renderQuality: RenderQuality3D;
}) {
  const { gl, scene, camera, size, invalidate } = useThree();

  useEffect(() => {
    captureRef.current = () => {
      const prevPixelRatio = gl.getPixelRatio();
      const targetPixelRatio = Math.max(prevPixelRatio, renderQuality === 'eco' ? 1.5 : 2);
      const hidden: THREE.Object3D[] = [];

      scene.traverse((obj) => {
        if (!obj.visible) return;
        const asTc = obj as THREE.Object3D & { isTransformControls?: boolean };
        if (asTc.isTransformControls || obj.userData?.isEditorGizmo === true) {
          obj.visible = false;
          hidden.push(obj);
        }
      });

      const composer = composerRef.current;
      try {
        gl.setPixelRatio(targetPixelRatio);
        if (composer) {
          composer.setSize(size.width, size.height, false);
          composer.render(0);
        } else {
          gl.render(scene, camera);
        }
        return gl.domElement.toDataURL('image/png');
      } finally {
        for (const obj of hidden) {
          obj.visible = true;
        }
        gl.setPixelRatio(prevPixelRatio);
        if (composer) {
          composer.setSize(size.width, size.height, false);
        }
        invalidate();
      }
    };

    return () => {
      captureRef.current = null;
    };
  }, [gl, scene, camera, size.width, size.height, invalidate, captureRef, composerRef, renderQuality]);

  return null;
}

/**
 * Exposes `getCurrentView` and `applyView` (instant or ~500 ms cubic-eased transition)
 * while strictly respecting `frameloop="demand"` (stops invalidating on completion or user input).
 */
function CameraBridge3D({
  cameraBridgeRef,
  controlsRef,
  savedTargetRef,
}: {
  cameraBridgeRef: MutableRefObject<CameraBridgeApi | null>;
  controlsRef: RefObject<ComponentRef<typeof OrbitControls>>;
  savedTargetRef: MutableRefObject<THREE.Vector3 | null>;
}) {
  const { camera, invalidate, gl } = useThree();
  const animRafRef = useRef<number | null>(null);

  const cancelTransition = useCallback(() => {
    if (animRafRef.current !== null) {
      window.cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
  }, []);

  // Cancel any in-flight camera fly-to the instant the user touches mouse or wheel
  useEffect(() => {
    const dom = gl.domElement;
    const onUserInput = () => cancelTransition();
    dom.addEventListener('pointerdown', onUserInput, { passive: true });
    dom.addEventListener('wheel', onUserInput, { passive: true });
    return () => {
      dom.removeEventListener('pointerdown', onUserInput);
      dom.removeEventListener('wheel', onUserInput);
      cancelTransition();
    };
  }, [gl, cancelTransition]);

  useEffect(() => {
    cameraBridgeRef.current = {
      getCurrentView: () => {
        const tgt = controlsRef.current?.target ?? savedTargetRef.current ?? new THREE.Vector3();
        const fov =
          camera instanceof THREE.PerspectiveCamera ? Math.round(camera.fov * 10) / 10 : 42;
        return {
          position: [
            Math.round(camera.position.x * 1000) / 1000,
            Math.round(camera.position.y * 1000) / 1000,
            Math.round(camera.position.z * 1000) / 1000,
          ],
          target: [
            Math.round(tgt.x * 1000) / 1000,
            Math.round(tgt.y * 1000) / 1000,
            Math.round(tgt.z * 1000) / 1000,
          ],
          fov,
        };
      },
      applyView: (view, options) => {
        cancelTransition();
        const endPos = new THREE.Vector3(...view.position);
        const endTarget = new THREE.Vector3(...view.target);
        const endFov = view.fov;

        const applyDirect = (pos: THREE.Vector3, tgt: THREE.Vector3, fov?: number) => {
          camera.position.copy(pos);
          if (fov !== undefined && camera instanceof THREE.PerspectiveCamera) {
            camera.fov = fov;
            camera.updateProjectionMatrix();
          }
          if (controlsRef.current) {
            controlsRef.current.target.copy(tgt);
            controlsRef.current.update();
            savedTargetRef.current = controlsRef.current.target.clone();
          } else {
            camera.lookAt(tgt);
            savedTargetRef.current = tgt.clone();
          }
          invalidate();
        };

        if (options?.instant) {
          applyDirect(endPos, endTarget, endFov);
          return;
        }

        const startPos = camera.position.clone();
        const startTarget = (
          controlsRef.current?.target ??
          savedTargetRef.current ??
          new THREE.Vector3()
        ).clone();
        const startFov = camera instanceof THREE.PerspectiveCamera ? camera.fov : 42;
        const durationMs = 500;
        const t0 = performance.now();
        const tmpPos = new THREE.Vector3();
        const tmpTgt = new THREE.Vector3();

        const tick = (now: number) => {
          const raw = Math.min(1, (now - t0) / durationMs);
          const ease = 1 - (1 - raw) ** 3; // cubic ease-out
          tmpPos.lerpVectors(startPos, endPos, ease);
          tmpTgt.lerpVectors(startTarget, endTarget, ease);
          const nextFov =
            endFov !== undefined ? startFov + (endFov - startFov) * ease : undefined;
          applyDirect(tmpPos, tmpTgt, nextFov);

          if (raw < 1) {
            animRafRef.current = window.requestAnimationFrame(tick);
          } else {
            animRafRef.current = null;
          }
        };
        animRafRef.current = window.requestAnimationFrame(tick);
      },
      cancelTransition,
    };

    return () => {
      cancelTransition();
      cameraBridgeRef.current = null;
    };
  }, [camera, controlsRef, savedTargetRef, invalidate, cameraBridgeRef, cancelTransition]);

  return null;
}

const ROOM_FLOOR_COLORS: Record<string, string> = {
  living: '#DFDCD2',
  kitchen: '#E6DFCE',
  bedroom: '#DDD8CE',
  bathroom: '#D5DEE6',
  hallway: '#DCDCD7',
  utility: '#D7D9DB',
};

const RoomFloorMesh3D = memo(function RoomFloorMesh3D({
  room,
  selected,
  layerOpacity,
  xrayEnabled,
  xrayOpacity,
  shadowsEnabled,
  onSelect,
}: {
  room: Room;
  selected: boolean;
  layerOpacity: number;
  xrayEnabled: boolean;
  xrayOpacity: number;
  shadowsEnabled: boolean;
  onSelect: (id: string) => void;
}) {
  const renderRealistic = useUiStore((s) => s.renderQuality === 'realistic');
  const geometry = useMemo(() => buildRoomFloorGeometry(room.points), [room.points]);
  const fallbackColor = ROOM_FLOOR_COLORS[room.type] ?? '#DFDCD2';
  const pbr = useMemo(
    () =>
      selected
        ? {
            color: '#BAE6FD',
            roughness: 0.85,
            metalness: 0,
            map: null,
            roughnessMap: null,
            bumpMap: null,
            bumpScale: 0,
            envMapIntensity: 1,
          }
        : getPbrMaterialSpec(room.floorMaterial, fallbackColor, renderRealistic),
    [selected, room.floorMaterial, fallbackColor, renderRealistic],
  );

  useEffect(() => {
    return () => {
      geometry?.dispose();
    };
  }, [geometry]);

  if (!geometry) return null;

  const effectiveOpacity = xrayEnabled
    ? Math.max(0.1, xrayOpacity * layerOpacity)
    : layerOpacity;
  const isTransparent = xrayEnabled || effectiveOpacity < 0.99;

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (useUiStore.getState().walkMode3D) return;
    e.stopPropagation();
    onSelect(room.id);
  };

  const handleContextMenu = (e: ThreeEvent<MouseEvent>) => {
    if (useUiStore.getState().walkMode3D) return;
    e.stopPropagation();
    e.nativeEvent.preventDefault();
    if (!isRightClickCrisp3D(e.nativeEvent.clientX, e.nativeEvent.clientY)) return;
    markMeshContextHandled3D();
    onSelect(room.id);
    useUiStore.getState().openContextMenu({
      x: e.nativeEvent.clientX,
      y: e.nativeEvent.clientY,
      target: { kind: 'room', id: room.id },
      source: '3d',
    });
  };

  return (
    <mesh
      geometry={geometry}
      position={[0, 0.002, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      receiveShadow={shadowsEnabled && !isTransparent}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
    >
      <meshStandardMaterial
        color={pbr.color}
        map={pbr.map}
        roughnessMap={pbr.roughnessMap}
        bumpMap={pbr.bumpMap}
        bumpScale={pbr.bumpScale}
        roughness={pbr.roughness}
        metalness={pbr.metalness}
        envMapIntensity={pbr.envMapIntensity}
        transparent={isTransparent}
        opacity={effectiveOpacity}
        depthWrite={!isTransparent}
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-1}
      />
    </mesh>
  );
});

function FloorplanPlane3D({ floor }: { floor: FloorLevel }) {
  const showFloorplan3D = useUiStore((s) => s.showFloorplan3D);
  const invalidate = useThree((s) => s.invalidate);
  const floorplan = floor.floorplan;
  const [texture, setTexture] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    if (!floorplan.dataUrl || !showFloorplan3D) {
      setTexture(null);
      invalidate();
      return;
    }

    let cancelled = false;
    const img = new window.Image();
    img.onload = () => {
      if (cancelled) return;
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      setTexture(tex);
      invalidate();
    };
    img.src = floorplan.dataUrl;

    return () => {
      cancelled = true;
    };
  }, [floorplan.dataUrl, showFloorplan3D, invalidate]);

  useEffect(() => {
    return () => {
      texture?.dispose();
    };
  }, [texture]);

  if (!texture || !showFloorplan3D || floorplan.naturalWidth <= 0 || floorplan.naturalHeight <= 0) {
    return null;
  }

  const widthM = floorplan.naturalWidth / floorplan.pixelsPerMeter;
  const depthM = floorplan.naturalHeight / floorplan.pixelsPerMeter;
  const centerX = floorplan.offsetX * CM_TO_M + widthM / 2;
  const centerZ = floorplan.offsetY * CM_TO_M + depthM / 2;

  return (
    <mesh
      position={[centerX, 0.001, centerZ]}
      rotation={[-Math.PI / 2, 0, 0]}
      renderOrder={1}
    >
      <planeGeometry args={[widthM, depthM]} />
      <meshBasicMaterial
        map={texture}
        transparent
        opacity={floorplan.opacity}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-1}
      />
    </mesh>
  );
}

const FloorGroup3D = memo(function FloorGroup3D({
  floor,
  allFloors,
  extraSlabCutouts,
  isActiveFloor,
  showFloorplan,
  shadowsEnabled,
  orbitRef,
}: {
  floor: FloorLevel;
  allFloors: FloorLevel[];
  extraSlabCutouts: Point2D[][];
  isActiveFloor: boolean;
  showFloorplan: boolean;
  shadowsEnabled: boolean;
  orbitRef: RefObject<ComponentRef<typeof OrbitControls>>;
}) {
  const structureLayer = useProjectStore((s) => s.project.layers.structure);
  const selection = useUiStore((s) => s.selection);
  const setSelection = useUiStore((s) => s.setSelection);
  const setActiveFloorId = useUiStore((s) => s.setActiveFloorId);
  const xrayEnabled = useUiStore((s) => s.xrayEnabled);
  const xrayOpacity = useUiStore((s) => s.xrayOpacity);
  const xrayWireframe = useUiStore((s) => s.xrayWireframe);
  const phaseView = useUiStore((s) => s.phaseView);

  const visibleWalls = useMemo(
    () => floor.walls.filter((w) => isElementVisibleInPhase(w.phase, phaseView)),
    [floor.walls, phaseView],
  );

  const wallJoins = useMemo(
    () => computeWallJoinPolygons(visibleWalls, phaseView),
    [visibleWalls, phaseView],
  );

  const openingsByWall = useMemo(() => {
    const map = new Map<string, Opening[]>();
    for (const op of floor.openings) {
      if (!isElementVisibleInPhase(op.phase, phaseView)) continue;
      const list = map.get(op.wallId);
      if (list) list.push(op);
      else map.set(op.wallId, [op]);
    }
    return map;
  }, [floor.openings, phaseView]);

  const stairCutoutsByWall = useMemo(
    () => computeStairArrivalCutouts(floor, allFloors),
    [floor, allFloors],
  );

  const slabData = useMemo(
    () => buildFloorSlabGeometry(floor, extraSlabCutouts),
    [floor, extraSlabCutouts],
  );

  useEffect(() => {
    return () => {
      slabData?.geometry.dispose();
    };
  }, [slabData]);

  const selectOnFloor = useCallback(
    (kind: 'wall' | 'opening' | 'room', id: string) => {
      if (useUiStore.getState().walkMode3D) return;
      if (!isActiveFloor) setActiveFloorId(floor.id);
      setSelection({ kind, id });
    },
    [floor.id, isActiveFloor, setActiveFloorId, setSelection],
  );
  const handleSelectRoom = useCallback((id: string) => selectOnFloor('room', id), [selectOnFloor]);
  const handleSelectWall = useCallback((id: string) => selectOnFloor('wall', id), [selectOnFloor]);
  const handleSelectOpening = useCallback(
    (id: string) => selectOnFloor('opening', id),
    [selectOnFloor],
  );

  const elevationM = floor.elevationCm * CM_TO_M;
  const slabOpacity = xrayEnabled
    ? Math.max(0.08, xrayOpacity * 0.7 * structureLayer.opacity)
    : structureLayer.opacity;
  const slabTransparent = xrayEnabled || slabOpacity < 0.99;

  return (
    <group position={[0, elevationM, 0]}>
      {/* Inter-floor architectural slab with clean stairwell cutout holes */}
      {structureLayer.visible && slabData && (
        <mesh
          geometry={slabData.geometry}
          position={[0, -slabData.thicknessM - 0.002, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          castShadow={shadowsEnabled && !slabTransparent}
          receiveShadow={shadowsEnabled && !slabTransparent}
        >
          <meshStandardMaterial
            color="#D0CCC2"
            roughness={0.92}
            metalness={0}
            transparent={slabTransparent}
            opacity={slabOpacity}
            depthWrite={!slabTransparent}
            wireframe={xrayEnabled && xrayWireframe}
          />
        </mesh>
      )}

      {/* Active floor 2D floorplan projection */}
      {showFloorplan && <FloorplanPlane3D floor={floor} />}

      {/* Rooms, Staircases & Extruded Walls */}
      {structureLayer.visible && (
        <group>
          {floor.rooms.map((room) => (
            <RoomFloorMesh3D
              key={room.id}
              room={room}
              selected={isActiveFloor && selection?.kind === 'room' && selection.id === room.id}
              layerOpacity={structureLayer.opacity}
              xrayEnabled={xrayEnabled}
              xrayOpacity={xrayOpacity}
              shadowsEnabled={shadowsEnabled}
              onSelect={handleSelectRoom}
            />
          ))}

          {(floor.stairs ?? []).map((stair) => (
            <Staircase3D
              key={stair.id}
              stair={stair}
              layerOpacity={structureLayer.opacity}
              xrayEnabled={xrayEnabled}
              xrayOpacity={xrayOpacity}
              xrayWireframe={xrayWireframe}
            />
          ))}

          {visibleWalls.map((wall) => (
            <WallMesh3D
              key={wall.id}
              wall={wall}
              openings={openingsByWall.get(wall.id) ?? EMPTY_OPENINGS}
              virtualCutouts={stairCutoutsByWall.get(wall.id)}
              wallJoin={wallJoins.get(wall.id)}
              phaseView={phaseView}
              selectedWall={isActiveFloor && selection?.kind === 'wall' && selection.id === wall.id}
              selectedOpeningId={
                isActiveFloor && selection?.kind === 'opening' ? selection.id : null
              }
              layerOpacity={structureLayer.opacity}
              xrayEnabled={xrayEnabled}
              xrayOpacity={xrayOpacity}
              xrayWireframe={xrayWireframe}
              onSelectWall={handleSelectWall}
              onSelectOpening={handleSelectOpening}
            />
          ))}
        </group>
      )}

      {/* Floor MEP Systems (Instanced pipes + LineSegments radiant) */}
      <MepNetwork3D floor={floor} />

      {/* Floor Furniture (Parametric blocks + GLB models + TransformControls) */}
      <Furniture3D floor={floor} isActiveFloor={isActiveFloor} orbitRef={orbitRef} />
    </group>
  );
});

/**
 * Triggers on-demand R3F frames (`frameloop="demand"`) strictly when relevant
 * project geometry, layers, viewport toggles, or selection change -> 0% idle CPU.
 */
function InvalidateOnChange() {
  const invalidate = useThree((s) => s.invalidate);
  const floors = useProjectStore((s) => s.project.floors);
  const layers = useProjectStore((s) => s.project.layers);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const showAllFloors3D = useUiStore((s) => s.showAllFloors3D);
  const xrayEnabled = useUiStore((s) => s.xrayEnabled);
  const xrayOpacity = useUiStore((s) => s.xrayOpacity);
  const xrayWireframe = useUiStore((s) => s.xrayWireframe);
  const showFloorplan3D = useUiStore((s) => s.showFloorplan3D);
  const highlightWallChases = useUiStore((s) => s.highlightWallChases);
  const showMepLabels3D = useUiStore((s) => s.showMepLabels3D);
  const showRadiant3D = useUiStore((s) => s.showRadiant3D);
  const checkFurnitureClashes = useUiStore((s) => s.checkFurnitureClashes);
  const selection = useUiStore((s) => s.selection);
  const transformMode3D = useUiStore((s) => s.transformMode3D);
  const renderQuality = useUiStore((s) => s.renderQuality);
  const renderQuality3D = useUiStore((s) => s.renderQuality3D);
  const roofMode3D = useUiStore((s) => s.roofMode3D);
  const renderMode3D = useUiStore((s) => s.renderMode3D);
  const renderSunTimeHours = useUiStore((s) => s.renderSunTimeHours);
  const renderIndoorLights = useUiStore((s) => s.renderIndoorLights);
  const walkMode3D = useUiStore((s) => s.walkMode3D);
  const phaseView = useUiStore((s) => s.phaseView);
  const invalidate3DCounter = useUiStore((s) => s.invalidate3DCounter);

  useEffect(() => {
    invalidate();
  }, [
    invalidate,
    floors,
    layers,
    activeFloorId,
    showAllFloors3D,
    xrayEnabled,
    xrayOpacity,
    xrayWireframe,
    showFloorplan3D,
    highlightWallChases,
    showMepLabels3D,
    showRadiant3D,
    checkFurnitureClashes,
    selection,
    transformMode3D,
    renderQuality,
    renderQuality3D,
    roofMode3D,
    renderMode3D,
    renderSunTimeHours,
    renderIndoorLights,
    walkMode3D,
    phaseView,
    invalidate3DCounter,
  ]);

  return null;
}

function CameraController3D({
  visibleFloors,
  controlsRef,
  savedTargetRef,
  hasInitializedRef,
}: {
  visibleFloors: FloorLevel[];
  controlsRef: RefObject<ComponentRef<typeof OrbitControls>>;
  savedTargetRef: MutableRefObject<THREE.Vector3 | null>;
  hasInitializedRef: MutableRefObject<boolean>;
}) {
  const { camera, invalidate } = useThree();

  const resetCamera3DCounter = useUiStore((s) => s.resetCamera3DCounter);
  const resetViewCounter = useUiStore((s) => s.resetViewCounter);

  const frameProject = () => {
    const bounds = computeMultiFloorBounds3D(visibleFloors);
    const [cx, cy, cz] = bounds.center;
    const dist = Math.max(6.5, bounds.radiusM * 1.85);

    camera.position.set(cx + dist * 0.78, cy + dist * 0.68, cz + dist * 0.78);
    camera.lookAt(cx, cy, cz);

    if (controlsRef.current) {
      controlsRef.current.target.set(cx, cy, cz);
      controlsRef.current.update();
      savedTargetRef.current = controlsRef.current.target.clone();
    }
    invalidate();
  };

  useEffect(() => {
    if (!hasInitializedRef.current) {
      hasInitializedRef.current = true;
      frameProject();
    } else if (controlsRef.current && savedTargetRef.current) {
      controlsRef.current.target.copy(savedTargetRef.current);
      controlsRef.current.update();
      invalidate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (resetCamera3DCounter > 0 || resetViewCounter > 0) {
      frameProject();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetCamera3DCounter, resetViewCounter]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={1.2}
      maxDistance={90}
      maxPolarAngle={Math.PI * 0.495}
      onChange={() => {
        if (controlsRef.current) {
          savedTargetRef.current = controlsRef.current.target.clone();
        }
        invalidate();
      }}
    />
  );
}

function ExteriorEnvironment3D({
  groundFloor,
  centerX,
  centerZ,
  shadowsEnabled,
  realistic,
  atmosphere,
}: {
  groundFloor: FloorLevel | undefined;
  centerX: number;
  centerZ: number;
  shadowsEnabled: boolean;
  realistic: boolean;
  atmosphere: SunAtmosphereState;
}) {
  const apronBox = useMemo(() => {
    if (!groundFloor) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const w of groundFloor.walls) {
      const halfT = w.thickness / 2;
      minX = Math.min(minX, w.start.x - halfT, w.end.x - halfT);
      maxX = Math.max(maxX, w.start.x + halfT, w.end.x + halfT);
      minY = Math.min(minY, w.start.y - halfT, w.end.y - halfT);
      maxY = Math.max(maxY, w.start.y + halfT, w.end.y + halfT);
    }
    for (const r of groundFloor.rooms) {
      for (const p of r.points) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
    }
    if (!Number.isFinite(minX)) return null;
    const margin = 95; // 95 cm concrete perimeter sidewalk apron
    return {
      cx: ((minX + maxX) / 2) * CM_TO_M,
      cz: ((minY + maxY) / 2) * CM_TO_M,
      w: (maxX - minX + margin * 2) * CM_TO_M,
      d: (maxY - minY + margin * 2) * CM_TO_M,
    };
  }, [groundFloor]);

  const apronPbr = useMemo(
    () => (realistic ? getPbrMaterialSpec('concrete', '#C8C4B8', true) : null),
    [realistic],
  );

  return (
    <group>
      {realistic ? (
        <>
          {/* 100% offline physical GLSL sky dome + dynamic horizon-matched exponential fog */}
          <PhysicalSkyDome3D centerX={centerX} centerZ={centerZ} atmosphere={atmosphere} />
          <fogExp2 attach="fog" args={[atmosphere.fogColor, atmosphere.fogDensity]} />

          {/* Multi-scale procedural grass lawn with radial fade into horizon */}
          <ProceduralGrassGround3D
            centerX={centerX}
            centerZ={centerZ}
            horizonColor={atmosphere.horizonColor}
            shadowsEnabled={shadowsEnabled}
          />
        </>
      ) : (
        <>
          {/* Lightweight procedural sky & matte lawn for Simple mode */}
          <Sky
            distance={450}
            sunPosition={[centerX + 28, 34, centerZ + 22]}
            turbidity={3.2}
            rayleigh={0.85}
            mieCoefficient={0.004}
            mieDirectionalG={0.78}
          />
          <fog attach="fog" args={['#DCE8F2', 34, 96]} />

          <mesh
            position={[centerX, -0.15, centerZ]}
            rotation={[-Math.PI / 2, 0, 0]}
            receiveShadow={shadowsEnabled}
            raycast={NOOP_RAYCAST}
          >
            <planeGeometry args={[60, 60]} />
            <meshStandardMaterial color="#98A88C" roughness={0.96} metalness={0} />
          </mesh>
        </>
      )}

      {/* Perimeter concrete sidewalk apron (-14.8 cm .. -1.2 cm) */}
      {apronBox && (
        <mesh
          position={[apronBox.cx, -0.08, apronBox.cz]}
          receiveShadow={shadowsEnabled}
          raycast={NOOP_RAYCAST}
        >
          <boxGeometry args={[apronBox.w, 0.136, apronBox.d]} />
          <meshStandardMaterial
            color={apronPbr ? apronPbr.color : '#C8C4B8'}
            map={apronPbr?.map ?? null}
            roughnessMap={apronPbr?.roughnessMap ?? null}
            bumpMap={apronPbr?.bumpMap ?? null}
            bumpScale={apronPbr?.bumpScale ?? 0}
            roughness={apronPbr ? apronPbr.roughness : 0.92}
            metalness={0}
            envMapIntensity={apronPbr ? apronPbr.envMapIntensity : 1}
          />
        </mesh>
      )}
    </group>
  );
}

function ArchitecturalSceneContent({
  onWalkLockChange,
  onWalkElevationChange,
  captureRef,
  cameraBridgeRef,
  isTakingSnapshotRef,
}: {
  onWalkLockChange: (locked: boolean) => void;
  onWalkElevationChange: (footZCm: number) => void;
  captureRef: MutableRefObject<(() => string | null) | null>;
  cameraBridgeRef: MutableRefObject<CameraBridgeApi | null>;
  isTakingSnapshotRef: MutableRefObject<boolean>;
}) {
  const orbitRef = useRef<ComponentRef<typeof OrbitControls>>(null);
  const composerRef = useRef<EffectComposerImpl | null>(null);
  const savedTargetRef = useRef<THREE.Vector3 | null>(null);
  const hasInitializedRef = useRef(false);
  const [postProcFallback, setPostProcFallback] = useState(false);

  const floors = useProjectStore((s) => s.project.floors);
  const structureLayer = useProjectStore((s) => s.project.layers.structure);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const showAllFloors3D = useUiStore((s) => s.showAllFloors3D);
  const renderQuality = useUiStore((s) => s.renderQuality);
  const renderQuality3D = useUiStore((s) => s.renderQuality3D);
  const roofMode3D = useUiStore((s) => s.roofMode3D);
  const renderMode3D = useUiStore((s) => s.renderMode3D);
  const renderSunTimeHours = useUiStore((s) => s.renderSunTimeHours);
  const walkMode3D = useUiStore((s) => s.walkMode3D);
  const xrayEnabled = useUiStore((s) => s.xrayEnabled);
  const xrayOpacity = useUiStore((s) => s.xrayOpacity);
  const xrayWireframe = useUiStore((s) => s.xrayWireframe);

  const handlePostProcFallback = useCallback(() => {
    setPostProcFallback(true);
  }, []);

  const activeFloor = useMemo(
    () => floors.find((f) => f.id === activeFloorId) ?? floors[0]!,
    [floors, activeFloorId],
  );
  const visibleFloors = useMemo(
    () => (showAllFloors3D ? floors : [activeFloor]),
    [showAllFloors3D, floors, activeFloor],
  );
  const groundFloor = useMemo(
    () => floors.reduce<FloorLevel | undefined>((low, f) => (!low || f.elevationCm < low.elevationCm ? f : low), undefined),
    [floors],
  );

  const bounds = useMemo(
    () => computeMultiFloorBounds3D(visibleFloors),
    [visibleFloors],
  );

  const extraSlabCutoutsByFloor = useMemo(() => {
    const map = new Map<string, Point2D[][]>();
    for (const floor of floors) {
      if (floor.elevationCm <= 0) continue;
      const lowerCutouts: Point2D[][] = [];
      for (const other of floors) {
        if (other.elevationCm < floor.elevationCm) {
          for (const st of other.stairs ?? []) {
            if (
              st.slabCutoutPolygon &&
              Math.abs(other.elevationCm + st.totalRiseCm - floor.elevationCm) <= 40
            ) {
              lowerCutouts.push(st.slabCutoutPolygon);
            }
          }
        }
      }
      if (lowerCutouts.length > 0) {
        map.set(floor.id, lowerCutouts);
      }
    }
    return map;
  }, [floors]);

  // Clear procedural PBR textures, Organic Natural materials & GLB template/ObjectURL caches on unmount
  useEffect(() => {
    return () => {
      clearPbrTextureCache();
      disposeOrganicMaterials();
      clearGlbTemplateCache();
      releaseAllCustomModelUrls();
    };
  }, []);

  const [cx, , cz] = bounds.center;
  const isRealistic = renderQuality === 'realistic';
  const antialias = renderQuality3D !== 'eco';
  const postProcessingActive = isRealistic && !postProcFallback && renderQuality3D !== 'eco';
  const shadowsEnabled = isRealistic || renderQuality3D !== 'eco';
  const shadowBounds = useMemo(() => computeBuildingShadowBounds(visibleFloors), [visibleFloors]);
  const shadowExtent = Math.max(14, bounds.radiusM * 2.2);
  const contactScale = Math.max(18, Math.ceil(bounds.radiusM * 2.8));
  const shadowMapSize: [number, number] = isRealistic
    ? renderQuality3D === 'eco'
      ? [1024, 1024]
      : [2048, 2048]
    : renderQuality3D === 'high'
      ? [2048, 2048]
      : [1024, 1024];

  const showRoofAndCeilings =
    renderMode3D || roofMode3D === 'on' || (roofMode3D === 'auto' && walkMode3D);
  const showExterior = isRealistic || renderMode3D || walkMode3D || roofMode3D === 'on';

  const atmosphere = useMemo(
    () => computeSunAtmosphere(renderSunTimeHours, cx, cz),
    [renderSunTimeHours, cx, cz],
  );

  return (
    <>
      {!showExterior && <color attach="background" args={['#EAE8E1']} />}
      <InvalidateOnChange />
      <RendererSetup3D
        realistic={isRealistic}
        postProcessingActive={postProcessingActive}
        exposure={atmosphere.exposure}
        onContextLost={handlePostProcFallback}
      />
      <SnapshotController3D
        captureRef={captureRef}
        composerRef={composerRef}
        renderQuality={renderQuality3D}
      />
      <CameraBridge3D
        cameraBridgeRef={cameraBridgeRef}
        controlsRef={orbitRef}
        savedTargetRef={savedTargetRef}
      />

      {isRealistic ? (
        <>
          <ProceduralIblEnvironment3D
            sunTimeHours={renderSunTimeHours}
            atmosphere={atmosphere}
          />
          <RealisticSunLights3D
            atmosphere={atmosphere}
            shadowBounds={shadowBounds}
            shadowsEnabled={shadowsEnabled}
            shadowMapSize={shadowMapSize}
          />
        </>
      ) : (
        <>
          <ambientLight
            intensity={showExterior ? 0.62 : 0.55}
            color="#FAF9F5"
          />
          <hemisphereLight
            args={[
              showExterior ? '#F0F6FC' : '#FFFFFF',
              showExterior ? '#9DA88F' : '#CFCBC0',
              0.58,
            ]}
          />
          <directionalLight
            position={[cx + 14, 22, cz + 12]}
            intensity={1.08}
            color="#FFFDF8"
            castShadow={shadowsEnabled}
            shadow-mapSize={shadowMapSize}
            shadow-bias={-0.0004}
            shadow-camera-near={1}
            shadow-camera-far={70}
            shadow-camera-left={-shadowExtent}
            shadow-camera-right={shadowExtent}
            shadow-camera-top={shadowExtent}
            shadow-camera-bottom={-shadowExtent}
          />
          <directionalLight
            position={[cx - 12, 12, cz - 10]}
            intensity={0.34}
            color="#E6EEF5"
          />
        </>
      )}

      {showExterior ? (
        <ExteriorEnvironment3D
          groundFloor={groundFloor}
          centerX={cx}
          centerZ={cz}
          shadowsEnabled={shadowsEnabled}
          realistic={isRealistic}
          atmosphere={atmosphere}
        />
      ) : (
        <>
          {/* Metric 3D drafting grid at ground datum Y = 0 */}
          <Grid
            position={[0, 0, 0]}
            args={[60, 60]}
            cellSize={0.5}
            cellThickness={0.5}
            cellColor="#CCC8BC"
            sectionSize={1}
            sectionThickness={0.9}
            sectionColor="#ABA698"
            fadeDistance={48}
            fadeStrength={1.2}
            infiniteGrid
          />

          {shadowsEnabled && (
            <mesh
              position={[cx, -0.001, cz]}
              rotation={[-Math.PI / 2, 0, 0]}
              receiveShadow
            >
              <planeGeometry args={[120, 120]} />
              <shadowMaterial transparent opacity={0.14} />
            </mesh>
          )}
        </>
      )}

      {/* Soft single-frame ground contact shadows in Realistic / Render mode */}
      {(isRealistic || renderMode3D) && shadowsEnabled && (
        <GroundContactShadows3D
          cx={cx}
          cz={cz}
          scale={contactScale}
          resolution={renderQuality3D === 'high' ? 512 : 256}
          opacity={postProcessingActive ? 0.2 : 0.34}
        />
      )}

      {visibleFloors.map((floor) => (
        <FloorGroup3D
          key={floor.id}
          floor={floor}
          allFloors={floors}
          extraSlabCutouts={extraSlabCutoutsByFloor.get(floor.id) ?? EMPTY_CUTOUTS}
          isActiveFloor={floor.id === activeFloor.id}
          showFloorplan={!walkMode3D && floor.id === activeFloor.id}
          shadowsEnabled={shadowsEnabled}
          orbitRef={orbitRef}
        />
      ))}

      {/* Pitched gable roof, tympanums & PT flat ceilings (Auto in Walk mode, or ON) */}
      {showRoofAndCeilings && structureLayer.visible && (
        <RoofAndCeilings3D
          floors={floors}
          shadowsEnabled={shadowsEnabled}
          layerOpacity={structureLayer.opacity}
          xrayEnabled={xrayEnabled}
          xrayOpacity={xrayOpacity}
          xrayWireframe={xrayWireframe}
        />
      )}

      {postProcessingActive && (
        <RealisticPostProcessing3D
          composerRef={composerRef}
          antialias={antialias}
          qualityTier={renderQuality3D}
          onFallback={handlePostProcFallback}
        />
      )}

      {walkMode3D ? (
        <FirstPersonControls
          floors={floors}
          onLockChange={onWalkLockChange}
          onElevationChange={onWalkElevationChange}
          isTakingSnapshotRef={isTakingSnapshotRef}
        />
      ) : (
        <CameraController3D
          visibleFloors={visibleFloors}
          controlsRef={orbitRef}
          savedTargetRef={savedTargetRef}
          hasInitializedRef={hasInitializedRef}
        />
      )}
    </>
  );
}

const RENDER_STYLE_OPTIONS: { id: RenderStyle3D; label: string; title: string }[] = [
  {
    id: 'simple',
    label: 'Semplice',
    title: 'Resa CAD leggera e nitida per il disegno tecnico',
  },
  {
    id: 'realistic',
    label: 'Realistico',
    title: 'Resa architettonica 100% offline: AgX, cielo fisico, IBL, PBR, ombre morbide e AO',
  },
];

const QUALITY_OPTIONS: { id: RenderQuality3D; label: string; title: string }[] = [
  { id: 'eco', label: 'Eco', title: 'Massima fluidità: DPR 1x, ombre e antialias disattivati' },
  { id: 'normal', label: 'Normale', title: 'Bilanciato (default): ombre morbide 1024px, DPR fino a 1.25x' },
  { id: 'high', label: 'Alta', title: 'Alta definizione: ombre 2048px, DPR fino a 1.5x' },
];

const ROOF_MODE_OPTIONS: { id: RoofMode3D; label: string; title: string }[] = [
  { id: 'auto', label: 'Auto', title: 'Auto: nascosto in Orbit, visibile in Prima Persona' },
  { id: 'on', label: 'ON', title: 'Mostra sempre tetto, soffitti e ambiente esterno' },
  { id: 'off', label: 'OFF', title: 'Nascondi sempre tetto e soffitti' },
];

export function Scene3D() {
  const floors = useProjectStore((s) => s.project.floors);
  const heatingLayerVisible = useProjectStore((s) => s.project.layers.heating.visible);
  const toggleLayerVisibility = useProjectStore((s) => s.toggleLayerVisibility);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const activeFloor = useMemo(
    () => floors.find((f) => f.id === activeFloorId) ?? floors[0]!,
    [floors, activeFloorId],
  );

  const hasFloorplan = activeFloor.floorplan.dataUrl !== null;
  const totalWalls = useMemo(
    () => floors.reduce((acc, f) => acc + f.walls.length, 0),
    [floors],
  );
  const totalRooms = useMemo(
    () => floors.reduce((acc, f) => acc + f.rooms.length, 0),
    [floors],
  );
  const hasMultipleFloors = floors.length > 1;

  const selection = useUiStore((s) => s.selection);
  const setSelection = useUiStore((s) => s.setSelection);
  const xrayEnabled = useUiStore((s) => s.xrayEnabled);
  const setXrayEnabled = useUiStore((s) => s.setXrayEnabled);
  const xrayOpacity = useUiStore((s) => s.xrayOpacity);
  const setXrayOpacity = useUiStore((s) => s.setXrayOpacity);
  const xrayWireframe = useUiStore((s) => s.xrayWireframe);
  const setXrayWireframe = useUiStore((s) => s.setXrayWireframe);
  const showFloorplan3D = useUiStore((s) => s.showFloorplan3D);
  const setShowFloorplan3D = useUiStore((s) => s.setShowFloorplan3D);
  const showAllFloors3D = useUiStore((s) => s.showAllFloors3D);
  const setShowAllFloors3D = useUiStore((s) => s.setShowAllFloors3D);
  const transformMode3D = useUiStore((s) => s.transformMode3D);
  const setTransformMode3D = useUiStore((s) => s.setTransformMode3D);
  const checkFurnitureClashes = useUiStore((s) => s.checkFurnitureClashes);
  const setCheckFurnitureClashes = useUiStore((s) => s.setCheckFurnitureClashes);
  const showMepLabels3D = useUiStore((s) => s.showMepLabels3D);
  const setShowMepLabels3D = useUiStore((s) => s.setShowMepLabels3D);
  const highlightWallChases = useUiStore((s) => s.highlightWallChases);
  const setHighlightWallChases = useUiStore((s) => s.setHighlightWallChases);
  const showRadiant3D = useUiStore((s) => s.showRadiant3D);
  const setShowRadiant3D = useUiStore((s) => s.setShowRadiant3D);
  const renderQuality = useUiStore((s) => s.renderQuality);
  const setRenderQuality = useUiStore((s) => s.setRenderQuality);
  const renderQuality3D = useUiStore((s) => s.renderQuality3D);
  const setRenderQuality3D = useUiStore((s) => s.setRenderQuality3D);
  const roofMode3D = useUiStore((s) => s.roofMode3D);
  const setRoofMode3D = useUiStore((s) => s.setRoofMode3D);
  const renderMode3D = useUiStore((s) => s.renderMode3D);
  const setRenderMode3D = useUiStore((s) => s.setRenderMode3D);
  const renderSunTimeHours = useUiStore((s) => s.renderSunTimeHours);
  const setRenderSunTimeHours = useUiStore((s) => s.setRenderSunTimeHours);
  const renderIndoorLights = useUiStore((s) => s.renderIndoorLights);
  const setRenderIndoorLights = useUiStore((s) => s.setRenderIndoorLights);
  const activeConfigName = useUiStore(
    (s) => s.configurations.find((c) => c.id === s.activeConfigId)?.name,
  );
  const notify = useUiStore((s) => s.notify);
  const walkMode3D = useUiStore((s) => s.walkMode3D);
  const presentationMode = useUiStore((s) => s.presentationMode);
  const setActiveFloorId = useUiStore((s) => s.setActiveFloorId);
  const setActiveSavedViewId = useUiStore((s) => s.setActiveSavedViewId);
  const enterWalkMode3D = useUiStore((s) => s.enterWalkMode3D);
  const exitWalkMode3D = useUiStore((s) => s.exitWalkMode3D);
  const hoveredDoorId = useUiStore((s) => s.hoveredDoorId);
  const hoveredDoorOpen = useUiStore((s) =>
    s.hoveredDoorId ? Boolean(s.openDoorIds[s.hoveredDoorId]) : false,
  );
  const toggleWalkDoor = useUiStore((s) => s.toggleWalkDoor);
  const triggerResetCamera3D = useUiStore((s) => s.triggerResetCamera3D);

  const hoveredDoorLabel = useMemo(() => {
    if (!hoveredDoorId) return 'porta';
    for (const floor of floors) {
      const found = floor.openings.find((op) => op.id === hoveredDoorId);
      if (found) return getInteractiveDoorLabel(found);
    }
    return 'porta';
  }, [floors, hoveredDoorId]);

  const captureRef = useRef<(() => string | null) | null>(null);
  const cameraBridgeRef = useRef<CameraBridgeApi | null>(null);
  const isTakingSnapshotRef = useRef(false);

  const handleApplySavedView = useCallback(
    (view: SavedView3D, options?: { instant?: boolean }) => {
      if (view.floorId === 'all') {
        setShowAllFloors3D(true);
      } else if (view.floorId) {
        const exists = floors.some((f) => f.id === view.floorId);
        if (exists) {
          setShowAllFloors3D(false);
          setActiveFloorId(view.floorId);
        }
      }
      if (view.renderQuality) {
        setRenderQuality(view.renderQuality);
      }
      if (typeof view.timeOfDay === 'number') {
        setRenderSunTimeHours(view.timeOfDay);
      }
      if (typeof view.lightsOn === 'boolean') {
        setRenderIndoorLights(view.lightsOn);
      }
      setActiveSavedViewId(view.id);
      cameraBridgeRef.current?.applyView(
        {
          position: view.position,
          target: view.target,
          fov: view.fov,
        },
        options,
      );
    },
    [
      floors,
      setShowAllFloors3D,
      setActiveFloorId,
      setRenderQuality,
      setRenderSunTimeHours,
      setRenderIndoorLights,
      setActiveSavedViewId,
    ],
  );
  const [walkLocked, setWalkLocked] = useState(false);
  const [walkFootZCm, setWalkFootZCm] = useState(0);

  const handleWalkLockChange = useCallback((locked: boolean) => {
    setWalkLocked(locked);
  }, []);
  const handleWalkElevationChange = useCallback((footZCm: number) => {
    setWalkFootZCm(Math.round(footZCm));
  }, []);

  const handleCapturePng = useCallback(async () => {
    const capture = captureRef.current;
    if (!capture) return;
    try {
      const dataUrl = capture();
      if (!dataUrl) {
        notify('Impossibile acquisire lo scatto PNG.', 'error');
        return;
      }
      // Release pointer lock before opening native Tauri save dialog so cursor stays usable without exiting Walk mode
      if (isTauriRuntime() && document.pointerLockElement) {
        isTakingSnapshotRef.current = true;
        document.exitPointerLock();
      }
      const fileName = buildRenderSnapshotFileName(activeConfigName);
      const saved = await savePngDataUrl(dataUrl, fileName);
      if (saved) {
        notify(`Foto PNG HD salvata (${fileName})`);
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Errore nel salvataggio dello scatto PNG.',
        'error',
      );
    } finally {
      isTakingSnapshotRef.current = false;
    }
  }, [activeConfigName, notify]);

  useEffect(() => {
    if (!walkMode3D) setWalkLocked(false);
  }, [walkMode3D]);

  useEffect(() => {
    if (!walkMode3D) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'KeyP' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      e.preventDefault();
      void handleCapturePng();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [walkMode3D, handleCapturePng]);

  const radiantActive3D = showRadiant3D && heatingLayerVisible;
  const handleToggleRadiant3D = () => {
    if (radiantActive3D) {
      setShowRadiant3D(false);
    } else {
      if (!heatingLayerVisible) toggleLayerVisibility('heating');
      setShowRadiant3D(true);
    }
  };

  const handleSelectQuality = (next: RenderQuality3D) => {
    const prevAntialias = renderQuality3D !== 'eco';
    const nextAntialias = next !== 'eco';
    if (prevAntialias !== nextAntialias) {
      clearPbrTextureCache();
    }
    setRenderQuality3D(next);
  };

  const isRealistic = renderQuality === 'realistic';
  const canvasDpr: number | [number, number] =
    renderQuality3D === 'eco'
      ? 1
      : isRealistic || renderQuality3D === 'high'
        ? [1, 1.5]
        : [1, 1.25];
  const antialias = renderQuality3D !== 'eco';
  const shadowsEnabled = isRealistic || renderQuality3D !== 'eco';

  return (
    <div
      id="kantier-3d-viewport"
      className="relative h-full w-full overflow-hidden bg-[#EAE8E1] select-none"
      onPointerDownCapture={(e) => {
        if (e.button === 2) {
          markRightPointerDown3D(e.clientX, e.clientY);
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (useUiStore.getState().walkMode3D) return;
        if (consumeMeshContextHandled3D()) return;
        if (!isRightClickCrisp3D(e.clientX, e.clientY)) return;
        useUiStore.getState().openContextMenu({
          x: e.clientX,
          y: e.clientY,
          target: null,
          source: '3d',
        });
      }}
    >
      {presentationMode ? (
        <>
          <PresentationHud onApplySavedView={handleApplySavedView} />

          {/* Keep sight dot & interactive door prompt active when client walks inside Presentation Mode */}
          {walkMode3D && walkLocked && (
            <div
              className={`pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border transition-all duration-150 ${
                hoveredDoorId
                  ? 'h-2.5 w-2.5 border-white bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)] ring-2 ring-sky-400/50'
                  : 'h-1.5 w-1.5 border-white bg-ink-primary/80 shadow-sm'
              }`}
            />
          )}
          {walkMode3D && hoveredDoorId && (
            <div className="absolute bottom-20 left-1/2 z-30 -translate-x-1/2">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleWalkDoor(hoveredDoorId);
                }}
                className="flex items-center gap-2 rounded-full border border-sky-400/85 bg-ink-primary/92 px-3.5 py-1.5 text-xs font-medium text-white shadow-md backdrop-blur-[2px] transition-colors hover:bg-sky-700"
              >
                <kbd className="rounded-sm border border-white/30 bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-sky-200">
                  E
                </kbd>
                {hoveredDoorOpen ? (
                  <DoorClosed className="h-3.5 w-3.5 text-sky-300" />
                ) : (
                  <DoorOpen className="h-3.5 w-3.5 text-sky-300" />
                )}
                <span>
                  {hoveredDoorOpen ? 'Chiudi' : 'Apri'} {hoveredDoorLabel}
                </span>
              </button>
            </div>
          )}
        </>
      ) : walkMode3D ? (
        <>
          {/* Minimal First-Person Exit, Quality & Snapshot Controls */}
          <div
            className="absolute right-3 top-3 z-30 flex flex-wrap items-center gap-1.5"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {/* Semplice | Realistico Segmented Switch in Walk Mode */}
            <div
              className="flex items-center rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 p-0.5 shadow-sm"
              title="Qualità grafica 3D (Semplice / Realistico)"
            >
              {RENDER_STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRenderQuality(opt.id);
                  }}
                  title={opt.title}
                  className={`rounded-sm px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    renderQuality === opt.id
                      ? 'bg-ink-primary text-white'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {isRealistic && (
              <>
                <div
                  className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 px-2 py-0.5 shadow-sm"
                  title="Ora del giorno: regola posizione del sole, colore del cielo e luci"
                >
                  {renderSunTimeHours >= 20 ? (
                    <Moon className="h-3.5 w-3.5 text-indigo-600" />
                  ) : (
                    <Sun className="h-3.5 w-3.5 text-amber-600" />
                  )}
                  <input
                    type="range"
                    min={6}
                    max={21.5}
                    step={0.25}
                    value={renderSunTimeHours}
                    onChange={(e) => setRenderSunTimeHours(Number(e.target.value))}
                    aria-label="Ora del giorno"
                    className="w-20 accent-amber-600"
                  />
                  <span className="w-9 text-right font-mono text-[10px] font-semibold text-ink-primary tabular-nums">
                    {formatSunTime(renderSunTimeHours)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRenderIndoorLights(!renderIndoorLights);
                  }}
                  title="Accendi/Spegni le luci interne calde (~2900K) sui punti luce"
                  className={`flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] font-medium shadow-sm transition-colors ${
                    renderIndoorLights
                      ? 'border-amber-400 bg-amber-50/95 text-amber-800'
                      : 'border-canvas-borderStrong bg-canvas-surface/95 text-ink-muted hover:text-ink-primary'
                  }`}
                >
                  <Lightbulb className="h-3.5 w-3.5" />
                  <span>Luci</span>
                </button>
              </>
            )}

            <span className="rounded-sm border border-canvas-borderStrong bg-canvas-surface/90 px-2 py-1 font-mono text-[10px] text-ink-primary shadow-sm">
              Quota Z: {(walkFootZCm / 100).toFixed(2)} m
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handleCapturePng();
              }}
              title="Scatta foto PNG ad alta risoluzione (tasto P)"
              className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 px-2.5 py-1 text-[11px] font-medium text-ink-primary shadow-sm hover:bg-canvas-panel transition-colors"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Scatta PNG</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                exitWalkMode3D();
              }}
              className="flex items-center gap-1.5 rounded-sm border border-ink-primary bg-ink-primary px-2.5 py-1 text-[11px] font-medium text-white shadow-sm hover:opacity-90 transition-opacity"
            >
              <X className="h-3.5 w-3.5" />
              <span>Esci da Cammina (Esc)</span>
            </button>
          </div>

          {/* Minimal center sight dot when PointerLock is active */}
          {walkLocked && (
            <div
              className={`pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border transition-all duration-150 ${
                hoveredDoorId
                  ? 'h-2.5 w-2.5 border-white bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)] ring-2 ring-sky-400/50'
                  : 'h-1.5 w-1.5 border-white bg-ink-primary/80 shadow-sm'
              }`}
            />
          )}

          {/* Compact interactive door action button when targeting a door within 2.2 m */}
          {hoveredDoorId && (
            <div className="absolute bottom-14 left-1/2 z-30 -translate-x-1/2">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleWalkDoor(hoveredDoorId);
                }}
                className="flex items-center gap-2 rounded-sm border border-sky-400/85 bg-ink-primary/92 px-3.5 py-1.5 text-xs font-medium text-white shadow-md backdrop-blur-[2px] transition-colors hover:bg-sky-700"
              >
                <kbd className="rounded-sm border border-white/30 bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-sky-200">
                  E
                </kbd>
                {hoveredDoorOpen ? (
                  <DoorClosed className="h-3.5 w-3.5 text-sky-300" />
                ) : (
                  <DoorOpen className="h-3.5 w-3.5 text-sky-300" />
                )}
                <span>
                  {hoveredDoorOpen ? 'Chiudi' : 'Apri'} {hoveredDoorLabel}
                </span>
              </button>
            </div>
          )}

          {/* Clean bottom-center walk HUD */}
          <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-sm border border-canvas-borderStrong bg-canvas-surface/92 px-3.5 py-1.5 font-mono text-[11px] text-ink-primary shadow-sm">
            {walkLocked
              ? 'WASD / Frecce: muovi · Shift: veloce · Mouse: guarda · E / SX: apri/chiudi porta · P: scatta PNG · Esc: esci'
              : 'Clicca nella vista 3D per agganciare il mouse · WASD / Frecce: muovi · E: porta · P: scatta PNG · Esc: esci'}
          </div>
        </>
      ) : (
        /* Compact Industrial 3D Viewport Control Bar */
        <div className="absolute right-3 top-3 z-20 flex flex-wrap items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 px-2.5 py-1.5 shadow-sm">
          {/* First-Person Walkthrough Button */}
          <button
            type="button"
            onClick={enterWalkMode3D}
            title="Entra in modalità Prima Persona (cammina nella casa e sali le scale)"
            className="flex items-center gap-1.5 rounded-sm border border-ink-primary bg-ink-primary px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90 transition-opacity"
          >
            <Footprints className="h-3.5 w-3.5" />
            <span>Cammina</span>
          </button>

          {/* Integrated Offline Render Mode Toggle */}
          <button
            type="button"
            onClick={() => setRenderMode3D(!renderMode3D)}
            title="Attiva/Disattiva Modalità Render fotografica (nasconde overlay CAD, tetto ON e resa Realistica)"
            className={`flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              renderMode3D
                ? 'border-amber-600 bg-amber-600 text-white hover:bg-amber-700'
                : 'border-canvas-borderStrong bg-canvas-bg text-ink-primary hover:bg-canvas-panel'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Render</span>
          </button>

          {/* Compact Semplice | Realistico Segmented Control */}
          <div
            className="flex items-center rounded-sm border border-canvas-border bg-canvas-panel p-0.5"
            title="Qualità grafica 3D: Semplice (CAD veloce) o Realistico (PBR, cielo fisico, IBL, AO)"
          >
            {RENDER_STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRenderQuality(opt.id)}
                title={opt.title}
                className={`rounded-sm px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  renderQuality === opt.id
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Time of Day & Indoor Lights Controls (shared across Orbit Realistic & Render Mode) */}
          {isRealistic && (
            <>
              <div
                className="flex items-center gap-1.5 rounded-sm border border-canvas-border bg-canvas-panel px-2 py-0.5"
                title="Ora del giorno: regola posizione del sole, colore del cielo e intensità"
              >
                {renderSunTimeHours >= 20 ? (
                  <Moon className="h-3.5 w-3.5 text-indigo-600" />
                ) : (
                  <Sun className="h-3.5 w-3.5 text-amber-600" />
                )}
                <input
                  type="range"
                  min={6}
                  max={21.5}
                  step={0.25}
                  value={renderSunTimeHours}
                  onChange={(e) => setRenderSunTimeHours(Number(e.target.value))}
                  aria-label="Ora del giorno"
                  className="w-20 accent-amber-600"
                />
                <span className="w-9 text-right font-mono text-[10px] font-semibold text-ink-primary tabular-nums">
                  {formatSunTime(renderSunTimeHours)}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setRenderIndoorLights(!renderIndoorLights)}
                title="Accendi/Spegni le luci interne reali (~2900K) sui punti luce"
                className={`flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] font-medium transition-colors ${
                  renderIndoorLights
                    ? 'border-amber-400 bg-amber-50 text-amber-800'
                    : 'border-canvas-border bg-canvas-surface text-ink-muted hover:text-ink-primary'
                }`}
              >
                <Lightbulb className="h-3.5 w-3.5" />
                <span>Luci interne</span>
              </button>
            </>
          )}

          {/* Saved 3D Views & Batch HD Snapshot Popover */}
          <SavedViewsPopover
            cameraBridgeRef={cameraBridgeRef}
            captureRef={captureRef}
            onApplySavedView={handleApplySavedView}
          />

          {/* HD PNG Snapshot Button */}
          <button
            type="button"
            onClick={() => void handleCapturePng()}
            title="Scatta foto PNG ad alta risoluzione della vista 3D corrente"
            className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2 py-1 text-[11px] font-medium text-ink-primary hover:bg-canvas-panel transition-colors"
          >
            <Camera className="h-3.5 w-3.5" />
            <span>Scatta PNG</span>
          </button>

          {/* Multi-floor visibility switcher */}
          {hasMultipleFloors && !renderMode3D && (
            <div className="flex items-center bg-canvas-panel p-0.5 rounded-sm border border-canvas-border">
              <button
                type="button"
                onClick={() => setShowAllFloors3D(true)}
                title="Mostra tutti i piani impilati in 3D"
                className={`flex items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  showAllFloors3D
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <Layers2 className="h-3 w-3" />
                <span>Casa intera</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAllFloors3D(false)}
                title="Isola solo il piano attivo in 3D"
                className={`rounded-sm px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  !showAllFloors3D
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                Solo piano attivo
              </button>
            </div>
          )}

          {/* Roof & Ceilings Visibility Mode: Auto | ON | OFF */}
          {!renderMode3D && (
            <div
              className="flex items-center bg-canvas-panel p-0.5 rounded-sm border border-canvas-border"
              title="Visibilità tetto a falde, soffitti e ambiente esterno"
            >
              <span className="flex items-center gap-1 px-1.5 font-mono text-[10px] text-ink-muted">
                <Home className="h-3 w-3" />
                <span>Tetto:</span>
              </span>
              {ROOF_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRoofMode3D(opt.id)}
                  title={opt.title}
                  className={`rounded-sm px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                    roofMode3D === opt.id
                      ? 'bg-ink-primary text-white'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {!renderMode3D && (
            <button
              type="button"
              onClick={() => setXrayEnabled(!xrayEnabled)}
              title="Attiva/Disattiva modalità Raggi X (muri semitrasparenti + spigoli)"
              className={`flex items-center gap-1.5 rounded-sm border px-2 py-1 text-[11px] font-medium transition-colors ${
                xrayEnabled
                  ? 'border-ink-primary bg-ink-primary text-white'
                  : 'border-canvas-border bg-canvas-bg text-ink-primary hover:bg-canvas-panel'
              }`}
            >
              <ScanEye className="h-3.5 w-3.5" />
              <span>Raggi X</span>
            </button>
          )}

          {!renderMode3D && xrayEnabled && (
            <>
              <div className="flex items-center gap-1.5 px-1">
                <span className="font-mono text-[10px] text-ink-secondary">Opacità</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={xrayOpacity}
                  onChange={(e) => setXrayOpacity(Number(e.target.value))}
                  aria-label="Opacità Raggi X"
                  className="w-16 accent-ink-primary"
                />
                <span className="w-7 text-right font-mono text-[10px] font-semibold text-ink-primary tabular-nums">
                  {Math.round(xrayOpacity * 100)}%
                </span>
              </div>

              <button
                type="button"
                onClick={() => setXrayWireframe(!xrayWireframe)}
                title="Mostra/Nascondi reticolo wireframe sulle facce"
                className={`flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] transition-colors ${
                  xrayWireframe
                    ? 'border-ink-primary bg-canvas-panel font-medium text-ink-primary'
                    : 'border-canvas-border bg-canvas-surface text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <Grid3x3 className="h-3 w-3" />
                <span>Wireframe</span>
              </button>
            </>
          )}

          {!renderMode3D && hasFloorplan && (
            <button
              type="button"
              onClick={() => setShowFloorplan3D(!showFloorplan3D)}
              title="Proietta la planimetria 2D del piano attivo sul pavimento 3D"
              className={`flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] transition-colors ${
                showFloorplan3D
                  ? 'border-canvas-borderStrong bg-canvas-panel font-medium text-ink-primary'
                  : 'border-canvas-border bg-canvas-surface text-ink-muted hover:text-ink-primary'
              }`}
            >
              <MapIcon className="h-3 w-3" />
              <span>Planimetria</span>
            </button>
          )}

          {/* TransformControls mode toggle when a furniture item is selected */}
          {selection?.kind === 'furniture' && (
            <div className="flex items-center bg-canvas-panel p-0.5 rounded-sm border border-canvas-border">
              <button
                type="button"
                onClick={() => setTransformMode3D('translate')}
                title="Sposta arredo in 3D"
                className={`flex items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  transformMode3D === 'translate'
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <Move className="h-3 w-3" />
                <span>Sposta</span>
              </button>
              <button
                type="button"
                onClick={() => setTransformMode3D('rotate')}
                title="Ruota arredo in 3D"
                className={`flex items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  transformMode3D === 'rotate'
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <RotateCw className="h-3 w-3" />
                <span>Ruota</span>
              </button>
            </div>
          )}

          {!renderMode3D && (
            <button
              type="button"
              onClick={handleToggleRadiant3D}
              title="Mostra/Nascondi le serpentine del riscaldamento a pavimento in 3D (OFF di default per massime prestazioni)"
              className={`flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] transition-colors ${
                radiantActive3D
                  ? 'border-orange-400 bg-orange-50 font-medium text-orange-700'
                  : 'border-canvas-border bg-canvas-surface text-ink-muted hover:text-ink-primary'
              }`}
            >
              <Flame className="h-3 w-3" />
              <span>Radiante: {radiantActive3D ? 'ON' : 'OFF'}</span>
            </button>
          )}

          {/* 3D GPU Render Quality Switcher: Eco | Normale | Alta */}
          <div
            className="flex items-center bg-canvas-panel p-0.5 rounded-sm border border-canvas-border"
            title="Qualità rendering 3D"
          >
            <span className="flex items-center gap-1 px-1.5 font-mono text-[10px] text-ink-muted">
              <Gauge className="h-3 w-3" />
            </span>
            {QUALITY_OPTIONS.map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => handleSelectQuality(q.id)}
                title={q.title}
                className={`rounded-sm px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                  renderQuality3D === q.id
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>

          {!renderMode3D && (
            <>
              <button
                type="button"
                onClick={() => setHighlightWallChases(!highlightWallChases)}
                title="Evidenzia tracce da scavare a muro (arancio) vs corrugati a pavimento (blu) e LAN (ciano)"
                className={`flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] transition-colors ${
                  highlightWallChases
                    ? 'border-orange-500 bg-orange-50 font-semibold text-orange-700'
                    : 'border-canvas-border bg-canvas-surface text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <Zap className="h-3 w-3" />
                <span>Tracce muro</span>
              </button>

              <button
                type="button"
                onClick={() => setShowMepLabels3D(!showMepLabels3D)}
                title="Mostra etichette quota Z e circuito al passaggio del mouse o selezione"
                className={`flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] transition-colors ${
                  showMepLabels3D
                    ? 'border-canvas-borderStrong bg-canvas-panel font-medium text-ink-primary'
                    : 'border-canvas-border bg-canvas-surface text-ink-muted hover:text-ink-primary'
                }`}
              >
                <Tag className="h-3 w-3" />
                <span>Etichette Z</span>
              </button>

              <button
                type="button"
                onClick={() => setCheckFurnitureClashes(!checkFurnitureClashes)}
                title="Evidenzia interferenze tra arredi, impianti e porte"
                className={`flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] transition-colors ${
                  checkFurnitureClashes
                    ? 'border-amber-400 bg-amber-50 font-medium text-status-warn'
                    : 'border-canvas-border bg-canvas-surface text-ink-muted hover:text-ink-primary'
                }`}
              >
                <ShieldAlert className="h-3 w-3" />
                <span>Clash</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={triggerResetCamera3D}
            title="Reimposta camera isometrica sul progetto"
            className="flex items-center gap-1 rounded-sm border border-canvas-border bg-canvas-bg px-2 py-1 text-[11px] text-ink-primary hover:bg-canvas-panel transition-colors"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Isometrica</span>
          </button>
        </div>
      )}

      {!walkMode3D && !presentationMode && totalWalls === 0 && totalRooms === 0 && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-20 rounded-sm border border-canvas-border bg-canvas-surface/90 px-3 py-1.5 text-[11px] text-ink-secondary">
          Disegna muri o stanze nella vista <span className="font-mono font-semibold text-ink-primary">2D</span> o <span className="font-mono font-semibold text-ink-primary">Split</span> per vederli estrusi in tempo reale.
        </div>
      )}

      {!walkMode3D && !presentationMode && (
        <div className="pointer-events-none absolute bottom-3 right-3 z-20 rounded-sm border border-canvas-border bg-canvas-surface/85 px-2.5 py-1 font-mono text-[10px] text-ink-secondary">
          Tasto SX: Orbita · Tasto DX: Pan · Rotella: Zoom
        </div>
      )}

      <Canvas
        key={antialias ? 'gpu_aa' : 'gpu_eco'}
        frameloop="demand"
        shadows={shadowsEnabled ? 'soft' : false}
        dpr={canvasDpr}
        gl={{
          powerPreference: 'high-performance',
          antialias,
          preserveDrawingBuffer: false,
        }}
        camera={{ fov: 42, near: 0.05, far: 250, position: [14, 11, 14] }}
        onPointerMissed={() => {
          const ui = useUiStore.getState();
          if (!ui.walkMode3D && !ui.presentationMode) setSelection(null);
        }}
      >
        <ArchitecturalSceneContent
          onWalkLockChange={handleWalkLockChange}
          onWalkElevationChange={handleWalkElevationChange}
          captureRef={captureRef}
          cameraBridgeRef={cameraBridgeRef}
          isTakingSnapshotRef={isTakingSnapshotRef}
        />
      </Canvas>
    </div>
  );
}
