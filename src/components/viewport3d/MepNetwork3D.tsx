import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { isRightClickCrisp3D, markMeshContextHandled3D } from '@/services/editorActions';
import {
  LAYER_META,
  MEP_MATERIAL_PRESETS,
  MEP_NODE_PRESETS,
} from '@/data/defaults';
import { toWorld3D } from '@/engine/wallExtrusion';
import { classifySegmentZone } from '@/engine/autoRouting';
import {
  getRoofIntradosHeightCm,
  getRoofSlopePitchRad,
  isWithinGableRoofSpan,
} from '@/components/viewport3d/RoofAndCeilings3D';
import type { FloorLevel, MepNode, MepRoute, MepRouteZone } from '@/types/project';

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const NOOP_RAYCAST = () => {};

interface SegmentTransform {
  midpoint: [number, number, number];
  quaternion: THREE.Quaternion;
  lengthM: number;
  zone: MepRouteZone;
}

interface PipeInstanceEntry {
  routeId: string;
  midpoint: [number, number, number];
  quaternion: THREE.Quaternion;
  radius: number;
  lengthM: number;
  color: string;
}

interface ElbowInstanceEntry {
  routeId: string;
  pos: [number, number, number];
  radius: number;
  color: string;
}

interface ChaseInstanceEntry {
  midpoint: [number, number, number];
  quaternion: THREE.Quaternion;
  width: number;
  lengthM: number;
  color: string;
}

function computeRouteSegments(route: MepRoute): {
  segments: SegmentTransform[];
  elbows: { pos: [number, number, number]; zone: MepRouteZone }[];
} {
  const segments: SegmentTransform[] = [];
  const elbows: { pos: [number, number, number]; zone: MepRouteZone }[] = [];

  for (let i = 0; i < route.points.length - 1; i++) {
    const p0 = route.points[i];
    const p1 = route.points[i + 1];
    if (!p0 || !p1) continue;

    const v0 = new THREE.Vector3(...toWorld3D(p0.x, p0.y, p0.z));
    const v1 = new THREE.Vector3(...toWorld3D(p1.x, p1.y, p1.z));
    const delta = new THREE.Vector3().subVectors(v1, v0);
    const lengthM = delta.length();
    if (lengthM < 0.004) continue;

    const dir = delta.clone().divideScalar(lengthM);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(UP_AXIS, dir);
    const mid = new THREE.Vector3().addVectors(v0, v1).multiplyScalar(0.5);
    const zone = classifySegmentZone(p0, p1);

    segments.push({
      midpoint: [mid.x, mid.y, mid.z],
      quaternion,
      lengthM,
      zone,
    });

    if (i > 0) {
      elbows.push({ pos: [v0.x, v0.y, v0.z], zone });
    }
  }

  return { segments, elbows };
}

const MepNodeMesh3D = memo(function MepNodeMesh3D({
  node,
  selected,
  layerOpacity,
  xrayEnabled,
  showLabels,
  isTopSlopedFloor,
  realisticLights,
  renderIndoorLights,
  indoorLightBoost,
  onSelect,
}: {
  node: MepNode;
  selected: boolean;
  layerOpacity: number;
  xrayEnabled: boolean;
  showLabels: boolean;
  isTopSlopedFloor: boolean;
  realisticLights: boolean;
  renderIndoorLights: boolean;
  indoorLightBoost: number;
  onSelect: (id: string) => void;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const [hovered, setHovered] = useState(false);

  const lightStyle =
    node.subtype === 'light_point'
      ? node.lightStyle ?? (node.normal ? 'wall' : 'ceiling')
      : null;
  const snapToSlopedRoof =
    (node.subtype === 'light_point' && lightStyle !== 'wall') ||
    (node.subtype === 'wifi_ap' && !node.normal)
      ? isTopSlopedFloor && isWithinGableRoofSpan(node.position.x, node.position.y)
      : false;
  const roofZCm = snapToSlopedRoof
    ? getRoofIntradosHeightCm(node.position.x, node.position.y)
    : node.position.z;
  const roofPitchRad = snapToSlopedRoof ? getRoofSlopePitchRad(node.position.y) : 0;

  // Offset slightly outward (+0.8 cm) along wall normal so faceplates never z-fight opaque walls
  const normalOffsetCm = !snapToSlopedRoof && node.normal ? 0.8 : 0;
  const pos = toWorld3D(
    node.position.x + (node.normal?.x ?? 0) * normalOffsetCm,
    node.position.y + (node.normal?.y ?? 0) * normalOffsetCm,
    roofZCm,
  );
  const rotY = !snapToSlopedRoof && node.normal ? Math.atan2(node.normal.x, node.normal.y) : 0;

  const isElectrical = node.layer === 'electrical';
  // Keep electrical nodes crisp & legible in X-Ray or when selected
  const effOpacity =
    selected || (isElectrical && xrayEnabled)
      ? Math.max(0.92, layerOpacity)
      : layerOpacity;
  const isTransparent = effOpacity < 0.99;

  const baseColor = selected
    ? '#0EA5E9'
    : node.subtype === 'water_hot'
      ? '#DC2626'
      : node.subtype === 'drain' || node.subtype === 'drain_stack'
        ? '#475569'
        : node.subtype === 'lan' || node.subtype === 'wifi_ap'
          ? '#06B6D4'
          : node.subtype === 'tv_antenna'
            ? '#7C3AED'
            : node.subtype === 'ev_charger'
              ? '#0F766E'
              : LAYER_META[node.layer].color;

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(node.id);
  };

  const handleContextMenu = (e: ThreeEvent<MouseEvent>) => {
    if (useUiStore.getState().walkMode3D) return;
    e.stopPropagation();
    e.nativeEvent.preventDefault();
    if (!isRightClickCrisp3D(e.nativeEvent.clientX, e.nativeEvent.clientY)) return;
    markMeshContextHandled3D();
    onSelect(node.id);
    useUiStore.getState().openContextMenu({
      x: e.nativeEvent.clientX,
      y: e.nativeEvent.clientY,
      target: { kind: 'mep_node', id: node.id },
      source: '3d',
    });
  };

  const showBadge = showLabels && (hovered || selected);
  const badgeText = `${node.circuit || MEP_NODE_PRESETS[node.subtype].label} · Z=${Math.round(roofZCm)} cm`;

  return (
    <group
      position={pos}
      rotation={[0, rotY, 0]}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
        invalidate();
      }}
      onPointerOut={() => {
        setHovered(false);
        invalidate();
      }}
    >
      {/* Subtle selection / hover halo frame */}
      {(selected || hovered) && (
        <mesh position={[0, 0, 0.004]} userData={{ isEditorGizmo: true }}>
          <boxGeometry
            args={
              node.subtype === 'panel'
                ? [0.4, 0.5, 0.008]
                : node.subtype === 'junction_box'
                  ? [0.22, 0.16, 0.008]
                  : [0.16, 0.12, 0.008]
            }
          />
          <meshBasicMaterial
            color={selected ? '#0284C7' : '#EA580C'}
            transparent
            opacity={0.35}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* 503 Socket: Braun/CAD light faceplate + dark inner frame + 3 socket modules */}
      {node.subtype === 'socket_503' && (
        <group>
          <mesh position={[0, 0, 0.007]} castShadow={false}>
            <boxGeometry args={[0.125, 0.085, 0.014]} />
            <meshStandardMaterial
              color={selected ? '#E0F2FE' : '#F8F7F4'}
              roughness={0.55}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0, 0.015]}>
            <boxGeometry args={[0.09, 0.048, 0.004]} />
            <meshStandardMaterial
              color={selected ? '#0284C7' : '#373A36'}
              roughness={0.6}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          {[-0.026, 0, 0.026].map((mx) => (
            <mesh key={mx} position={[mx, 0, 0.018]}>
              <boxGeometry args={[0.018, 0.032, 0.003]} />
              <meshStandardMaterial
                color="#181918"
                roughness={0.7}
                transparent={isTransparent}
                opacity={effOpacity}
              />
            </mesh>
          ))}
        </group>
      )}

      {/* LAN RJ45: light faceplate + distinctive cyan data keystone + jack recess */}
      {node.subtype === 'lan' && (
        <group>
          <mesh position={[0, 0, 0.007]} castShadow={false}>
            <boxGeometry args={[0.125, 0.085, 0.014]} />
            <meshStandardMaterial
              color={selected ? '#CFFAFE' : '#F8F7F4'}
              roughness={0.55}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0, 0.015]}>
            <boxGeometry args={[0.072, 0.046, 0.005]} />
            <meshStandardMaterial
              color="#06B6D4"
              roughness={0.45}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0, 0.019]}>
            <boxGeometry args={[0.024, 0.022, 0.003]} />
            <meshStandardMaterial color="#164E63" roughness={0.6} />
          </mesh>
        </group>
      )}

      {/* Wi-Fi Access Point (PoE): sleek ceiling/wall white disc with glowing cyan LED ring */}
      {node.subtype === 'wifi_ap' && (() => {
        const wallMountedAp = !snapToSlopedRoof && Boolean(node.normal);
        return (
          <group
            position={wallMountedAp ? [0, 0, 0.015] : [0, 0, 0]}
            rotation={
              snapToSlopedRoof
                ? [roofPitchRad, 0, 0]
                : wallMountedAp
                  ? [Math.PI / 2, 0, 0]
                  : [0, 0, 0]
            }
          >
            <group position={wallMountedAp ? [0, 0, 0] : [0, -0.014, 0]}>
              <mesh castShadow={false}>
                <cylinderGeometry args={[0.095, 0.088, 0.028, 24]} />
                <meshStandardMaterial
                  color={selected ? '#CFFAFE' : '#F8FAFC'}
                  roughness={0.35}
                  metalness={0.05}
                  transparent={isTransparent}
                  opacity={effOpacity}
                />
              </mesh>
              <mesh position={[0, -0.015, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.042, 0.0045, 8, 24]} />
                <meshStandardMaterial
                  color="#06B6D4"
                  emissive="#06B6D4"
                  emissiveIntensity={selected ? 1.4 : 0.9}
                  roughness={0.2}
                />
              </mesh>
            </group>
          </group>
        );
      })()}

      {/* Switch: crisp faceplate + 2 tactile raised rocker keys */}
      {node.subtype === 'switch' && (
        <group>
          <mesh position={[0, 0, 0.007]} castShadow={false}>
            <boxGeometry args={[0.125, 0.085, 0.014]} />
            <meshStandardMaterial
              color={selected ? '#E0F2FE' : '#F8F7F4'}
              roughness={0.55}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          {[-0.018, 0.018].map((kx) => (
            <mesh key={kx} position={[kx, 0, 0.017]} rotation={[0.12, 0, 0]} castShadow={false}>
              <boxGeometry args={[0.028, 0.046, 0.01]} />
              <meshStandardMaterial
                color={selected ? '#0284C7' : '#D4D1C7'}
                roughness={0.5}
                transparent={isTransparent}
                opacity={effOpacity}
              />
            </mesh>
          ))}
        </group>
      )}

      {/* Main Electrical Panel: larger cabinet + protruding front door + breaker accent */}
      {node.subtype === 'panel' && (
        <group>
          <mesh position={[0, 0, 0.04]} castShadow={false}>
            <boxGeometry args={[0.36, 0.46, 0.08]} />
            <meshStandardMaterial
              color={selected ? '#BAE6FD' : '#E6E4DD'}
              roughness={0.55}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          {/* Protruding door */}
          <mesh position={[0, 0, 0.086]} castShadow={false}>
            <boxGeometry args={[0.32, 0.41, 0.016]} />
            <meshStandardMaterial
              color={selected ? '#38BDF8' : '#F8F7F4'}
              roughness={0.45}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          {/* Smoked DIN window strip + side handle */}
          <mesh position={[0, 0.05, 0.096]}>
            <boxGeometry args={[0.24, 0.12, 0.004]} />
            <meshStandardMaterial color="#1E293B" roughness={0.35} />
          </mesh>
          <mesh position={[0.13, 0, 0.098]}>
            <boxGeometry args={[0.012, 0.07, 0.008]} />
            <meshStandardMaterial color="#0284C7" roughness={0.4} />
          </mesh>
        </group>
      )}

      {/* Junction Box (Scatola di Derivazione PT4/PT6): flat cover + 4 corner screws */}
      {node.subtype === 'junction_box' && (
        <group>
          <mesh position={[0, 0, 0.008]} castShadow={false}>
            <boxGeometry args={[0.18, 0.12, 0.016]} />
            <meshStandardMaterial
              color={selected ? '#BAE6FD' : node.autoGenerated ? '#FEF3C7' : '#EEEDE8'}
              roughness={0.65}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          {/* Subtle inner bevel + 4 corner screws */}
          {[
            [-0.072, -0.044],
            [0.072, -0.044],
            [-0.072, 0.044],
            [0.072, 0.044],
          ].map(([sx, sy], idx) => (
            <mesh key={idx} position={[sx!, sy!, 0.017]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.005, 0.005, 0.003, 8]} />
              <meshStandardMaterial color="#373A36" roughness={0.5} metalness={0.3} />
            </mesh>
          ))}
        </group>
      )}

      {/* Light Point: 4 architectural variants (ceiling / pendant / spot / wall) */}
      {node.subtype === 'light_point' && (() => {
        const style = lightStyle ?? 'ceiling';
        const indoorLightOn = realisticLights && renderIndoorLights;
        const bulbEmissive = selected
          ? '#0284C7'
          : realisticLights
            ? renderIndoorLights
              ? '#FFB86B'
              : '#3A3834'
            : '#F59E0B';
        const emissiveFor = (cadIntensity: number) =>
          realisticLights ? (renderIndoorLights ? 2.0 : 0.04) : cadIntensity;

        if (style === 'pendant') {
          const dropM = snapToSlopedRoof
            ? node.position.z >= 150 && node.position.z < 265
              ? Math.max(0.28, (roofZCm - node.position.z) * 0.01)
              : 0.68
            : 0.64;
          const shadeCapY = -(dropM - 0.12);
          const cordLen = Math.max(0.1, -shadeCapY - 0.005);

          return (
            <group>
              {/* Ceiling rose canopy tilted flush against flat ceiling or sloped roof */}
              <group rotation={[roofPitchRad, 0, 0]}>
                <mesh position={[0, -0.01, 0]}>
                  <cylinderGeometry args={[0.055, 0.055, 0.02, 16]} />
                  <meshStandardMaterial color={selected ? '#38BDF8' : '#373A36'} roughness={0.5} />
                </mesh>
              </group>
              {/* Strictly vertical suspension cord */}
              <mesh position={[0, -0.005 - cordLen / 2, 0]}>
                <cylinderGeometry args={[0.004, 0.004, cordLen, 8]} />
                <meshStandardMaterial color="#1E1F1D" roughness={0.7} />
              </mesh>
              {/* Architectural bell / dome lampshade */}
              <mesh position={[0, shadeCapY - 0.1, 0]} castShadow={false}>
                <cylinderGeometry args={[0.075, 0.185, 0.2, 24, 1, true]} />
                <meshStandardMaterial
                  color={selected ? '#38BDF8' : '#EAE8E1'}
                  roughness={0.55}
                  side={THREE.DoubleSide}
                  transparent={isTransparent}
                  opacity={effOpacity}
                />
              </mesh>
              {/* Top cap of shade */}
              <mesh position={[0, shadeCapY, 0]}>
                <cylinderGeometry args={[0.075, 0.075, 0.012, 20]} />
                <meshStandardMaterial color={selected ? '#0284C7' : '#373A36'} roughness={0.5} />
              </mesh>
              {/* Warm emissive bulb inside */}
              <mesh position={[0, -dropM, 0]}>
                <sphereGeometry args={[0.045, 14, 12]} />
                <meshStandardMaterial
                  color="#FFFBEB"
                  emissive={bulbEmissive}
                  emissiveIntensity={emissiveFor(0.85)}
                  roughness={0.2}
                />
              </mesh>
              {indoorLightOn && (
                <pointLight
                  position={[0, -dropM - 0.04, 0]}
                  color="#FFD09B"
                  intensity={3.4 * indoorLightBoost}
                  distance={6.0}
                  decay={2}
                  castShadow={false}
                />
              )}
            </group>
          );
        }

        if (style === 'spot') {
          return (
            <group rotation={[roofPitchRad, 0, 0]}>
              <group position={[0, -0.008, 0]}>
                <mesh>
                  <cylinderGeometry args={[0.055, 0.055, 0.014, 18]} />
                  <meshStandardMaterial
                    color={selected ? '#38BDF8' : '#D6D3CB'}
                    roughness={0.45}
                    transparent={isTransparent}
                    opacity={effOpacity}
                  />
                </mesh>
                <mesh position={[0, -0.009, 0]}>
                  <cylinderGeometry args={[0.036, 0.036, 0.008, 18]} />
                  <meshStandardMaterial
                    color="#FFFBEB"
                    emissive={bulbEmissive}
                    emissiveIntensity={emissiveFor(0.7)}
                    roughness={0.2}
                  />
                </mesh>
              </group>
              {indoorLightOn && (
                // Offset inward along normal to avoid inverse-square ceiling hot-spot burn
                <pointLight
                  position={[0, -0.22, 0]}
                  color="#FFD09B"
                  intensity={2.2 * indoorLightBoost}
                  distance={4.8}
                  decay={2}
                  castShadow={false}
                />
              )}
            </group>
          );
        }

        if (style === 'wall') {
          return (
            <group position={[0, 0, 0.038]}>
              <mesh castShadow={false}>
                <boxGeometry args={[0.11, 0.16, 0.075]} />
                <meshStandardMaterial
                  color={selected ? '#38BDF8' : '#EAE8E1'}
                  roughness={0.5}
                  transparent={isTransparent}
                  opacity={effOpacity}
                />
              </mesh>
              {/* Up & down warm diffuser plates */}
              <mesh position={[0, 0.082, 0]}>
                <boxGeometry args={[0.085, 0.008, 0.055]} />
                <meshStandardMaterial
                  color="#FFFBEB"
                  emissive={bulbEmissive}
                  emissiveIntensity={emissiveFor(0.65)}
                  roughness={0.25}
                />
              </mesh>
              <mesh position={[0, -0.082, 0]}>
                <boxGeometry args={[0.085, 0.008, 0.055]} />
                <meshStandardMaterial
                  color="#FFFBEB"
                  emissive={bulbEmissive}
                  emissiveIntensity={emissiveFor(0.65)}
                  roughness={0.25}
                />
              </mesh>
              {indoorLightOn && (
                <pointLight
                  position={[0, 0, 0.182]}
                  color="#FFD09B"
                  intensity={2.3 * indoorLightBoost}
                  distance={4.8}
                  decay={2}
                  castShadow={false}
                />
              )}
            </group>
          );
        }

        // Default 'ceiling' plafoniera
        const wallMountedCeiling = !snapToSlopedRoof && Boolean(node.normal);
        return (
          <group
            position={wallMountedCeiling ? [0, 0, 0.018] : [0, 0, 0]}
            rotation={
              snapToSlopedRoof
                ? [roofPitchRad, 0, 0]
                : wallMountedCeiling
                  ? [Math.PI / 2, 0, 0]
                  : [0, 0, 0]
            }
          >
            <group position={wallMountedCeiling ? [0, 0, 0] : [0, -0.014, 0]}>
              <mesh>
                <cylinderGeometry args={[0.11, 0.11, 0.024, 22]} />
                <meshStandardMaterial
                  color={selected ? '#38BDF8' : '#E7E5DF'}
                  roughness={0.45}
                  transparent={isTransparent}
                  opacity={effOpacity}
                />
              </mesh>
              <mesh position={[0, -0.015, 0]}>
                <cylinderGeometry args={[0.082, 0.082, 0.012, 22]} />
                <meshStandardMaterial
                  color="#FFFBEB"
                  emissive={bulbEmissive}
                  emissiveIntensity={emissiveFor(0.5)}
                  roughness={0.3}
                />
              </mesh>
            </group>
            {indoorLightOn && (
              <pointLight
                position={[0, -0.24, 0]}
                color="#FFD09B"
                intensity={3.1 * indoorLightBoost}
                distance={5.6}
                decay={2}
                castShadow={false}
              />
            )}
          </group>
        );
      })()}

      {/* TV Antenna Coaxial: faceplate + distinctive purple coaxial module + metal pin */}
      {node.subtype === 'tv_antenna' && (
        <group>
          <mesh position={[0, 0, 0.007]} castShadow={false}>
            <boxGeometry args={[0.125, 0.085, 0.014]} />
            <meshStandardMaterial
              color={selected ? '#EDE9FE' : '#F8F7F4'}
              roughness={0.55}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0, 0.015]}>
            <boxGeometry args={[0.068, 0.046, 0.005]} />
            <meshStandardMaterial
              color={selected ? '#0284C7' : '#7C3AED'}
              roughness={0.45}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0, 0.022]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.01, 0.01, 0.012, 12]} />
            <meshStandardMaterial color="#CBD5E1" roughness={0.3} metalness={0.6} />
          </mesh>
        </group>
      )}

      {/* EV Wallbox Charger MEP Node (6/10 mm² Dedicated Line) */}
      {node.subtype === 'ev_charger' && (
        <group position={[0, 0, 0.06]}>
          <mesh castShadow={false}>
            <boxGeometry args={[0.26, 0.38, 0.12]} />
            <meshStandardMaterial
              color={selected ? '#99F6E4' : '#F1F5F9'}
              roughness={0.42}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          {/* Teal/Cyan LED status strip */}
          <mesh position={[0, 0.11, 0.063]}>
            <boxGeometry args={[0.17, 0.032, 0.008]} />
            <meshStandardMaterial
              color="#14B8A6"
              emissive="#0D9488"
              emissiveIntensity={0.7}
              roughness={0.25}
            />
          </mesh>
          {/* Type-2 socket port */}
          <mesh position={[0, -0.04, 0.065]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.042, 0.042, 0.015, 16]} />
            <meshStandardMaterial color="#1E293B" roughness={0.5} />
          </mesh>
        </group>
      )}

      {/* Induction Hob 6mm² Dedicated Outlet */}
      {node.subtype === 'induction_hob' && (
        <group>
          <mesh position={[0, 0, 0.011]} castShadow={false}>
            <boxGeometry args={[0.125, 0.125, 0.022]} />
            <meshStandardMaterial
              color={selected ? '#BAE6FD' : '#E2E4E6'}
              roughness={0.55}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0, 0.024]}>
            <boxGeometry args={[0.075, 0.075, 0.006]} />
            <meshStandardMaterial color={selected ? '#0284C7' : '#1E3A8A'} roughness={0.5} />
          </mesh>
          <mesh position={[0, -0.02, 0.03]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.014, 0.014, 0.012, 12]} />
            <meshStandardMaterial color="#181918" roughness={0.6} />
          </mesh>
        </group>
      )}

      {/* Dedicated Appliance 16A Point */}
      {node.subtype === 'appliance_point' && (
        <group>
          <mesh position={[0, 0, 0.007]} castShadow={false}>
            <boxGeometry args={[0.125, 0.085, 0.014]} />
            <meshStandardMaterial
              color={selected ? '#E0F2FE' : '#F8F7F4'}
              roughness={0.55}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0, 0.016]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.024, 0.024, 0.005, 16]} />
            <meshStandardMaterial color="#1E1F1D" roughness={0.6} />
          </mesh>
          <mesh position={[0.042, 0, 0.016]}>
            <boxGeometry args={[0.01, 0.036, 0.004]} />
            <meshStandardMaterial color="#0284C7" roughness={0.4} />
          </mesh>
        </group>
      )}

      {/* Electric Roller Shutter Switch (Up/Down Dual Rocker) */}
      {node.subtype === 'shutter_switch' && (
        <group>
          <mesh position={[0, 0, 0.007]} castShadow={false}>
            <boxGeometry args={[0.125, 0.085, 0.014]} />
            <meshStandardMaterial
              color={selected ? '#E0F2FE' : '#F8F7F4'}
              roughness={0.55}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          {[-0.018, 0.018].map((kx, idx) => (
            <group key={kx} position={[kx, 0, 0.017]}>
              <mesh rotation={[idx === 0 ? -0.1 : 0.1, 0, 0]}>
                <boxGeometry args={[0.026, 0.046, 0.01]} />
                <meshStandardMaterial color={selected ? '#0284C7' : '#D4D1C7'} roughness={0.5} />
              </mesh>
              <mesh position={[0, idx === 0 ? 0.012 : -0.012, 0.006]}>
                <boxGeometry args={[0.012, 0.006, 0.002]} />
                <meshStandardMaterial color="#373A36" roughness={0.5} />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* Room Thermostat with Small Display */}
      {node.subtype === 'thermostat' && (
        <group>
          <mesh position={[0, 0, 0.011]} castShadow={false}>
            <boxGeometry args={[0.11, 0.11, 0.022]} />
            <meshStandardMaterial
              color={selected ? '#E0F2FE' : '#F8F7F4'}
              roughness={0.45}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0.012, 0.023]}>
            <boxGeometry args={[0.072, 0.044, 0.003]} />
            <meshStandardMaterial
              color="#0F172A"
              emissive="#38BDF8"
              emissiveIntensity={0.22}
              roughness={0.25}
            />
          </mesh>
          <mesh position={[0, -0.032, 0.023]}>
            <boxGeometry args={[0.048, 0.012, 0.004]} />
            <meshStandardMaterial color="#9CA3AF" roughness={0.4} />
          </mesh>
        </group>
      )}

      {/* Video Intercom (Videocitofono) */}
      {node.subtype === 'intercom' && (
        <group>
          <mesh position={[0, 0, 0.013]} castShadow={false}>
            <boxGeometry args={[0.15, 0.22, 0.026]} />
            <meshStandardMaterial
              color={selected ? '#E0F2FE' : '#F8F7F4'}
              roughness={0.45}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0.032, 0.027]}>
            <boxGeometry args={[0.115, 0.095, 0.003]} />
            <meshStandardMaterial color="#1E293B" roughness={0.25} />
          </mesh>
          <mesh position={[0, -0.055, 0.027]}>
            <boxGeometry args={[0.09, 0.016, 0.004]} />
            <meshStandardMaterial color="#0284C7" roughness={0.4} />
          </mesh>
        </group>
      )}

      {/* Heat Pump Indoor Column Unit (Pompa di Calore) */}
      {node.subtype === 'heat_pump' && (
        <group position={[0, 0.925 - node.position.z / 100, 0.31]}>
          <mesh castShadow={false} receiveShadow={false}>
            <boxGeometry args={[0.6, 1.85, 0.6]} />
            <meshStandardMaterial
              color={selected ? '#BAE6FD' : '#ECEBE6'}
              roughness={0.5}
              metalness={0.08}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0.42, 0.304]}>
            <boxGeometry args={[0.38, 0.14, 0.008]} />
            <meshStandardMaterial color="#1E293B" roughness={0.35} />
          </mesh>
          <mesh position={[0, -0.35, 0.303]}>
            <boxGeometry args={[0.46, 0.26, 0.006]} />
            <meshStandardMaterial color="#CBD5E1" roughness={0.6} />
          </mesh>
        </group>
      )}

      {/* AC Split Indoor Unit */}
      {node.subtype === 'ac_split' && (
        <group position={[0, 0, 0.105]}>
          <mesh castShadow={false}>
            <boxGeometry args={[0.84, 0.28, 0.21]} />
            <meshStandardMaterial
              color={selected ? '#BAE6FD' : '#F8FAFC'}
              roughness={0.42}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, -0.09, 0.107]}>
            <boxGeometry args={[0.74, 0.035, 0.006]} />
            <meshStandardMaterial color="#334155" roughness={0.5} />
          </mesh>
          <mesh position={[0.32, 0.02, 0.107]}>
            <boxGeometry args={[0.04, 0.012, 0.004]} />
            <meshStandardMaterial color="#0284C7" emissive="#0284C7" emissiveIntensity={0.4} />
          </mesh>
        </group>
      )}

      {/* Underfloor Heating Manifold Cabinet (Collettore Pavimento) */}
      {node.subtype === 'floor_manifold' && (
        <group position={[0, 0, 0.055]}>
          <mesh castShadow={false}>
            <boxGeometry args={[0.64, 0.48, 0.11]} />
            <meshStandardMaterial
              color={selected ? '#BAE6FD' : '#EAE8E1'}
              roughness={0.5}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0.06, 0.058]}>
            <boxGeometry args={[0.5, 0.032, 0.008]} />
            <meshStandardMaterial color="#DC2626" roughness={0.4} />
          </mesh>
          <mesh position={[0, -0.06, 0.058]}>
            <boxGeometry args={[0.5, 0.032, 0.008]} />
            <meshStandardMaterial color="#2563EB" roughness={0.4} />
          </mesh>
        </group>
      )}

      {/* Main Vertical Soil / Drain Stack Ø110 (Colonna di Scarico) */}
      {node.subtype === 'drain_stack' && (
        <mesh position={[0, 1.375 - node.position.z / 100, node.normal ? 0.06 : 0]} castShadow={false}>
          <cylinderGeometry args={[0.055, 0.055, 2.75, 18]} />
          <meshStandardMaterial
            color={selected ? '#0EA5E9' : '#64748B'}
            roughness={0.5}
            metalness={0.12}
            transparent={isTransparent}
            opacity={effOpacity}
          />
        </mesh>
      )}

      {/* Non-electrical MEP nodes (Boiler, Radiator, Manifold, Plumbing, Gas) */}
      {node.subtype === 'boiler' && (
        <group>
          <mesh position={[0, 0, 0.16]} castShadow={false}>
            <boxGeometry args={[0.42, 0.72, 0.32]} />
            <meshStandardMaterial
              color={selected ? '#38BDF8' : '#F1F5F9'}
              roughness={0.45}
              metalness={0.08}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0.18, 0.325]}>
            <boxGeometry args={[0.24, 0.12, 0.01]} />
            <meshStandardMaterial color={baseColor} roughness={0.4} />
          </mesh>
        </group>
      )}

      {node.subtype === 'radiator' && (
        <mesh position={[0, 0.3, 0.075]} castShadow={false}>
          <boxGeometry args={[0.8, 0.6, 0.09]} />
          <meshStandardMaterial
            color={selected ? '#38BDF8' : '#F8FAFC'}
            roughness={0.4}
            metalness={0.15}
            transparent={isTransparent}
            opacity={effOpacity}
          />
        </mesh>
      )}

      {node.subtype === 'manifold' && (
        <mesh position={[0, 0, 0.05]} castShadow={false}>
          <boxGeometry args={[0.44, 0.34, 0.1]} />
          <meshStandardMaterial
            color={baseColor}
            roughness={0.5}
            metalness={0.1}
            transparent={isTransparent}
            opacity={effOpacity}
          />
        </mesh>
      )}

      {(node.subtype === 'drain' ||
        node.subtype === 'water_cold' ||
        node.subtype === 'water_hot') && (
        <mesh position={[0, 0, 0.04]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry
            args={[
              node.subtype === 'drain' ? 0.028 : 0.018,
              node.subtype === 'drain' ? 0.028 : 0.018,
              0.08,
              14,
            ]}
          />
          <meshStandardMaterial
            color={baseColor}
            roughness={0.4}
            metalness={0.2}
            transparent={isTransparent}
            opacity={effOpacity}
          />
        </mesh>
      )}

      {node.subtype === 'gas_meter' && (
        <mesh position={[0, 0, 0.08]} castShadow={false}>
          <boxGeometry args={[0.24, 0.28, 0.16]} />
          <meshStandardMaterial
            color={baseColor}
            roughness={0.55}
            metalness={0.12}
            transparent={isTransparent}
            opacity={effOpacity}
          />
        </mesh>
      )}

      {node.subtype === 'gas_valve' && (
        <group position={[0, 0, 0.045]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.024, 0.024, 0.08, 14]} />
            <meshStandardMaterial
              color={baseColor}
              roughness={0.35}
              metalness={0.25}
              transparent={isTransparent}
              opacity={effOpacity}
            />
          </mesh>
          <mesh position={[0, 0.025, 0.035]}>
            <boxGeometry args={[0.09, 0.018, 0.018]} />
            <meshStandardMaterial color={selected ? '#38BDF8' : '#EAB308'} roughness={0.35} />
          </mesh>
        </group>
      )}

      {/* Optional Hover / Selected Z-elevation & Circuit Badge */}
      {showBadge && (
        <Html position={[0, 0.14, 0.06]} center distanceFactor={8} style={{ pointerEvents: 'none' }}>
          <div className="whitespace-nowrap rounded-sm border border-ink-primary bg-canvas-surface/95 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-primary shadow-sm">
            {badgeText}
          </div>
        </Html>
      )}
    </group>
  );
});

/**
 * Single-draw-call InstancedMesh for all 3D MEP pipe cylinders, elbows, or wall-chase boxes.
 * Supports click selection by mapping `e.instanceId` back to the owning `MepRoute.id`.
 */
function InstancedPipeLayer({
  geometry,
  material,
  entries,
  mode,
  onSelectRoute,
}: {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  entries: PipeInstanceEntry[] | ElbowInstanceEntry[] | ChaseInstanceEntry[];
  mode: 'pipe' | 'elbow' | 'chase';
  onSelectRoute?: (routeId: string) => void;
}) {
  const meshRef = useRef<THREE.InstancedMesh | null>(null);
  const invalidate = useThree((s) => s.invalidate);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || entries.length === 0) return;

    const dummyObj = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < entries.length; i++) {
      if (mode === 'pipe') {
        const e = entries[i] as PipeInstanceEntry;
        dummyObj.position.set(e.midpoint[0], e.midpoint[1], e.midpoint[2]);
        dummyObj.quaternion.copy(e.quaternion);
        dummyObj.scale.set(e.radius, e.lengthM, e.radius);
        color.set(e.color);
      } else if (mode === 'elbow') {
        const e = entries[i] as ElbowInstanceEntry;
        dummyObj.position.set(e.pos[0], e.pos[1], e.pos[2]);
        dummyObj.quaternion.identity();
        dummyObj.scale.set(e.radius, e.radius, e.radius);
        color.set(e.color);
      } else {
        const e = entries[i] as ChaseInstanceEntry;
        dummyObj.position.set(e.midpoint[0], e.midpoint[1], e.midpoint[2]);
        dummyObj.quaternion.copy(e.quaternion);
        dummyObj.scale.set(e.width, e.lengthM, e.width);
        color.set(e.color);
      }
      dummyObj.updateMatrix();
      mesh.setMatrixAt(i, dummyObj.matrix);
      mesh.setColorAt(i, color);
    }

    mesh.count = entries.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [entries, mode, invalidate]);

  if (entries.length === 0) return null;

  const handleClick =
    mode === 'chase' || !onSelectRoute
      ? undefined
      : (e: ThreeEvent<MouseEvent>) => {
          if (e.instanceId === undefined) return;
          const entry = entries[e.instanceId] as PipeInstanceEntry | ElbowInstanceEntry | undefined;
          if (!entry) return;
          e.stopPropagation();
          onSelectRoute(entry.routeId);
        };

  const handleContextMenu =
    mode === 'chase' || !onSelectRoute
      ? undefined
      : (e: ThreeEvent<MouseEvent>) => {
          if (useUiStore.getState().walkMode3D) return;
          if (e.instanceId === undefined) return;
          const entry = entries[e.instanceId];
          if (!entry || !('routeId' in entry)) return;
          e.stopPropagation();
          e.nativeEvent.preventDefault();
          if (!isRightClickCrisp3D(e.nativeEvent.clientX, e.nativeEvent.clientY)) return;
          markMeshContextHandled3D();
          onSelectRoute(entry.routeId);
          useUiStore.getState().openContextMenu({
            x: e.nativeEvent.clientX,
            y: e.nativeEvent.clientY,
            target: { kind: 'mep_route', id: entry.routeId },
            source: '3d',
          });
        };

  return (
    <instancedMesh
      key={`${mode}_${entries.length}`}
      ref={meshRef}
      args={[geometry, material, entries.length]}
      castShadow={false}
      receiveShadow={false}
      frustumCulled={false}
      raycast={mode === 'chase' ? NOOP_RAYCAST : undefined}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
    />
  );
}

/**
 * Single-draw-call `THREE.LineSegments` renderer for all radiant underfloor heating serpentines
 * (`heating_pex_16`) on a floor — replaces ~800+ individual cylinder/sphere meshes with 1 draw call.
 */
function RadiantLineSegments3D({
  routes,
  opacity,
  selectedRouteId,
}: {
  routes: MepRoute[];
  opacity: number;
  selectedRouteId: string | null;
}) {
  const { geometry, material } = useMemo(() => {
    let segCount = 0;
    for (const r of routes) {
      if (r.points.length >= 2) segCount += r.points.length - 1;
    }

    const positions = new Float32Array(segCount * 6);
    const colors = new Float32Array(segCount * 6);
    const baseColor = new THREE.Color('#EA580C');
    const selColor = new THREE.Color('#0EA5E9');

    let offset = 0;
    for (const r of routes) {
      const c = r.id === selectedRouteId ? selColor : baseColor;
      for (let i = 0; i < r.points.length - 1; i++) {
        const p0 = r.points[i];
        const p1 = r.points[i + 1];
        if (!p0 || !p1) continue;
        const [x0, y0, z0] = toWorld3D(p0.x, p0.y, p0.z);
        const [x1, y1, z1] = toWorld3D(p1.x, p1.y, p1.z);

        positions[offset] = x0;
        positions[offset + 1] = y0;
        positions[offset + 2] = z0;
        positions[offset + 3] = x1;
        positions[offset + 4] = y1;
        positions[offset + 5] = z1;

        colors[offset] = c.r;
        colors[offset + 1] = c.g;
        colors[offset + 2] = c.b;
        colors[offset + 3] = c.r;
        colors[offset + 4] = c.g;
        colors[offset + 5] = c.b;
        offset += 6;
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeBoundingSphere();

    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: opacity < 0.99,
      opacity,
      depthWrite: opacity >= 0.99,
    });

    return { geometry: geom, material: mat };
  }, [routes, opacity, selectedRouteId]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  if (routes.length === 0) return null;

  return (
    <lineSegments
      geometry={geometry}
      material={material}
      castShadow={false}
      receiveShadow={false}
      raycast={NOOP_RAYCAST}
    />
  );
}

export const MepNetwork3D = memo(function MepNetwork3D({ floor }: { floor: FloorLevel }) {
  const layers = useProjectStore((s) => s.project.layers);
  const floors = useProjectStore((s) => s.project.floors);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const setActiveFloorId = useUiStore((s) => s.setActiveFloorId);
  const selection = useUiStore((s) => s.selection);
  const setSelection = useUiStore((s) => s.setSelection);
  const xrayEnabled = useUiStore((s) => s.xrayEnabled);
  const showMepLabels3D = useUiStore((s) => s.showMepLabels3D);
  const highlightWallChases = useUiStore((s) => s.highlightWallChases);
  const showRadiant3D = useUiStore((s) => s.showRadiant3D);
  const renderMode3D = useUiStore((s) => s.renderMode3D);
  const renderQuality = useUiStore((s) => s.renderQuality);
  const renderIndoorLights = useUiStore((s) => s.renderIndoorLights);
  const renderSunTimeHours = useUiStore((s) => s.renderSunTimeHours);
  const realisticLights = renderMode3D || renderQuality === 'realistic';
  const indoorLightBoost = useMemo(() => {
    // Gentle warm fill in bright daylight, full architectural glow at golden hour / night
    const dusk = Math.max(0, Math.min(1, (renderSunTimeHours - 17.0) / 2.6));
    const dawn = Math.max(0, Math.min(1, (7.6 - renderSunTimeHours) / 1.6));
    return 0.6 + 0.7 * Math.max(dusk, dawn * 0.75);
  }, [renderSunTimeHours]);

  const isTopSlopedFloor = useMemo(() => {
    if (floors.length <= 1 && floor.elevationCm <= 0 && floor.id !== 'floor_p1') return false;
    const maxElev = Math.max(...floors.map((f) => f.elevationCm));
    return (
      (floor.id === 'floor_p1' || (floors.length > 1 && floor.elevationCm >= maxElev)) &&
      floor.walls.some((w) => w.height >= 220)
    );
  }, [floors, floor.id, floor.elevationCm, floor.walls]);

  const isActiveFloor = activeFloorId === floor.id;
  const selectedRouteId =
    isActiveFloor && selection?.kind === 'mep_route' ? selection.id : null;

  const selectOnThisFloor = (kind: 'mep_node' | 'mep_route', id: string) => {
    if (useUiStore.getState().walkMode3D) return;
    if (!isActiveFloor) setActiveFloorId(floor.id);
    setSelection({ kind, id });
  };

  // Low-poly shared unit primitives + shared instanced materials with explicit GPU disposal
  const sharedResources = useMemo(() => {
    const unitCylinder = new THREE.CylinderGeometry(1, 1, 1, 8);
    const unitSphere = new THREE.SphereGeometry(1, 6, 6);
    const unitChaseBox = new THREE.BoxGeometry(1, 1, 1);
    const pipeMaterial = new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      roughness: 0.42,
      metalness: 0.12,
    });
    const chaseMaterial = new THREE.MeshBasicMaterial({
      color: '#FFFFFF',
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    return { unitCylinder, unitSphere, unitChaseBox, pipeMaterial, chaseMaterial };
  }, []);

  useEffect(() => {
    return () => {
      sharedResources.unitCylinder.dispose();
      sharedResources.unitSphere.dispose();
      sharedResources.unitChaseBox.dispose();
      sharedResources.pipeMaterial.dispose();
      sharedResources.chaseMaterial.dispose();
    };
  }, [sharedResources]);

  // Separate lightweight radiant loops (LineSegments) from 3D instanced pipes/conduits
  const { radiantLoopRoutes, nonRadiantRoutes } = useMemo(() => {
    const radiant: MepRoute[] = [];
    const pipes: MepRoute[] = [];
    for (const r of floor.mepRoutes) {
      if (r.layer === 'heating' && r.materialType === 'heating_pex_16') {
        radiant.push(r);
      } else {
        pipes.push(r);
      }
    }
    return { radiantLoopRoutes: radiant, nonRadiantRoutes: pipes };
  }, [floor.mepRoutes]);

  // Precompute segment transforms strictly for 3D instanced pipes (never for radiant loops!)
  const pipeGeometryData = useMemo(
    () =>
      nonRadiantRoutes.map((route) => ({
        route,
        ...computeRouteSegments(route),
      })),
    [nonRadiantRoutes],
  );

  // Flatten all visible non-radiant pipes & elbows into 2–3 InstancedMesh batches
  const { pipeInstances, elbowInstances, chaseInstances } = useMemo(() => {
    const pipes: PipeInstanceEntry[] = [];
    const elbows: ElbowInstanceEntry[] = [];
    const chases: ChaseInstanceEntry[] = [];

    for (const { route, segments, elbows: routeElbows } of pipeGeometryData) {
      const layerState = layers[route.layer];
      if (!layerState.visible) continue;

      const isSelected = selectedRouteId === route.id;
      const isLan = route.materialType === 'cable_lan_cat6';
      const isTv = route.materialType === 'cable_tv_coax';
      const isDrain =
        route.materialType === 'drain_pp_40' ||
        route.materialType === 'drain_pp_50' ||
        route.materialType === 'drain_pp_110';
      const isHotWater =
        route.layer === 'plumbing' &&
        !isDrain &&
        (/acs|calda/i.test(route.circuit ?? '') ||
          (route.materialType === 'multilayer_water_20' &&
            !/af|fredda/i.test(route.circuit ?? '')));
      const isColdWater = route.layer === 'plumbing' && !isDrain && !isHotWater;

      const baseRadiusM = Math.max(0.008, (route.diameterMm / 1000) / 2);
      const defaultColor = isSelected
        ? '#0EA5E9'
        : isLan
          ? '#06B6D4'
          : isTv
            ? '#7C3AED'
            : isDrain
              ? '#785A46'
              : isHotWater
                ? '#DC2626'
                : isColdWater
                  ? '#1D4ED8'
                  : MEP_MATERIAL_PRESETS[route.materialType]?.color ??
                    LAYER_META[route.layer].color;

      const supportsChaseMode =
        route.layer === 'electrical' || route.layer === 'plumbing';

      const chaseAccentColor = isSelected
        ? '#0EA5E9'
        : isLan
          ? '#06B6D4'
          : isTv
            ? '#7C3AED'
            : isDrain
              ? '#785A46'
              : isHotWater
                ? '#DC2626'
                : isColdWater
                  ? '#1D4ED8'
                  : '#EA580C';

      const screedAccentColor = isSelected
        ? '#0EA5E9'
        : isLan
          ? '#22D3EE'
          : isTv
            ? '#A78BFA'
            : isDrain
              ? '#A8A29E'
              : isHotWater
                ? '#F87171'
                : isColdWater
                  ? '#60A5FA'
                  : '#38BDF8';

      for (const seg of segments) {
        const isChaseHighlight =
          highlightWallChases && supportsChaseMode && seg.zone === 'wall_chase';
        const isScreedDimmed =
          highlightWallChases && supportsChaseMode && seg.zone === 'floor_screed';

        const segColor = isSelected
          ? '#0EA5E9'
          : isChaseHighlight
            ? chaseAccentColor
            : isScreedDimmed
              ? screedAccentColor
              : defaultColor;

        const segRadius = isChaseHighlight ? baseRadiusM * 1.2 : baseRadiusM;

        pipes.push({
          routeId: route.id,
          midpoint: seg.midpoint,
          quaternion: seg.quaternion,
          radius: segRadius,
          lengthM: seg.lengthM,
          color: segColor,
        });

        if (isChaseHighlight) {
          chases.push({
            midpoint: seg.midpoint,
            quaternion: seg.quaternion,
            width: Math.min(0.08, segRadius * 3.2),
            lengthM: seg.lengthM,
            color: chaseAccentColor,
          });
        }
      }

      for (const elb of routeElbows) {
        const isChase =
          highlightWallChases && supportsChaseMode && elb.zone === 'wall_chase';
        const isScreed =
          highlightWallChases && supportsChaseMode && elb.zone === 'floor_screed';
        const elbColor = isSelected
          ? '#0EA5E9'
          : isChase
            ? chaseAccentColor
            : isScreed
              ? screedAccentColor
              : defaultColor;

        elbows.push({
          routeId: route.id,
          pos: elb.pos,
          radius: baseRadiusM * 1.12,
          color: elbColor,
        });
      }
    }

    return { pipeInstances: pipes, elbowInstances: elbows, chaseInstances: chases };
  }, [pipeGeometryData, layers, selectedRouteId, highlightWallChases]);

  return (
    <group>
      {/* 1. Radiant Floor Heating Serpentines: single batched THREE.LineSegments draw call */}
      {!renderMode3D && showRadiant3D && layers.heating.visible && radiantLoopRoutes.length > 0 && (
        <RadiantLineSegments3D
          routes={radiantLoopRoutes}
          opacity={layers.heating.opacity}
          selectedRouteId={selectedRouteId}
        />
      )}

      {/* 2. All 3D MEP Pipes & Conduits: single InstancedMesh draw call */}
      {!renderMode3D && (
        <InstancedPipeLayer
          geometry={sharedResources.unitCylinder}
          material={sharedResources.pipeMaterial}
          entries={pipeInstances}
          mode="pipe"
          onSelectRoute={(id) => selectOnThisFloor('mep_route', id)}
        />
      )}

      {/* 3. All 90° Pipe Elbows: single InstancedMesh draw call */}
      {!renderMode3D && (
        <InstancedPipeLayer
          geometry={sharedResources.unitSphere}
          material={sharedResources.pipeMaterial}
          entries={elbowInstances}
          mode="elbow"
          onSelectRoute={(id) => selectOnThisFloor('mep_route', id)}
        />
      )}

      {/* 4. Optional Wall-Chase Highlight Bands: single InstancedMesh draw call */}
      {!renderMode3D && highlightWallChases && chaseInstances.length > 0 && (
        <InstancedPipeLayer
          geometry={sharedResources.unitChaseBox}
          material={sharedResources.chaseMaterial}
          entries={chaseInstances}
          mode="chase"
        />
      )}

      {/* 5. 3D Parametric & Detailed Electrical/Plumbing MEP Nodes (no shadows) */}
      {floor.mepNodes.map((node) => {
        const layerState = layers[node.layer];
        const isLightPoint = node.subtype === 'light_point';
        if (!layerState.visible && !(realisticLights && isLightPoint)) return null;

        return (
          <MepNodeMesh3D
            key={node.id}
            node={node}
            selected={isActiveFloor && selection?.kind === 'mep_node' && selection.id === node.id}
            layerOpacity={layerState.visible ? layerState.opacity : 1}
            xrayEnabled={xrayEnabled}
            showLabels={showMepLabels3D}
            isTopSlopedFloor={isTopSlopedFloor}
            realisticLights={realisticLights}
            renderIndoorLights={renderIndoorLights}
            indoorLightBoost={indoorLightBoost}
            onSelect={(id) => selectOnThisFloor('mep_node', id)}
          />
        );
      })}
    </group>
  );
});
