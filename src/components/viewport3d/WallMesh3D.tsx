import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import type { ConstructionPhase, Opening, PhaseViewMode, Wall } from '@/types/project';
import { resolveOpeningEffectivePhase } from '@/engine/constructionPhase';
import {
  CM_TO_M,
  buildWallGeometry,
  getInteractiveDoorKind,
  getWallTransform3D,
  hasPerFaceWallFinish,
} from '@/engine/wallExtrusion';
import type { WallJoinResult } from '@/engine/wallJoins';
import {
  getPbrMaterialSpec,
  getWallFaceFinishPbrSpec,
} from '@/engine/pbrMaterials';
import { useUiStore } from '@/store/useUiStore';
import { isRightClickCrisp3D, markMeshContextHandled3D } from '@/services/editorActions';

const NOOP_RAYCAST = () => {};
const DOOR_ANIM_DURATION_S = 0.5;
const DOOR_ANIM_EPS = 0.002;
const HINGED_OPEN_RAD = (92 * Math.PI) / 180;
const GARAGE_OPEN_RAD = (88 * Math.PI) / 180;

const walkRaycastWallGroups = new Set<THREE.Object3D>();

export function getWalkRaycastTargets(): THREE.Object3D[] {
  return Array.from(walkRaycastWallGroups);
}

interface DoorAnimState {
  progress: number;
  from: number;
  to: number;
  elapsed: number;
  duration: number;
  active: boolean;
  lastTs: number;
}

interface OpeningMesh3DProps {
  opening: Opening;
  wallThicknessM: number;
  selected: boolean;
  xrayEnabled: boolean;
  effectiveOpacity: number;
  comparativePhase?: ConstructionPhase | null;
  onSelect: (id: string) => void;
}

const OpeningMesh3D = memo(function OpeningMesh3D({
  opening,
  wallThicknessM,
  selected,
  xrayEnabled,
  effectiveOpacity,
  comparativePhase,
  onSelect,
}: OpeningMesh3DProps) {
  const renderRealistic = useUiStore((s) => s.renderQuality === 'realistic');
  const walkMode3D = useUiStore((s) => s.walkMode3D);
  const isOpen = useUiStore((s) => Boolean(s.openDoorIds[opening.id]));
  const isHovered = useUiStore((s) => s.hoveredDoorId === opening.id);
  const invalidate = useThree((s) => s.invalidate);

  const centerU = opening.offsetFromStart * CM_TO_M;
  const widthM = opening.width * CM_TO_M;
  const heightM = opening.height * CM_TO_M;
  const sillM = opening.sillHeight * CM_TO_M;

  const doorKind = getInteractiveDoorKind(opening);
  const isInteractiveDoor = doorKind !== null;
  const showInteractiveHighlight = walkMode3D && isInteractiveDoor && isHovered;

  const frameThickness = 0.045;
  const frameDepth = Math.max(0.06, wallThicknessM + 0.014);
  const frameColor = showInteractiveHighlight
    ? '#0EA5E9'
    : selected
      ? '#0284C7'
      : comparativePhase === 'demolish'
        ? '#CA8A04'
        : comparativePhase === 'new'
          ? '#DC2626'
          : '#3F423E';
  const phaseOpacityMul =
    comparativePhase === 'demolish' ? 0.65 : comparativePhase === 'new' ? 0.85 : 1;
  const resolvedOpOpacity = Math.min(effectiveOpacity, phaseOpacityMul);
  const isTransparent = xrayEnabled || resolvedOpOpacity < 0.99;
  const frameOpacity = xrayEnabled ? Math.max(0.35, resolvedOpOpacity) : resolvedOpOpacity;

  const isDoor = opening.type === 'door' || opening.type === 'french_door';
  const hasGlass = opening.type === 'window' || opening.type === 'french_door';

  const hingeLeft =
    opening.swingDirection === 'left_in' || opening.swingDirection === 'left_out';
  const swingIn =
    opening.swingDirection === 'left_in' || opening.swingDirection === 'right_in';

  // Verified non-mirrored 3D pivot matching 2D Canvas swing arc:
  // Local +X = along wall start->end, Local +Z = 2D swingIn side
  const hingeLocalX = hingeLeft ? -widthM / 2 + frameThickness : widthM / 2 - frameThickness;
  const hingeLocalZ = swingIn ? wallThicknessM / 2 : -wallThicknessM / 2;
  const leafWidthM = Math.max(0.2, widthM - frameThickness * 2);
  const leafHeightM = Math.max(0.3, heightM - frameThickness);
  const leafThicknessM = 0.04;
  const halfLeafWidthM = Math.max(0.2, leafWidthM / 2 - 0.004);
  const leafClosedZ = swingIn ? -leafThicknessM / 2 : leafThicknessM / 2;
  const ajarRad = (32 * Math.PI) / 180;

  let leafRotY = 0;
  if (hingeLeft && swingIn) leafRotY = -ajarRad;
  if (hingeLeft && !swingIn) leafRotY = ajarRad;
  if (!hingeLeft && swingIn) leafRotY = ajarRad;
  if (!hingeLeft && !swingIn) leafRotY = -ajarRad;

  const openSign =
    (hingeLeft && swingIn) || (!hingeLeft && !swingIn) ? -1 : 1;
  const inwardDir = swingIn ? 1 : -1;
  const slideDir = hingeLeft ? -1 : 1;
  const garageLiftExtraM = Math.max(0, Math.min(0.18, 2.2 - leafHeightM));

  const singlePivotRef = useRef<THREE.Group>(null);
  const doubleLeftPivotRef = useRef<THREE.Group>(null);
  const doubleRightPivotRef = useRef<THREE.Group>(null);
  const slidingLeafRef = useRef<THREE.Group>(null);
  const garagePivotRef = useRef<THREE.Group>(null);

  const animRef = useRef<DoorAnimState>({
    progress: 0,
    from: 0,
    to: 0,
    elapsed: 0,
    duration: DOOR_ANIM_DURATION_S,
    active: false,
    lastTs: 0,
  });
  const prevWalkRef = useRef(walkMode3D);

  const applyDoorProgress = useCallback(
    (p: number) => {
      if (doorKind === 'hinged_single' && singlePivotRef.current) {
        singlePivotRef.current.rotation.y = openSign * HINGED_OPEN_RAD * p;
      } else if (doorKind === 'hinged_double') {
        if (doubleLeftPivotRef.current) {
          doubleLeftPivotRef.current.rotation.y = -inwardDir * HINGED_OPEN_RAD * p;
        }
        if (doubleRightPivotRef.current) {
          doubleRightPivotRef.current.rotation.y = inwardDir * HINGED_OPEN_RAD * p;
        }
      } else if (doorKind === 'sliding' && slidingLeafRef.current) {
        slidingLeafRef.current.position.x = slideDir * leafWidthM * 0.85 * p;
      } else if (doorKind === 'garage' && garagePivotRef.current) {
        garagePivotRef.current.position.y = garageLiftExtraM * p;
        garagePivotRef.current.position.z = inwardDir * 0.08 * p;
        garagePivotRef.current.rotation.x = -inwardDir * GARAGE_OPEN_RAD * p;
      }
    },
    [doorKind, openSign, inwardDir, slideDir, leafWidthM, garageLiftExtraM],
  );

  // Sync door leaf transform on Walk entry/exit or open-state toggle
  useLayoutEffect(() => {
    const anim = animRef.current;
    if (!walkMode3D || !isInteractiveDoor) {
      anim.progress = 0;
      anim.from = 0;
      anim.to = 0;
      anim.elapsed = 0;
      anim.active = false;
      prevWalkRef.current = walkMode3D;
      return;
    }

    const target = isOpen ? 1 : 0;
    if (!prevWalkRef.current) {
      prevWalkRef.current = true;
      anim.progress = target;
      anim.from = target;
      anim.to = target;
      anim.elapsed = 0;
      anim.active = false;
      applyDoorProgress(target);
      invalidate();
      return;
    }

    if (Math.abs(anim.progress - target) > DOOR_ANIM_EPS) {
      anim.from = anim.progress;
      anim.to = target;
      anim.elapsed = 0;
      anim.duration =
        DOOR_ANIM_DURATION_S * Math.max(0.25, Math.abs(target - anim.progress));
      anim.active = true;
      anim.lastTs = performance.now();
      invalidate();
    } else {
      anim.progress = target;
      anim.active = false;
      applyDoorProgress(target);
    }
  }, [walkMode3D, isOpen, isInteractiveDoor, applyDoorProgress, invalidate]);

  // Wake a single demand frame when hover highlight toggles
  useEffect(() => {
    if (walkMode3D && isInteractiveDoor) {
      invalidate();
    }
  }, [walkMode3D, isInteractiveDoor, showInteractiveHighlight, invalidate]);

  useFrame(() => {
    const anim = animRef.current;
    if (!walkMode3D || !anim.active) return;

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - anim.lastTs) / 1000));
    anim.lastTs = now;
    anim.elapsed += dt;

    const u = Math.min(1, anim.elapsed / anim.duration);
    const eased = 1 - Math.pow(1 - u, 3); // easeOutCubic
    const next = anim.from + (anim.to - anim.from) * eased;

    if (u >= 1 || Math.abs(next - anim.to) <= DOOR_ANIM_EPS) {
      anim.progress = anim.to;
      anim.active = false;
      applyDoorProgress(anim.to);
      // Do NOT call invalidate(): this frame renders the exact snapped end state -> 0 FPS at rest
      return;
    }

    anim.progress = next;
    applyDoorProgress(next);
    invalidate();
  });

  // Lazily build & explicitly dispose hover highlight EdgesGeometry
  const highlightEdgesGeometry = useMemo(() => {
    if (!showInteractiveHighlight) return null;
    const box = new THREE.BoxGeometry(
      widthM + 0.014,
      heightM + 0.014,
      frameDepth + 0.018,
    );
    const edges = new THREE.EdgesGeometry(box, 15);
    box.dispose();
    return edges;
  }, [showInteractiveHighlight, widthM, heightM, frameDepth]);

  useEffect(() => {
    return () => {
      highlightEdgesGeometry?.dispose();
    };
  }, [highlightEdgesGeometry]);

  const interactiveUserData = useMemo(
    () => (isInteractiveDoor ? { interactiveDoorId: opening.id } : undefined),
    [isInteractiveDoor, opening.id],
  );

  const highlightEmissive = showInteractiveHighlight ? '#0EA5E9' : '#000000';
  const highlightEmissiveIntensity = showInteractiveHighlight ? 0.2 : 0;

  const leafBaseColor = selected
    ? '#38BDF8'
    : doorKind === 'garage'
      ? '#7C8289'
      : hasGlass
        ? '#D6D3CB'
        : '#C4B7A3';

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (useUiStore.getState().walkMode3D) return;
    e.stopPropagation();
    onSelect(opening.id);
  };

  const handleContextMenu = (e: ThreeEvent<MouseEvent>) => {
    if (useUiStore.getState().walkMode3D) return;
    e.stopPropagation();
    e.nativeEvent.preventDefault();
    if (!isRightClickCrisp3D(e.nativeEvent.clientX, e.nativeEvent.clientY)) return;
    markMeshContextHandled3D();
    onSelect(opening.id);
    useUiStore.getState().openContextMenu({
      x: e.nativeEvent.clientX,
      y: e.nativeEvent.clientY,
      target: { kind: 'opening', id: opening.id },
      source: '3d',
    });
  };

  return (
    <group position={[centerU, sillM, 0]} onClick={handleClick} onContextMenu={handleContextMenu}>
      {/* Left jamb */}
      <mesh
        position={[-widthM / 2 + frameThickness / 2, heightM / 2, 0]}
        userData={interactiveUserData}
      >
        <boxGeometry args={[frameThickness, heightM, frameDepth]} />
        <meshStandardMaterial
          color={frameColor}
          emissive={highlightEmissive}
          emissiveIntensity={highlightEmissiveIntensity}
          roughness={0.75}
          metalness={0.05}
          transparent={isTransparent}
          opacity={frameOpacity}
          depthWrite={!isTransparent}
        />
      </mesh>

      {/* Right jamb */}
      <mesh
        position={[widthM / 2 - frameThickness / 2, heightM / 2, 0]}
        userData={interactiveUserData}
      >
        <boxGeometry args={[frameThickness, heightM, frameDepth]} />
        <meshStandardMaterial
          color={frameColor}
          emissive={highlightEmissive}
          emissiveIntensity={highlightEmissiveIntensity}
          roughness={0.75}
          metalness={0.05}
          transparent={isTransparent}
          opacity={frameOpacity}
          depthWrite={!isTransparent}
        />
      </mesh>

      {/* Top lintel frame */}
      <mesh
        position={[0, heightM - frameThickness / 2, 0]}
        userData={interactiveUserData}
      >
        <boxGeometry args={[widthM, frameThickness, frameDepth]} />
        <meshStandardMaterial
          color={frameColor}
          emissive={highlightEmissive}
          emissiveIntensity={highlightEmissiveIntensity}
          roughness={0.75}
          metalness={0.05}
          transparent={isTransparent}
          opacity={frameOpacity}
          depthWrite={!isTransparent}
        />
      </mesh>

      {/* Subtle architectural cyan edge highlight when targeted in Walk mode */}
      {highlightEdgesGeometry && (
        <lineSegments
          position={[0, heightM / 2, 0]}
          geometry={highlightEdgesGeometry}
          raycast={NOOP_RAYCAST}
        >
          <lineBasicMaterial
            color="#38BDF8"
            transparent
            opacity={0.95}
            depthWrite={false}
          />
        </lineSegments>
      )}

      {/* Bottom sill for windows */}
      {opening.type === 'window' && (
        <mesh position={[0, frameThickness / 2, 0]}>
          <boxGeometry args={[widthM + 0.04, frameThickness, frameDepth + 0.03]} />
          <meshStandardMaterial
            color={selected ? '#0284C7' : '#8A867C'}
            roughness={0.85}
            transparent={isTransparent}
            opacity={frameOpacity}
            depthWrite={!isTransparent}
          />
        </mesh>
      )}

      {/* Window architectural glass pane */}
      {opening.type === 'window' && (
        <mesh position={[0, heightM / 2, 0]}>
          <boxGeometry
            args={[
              Math.max(0.1, widthM - frameThickness * 2),
              Math.max(0.1, heightM - frameThickness * 2),
              0.016,
            ]}
          />
          {renderRealistic && !xrayEnabled ? (
            <meshPhysicalMaterial
              color={selected ? '#38BDF8' : '#D4E9F4'}
              roughness={0.06}
              metalness={0.05}
              ior={1.5}
              reflectivity={0.9}
              envMapIntensity={1.45}
              transparent
              opacity={0.25}
              depthWrite={false}
            />
          ) : (
            <meshStandardMaterial
              color={selected ? '#38BDF8' : '#BAE6FD'}
              roughness={0.15}
              metalness={0.1}
              transparent
              opacity={xrayEnabled ? 0.14 : 0.34}
              depthWrite={false}
            />
          )}
        </mesh>
      )}

      {/* Orbit mode: keep exact static ajar door / french-door leaf unchanged */}
      {!walkMode3D && isDoor && (
        <group position={[hingeLocalX, 0, hingeLocalZ]} rotation={[0, leafRotY, 0]}>
          <mesh
            position={[
              hingeLeft ? leafWidthM / 2 : -leafWidthM / 2,
              leafHeightM / 2,
              0,
            ]}
            castShadow={!isTransparent}
          >
            <boxGeometry args={[leafWidthM, leafHeightM, leafThicknessM]} />
            <meshStandardMaterial
              color={
                selected
                  ? '#38BDF8'
                  : hasGlass
                    ? '#D6D3CB'
                    : '#C4B7A3'
              }
              roughness={0.7}
              transparent={isTransparent}
              opacity={xrayEnabled ? Math.max(0.2, effectiveOpacity) : effectiveOpacity}
              depthWrite={!isTransparent}
            />
          </mesh>

          {/* French door glass insert */}
          {hasGlass && (
            <mesh
              position={[
                hingeLeft ? leafWidthM / 2 : -leafWidthM / 2,
                leafHeightM * 0.56,
                0,
              ]}
            >
              <boxGeometry
                args={[
                  Math.max(0.1, leafWidthM * 0.72),
                  Math.max(0.2, leafHeightM * 0.68),
                  leafThicknessM + 0.004,
                ]}
              />
              {renderRealistic && !xrayEnabled ? (
                <meshPhysicalMaterial
                  color="#D4E9F4"
                  roughness={0.06}
                  metalness={0.05}
                  ior={1.5}
                  reflectivity={0.9}
                  envMapIntensity={1.45}
                  transparent
                  opacity={0.25}
                  depthWrite={false}
                />
              ) : (
                <meshStandardMaterial
                  color="#BAE6FD"
                  roughness={0.15}
                  transparent
                  opacity={0.38}
                  depthWrite={false}
                />
              )}
            </mesh>
          )}
        </group>
      )}

      {/* Walk mode: interactive animated door leaves (start closed at progress=0) */}
      {walkMode3D && doorKind === 'hinged_single' && (
        <group position={[hingeLocalX, 0, hingeLocalZ]}>
          <group ref={singlePivotRef}>
            <mesh
              position={[
                hingeLeft ? leafWidthM / 2 : -leafWidthM / 2,
                leafHeightM / 2,
                leafClosedZ,
              ]}
              castShadow={!isTransparent}
              userData={interactiveUserData}
            >
              <boxGeometry args={[leafWidthM, leafHeightM, leafThicknessM]} />
              <meshStandardMaterial
                color={leafBaseColor}
                emissive={highlightEmissive}
                emissiveIntensity={highlightEmissiveIntensity}
                roughness={0.7}
                transparent={isTransparent}
                opacity={effectiveOpacity}
                depthWrite={!isTransparent}
              />
            </mesh>

            {/* Minimal brushed-metal door handle */}
            <mesh
              position={[
                hingeLeft ? leafWidthM - 0.09 : -leafWidthM + 0.09,
                Math.min(1.02, leafHeightM * 0.48),
                leafClosedZ,
              ]}
              userData={interactiveUserData}
            >
              <boxGeometry args={[0.11, 0.022, leafThicknessM + 0.055]} />
              <meshStandardMaterial
                color="#52525B"
                roughness={renderRealistic ? 0.2 : 0.35}
                metalness={renderRealistic ? 0.85 : 0.65}
                envMapIntensity={renderRealistic ? 1.3 : 1}
              />
            </mesh>

            {hasGlass && (
              <mesh
                position={[
                  hingeLeft ? leafWidthM / 2 : -leafWidthM / 2,
                  leafHeightM * 0.56,
                  leafClosedZ,
                ]}
                userData={interactiveUserData}
              >
                <boxGeometry
                  args={[
                    Math.max(0.1, leafWidthM * 0.72),
                    Math.max(0.2, leafHeightM * 0.68),
                    leafThicknessM + 0.004,
                  ]}
                />
                {renderRealistic && !xrayEnabled ? (
                  <meshPhysicalMaterial
                    color="#D4E9F4"
                    roughness={0.06}
                    metalness={0.05}
                    ior={1.5}
                    reflectivity={0.9}
                    envMapIntensity={1.45}
                    transparent
                    opacity={0.25}
                    depthWrite={false}
                  />
                ) : (
                  <meshStandardMaterial
                    color="#BAE6FD"
                    roughness={0.15}
                    transparent
                    opacity={0.38}
                    depthWrite={false}
                  />
                )}
              </mesh>
            )}
          </group>
        </group>
      )}

      {/* Double-leaf symmetric french door */}
      {walkMode3D && doorKind === 'hinged_double' && (
        <>
          <group position={[-widthM / 2 + frameThickness, 0, hingeLocalZ]}>
            <group ref={doubleLeftPivotRef}>
              <mesh
                position={[halfLeafWidthM / 2, leafHeightM / 2, leafClosedZ]}
                castShadow={!isTransparent}
                userData={interactiveUserData}
              >
                <boxGeometry args={[halfLeafWidthM, leafHeightM, leafThicknessM]} />
                <meshStandardMaterial
                  color={leafBaseColor}
                  emissive={highlightEmissive}
                  emissiveIntensity={highlightEmissiveIntensity}
                  roughness={0.7}
                  transparent={isTransparent}
                  opacity={effectiveOpacity}
                  depthWrite={!isTransparent}
                />
              </mesh>
              <mesh
                position={[halfLeafWidthM - 0.07, Math.min(1.04, leafHeightM * 0.48), leafClosedZ]}
                userData={interactiveUserData}
              >
                <boxGeometry args={[0.025, 0.12, leafThicknessM + 0.05]} />
                <meshStandardMaterial color="#52525B" roughness={0.35} metalness={0.65} />
              </mesh>
              <mesh
                position={[halfLeafWidthM / 2, leafHeightM * 0.56, leafClosedZ]}
                userData={interactiveUserData}
              >
                <boxGeometry
                  args={[
                    Math.max(0.1, halfLeafWidthM * 0.72),
                    Math.max(0.2, leafHeightM * 0.68),
                    leafThicknessM + 0.004,
                  ]}
                />
                {renderRealistic && !xrayEnabled ? (
                  <meshPhysicalMaterial
                    color="#D4E9F4"
                    roughness={0.06}
                    metalness={0.05}
                    ior={1.5}
                    reflectivity={0.9}
                    envMapIntensity={1.45}
                    transparent
                    opacity={0.25}
                    depthWrite={false}
                  />
                ) : (
                  <meshStandardMaterial
                    color="#BAE6FD"
                    roughness={0.15}
                    transparent
                    opacity={0.38}
                    depthWrite={false}
                  />
                )}
              </mesh>
            </group>
          </group>

          <group position={[widthM / 2 - frameThickness, 0, hingeLocalZ]}>
            <group ref={doubleRightPivotRef}>
              <mesh
                position={[-halfLeafWidthM / 2, leafHeightM / 2, leafClosedZ]}
                castShadow={!isTransparent}
                userData={interactiveUserData}
              >
                <boxGeometry args={[halfLeafWidthM, leafHeightM, leafThicknessM]} />
                <meshStandardMaterial
                  color={leafBaseColor}
                  emissive={highlightEmissive}
                  emissiveIntensity={highlightEmissiveIntensity}
                  roughness={0.7}
                  transparent={isTransparent}
                  opacity={effectiveOpacity}
                  depthWrite={!isTransparent}
                />
              </mesh>
              <mesh
                position={[-halfLeafWidthM + 0.07, Math.min(1.04, leafHeightM * 0.48), leafClosedZ]}
                userData={interactiveUserData}
              >
                <boxGeometry args={[0.025, 0.12, leafThicknessM + 0.05]} />
                <meshStandardMaterial color="#52525B" roughness={0.35} metalness={0.65} />
              </mesh>
              <mesh
                position={[-halfLeafWidthM / 2, leafHeightM * 0.56, leafClosedZ]}
                userData={interactiveUserData}
              >
                <boxGeometry
                  args={[
                    Math.max(0.1, halfLeafWidthM * 0.72),
                    Math.max(0.2, leafHeightM * 0.68),
                    leafThicknessM + 0.004,
                  ]}
                />
                {renderRealistic && !xrayEnabled ? (
                  <meshPhysicalMaterial
                    color="#D4E9F4"
                    roughness={0.06}
                    metalness={0.05}
                    ior={1.5}
                    reflectivity={0.9}
                    envMapIntensity={1.45}
                    transparent
                    opacity={0.25}
                    depthWrite={false}
                  />
                ) : (
                  <meshStandardMaterial
                    color="#BAE6FD"
                    roughness={0.15}
                    transparent
                    opacity={0.38}
                    depthWrite={false}
                  />
                )}
              </mesh>
            </group>
          </group>
        </>
      )}

      {/* Sliding door gliding along wall X axis */}
      {walkMode3D && doorKind === 'sliding' && (
        <group position={[0, 0, 0]}>
          <group ref={slidingLeafRef}>
            <mesh
              position={[0, leafHeightM / 2, 0]}
              castShadow={!isTransparent}
              userData={interactiveUserData}
            >
              <boxGeometry args={[leafWidthM, leafHeightM, leafThicknessM]} />
              <meshStandardMaterial
                color={leafBaseColor}
                emissive={highlightEmissive}
                emissiveIntensity={highlightEmissiveIntensity}
                roughness={0.68}
                transparent={isTransparent}
                opacity={effectiveOpacity}
                depthWrite={!isTransparent}
              />
            </mesh>
            <mesh
              position={[
                -slideDir * Math.max(0.08, leafWidthM / 2 - 0.1),
                Math.min(1.02, leafHeightM * 0.48),
                0,
              ]}
              userData={interactiveUserData}
            >
              <boxGeometry args={[0.03, 0.14, leafThicknessM + 0.025]} />
              <meshStandardMaterial color="#52525B" roughness={0.35} metalness={0.65} />
            </mesh>
          </group>
        </group>
      )}

      {/* Sectional / overhead garage door pivoting up & inward to ~220 cm */}
      {walkMode3D && doorKind === 'garage' && (
        <group position={[0, leafHeightM, 0]}>
          <group ref={garagePivotRef}>
            <mesh
              position={[0, -leafHeightM / 2, 0]}
              castShadow={!isTransparent}
              userData={interactiveUserData}
            >
              <boxGeometry args={[leafWidthM, leafHeightM, leafThicknessM + 0.015]} />
              <meshStandardMaterial
                color={leafBaseColor}
                emissive={highlightEmissive}
                emissiveIntensity={highlightEmissiveIntensity}
                roughness={0.55}
                metalness={0.22}
                transparent={isTransparent}
                opacity={effectiveOpacity}
                depthWrite={!isTransparent}
              />
            </mesh>
            {/* Horizontal sectional ribs */}
            {[0.25, 0.5, 0.75].map((frac) => (
              <mesh
                key={frac}
                position={[0, -leafHeightM * frac, 0]}
                userData={interactiveUserData}
              >
                <boxGeometry args={[leafWidthM - 0.04, 0.022, leafThicknessM + 0.025]} />
                <meshStandardMaterial color="#4B5056" roughness={0.6} metalness={0.25} />
              </mesh>
            ))}
          </group>
        </group>
      )}
    </group>
  );
});

export interface WallMesh3DProps {
  wall: Wall;
  openings: Opening[];
  virtualCutouts?: Opening[];
  wallJoin?: WallJoinResult;
  phaseView: PhaseViewMode;
  selectedWall: boolean;
  selectedOpeningId: string | null;
  layerOpacity: number;
  xrayEnabled: boolean;
  xrayOpacity: number;
  xrayWireframe: boolean;
  onSelectWall: (id: string) => void;
  onSelectOpening: (id: string) => void;
}

export const WallMesh3D = memo(function WallMesh3D({
  wall,
  openings,
  virtualCutouts,
  wallJoin,
  phaseView,
  selectedWall,
  selectedOpeningId,
  layerOpacity,
  xrayEnabled,
  xrayOpacity,
  xrayWireframe,
  onSelectWall,
  onSelectOpening,
}: WallMesh3DProps) {
  const wallGroupRef = useRef<THREE.Group>(null);
  const renderRealistic = useUiStore((s) => s.renderQuality === 'realistic');
  const transform = useMemo(() => getWallTransform3D(wall), [wall]);

  useEffect(() => {
    const group = wallGroupRef.current;
    if (!group) return;
    walkRaycastWallGroups.add(group);
    return () => {
      walkRaycastWallGroups.delete(group);
    };
  }, []);

  const geometryOpenings = useMemo(
    () =>
      virtualCutouts && virtualCutouts.length > 0
        ? [...openings, ...virtualCutouts]
        : openings,
    [openings, virtualCutouts],
  );

  const hasFaceFinishes = hasPerFaceWallFinish(wall);

  const geometry = useMemo(
    () => buildWallGeometry(wall, geometryOpenings, hasFaceFinishes, wallJoin),
    [wall, geometryOpenings, hasFaceFinishes, wallJoin],
  );

  const edgesGeometry = useMemo(
    () => new THREE.EdgesGeometry(geometry, 15),
    [geometry],
  );

  // Explicit WebGL memory cleanup on wall edit or removal
  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  useEffect(() => {
    return () => {
      edgesGeometry.dispose();
    };
  }, [edgesGeometry]);

  const comparativePhase: ConstructionPhase | null =
    phaseView === 'comparative' && (wall.phase === 'demolish' || wall.phase === 'new')
      ? wall.phase
      : null;

  const phaseOpacityFactor =
    comparativePhase === 'demolish' ? 0.65 : comparativePhase === 'new' ? 0.85 : 1;

  const effectiveOpacity = xrayEnabled
    ? Math.max(0, Math.min(1, xrayOpacity * layerOpacity * phaseOpacityFactor))
    : Math.max(0, Math.min(1, layerOpacity * phaseOpacityFactor));

  const isTransparent = xrayEnabled || effectiveOpacity < 0.99;

  const baseColor = selectedWall
    ? '#93C5FD'
    : comparativePhase === 'demolish'
      ? '#FACC15'
      : comparativePhase === 'new'
        ? '#EF4444'
        : wall.type === 'load_bearing'
          ? '#C8C4BB'
          : '#E5E2D9';

  const pbr = useMemo(
    () =>
      selectedWall || xrayEnabled || comparativePhase !== null
        ? {
            color: baseColor,
            roughness: 0.85,
            metalness: 0.01,
            map: null,
            roughnessMap: null,
            bumpMap: null,
            bumpScale: 0,
            envMapIntensity: 1,
          }
        : getPbrMaterialSpec(wall.material, baseColor, renderRealistic),
    [selectedWall, xrayEnabled, comparativePhase, wall.material, baseColor, renderRealistic],
  );

  const useSplitMaterials =
    hasFaceFinishes && !selectedWall && !xrayEnabled && comparativePhase === null;

  const pbrSideA = useMemo(
    () =>
      useSplitMaterials
        ? getWallFaceFinishPbrSpec(wall.finishSideA, wall.material, baseColor, renderRealistic)
        : null,
    [useSplitMaterials, wall.finishSideA, wall.material, baseColor, renderRealistic],
  );

  const pbrSideB = useMemo(
    () =>
      useSplitMaterials
        ? getWallFaceFinishPbrSpec(wall.finishSideB, wall.material, baseColor, renderRealistic)
        : null,
    [useSplitMaterials, wall.finishSideB, wall.material, baseColor, renderRealistic],
  );

  const edgeColor = selectedWall
    ? '#0284C7'
    : comparativePhase === 'demolish'
      ? '#A16207'
      : comparativePhase === 'new'
        ? '#991B1B'
        : wall.type === 'load_bearing'
          ? '#373A36'
          : '#6E7068';

  const handleWallClick = (e: ThreeEvent<MouseEvent>) => {
    const ui = useUiStore.getState();
    if (ui.walkMode3D || ui.presentationMode) return;
    e.stopPropagation();
    onSelectWall(wall.id);
  };

  const handleWallContextMenu = (e: ThreeEvent<MouseEvent>) => {
    const ui = useUiStore.getState();
    if (ui.walkMode3D || ui.presentationMode) return;
    e.stopPropagation();
    e.nativeEvent.preventDefault();
    if (!isRightClickCrisp3D(e.nativeEvent.clientX, e.nativeEvent.clientY)) return;
    markMeshContextHandled3D();
    onSelectWall(wall.id);
    ui.openContextMenu({
      x: e.nativeEvent.clientX,
      y: e.nativeEvent.clientY,
      target: { kind: 'wall', id: wall.id },
      source: '3d',
    });
  };

  return (
    <group
      ref={wallGroupRef}
      position={transform.position}
      rotation={[0, transform.rotationY, 0]}
    >
      {/* Extruded wall mesh with clean opening cutouts (multi-material per face when finishSideA/B set) */}
      {(!xrayEnabled || effectiveOpacity > 0.01 || xrayWireframe) && (
        <mesh
          key={useSplitMaterials ? 'split' : 'single'}
          geometry={geometry}
          castShadow={!isTransparent}
          receiveShadow={!isTransparent}
          onClick={handleWallClick}
          onContextMenu={handleWallContextMenu}
        >
          {useSplitMaterials && pbrSideA && pbrSideB ? (
            <>
              <meshStandardMaterial
                attach="material-0"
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
                side={isTransparent ? THREE.DoubleSide : THREE.FrontSide}
              />
              <meshStandardMaterial
                attach="material-1"
                color={pbrSideA.color}
                map={pbrSideA.map}
                roughnessMap={pbrSideA.roughnessMap}
                bumpMap={pbrSideA.bumpMap}
                bumpScale={pbrSideA.bumpScale}
                roughness={pbrSideA.roughness}
                metalness={pbrSideA.metalness}
                envMapIntensity={pbrSideA.envMapIntensity}
                transparent={isTransparent}
                opacity={effectiveOpacity}
                depthWrite={!isTransparent}
                side={isTransparent ? THREE.DoubleSide : THREE.FrontSide}
              />
              <meshStandardMaterial
                attach="material-2"
                color={pbrSideB.color}
                map={pbrSideB.map}
                roughnessMap={pbrSideB.roughnessMap}
                bumpMap={pbrSideB.bumpMap}
                bumpScale={pbrSideB.bumpScale}
                roughness={pbrSideB.roughness}
                metalness={pbrSideB.metalness}
                envMapIntensity={pbrSideB.envMapIntensity}
                transparent={isTransparent}
                opacity={effectiveOpacity}
                depthWrite={!isTransparent}
                side={isTransparent ? THREE.DoubleSide : THREE.FrontSide}
              />
            </>
          ) : (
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
              opacity={xrayWireframe && effectiveOpacity < 0.15 ? 0.35 : effectiveOpacity}
              depthWrite={!isTransparent}
              wireframe={xrayEnabled && xrayWireframe}
              side={isTransparent ? THREE.DoubleSide : THREE.FrontSide}
            />
          )}
        </mesh>
      )}

      {/* Architectural crisp edge overlay (hidden in Realistic mode unless selected, X-Ray, or Gialli/Rossi) */}
      {(!renderRealistic || selectedWall || xrayEnabled || comparativePhase !== null) && (
        <lineSegments geometry={edgesGeometry} raycast={NOOP_RAYCAST}>
          <lineBasicMaterial
            color={edgeColor}
            transparent
            opacity={selectedWall ? 1 : comparativePhase !== null ? 0.9 : xrayEnabled ? 0.85 : 0.32}
            depthWrite={false}
          />
        </lineSegments>
      )}

      {/* Openings belonging to this wall */}
      {openings.map((op) => {
        const effOpPhase =
          phaseView === 'comparative' ? resolveOpeningEffectivePhase(op, wall) : 'existing';
        const opCompPhase =
          effOpPhase === 'demolish' || effOpPhase === 'new' ? effOpPhase : null;
        return (
          <OpeningMesh3D
            key={op.id}
            opening={op}
            wallThicknessM={transform.thicknessM}
            selected={selectedOpeningId === op.id}
            xrayEnabled={xrayEnabled}
            effectiveOpacity={effectiveOpacity}
            comparativePhase={opCompPhase}
            onSelect={onSelectOpening}
          />
        );
      })}
    </group>
  );
});
