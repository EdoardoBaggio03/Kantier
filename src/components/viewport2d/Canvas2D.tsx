import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Stage,
  Layer,
  Line,
  Rect,
  Circle,
  Arc,
  Text,
  Group,
  Shape,
} from 'react-konva';
import type Konva from 'konva';
import {
  GhostFloorsLayer2D,
  RadiantLayer2D,
  StaticFloorplanLayer2D,
  StaticGridLayer2D,
  StaticUnderlayLayer2D,
} from '@/components/viewport2d/RadiantLayer2D';
import {
  RoomEditHandles2D,
  type RoomEditPreviewState,
} from '@/components/viewport2d/RoomEditHandles2D';
import { AutoTracePanel } from '@/components/viewport2d/AutoTracePanel';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { getUnderlayUrl } from '@/services/underlayStore';
import { computeUnderlayWorldCorners } from '@/engine/underlayMath';
import {
  computeDynamicRulers,
  type DynamicRulerSegment,
} from '@/engine/dynamicRulers';
import { getOpeningCodeMap } from '@/engine/openingsSchedule';
import {
  getVisibleFloorStructure,
  resolveConstructionPhase,
  resolveOpeningEffectivePhase,
} from '@/engine/constructionPhase';
import { buildAutoDimensions } from '@/engine/autoDimensions';
import { computeWallJoinPolygons, type WallJoinResult } from '@/engine/wallJoins';
import {
  computeWallCenterlineFromRef,
  computeWallCommitWithAutoJoin,
  pointAtExactRefDistance,
  resolveWallSnap,
  type WallSnapResult,
} from '@/engine/wallSnap';
import {
  computeMagneticSnap,
  computePolygonAreaSqm,
  computePolygonCentroid,
  computeRoomVolumeCum,
  distance2D,
  findNearestWall,
  formatLength,
  getWallPolygon,
  projectPointOntoSegment,
  wallAngleDeg,
  wallAngleRad,
  wallLength,
  wallMidpoint,
} from '@/engine/geometry';
import {
  MIN_OPENING_WIDTH_CM,
  computeTwoPointOpeningSpan,
  pointAlongWall,
  projectOpeningStartPoint,
  type OpeningPointProjection,
  type OpeningSnapKind,
  type OpeningTwoPointSpan,
} from '@/engine/openingPlacement';
import { computeRoomLabelPoint } from '@/engine/roomGeometry';
import {
  LAYER_META,
  MEP_MATERIAL_PRESETS,
  MEP_NODE_PRESETS,
  ROOM_TYPE_LABELS,
} from '@/data/defaults';
import { getFurniturePreset, resolveCanonicalPresetKey } from '@/data/furnitureCatalog';
import {
  buildOrthogonalRoutePoints,
  detectFurnitureClashes,
  findNearestMepNode2D,
  findRoomAtPoint,
  getSmartDefaultNodeZ,
  snapMepNodeToWall,
} from '@/engine/mepRouting';
import { classifySegmentZone } from '@/engine/autoRouting';
import { isEditingText } from '@/services/editorActions';
import type {
  ConstructionPhase,
  FurnitureItem,
  MepLayerId,
  MepMaterialType,
  MepNode,
  Opening,
  Point2D,
  Point3D,
  Wall,
} from '@/types/project';
import type {
  OpeningPlacementMode,
  SelectionTarget,
  SnapKind,
  WallDrawAlignment,
} from '@/types/tools';

interface CameraState {
  x: number;
  y: number;
  scale: number;
}

const MIN_SCALE = 0.08;
const MAX_SCALE = 8;

const ROOM_FILL_BY_TYPE: Record<string, string> = {
  living: 'rgba(180, 174, 158, 0.20)',
  kitchen: 'rgba(202, 138, 4, 0.14)',
  bedroom: 'rgba(120, 113, 108, 0.18)',
  bathroom: 'rgba(29, 78, 216, 0.14)',
  hallway: 'rgba(148, 163, 184, 0.16)',
  utility: 'rgba(100, 116, 139, 0.16)',
};

function getDefaultMaterialForLayer(layer: MepLayerId): MepMaterialType {
  switch (layer) {
    case 'electrical':
      return 'corrugated_pvc_20';
    case 'plumbing':
      return 'multilayer_water_16';
    case 'heating':
      return 'heating_pex_16';
    case 'gas':
      return 'gas_copper_18';
  }
}

function getMepNodeColor(node: Pick<MepNode, 'layer' | 'subtype'>): string {
  if (node.subtype === 'water_hot') return '#DC2626';
  if (node.subtype === 'drain' || node.subtype === 'drain_stack') return '#475569';
  if (node.subtype === 'lan' || node.subtype === 'wifi_ap') return '#06B6D4';
  if (node.subtype === 'tv_antenna') return '#7C3AED';
  if (node.subtype === 'ev_charger') return '#0F766E';
  return LAYER_META[node.layer].color;
}

/**
 * Computes real 2D polygon vertices (in local cm, front = +d/2) for L/U sofas, L-desks and corner kitchen units.
 */
function getCustomFurniturePolygon2D(
  presetKey: string | undefined,
  w: number,
  d: number,
): number[] | null {
  const key = resolveCanonicalPresetKey(presetKey);
  const hw = w / 2;
  const hd = d / 2;

  if (key === 'sofa_l_left') {
    const mainD = Math.min(95, d * 0.56);
    const chaiseW = Math.min(100, w * 0.38);
    const innerX = -hw + chaiseW;
    const innerY = -hd + mainD;
    return [-hw, -hd, hw, -hd, hw, innerY, innerX, innerY, innerX, hd, -hw, hd];
  }
  if (key === 'sofa_l_right' || key === 'sofa_corner') {
    const mainD = Math.min(95, d * (key === 'sofa_corner' ? 0.42 : 0.56));
    const chaiseW = Math.min(100, w * (key === 'sofa_corner' ? 0.42 : 0.38));
    const innerX = hw - chaiseW;
    const innerY = -hd + mainD;
    return [-hw, -hd, hw, -hd, hw, hd, innerX, hd, innerX, innerY, -hw, innerY];
  }
  if (key === 'sofa_u') {
    const wingW = Math.min(92, w * 0.3);
    const innerY = -hd + Math.min(95, d * 0.54);
    return [
      -hw, -hd,
      hw, -hd,
      hw, hd,
      hw - wingW, hd,
      hw - wingW, innerY,
      -hw + wingW, innerY,
      -hw + wingW, hd,
      -hw, hd,
    ];
  }
  if (key === 'desk_l' || key === 'kitchen_corner') {
    const wingDepth = Math.min(key === 'kitchen_corner' ? 60 : 70, d * 0.52);
    const wingWidth = Math.min(key === 'kitchen_corner' ? 60 : 70, w * 0.48);
    const innerX = hw - wingWidth;
    const innerY = -hd + wingDepth;
    return [-hw, -hd, hw, -hd, hw, hd, innerX, hd, innerX, innerY, -hw, innerY];
  }
  return null;
}

/**
 * Pure vector CAD 2D symbol for MEP nodes (zero emoji).
 * Oriented outward along `node.normal` when wall-snapped.
 */
const MepNodeSymbol2D = memo(function MepNodeSymbol2D({
  node,
  selected,
  highlighted,
  scale,
  draggable,
  onSelect,
  onDragEnd,
  onContextMenu,
}: {
  node: Pick<MepNode, 'id' | 'layer' | 'subtype' | 'position' | 'normal' | 'label' | 'lightStyle'>;
  selected: boolean;
  highlighted?: boolean;
  scale: number;
  draggable?: boolean;
  onSelect?: () => void;
  onDragEnd?: (pos: Point2D) => void;
  onContextMenu?: (e: Konva.KonvaEventObject<PointerEvent>) => void;
}) {
  const color = selected ? '#0EA5E9' : getMepNodeColor(node);
  const sw = Math.max(1.4 / scale, 1.3);
  const r = Math.max(7.5 / scale, 7);
  // Orient local +X along the wall normal when mounted on a wall
  const rotDeg = node.normal ? (Math.atan2(node.normal.y, node.normal.x) * 180) / Math.PI : 0;

  return (
    <Group
      x={node.position.x}
      y={node.position.y}
      rotation={rotDeg}
      draggable={draggable}
      onClick={(e) => {
        if (!onSelect) return;
        e.cancelBubble = true;
        onSelect();
      }}
      onContextMenu={onContextMenu}
      onDragEnd={(e) => {
        if (!onDragEnd) return;
        onDragEnd({ x: e.target.x(), y: e.target.y() });
      }}
    >
      {/* Selection / route target ring */}
      {(selected || highlighted) && (
        <Circle
          radius={r * 1.75}
          stroke={selected ? '#0EA5E9' : '#EA580C'}
          strokeWidth={sw * 1.2}
          dash={[3 / scale, 2 / scale]}
          listening={false}
        />
      )}

      {/* Invisible comfortable click hit area */}
      <Circle radius={r * 1.5} fill="rgba(0,0,0,0.001)" />

      {/* 503 Socket: CAD semicircle + perpendicular stem */}
      {node.subtype === 'socket_503' && (
        <>
          <Line points={[0, 0, r * 0.65, 0]} stroke={color} strokeWidth={sw} />
          <Arc
            x={r * 1.15}
            y={0}
            innerRadius={0}
            outerRadius={r * 0.65}
            angle={180}
            rotation={90}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw}
          />
        </>
      )}

      {/* Switch: CAD circle + angled flag */}
      {node.subtype === 'switch' && (
        <>
          <Circle
            x={r * 0.6}
            y={0}
            radius={r * 0.48}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw}
          />
          <Line
            points={[r * 0.9, -r * 0.3, r * 1.65, -r * 0.95, r * 1.9, -r * 0.6]}
            stroke={color}
            strokeWidth={sw}
          />
        </>
      )}

      {/* Main Electrical Panel */}
      {node.subtype === 'panel' && (
        <>
          <Rect
            x={0}
            y={-r * 1.1}
            width={r * 1.0}
            height={r * 2.2}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw * 1.2}
          />
          <Line
            points={[0, -r * 1.1, r * 1.0, r * 1.1]}
            stroke={color}
            strokeWidth={sw}
          />
        </>
      )}

      {/* Junction Box: square with diagonal cross */}
      {node.subtype === 'junction_box' && (
        <>
          <Rect
            x={-r * 0.65}
            y={-r * 0.65}
            width={r * 1.3}
            height={r * 1.3}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw}
          />
          <Line
            points={[-r * 0.65, -r * 0.65, r * 0.65, r * 0.65]}
            stroke={color}
            strokeWidth={sw * 0.8}
          />
          <Line
            points={[-r * 0.65, r * 0.65, r * 0.65, -r * 0.65]}
            stroke={color}
            strokeWidth={sw * 0.8}
          />
        </>
      )}

      {/* Light Point: classic CAD X-circle (with ring for pendant, inner dot for spot) */}
      {node.subtype === 'light_point' && (
        <>
          {node.lightStyle === 'pendant' && (
            <Circle
              radius={r * 1.18}
              stroke={color}
              strokeWidth={sw * 0.85}
              dash={[2.5 / scale, 2 / scale]}
            />
          )}
          <Circle
            radius={node.lightStyle === 'spot' ? r * 0.62 : r * 0.85}
            fill="#FEF9C3"
            stroke={color}
            strokeWidth={sw}
          />
          <Line
            points={[-r * 0.55, -r * 0.55, r * 0.55, r * 0.55]}
            stroke={color}
            strokeWidth={sw}
          />
          <Line
            points={[-r * 0.55, r * 0.55, r * 0.55, -r * 0.55]}
            stroke={color}
            strokeWidth={sw}
          />
        </>
      )}

      {/* Data / LAN RJ45: CAD triangle */}
      {node.subtype === 'lan' && (
        <Line
          points={[0, -r * 0.7, r * 1.25, 0, 0, r * 0.7]}
          closed
          fill="#FFFFFF"
          stroke={color}
          strokeWidth={sw}
        />
      )}

      {/* Wi-Fi Access Point (PoE): cyan CAD concentric wireless arcs + emitter dot */}
      {node.subtype === 'wifi_ap' && (
        <>
          <Circle
            x={0}
            y={0}
            radius={r * 1.05}
            fill="#ECFEFF"
            stroke={color}
            strokeWidth={sw * 0.9}
          />
          <Arc
            x={0}
            y={r * 0.35}
            innerRadius={r * 0.4}
            outerRadius={r * 0.4}
            angle={90}
            rotation={225}
            stroke={color}
            strokeWidth={sw * 1.2}
          />
          <Arc
            x={0}
            y={r * 0.35}
            innerRadius={r * 0.75}
            outerRadius={r * 0.75}
            angle={90}
            rotation={225}
            stroke={color}
            strokeWidth={sw * 1.2}
          />
          <Arc
            x={0}
            y={r * 0.35}
            innerRadius={r * 1.1}
            outerRadius={r * 1.1}
            angle={90}
            rotation={225}
            stroke={color}
            strokeWidth={sw * 1.1}
          />
          <Circle x={0} y={r * 0.38} radius={r * 0.22} fill={color} />
        </>
      )}

      {/* TV Antenna Coaxial: purple coaxial concentric circles */}
      {node.subtype === 'tv_antenna' && (
        <>
          <Line points={[0, 0, r * 0.55, 0]} stroke={color} strokeWidth={sw} />
          <Circle x={r * 1.05} y={0} radius={r * 0.6} fill="#FFFFFF" stroke={color} strokeWidth={sw} />
          <Circle x={r * 1.05} y={0} radius={r * 0.22} fill={color} />
        </>
      )}

      {/* EV Charger / Wallbox 6/10 mm² CAD Symbol */}
      {node.subtype === 'ev_charger' && (
        <>
          <Rect
            x={0}
            y={-r * 1.0}
            width={r * 1.5}
            height={r * 2.0}
            fill="#CCFBF1"
            stroke={color}
            strokeWidth={sw * 1.3}
          />
          <Line
            points={[r * 0.85, -r * 0.6, r * 0.45, 0, r * 0.85, 0, r * 0.55, r * 0.6]}
            stroke={color}
            strokeWidth={sw * 1.2}
          />
        </>
      )}

      {/* Induction Hob 6mm² Dedicated Point: heavy square with 4 dots */}
      {node.subtype === 'induction_hob' && (
        <>
          <Rect
            x={0}
            y={-r * 0.85}
            width={r * 1.5}
            height={r * 1.7}
            fill="#EFF6FF"
            stroke={color}
            strokeWidth={sw * 1.2}
          />
          {[
            [r * 0.45, -r * 0.35],
            [r * 1.05, -r * 0.35],
            [r * 0.45, r * 0.35],
            [r * 1.05, r * 0.35],
          ].map(([cx, cy], i) => (
            <Circle key={i} x={cx!} y={cy!} radius={r * 0.16} fill={color} />
          ))}
        </>
      )}

      {/* Dedicated Appliance Point: boxed semicircle socket */}
      {node.subtype === 'appliance_point' && (
        <>
          <Rect
            x={0}
            y={-r * 0.75}
            width={r * 1.3}
            height={r * 1.5}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw}
          />
          <Circle x={r * 0.65} y={0} radius={r * 0.36} fill={color} />
        </>
      )}

      {/* Electric Shutter Switch: box with up/down triangles */}
      {node.subtype === 'shutter_switch' && (
        <>
          <Rect
            x={0}
            y={-r * 0.85}
            width={r * 1.25}
            height={r * 1.7}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw}
          />
          <Line
            points={[r * 0.3, -r * 0.15, r * 0.62, -r * 0.6, r * 0.95, -r * 0.15]}
            closed
            fill={color}
          />
          <Line
            points={[r * 0.3, r * 0.15, r * 0.62, r * 0.6, r * 0.95, r * 0.15]}
            closed
            fill={color}
          />
        </>
      )}

      {/* Thermostat: square with horizontal thermometer bar */}
      {node.subtype === 'thermostat' && (
        <>
          <Rect
            x={0}
            y={-r * 0.75}
            width={r * 1.4}
            height={r * 1.5}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw}
          />
          <Rect x={r * 0.25} y={-r * 0.42} width={r * 0.9} height={r * 0.48} fill={color} />
        </>
      )}

      {/* Video Intercom: tall panel with screen */}
      {node.subtype === 'intercom' && (
        <>
          <Rect
            x={0}
            y={-r * 1.0}
            width={r * 1.2}
            height={r * 2.0}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw * 1.1}
          />
          <Rect x={r * 0.2} y={-r * 0.7} width={r * 0.8} height={r * 0.85} fill="#1E293B" />
        </>
      )}

      {/* Heat Pump Indoor Unit (Pompa di Calore) */}
      {node.subtype === 'heat_pump' && (
        <>
          <Rect
            x={0}
            y={-r * 1.6}
            width={r * 2.4}
            height={r * 3.2}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw * 1.3}
          />
          <Line
            points={[0, -r * 1.6, r * 2.4, r * 1.6]}
            stroke={color}
            strokeWidth={sw * 0.85}
          />
          <Circle x={r * 1.2} y={0} radius={r * 0.6} fill="#FFFFFF" stroke={color} strokeWidth={sw} />
        </>
      )}

      {/* AC Split Indoor Unit */}
      {node.subtype === 'ac_split' && (
        <>
          <Rect
            x={0}
            y={-r * 2.1}
            width={r * 0.95}
            height={r * 4.2}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw * 1.1}
          />
          <Line
            points={[r * 0.55, -r * 1.6, r * 0.55, r * 1.6]}
            stroke={color}
            strokeWidth={sw * 0.85}
            dash={[3 / scale, 2 / scale]}
          />
        </>
      )}

      {/* Underfloor Heating Manifold */}
      {node.subtype === 'floor_manifold' && (
        <>
          <Rect
            x={0}
            y={-r * 1.8}
            width={r * 0.95}
            height={r * 3.6}
            fill="#FFF7ED"
            stroke={color}
            strokeWidth={sw * 1.1}
          />
          {[-1.2, -0.6, 0, 0.6, 1.2].map((k) => (
            <Line
              key={k}
              points={[r * 0.35, r * k, r * 1.2, r * k]}
              stroke={color}
              strokeWidth={sw * 0.8}
            />
          ))}
        </>
      )}

      {/* Main Vertical Drain Stack Ø110 */}
      {node.subtype === 'drain_stack' && (
        <>
          <Circle
            x={node.normal ? r * 0.65 : 0}
            y={0}
            radius={Math.max(5.5, r * 0.9)}
            fill="#E2E8F0"
            stroke={color}
            strokeWidth={sw * 1.4}
          />
          <Circle
            x={node.normal ? r * 0.65 : 0}
            y={0}
            radius={Math.max(2.6, r * 0.42)}
            fill={color}
          />
        </>
      )}

      {/* Wall-hung Boiler */}
      {node.subtype === 'boiler' && (
        <>
          <Rect
            x={0}
            y={-r * 1.25}
            width={r * 1.5}
            height={r * 2.5}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw * 1.2}
          />
          <Circle
            x={r * 0.75}
            y={0}
            radius={r * 0.45}
            stroke={color}
            strokeWidth={sw}
          />
        </>
      )}

      {/* Radiator: ribbed rectangle */}
      {node.subtype === 'radiator' && (
        <>
          <Rect
            x={r * 0.2}
            y={-r * 1.8}
            width={r * 0.7}
            height={r * 3.6}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw}
          />
          {[-1.2, -0.6, 0, 0.6, 1.2].map((k) => (
            <Line
              key={k}
              points={[r * 0.2, r * k, r * 0.9, r * k]}
              stroke={color}
              strokeWidth={sw * 0.7}
            />
          ))}
        </>
      )}

      {/* Manifold */}
      {node.subtype === 'manifold' && (
        <>
          <Rect
            x={0}
            y={-r * 1.1}
            width={r * 0.85}
            height={r * 2.2}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw}
          />
          <Line points={[r * 0.42, -r * 0.6, r * 1.15, -r * 0.6]} stroke={color} strokeWidth={sw} />
          <Line points={[r * 0.42, 0, r * 1.15, 0]} stroke={color} strokeWidth={sw} />
          <Line points={[r * 0.42, r * 0.6, r * 1.15, r * 0.6]} stroke={color} strokeWidth={sw} />
        </>
      )}

      {/* Plumbing Cold / Hot / Drain */}
      {(node.subtype === 'water_cold' ||
        node.subtype === 'water_hot' ||
        node.subtype === 'drain') && (
        <>
          <Circle
            x={r * 0.55}
            y={0}
            radius={r * 0.65}
            fill="#FFFFFF"
            stroke={color}
            strokeWidth={sw}
          />
          <Circle x={r * 0.55} y={0} radius={r * 0.24} fill={color} />
        </>
      )}

      {/* Gas Meter */}
      {node.subtype === 'gas_meter' && (
        <>
          <Rect
            x={0}
            y={-r * 0.9}
            width={r * 1.3}
            height={r * 1.8}
            fill="#FEF9C3"
            stroke={color}
            strokeWidth={sw * 1.2}
          />
          <Circle x={r * 0.65} y={0} radius={r * 0.35} stroke={color} strokeWidth={sw} />
        </>
      )}

      {/* Gas Shutoff Valve: CAD bowtie symbol */}
      {node.subtype === 'gas_valve' && (
        <Line
          points={[
            r * 0.2,
            -r * 0.7,
            r * 1.2,
            r * 0.7,
            r * 1.2,
            -r * 0.7,
            r * 0.2,
            r * 0.7,
          ]}
          closed
          fill="#FEF9C3"
          stroke={color}
          strokeWidth={sw}
          perfectDrawEnabled={false}
          shadowForStrokeEnabled={false}
        />
      )}
    </Group>
  );
});

const OpeningSymbol2D = memo(function OpeningSymbol2D({
  opening,
  wall,
  selected,
  scale,
  codeBadge,
  comparativePhase = null,
  previewState,
  draggable = true,
  onSelect,
  onDragOffset,
  onContextMenu,
}: {
  opening: Opening;
  wall: Wall;
  selected: boolean;
  scale: number;
  codeBadge?: string;
  comparativePhase?: ConstructionPhase | null;
  previewState?: 'valid' | 'invalid';
  draggable?: boolean;
  onSelect: () => void;
  onDragOffset: (nextOffset: number) => void;
  onContextMenu?: (e: Konva.KonvaEventObject<PointerEvent>) => void;
}) {
  const len = wallLength(wall);
  if (len < 1) return null;
  const angleDeg = wallAngleDeg(wall);
  const angleRad = wallAngleRad(wall);
  const ux = Math.cos(angleRad);
  const uy = Math.sin(angleRad);

  const cx = wall.start.x + ux * opening.offsetFromStart;
  const cy = wall.start.y + uy * opening.offsetFromStart;
  const halfW = opening.width / 2;
  const halfT = wall.thickness / 2;
  const strokeW = Math.max(1 / scale, 1.2);

  const isDoor = opening.type === 'door' || opening.type === 'french_door';
  const hingeLeft =
    opening.swingDirection === 'left_in' || opening.swingDirection === 'left_out';
  const swingIn =
    opening.swingDirection === 'left_in' || opening.swingDirection === 'right_in';

  const hingeX = hingeLeft ? -halfW : halfW;
  const hingeY = swingIn ? halfT : -halfT;
  const leafTipY = swingIn ? halfT + opening.width : -halfT - opening.width;

  // Arc rotation in local wall coordinates (Konva Arc sweeps clockwise from rotation angle)
  let arcRotation = 0;
  if (hingeLeft && swingIn) arcRotation = 0;
  if (hingeLeft && !swingIn) arcRotation = 270;
  if (!hingeLeft && swingIn) arcRotation = 90;
  if (!hingeLeft && !swingIn) arcRotation = 180;

  const isDemolish = comparativePhase === 'demolish';
  const isNew = comparativePhase === 'new';
  const isInvalidPreview = previewState === 'invalid';
  const isValidPreview = previewState === 'valid';
  const breakFill = isInvalidPreview
    ? '#FEE2E2'
    : isValidPreview
      ? '#FFF7ED'
      : isDemolish
        ? '#FEF08A'
        : isNew
          ? '#FECACA'
          : '#F4F3EF';
  const breakStroke = isInvalidPreview
    ? '#DC2626'
    : isValidPreview
      ? '#EA580C'
      : selected
        ? '#0284C7'
        : isDemolish
          ? '#A16207'
          : isNew
            ? '#B91C1C'
            : '#373A36';
  const jambStroke = isInvalidPreview
    ? '#B91C1C'
    : isValidPreview
      ? '#EA580C'
      : selected
        ? '#0284C7'
        : isDemolish
          ? '#A16207'
          : isNew
            ? '#DC2626'
            : '#1E1F1D';
  const arcStroke = isInvalidPreview
    ? '#EF4444'
    : isValidPreview
      ? '#EA580C'
      : selected
        ? '#0284C7'
        : isDemolish
          ? '#CA8A04'
          : isNew
            ? '#EF4444'
            : '#7E8078';

  return (
    <Group
      x={cx}
      y={cy}
      rotation={angleDeg}
      opacity={previewState ? 0.92 : 1}
      listening={!previewState}
      draggable={draggable && !previewState}
      dragBoundFunc={(pos) => pos}
      onClick={(e) => {
        e.cancelBubble = true;
        onSelect();
      }}
      onContextMenu={onContextMenu}
      onDragMove={(e) => {
        const node = e.target;
        const proj = projectPointOntoSegment(
          { x: node.x(), y: node.y() },
          wall.start,
          wall.end,
        );
        const clamped = Math.max(
          halfW,
          Math.min(Math.max(halfW, len - halfW), proj.offsetFromStart),
        );
        const snappedX = wall.start.x + ux * clamped;
        const snappedY = wall.start.y + uy * clamped;
        node.position({ x: snappedX, y: snappedY });
      }}
      onDragEnd={(e) => {
        const node = e.target;
        const proj = projectPointOntoSegment(
          { x: node.x(), y: node.y() },
          wall.start,
          wall.end,
        );
        const clamped = Math.max(
          halfW,
          Math.min(Math.max(halfW, len - halfW), Math.round(proj.offsetFromStart)),
        );
        onDragOffset(clamped);
      }}
    >
      {/* Clear opening break cutting through the wall */}
      <Rect
        x={-halfW}
        y={-halfT - 1}
        width={opening.width}
        height={wall.thickness + 2}
        fill={breakFill}
        stroke={breakStroke}
        strokeWidth={selected ? strokeW * 1.8 : strokeW * (isDemolish || isNew ? 1.2 : 0.8)}
      />

      {/* Jamb end caps */}
      <Line
        points={[-halfW, -halfT, -halfW, halfT]}
        stroke={jambStroke}
        strokeWidth={strokeW * 1.4}
      />
      <Line
        points={[halfW, -halfT, halfW, halfT]}
        stroke={jambStroke}
        strokeWidth={strokeW * 1.4}
      />

      {/* Window glazing lines */}
      {!isDoor && (
        <>
          <Line
            points={[-halfW, -2.5, halfW, -2.5]}
            stroke={
              isInvalidPreview
                ? '#DC2626'
                : isValidPreview
                  ? '#EA580C'
                  : isDemolish
                    ? '#CA8A04'
                    : isNew
                      ? '#DC2626'
                      : '#0284C7'
            }
            strokeWidth={strokeW * 1.2}
          />
          <Line
            points={[-halfW, 2.5, halfW, 2.5]}
            stroke={
              isInvalidPreview
                ? '#DC2626'
                : isValidPreview
                  ? '#EA580C'
                  : isDemolish
                    ? '#CA8A04'
                    : isNew
                      ? '#DC2626'
                      : '#0284C7'
            }
            strokeWidth={strokeW * 1.2}
          />
        </>
      )}

      {/* Door leaf and 90° architectural swing arc */}
      {isDoor && (
        <>
          <Line
            points={[hingeX, hingeY, hingeX, leafTipY]}
            stroke={jambStroke}
            strokeWidth={strokeW * 1.6}
          />
          <Arc
            x={hingeX}
            y={hingeY}
            innerRadius={opening.width}
            outerRadius={opening.width}
            angle={90}
            rotation={arcRotation}
            stroke={arcStroke}
            strokeWidth={strokeW}
            dash={[4 / scale, 3 / scale]}
            listening={false}
          />
          {opening.type === 'french_door' && (
            <Line
              points={[-halfW, 0, halfW, 0]}
              stroke={isDemolish ? '#CA8A04' : isNew ? '#DC2626' : '#0284C7'}
              strokeWidth={strokeW}
              listening={false}
            />
          )}
        </>
      )}

      {/* Optional Openings Schedule Code Badge (F1, P2, PF1, PB1) kept upright */}
      {codeBadge && (
        <Group
          x={0}
          y={-(halfT + 14 / scale)}
          rotation={-angleDeg}
          listening={false}
        >
          <Rect
            x={-(codeBadge.length * 4 + 6) / scale}
            y={-8.5 / scale}
            width={(codeBadge.length * 8 + 12) / scale}
            height={17 / scale}
            cornerRadius={3 / scale}
            fill={selected ? '#0284C7' : '#1E1F1D'}
            stroke="#FFFFFF"
            strokeWidth={1 / scale}
          />
          <Text
            x={-(codeBadge.length * 4 + 6) / scale}
            y={-5 / scale}
            width={(codeBadge.length * 8 + 12) / scale}
            align="center"
            text={codeBadge}
            fontSize={10 / scale}
            fontFamily="JetBrains Mono, Consolas, monospace"
            fontStyle="bold"
            fill="#FFFFFF"
          />
        </Group>
      )}
    </Group>
  );
});

export function Canvas2D() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const cursorRafRef = useRef<number | null>(null);
  const pendingCursorRef = useRef<{ pt: Point2D; snap: SnapKind } | null>(null);

  const floors = useProjectStore((s) => s.project.floors);
  const siteNotes = useProjectStore((s) => s.project.siteNotes);
  const layers = useProjectStore((s) => s.project.layers);
  const unit = useProjectStore((s) => s.project.meta.unit);
  const addWallWithJoins = useProjectStore((s) => s.addWallWithJoins);
  const updateWall = useProjectStore((s) => s.updateWall);
  const addOpening = useProjectStore((s) => s.addOpening);
  const updateOpening = useProjectStore((s) => s.updateOpening);
  const addRoom = useProjectStore((s) => s.addRoom);
  const updateRoom = useProjectStore((s) => s.updateRoom);
  const addMepNode = useProjectStore((s) => s.addMepNode);
  const updateMepNode = useProjectStore((s) => s.updateMepNode);
  const addMepRoute = useProjectStore((s) => s.addMepRoute);
  const addFurniture = useProjectStore((s) => s.addFurniture);
  const updateFurniture = useProjectStore((s) => s.updateFurniture);
  const addSiteNote = useProjectStore((s) => s.addSiteNote);
  const updateSiteNote = useProjectStore((s) => s.updateSiteNote);
  const setFloorplan = useProjectStore((s) => s.setFloorplan);
  const updateFloorUnderlay = useProjectStore((s) => s.updateFloorUnderlay);
  const toggleLayerVisibility = useProjectStore((s) => s.toggleLayerVisibility);

  const activeTool = useUiStore((s) => s.activeTool);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const showGhostFloor2D = useUiStore((s) => s.showGhostFloor2D);
  const setShowGhostFloor2D = useUiStore((s) => s.setShowGhostFloor2D);
  const showSiteNotes = useUiStore((s) => s.showSiteNotes);
  const showOpeningCodes = useUiStore((s) => s.showOpeningCodes);
  const showAutoDimensions = useUiStore((s) => s.showAutoDimensions);
  const autoTraceActive = useUiStore((s) => s.autoTraceActive);
  const autoTraceResult = useUiStore((s) => s.autoTraceResult);
  const phaseView = useUiStore((s) => s.phaseView);
  const focusTargetRequest = useUiStore((s) => s.focusTargetRequest);
  const checkFurnitureClashes = useUiStore((s) => s.checkFurnitureClashes);
  const highlightWallChases = useUiStore((s) => s.highlightWallChases);
  const setHighlightWallChases = useUiStore((s) => s.setHighlightWallChases);
  const selection = useUiStore((s) => s.selection);

  const activeFloor = useMemo(
    () => floors.find((f) => f.id === activeFloorId) ?? floors[0]!,
    [floors, activeFloorId],
  );
  const activeFloorSiteNotes = useMemo(
    () => (siteNotes ?? []).filter((n) => n.floorId === activeFloor.id),
    [siteNotes, activeFloor.id],
  );
  const openingCodeMap = useMemo(() => {
    if (!showOpeningCodes) return null;
    return getOpeningCodeMap(useProjectStore.getState().project, phaseView);
  }, [showOpeningCodes, floors, phaseView]);
  const {
    walls: visibleWalls,
    openings: visibleOpenings,
    wallMap: visibleWallMap,
  } = useMemo(
    () => getVisibleFloorStructure(activeFloor, phaseView),
    [activeFloor, phaseView],
  );
  const wallJoins = useMemo(
    () => computeWallJoinPolygons(visibleWalls, phaseView),
    [visibleWalls, phaseView],
  );
  const autoDimensions = useMemo(
    () => (showAutoDimensions ? buildAutoDimensions(activeFloor, phaseView) : null),
    [showAutoDimensions, activeFloor, phaseView],
  );
  const ghostFloors = useMemo(
    () => floors.filter((f) => f.id !== activeFloor.id),
    [floors, activeFloor.id],
  );
  // Stairs rising UP into the active floor from the floor below (rendered as GIÙ arrival/void on P1)
  const incomingStairsFromBelow = useMemo(() => {
    if (activeFloor.elevationCm <= 0) return [];
    return floors
      .filter((f) => f.elevationCm < activeFloor.elevationCm)
      .flatMap((f) =>
        (f.stairs ?? []).filter(
          (st) => Math.abs(f.elevationCm + st.totalRiseCm - activeFloor.elevationCm) <= 40,
        ),
      );
  }, [floors, activeFloor.elevationCm]);
  const { heatingRoutes, nonHeatingRoutes } = useMemo(() => {
    const heat: typeof activeFloor.mepRoutes = [];
    const rest: typeof activeFloor.mepRoutes = [];
    for (const r of activeFloor.mepRoutes) {
      if (r.layer === 'heating') heat.push(r);
      else rest.push(r);
    }
    return { heatingRoutes: heat, nonHeatingRoutes: rest };
  }, [activeFloor.mepRoutes]);
  const clashingFurnitureIds = useMemo(() => {
    if (!checkFurnitureClashes || activeFloor.furniture.length === 0) return new Set<string>();
    return detectFurnitureClashes(activeFloor).clashingFurnitureIds;
  }, [checkFurnitureClashes, activeFloor]);
  const setSelection = useUiStore((s) => s.setSelection);
  const snap = useUiStore((s) => s.snap);
  const draft = useUiStore((s) => s.draft);
  const wallDrawAlignment = useUiStore((s) => s.wallDrawAlignment);
  const setWallDrawAlignment = useUiStore((s) => s.setWallDrawAlignment);
  const cycleWallDrawAlignment = useUiStore((s) => s.cycleWallDrawAlignment);
  const openingPlacementMode = useUiStore((s) => s.openingPlacementMode);
  const setOpeningPlacementMode = useUiStore((s) => s.setOpeningPlacementMode);
  const openingSwingDirection = useUiStore((s) => s.openingSwingDirection);
  const triggerInvalidate3D = useUiStore((s) => s.triggerInvalidate3D);
  const setCursorFeedback = useUiStore((s) => s.setCursorFeedback);
  const setCursorInCanvas2D = useUiStore((s) => s.setCursorInCanvas2D);
  const setZoomPercent = useUiStore((s) => s.setZoomPercent);
  const resetViewCounter = useUiStore((s) => s.resetViewCounter);
  const setPendingCalibration = useUiStore((s) => s.setPendingCalibration);
  const placementRotation = useUiStore((s) => s.placementRotation);
  const setDraggingFurniture2D = useUiStore((s) => s.setDraggingFurniture2D);
  const openContextMenu = useUiStore((s) => s.openContextMenu);
  const notify = useUiStore((s) => s.notify);

  const [size, setSize] = useState({ width: 900, height: 600 });
  const [camera, setCamera] = useState<CameraState>({ x: 180, y: 120, scale: 0.85 });

  // Panning state (middle mouse, Space+Left in any tool, or Left-drag on empty canvas/room in Select mode)
  const [spacePressed, setSpacePressed] = useState(false);
  const panRef = useRef<{
    active: boolean;
    pendingLeftPan: boolean;
    pendingRoomId: string | null;
    didDrag: boolean;
    startClientX: number;
    startClientY: number;
    originCamX: number;
    originCamY: number;
  }>({
    active: false,
    pendingLeftPan: false,
    pendingRoomId: null,
    didDrag: false,
    startClientX: 0,
    startClientY: 0,
    originCamX: 0,
    originCamY: 0,
  });
  const suppressNextClickRef = useRef(false);
  const [isPanning, setIsPanning] = useState(false);

  // Live rotation during existing furniture drag (commits position + rotation in 1 Undo step on dragEnd)
  const draggingFurnitureRef = useRef<{
    id: string;
    currentRotZ: number;
    node: Konva.Group | null;
  } | null>(null);
  const [dragRotLabel, setDragRotLabel] = useState<{
    rotZ: number;
    x: number;
    y: number;
  } | null>(null);
  const dynamicRulersRef = useRef<DynamicRulerSegment[] | null>(null);
  const dynamicRulersLayerRef = useRef<Konva.Layer | null>(null);
  const shiftPressedRef = useRef(false);
  const altPressedRef = useRef(false);
  const rawCursorWorldRef = useRef<Point2D | null>(null);

  // Interactive drafting state
  const [wallAnchor, setWallAnchor] = useState<Point2D | null>(null);
  const [wallChainStart, setWallChainStart] = useState<Point2D | null>(null);
  const [lastChainWallId, setLastChainWallId] = useState<string | null>(null);
  const [lastChainAngleRad, setLastChainAngleRad] = useState<number | null>(null);
  const [wallStartTargetId, setWallStartTargetId] = useState<string | undefined>(undefined);
  const [wallSnapResult, setWallSnapResult] = useState<WallSnapResult | null>(null);
  const [typedLength, setTypedLength] = useState('');
  const [roomPoints, setRoomPoints] = useState<Point2D[]>([]);
  const [calibrateStart, setCalibrateStart] = useState<Point2D | null>(null);
  const [measureSegment, setMeasureSegment] = useState<{
    start: Point2D;
    end: Point2D | null;
  } | null>(null);
  const [routeStartNodeId, setRouteStartNodeId] = useState<string | null>(null);
  const [hoveredMepNodeId, setHoveredMepNodeId] = useState<string | null>(null);
  const [routePolylinePts, setRoutePolylinePts] = useState<Point3D[]>([]);
  const [mepNodePreview, setMepNodePreview] = useState<{
    position: Point3D;
    wallId?: string;
    normal?: Point2D;
    roomName?: string;
  } | null>(null);

  const [hoverPoint, setHoverPoint] = useState<Point2D | null>(null);
  const [hoverSnapKind, setHoverSnapKind] = useState<SnapKind>('none');
  const [openingPreview, setOpeningPreview] = useState<{
    wall: Wall;
    offsetFromStart: number;
  } | null>(null);
  const [openingAnchor, setOpeningAnchor] = useState<{
    wallId: string;
    offset1: number;
  } | null>(null);
  const [openingHoverStart, setOpeningHoverStart] =
    useState<OpeningPointProjection | null>(null);
  const [openingSpanPreview, setOpeningSpanPreview] =
    useState<OpeningTwoPointSpan | null>(null);
  const [roomEditPreview, setRoomEditPreview] = useState<RoomEditPreviewState | null>(null);

  useEffect(() => {
    setRoomEditPreview(null);
  }, [selection?.kind, selection?.id, activeTool, activeFloor.id]);

  // Floorplan HTMLImageElement loader
  const [floorplanImg, setFloorplanImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!activeFloor.floorplan.dataUrl) {
      setFloorplanImg(null);
      return;
    }
    const img = new window.Image();
    img.onload = () => setFloorplanImg(img);
    img.src = activeFloor.floorplan.dataUrl;
  }, [activeFloor.floorplan.dataUrl]);

  // Local IndexedDB Underlay HTMLImageElement loader (100% offline, silent fallback if missing)
  const [underlayImg, setUnderlayImg] = useState<HTMLImageElement | null>(null);
  const activeUnderlayImageId = activeFloor.underlay?.imageId ?? null;
  useEffect(() => {
    let cancelled = false;
    if (!activeUnderlayImageId) {
      setUnderlayImg(null);
      return;
    }
    void getUnderlayUrl(activeUnderlayImageId).then((url) => {
      if (cancelled) return;
      if (!url) {
        setUnderlayImg(null);
        return;
      }
      const img = new window.Image();
      img.onload = () => {
        if (!cancelled) setUnderlayImg(img);
      };
      img.onerror = () => {
        if (!cancelled) setUnderlayImg(null);
      };
      img.src = url;
    });
    return () => {
      cancelled = true;
    };
  }, [activeUnderlayImageId]);

  const updateDynamicRulersForDrag = useCallback(
    (item: FurnitureItem, liveX: number, liveY: number, liveRotZ: number) => {
      if (!useUiStore.getState().showDynamicRulers) {
        if (dynamicRulersRef.current !== null) {
          dynamicRulersRef.current = null;
          dynamicRulersLayerRef.current?.batchDraw();
        }
        return;
      }
      dynamicRulersRef.current = computeDynamicRulers(
        {
          id: item.id,
          x: liveX,
          y: liveY,
          w: item.dimensions.w,
          d: item.dimensions.d,
          rotZ: liveRotZ,
          z: item.position.z,
          h: item.dimensions.h,
        },
        activeFloor.walls,
        activeFloor.furniture,
        400,
      );
      dynamicRulersLayerRef.current?.batchDraw();
    },
    [activeFloor.walls, activeFloor.furniture],
  );

  const clearDynamicRulers = useCallback(() => {
    if (dynamicRulersRef.current !== null) {
      dynamicRulersRef.current = null;
      dynamicRulersLayerRef.current?.batchDraw();
    }
  }, []);

  // Center 2D camera when an issue is clicked in CompliancePanel
  const lastFocusSeqRef = useRef(0);
  useEffect(() => {
    if (!focusTargetRequest || focusTargetRequest.seq === lastFocusSeqRef.current) return;
    if (focusTargetRequest.floorId && focusTargetRequest.floorId !== activeFloor.id) return;
    if (size.width <= 100 || size.height <= 100) return;
    lastFocusSeqRef.current = focusTargetRequest.seq;

    const { target } = focusTargetRequest;
    let center: Point2D | null = null;
    if (target.kind === 'wall') {
      const w = activeFloor.walls.find((x) => x.id === target.id);
      if (w) center = { x: (w.start.x + w.end.x) / 2, y: (w.start.y + w.end.y) / 2 };
    } else if (target.kind === 'opening') {
      const op = activeFloor.openings.find((x) => x.id === target.id);
      const w = op ? activeFloor.walls.find((x) => x.id === op.wallId) : undefined;
      if (op && w) {
        const rad = wallAngleRad(w);
        center = {
          x: w.start.x + Math.cos(rad) * op.offsetFromStart,
          y: w.start.y + Math.sin(rad) * op.offsetFromStart,
        };
      }
    } else if (target.kind === 'room') {
      const r = activeFloor.rooms.find((x) => x.id === target.id);
      if (r && r.points.length > 0) {
        center = computeRoomLabelPoint(r.points);
      }
    } else if (target.kind === 'mep_node') {
      const n = activeFloor.mepNodes.find((x) => x.id === target.id);
      if (n) center = { x: n.position.x, y: n.position.y };
    } else if (target.kind === 'mep_route') {
      const rt = activeFloor.mepRoutes.find((x) => x.id === target.id);
      if (rt && rt.points.length > 0) {
        const mid = rt.points[Math.floor(rt.points.length / 2)]!;
        center = { x: mid.x, y: mid.y };
      }
    } else if (target.kind === 'furniture') {
      const f = activeFloor.furniture.find((x) => x.id === target.id);
      if (f) center = { x: f.position.x, y: f.position.y };
    } else if (target.kind === 'site_note') {
      const sn = (siteNotes ?? []).find((x) => x.id === target.id);
      if (sn) center = { x: sn.x, y: sn.y };
    }

    if (center) {
      setCamera((prev) => {
        const nextScale = Math.max(0.65, Math.min(1.6, prev.scale));
        return {
          scale: nextScale,
          x: size.width / 2 - center!.x * nextScale,
          y: size.height / 2 - center!.y * nextScale,
        };
      });
    }
  }, [focusTargetRequest, activeFloor, siteNotes, size.width, size.height]);

  // Responsive container ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Sync zoom percentage to status bar
  useEffect(() => {
    setZoomPercent(Math.round(camera.scale * 100));
  }, [camera.scale, setZoomPercent]);

  // Auto-fit once on initial mount when geometry exists, and whenever resetViewCounter increments
  const initialFitDoneRef = useRef(false);
  const lastResetViewCounterRef = useRef(resetViewCounter);
  useEffect(() => {
    const hasGeometry =
      activeFloor.walls.length > 0 ||
      activeFloor.rooms.length > 0 ||
      Boolean(activeFloor.underlay) ||
      activeFloor.floorplan.naturalWidth > 0;
    const explicitReset = resetViewCounter !== lastResetViewCounterRef.current;

    if (!explicitReset && (initialFitDoneRef.current || !hasGeometry)) {
      return;
    }
    if (size.width <= 100 || size.height <= 100) return;
    initialFitDoneRef.current = true;
    lastResetViewCounterRef.current = resetViewCounter;

    const allPts: Point2D[] = [];
    for (const w of activeFloor.walls) {
      allPts.push(w.start, w.end);
    }
    for (const r of activeFloor.rooms) {
      allPts.push(...r.points);
    }
    if (allPts.length === 0 && activeFloor.underlay) {
      allPts.push(...computeUnderlayWorldCorners(activeFloor.underlay));
    }
    if (allPts.length === 0 && activeFloor.floorplan.dataUrl && activeFloor.floorplan.naturalWidth > 0) {
      const fw = (activeFloor.floorplan.naturalWidth / activeFloor.floorplan.pixelsPerMeter) * 100;
      const fh = (activeFloor.floorplan.naturalHeight / activeFloor.floorplan.pixelsPerMeter) * 100;
      allPts.push(
        { x: activeFloor.floorplan.offsetX, y: activeFloor.floorplan.offsetY },
        { x: activeFloor.floorplan.offsetX + fw, y: activeFloor.floorplan.offsetY + fh },
      );
    }

    if (allPts.length === 0) {
      setCamera({ x: size.width * 0.2, y: size.height * 0.2, scale: 0.85 });
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of allPts) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    const bw = Math.max(200, maxX - minX);
    const bh = Math.max(200, maxY - minY);
    const padding = 90;
    const nextScale = Math.max(
      MIN_SCALE,
      Math.min(2.5, Math.min((size.width - padding) / bw, (size.height - padding) / bh)),
    );
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setCamera({
      scale: nextScale,
      x: size.width / 2 - cx * nextScale,
      y: size.height / 2 - cy * nextScale,
    });
  }, [resetViewCounter, size.width, size.height, activeFloor.walls, activeFloor.rooms, activeFloor.floorplan, activeFloor.underlay]);

  const resetWallChain = useCallback(() => {
    setWallAnchor(null);
    setWallChainStart(null);
    setLastChainWallId(null);
    setLastChainAngleRad(null);
    setWallStartTargetId(undefined);
    setTypedLength('');
  }, []);

  const commitWallSegment = useCallback(
    (p1: Point2D, p2: Point2D, endTargetWallId?: string) => {
      const plan = computeWallCommitWithAutoJoin({
        refStart: p1,
        refEnd: p2,
        thicknessCm: draft.wallThicknessCm,
        alignment: wallDrawAlignment,
        existingWalls: visibleWalls,
        existingOpenings: activeFloor.openings,
        joinPolygons: wallJoins,
        prevChainWallId: lastChainWallId,
        chainStartPoint: wallChainStart,
        startTargetWallId: wallStartTargetId,
        endTargetWallId,
      });

      const id = addWallWithJoins(
        {
          start: plan.start,
          end: plan.end,
          thickness: draft.wallThicknessCm,
          height: draft.wallHeightCm,
          type: draft.wallType,
        },
        plan.neighborAdjustments,
      );
      triggerInvalidate3D();
      setSelection({ kind: 'wall', id });

      if (plan.closedLoop) {
        resetWallChain();
      } else {
        setWallAnchor(p2);
        setLastChainWallId(id);
        setLastChainAngleRad(Math.atan2(p2.y - p1.y, p2.x - p1.x));
        setWallStartTargetId(endTargetWallId);
        setTypedLength('');
      }
    },
    [
      draft.wallThicknessCm,
      draft.wallHeightCm,
      draft.wallType,
      wallDrawAlignment,
      visibleWalls,
      activeFloor.openings,
      wallJoins,
      lastChainWallId,
      wallChainStart,
      wallStartTargetId,
      addWallWithJoins,
      triggerInvalidate3D,
      setSelection,
      resetWallChain,
    ],
  );

  // Clear in-progress drafting when switching tools
  useEffect(() => {
    resetWallChain();
    setWallSnapResult(null);
    clearDynamicRulers();
    setRoomPoints([]);
    setCalibrateStart(null);
    setMeasureSegment(null);
    setOpeningPreview(null);
    setOpeningAnchor(null);
    setOpeningHoverStart(null);
    setOpeningSpanPreview(null);
    setRouteStartNodeId(null);
    setHoveredMepNodeId(null);
    setRoutePolylinePts([]);
    setMepNodePreview(null);
  }, [activeTool, draft.mepRouteMode, resetWallChain]);

  // Clear pending opening placement when switching floor, phase view, or placement mode (preserved across Space+drag pan)
  useEffect(() => {
    setOpeningPreview(null);
    setOpeningAnchor(null);
    setOpeningHoverStart(null);
    setOpeningSpanPreview(null);
  }, [activeFloor.id, openingPlacementMode, phaseView]);

  // Keyboard handling for Space pan, drag R-rotation, Escape cancel, Enter confirm, and direct wall length entry
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ui = useUiStore.getState();
      if (ui.walkMode3D) return;
      if (isEditingText(e)) return;

      if (e.key === 'Shift') {
        shiftPressedRef.current = true;
      }
      if (e.key === 'Alt') {
        altPressedRef.current = true;
      }

      // Tab cycles wall reference line (Filo SX -> Centro -> Filo DX) in real time
      if (
        activeTool === 'wall' &&
        e.key === 'Tab' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        cycleWallDrawAlignment();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }

      // Live rotation while actively dragging an existing furniture item in 2D
      if (
        draggingFurnitureRef.current &&
        !e.ctrlKey &&
        !e.metaKey &&
        e.key.toLowerCase() === 'r'
      ) {
        e.preventDefault();
        const delta = e.altKey ? (e.shiftKey ? -15 : 15) : e.shiftKey ? -90 : 90;
        const cur = draggingFurnitureRef.current;
        const nextRot = ((Math.round(cur.currentRotZ + delta) % 360) + 360) % 360;
        cur.currentRotZ = nextRot;
        if (cur.node) {
          cur.node.rotation(nextRot);
          cur.node.getLayer()?.batchDraw();
          setDragRotLabel({ rotZ: nextRot, x: cur.node.x(), y: cur.node.y() });
          const draggedItem = activeFloor.furniture.find((f) => f.id === cur.id);
          if (draggedItem) {
            updateDynamicRulersForDrag(draggedItem, cur.node.x(), cur.node.y(), nextRot);
          }
        }
        return;
      }

      if (e.key === 'Escape') {
        // Let App.tsx close ContextMenu / ShortcutsModal first without clearing tool/selection
        if (ui.contextMenu || ui.shortcutsModalOpen) return;
        // If actively chaining a wall, Esc first terminates the active chain cleanly
        if (activeTool === 'wall' && wallAnchor !== null) {
          resetWallChain();
          return;
        }
        // If placing a 2-point opening after Click 1, Esc cancels only the 1st point and stays in tool
        if ((activeTool === 'door' || activeTool === 'window') && openingAnchor !== null) {
          setOpeningAnchor(null);
          setOpeningSpanPreview(null);
          return;
        }
        resetWallChain();
        setOpeningAnchor(null);
        setOpeningHoverStart(null);
        setOpeningSpanPreview(null);
        setOpeningPreview(null);
        setRoomPoints([]);
        setCalibrateStart(null);
        setMeasureSegment(null);
        setRouteStartNodeId(null);
        setRoutePolylinePts([]);
        if (activeTool !== 'select') {
          setActiveTool('select');
        } else {
          setSelection(null);
        }
        return;
      }

      // Direct keyboard numeric length input while drawing a wall
      if (activeTool === 'wall' && wallAnchor) {
        if (/^[0-9.,]$/.test(e.key)) {
          e.preventDefault();
          setTypedLength((prev) => (prev.length < 8 ? prev + e.key : prev));
          return;
        }
        if (e.key === 'Backspace' && typedLength.length > 0) {
          e.preventDefault();
          setTypedLength((prev) => prev.slice(0, -1));
          return;
        }
        if (e.key === 'Enter' && typedLength.length > 0) {
          e.preventDefault();
          const parsed = Number(typedLength.replace(',', '.'));
          if (Number.isFinite(parsed) && parsed >= 5) {
            const distCm = unit === 'm' ? parsed * 100 : parsed;
            const dirTarget = hoverPoint ?? { x: wallAnchor.x + 100, y: wallAnchor.y };
            const lockedRad =
              wallSnapResult?.angleLocked && wallSnapResult.lockedAngleDeg !== undefined
                ? (wallSnapResult.lockedAngleDeg * Math.PI) / 180
                : null;
            const endPt = pointAtExactRefDistance(wallAnchor, dirTarget, distCm, lockedRad);
            commitWallSegment(wallAnchor, endPt, undefined);
          }
          return;
        }
      }

      // Close room polygon with Enter
      if (activeTool === 'room' && e.key === 'Enter' && roomPoints.length >= 3) {
        e.preventDefault();
        const nextIndex = activeFloor.rooms.length + 1;
        const id = addRoom({
          name: `${ROOM_TYPE_LABELS[draft.roomType]} ${nextIndex}`,
          type: draft.roomType,
          points: roomPoints,
          ceilingHeight: draft.roomCeilingCm,
        });
        setSelection({ kind: 'room', id });
        setRoomPoints([]);
        notify('Stanza creata con calcolo automatico area e volume.');
        return;
      }

      // Finish manual MEP route polyline with Enter
      if (
        activeTool === 'mep_route' &&
        draft.mepRouteMode === 'polyline' &&
        e.key === 'Enter' &&
        routePolylinePts.length >= 2
      ) {
        e.preventDefault();
        const id = addMepRoute({
          layer: draft.mepRouteLayer,
          materialType: draft.mepRouteMaterial,
          diameterMm: draft.mepRouteDiameterMm,
          points: routePolylinePts,
          circuit: draft.mepRouteCircuit || undefined,
        });
        setSelection({ kind: 'mep_route', id });
        setRoutePolylinePts([]);
        notify('Traccia impianto salvata.');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') {
        shiftPressedRef.current = false;
      }
      if (e.key === 'Alt') {
        altPressedRef.current = false;
      }
      if (e.code === 'Space') {
        setSpacePressed(false);
        if (panRef.current.active && !panRef.current.pendingLeftPan) {
          panRef.current.active = false;
          setIsPanning(false);
        }
      }
    };

    const onWindowBlur = () => {
      shiftPressedRef.current = false;
      altPressedRef.current = false;
      setSpacePressed(false);
      clearDynamicRulers();
      panRef.current.active = false;
      panRef.current.pendingLeftPan = false;
      panRef.current.pendingRoomId = null;
      panRef.current.didDrag = false;
      setIsPanning(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [
    activeTool,
    wallAnchor,
    openingAnchor,
    typedLength,
    hoverPoint,
    wallSnapResult,
    snap.enabled,
    snap.ortho,
    draft,
    roomPoints,
    unit,
    activeFloor.rooms.length,
    activeFloor.furniture,
    commitWallSegment,
    resetWallChain,
    cycleWallDrawAlignment,
    addRoom,
    addMepRoute,
    routePolylinePts,
    setActiveTool,
    setSelection,
    updateDynamicRulersForDrag,
    clearDynamicRulers,
    notify,
  ]);

  const screenToWorld = (screenX: number, screenY: number): Point2D => ({
    x: (screenX - camera.x) / camera.scale,
    y: (screenY - camera.y) / camera.scale,
  });

  // Mouse-wheel zoom centered strictly on cursor position
  const handleWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    const oldScale = camera.scale;
    const zoomFactor = 1.12;
    const zoomIn = e.evt.deltaY < 0;
    const nextScale = Math.max(
      MIN_SCALE,
      Math.min(MAX_SCALE, zoomIn ? oldScale * zoomFactor : oldScale / zoomFactor),
    );

    const worldUnderCursorX = (pointer.x - camera.x) / oldScale;
    const worldUnderCursorY = (pointer.y - camera.y) / oldScale;

    setCamera({
      scale: nextScale,
      x: pointer.x - worldUnderCursorX * nextScale,
      y: pointer.y - worldUnderCursorY * nextScale,
    });
  };

  const hasActiveDraftingChain = () =>
    wallAnchor !== null ||
    openingAnchor !== null ||
    roomPoints.length > 0 ||
    calibrateStart !== null ||
    measureSegment !== null ||
    routeStartNodeId !== null ||
    routePolylinePts.length > 0;

  const cancelDraftingChain = () => {
    resetWallChain();
    setOpeningAnchor(null);
    setOpeningSpanPreview(null);
    setRoomPoints([]);
    setCalibrateStart(null);
    setMeasureSegment(null);
    setRouteStartNodeId(null);
    setRoutePolylinePts([]);
  };

  const openCanvasContextMenu = (
    e: Konva.KonvaEventObject<PointerEvent>,
    target: SelectionTarget | null,
  ) => {
    e.evt.preventDefault();
    if (hasActiveDraftingChain()) {
      cancelDraftingChain();
      return;
    }

    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition();
    const worldPoint2D = pointer ? screenToWorld(pointer.x, pointer.y) : null;

    if (target) {
      const curSel = useUiStore.getState().selection;
      if (!curSel || curSel.kind !== target.kind || curSel.id !== target.id) {
        setSelection(target);
      }
    }

    openContextMenu({
      x: e.evt.clientX,
      y: e.evt.clientY,
      target,
      worldPoint2D,
      source: '2d',
    });
  };

  // Ensure mouseup outside the canvas cleanly terminates pan & updates selection if click <= 4px
  useEffect(() => {
    const onWindowMouseMove = (evt: MouseEvent) => {
      const pan = panRef.current;
      if (!pan.active && !pan.pendingLeftPan) return;
      const dx = evt.clientX - pan.startClientX;
      const dy = evt.clientY - pan.startClientY;
      if (pan.pendingLeftPan && !pan.active) {
        if (Math.hypot(dx, dy) <= 4) return;
        pan.active = true;
        pan.didDrag = true;
        suppressNextClickRef.current = true;
        setIsPanning(true);
      }
      if (pan.active) {
        setCamera((prev) => ({
          ...prev,
          x: pan.originCamX + dx,
          y: pan.originCamY + dy,
        }));
      }
    };

    const onWindowMouseUp = () => {
      const pan = panRef.current;
      if (!pan.active && !pan.pendingLeftPan) return;
      const wasPendingLeft = pan.pendingLeftPan;
      const didDrag = pan.didDrag;
      const pendingRoomId = pan.pendingRoomId;

      pan.active = false;
      pan.pendingLeftPan = false;
      pan.pendingRoomId = null;
      pan.didDrag = false;
      setIsPanning(false);

      if (didDrag) {
        suppressNextClickRef.current = true;
        window.requestAnimationFrame(() => {
          suppressNextClickRef.current = false;
        });
      } else if (wasPendingLeft) {
        if (pendingRoomId) {
          setSelection({ kind: 'room', id: pendingRoomId });
        } else {
          setSelection(null);
        }
      }
    };

    window.addEventListener('mousemove', onWindowMouseMove);
    window.addEventListener('mouseup', onWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('mouseup', onWindowMouseUp);
    };
  }, [setSelection]);

  const handleMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const evt = e.evt;

    // Right click is handled by onContextMenu (cancels active chain or opens ContextMenu)
    if (evt.button === 2) {
      return;
    }

    // Middle mouse button OR Space + left click activates immediate CAD pan in any tool
    if (evt.button === 1 || (spacePressed && evt.button === 0)) {
      evt.preventDefault();
      suppressNextClickRef.current = true;
      panRef.current = {
        active: true,
        pendingLeftPan: false,
        pendingRoomId: null,
        didDrag: true,
        startClientX: evt.clientX,
        startClientY: evt.clientY,
        originCamX: camera.x,
        originCamY: camera.y,
      };
      setIsPanning(true);
      return;
    }

    if (evt.button !== 0) return;

    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition();
    if (!pointer) return;
    const rawWorld = screenToWorld(pointer.x, pointer.y);

    // In Select tool, left-drag on empty canvas OR room interior starts smooth pan (>4px); <=4px performs click selection
    if (activeTool === 'select') {
      const isEmptyStage = e.target === stage;
      const isRoomHit = e.target.name() === 'room-hit-area';
      if (isEmptyStage || isRoomHit) {
        panRef.current = {
          active: false,
          pendingLeftPan: true,
          pendingRoomId: isRoomHit ? ((e.target.getAttr('dataRoomId') as string | undefined) ?? null) : null,
          didDrag: false,
          startClientX: evt.clientX,
          startClientY: evt.clientY,
          originCamX: camera.x,
          originCamY: camera.y,
        };
      }
      return;
    }

    if (activeTool === 'wall') {
      const wallSnapped = resolveWallSnap(rawWorld, {
        walls: visibleWalls,
        rooms: activeFloor.rooms,
        joinPolygons: wallJoins,
        snap,
        cameraScale: camera.scale,
        anchorPoint: wallAnchor,
        prevWallAngleRad: lastChainAngleRad,
        chainStartPoint: wallChainStart,
        altKey: evt.altKey || altPressedRef.current,
        shiftKey: evt.shiftKey || shiftPressedRef.current,
      });
      setWallSnapResult(wallSnapped);
      if (!wallAnchor) {
        setWallAnchor(wallSnapped.point);
        setWallChainStart(wallSnapped.point);
        setWallStartTargetId(wallSnapped.targetWallId);
        setLastChainWallId(null);
        setLastChainAngleRad(null);
        setTypedLength('');
      } else {
        const len = distance2D(wallAnchor, wallSnapped.point);
        if (len >= 5) {
          commitWallSegment(wallAnchor, wallSnapped.point, wallSnapped.targetWallId);
        }
      }
      return;
    }

    // Compute snapped point for other drafting tools
    const anchorForSnap =
      activeTool === 'room'
        ? roomPoints[roomPoints.length - 1] ?? null
        : activeTool === 'mep_route' && draft.mepRouteMode === 'polyline'
          ? routePolylinePts[routePolylinePts.length - 1] ?? null
          : activeTool === 'calibrate'
            ? calibrateStart
            : null;

    const snapRadiusCm = Math.max(8, 16 / camera.scale);
    const snapped = computeMagneticSnap(rawWorld, activeFloor.walls, snap, {
      anchorPoint: anchorForSnap,
      snapRadiusCm,
      extraPoints: activeTool === 'room' ? roomPoints : undefined,
    });

    if (activeTool === 'door' || activeTool === 'window') {
      const altDown = Boolean(evt.altKey || altPressedRef.current);

      if (openingPlacementMode === 'two-point') {
        if (openingAnchor === null) {
          // Click 1: lock host wall and first jamb offset
          const proj = projectOpeningStartPoint({
            cursorWorld: rawWorld,
            visibleWalls,
            visibleOpenings,
            snap,
            cameraScale: camera.scale,
            altKey: altDown,
          });
          if (!proj) return;
          if (proj.blockedByExistingOpening) {
            notify('Punto occupato da un’altra apertura esistente sul muro.', 'warn');
            return;
          }
          if (!proj.hasMinSpace) {
            notify(
              `Spazio libero insufficiente su questo tratto di muro (min. ${MIN_OPENING_WIDTH_CM} cm).`,
              'warn',
            );
            return;
          }
          setOpeningAnchor({ wallId: proj.wall.id, offset1: proj.offset });
          setOpeningHoverStart(null);
          const initialSpan = computeTwoPointOpeningSpan({
            wall: proj.wall,
            offset1: proj.offset,
            cursorWorld: rawWorld,
            visibleWalls,
            visibleOpenings,
            snap,
            cameraScale: camera.scale,
            altKey: altDown,
          });
          setOpeningSpanPreview(initialSpan);
          return;
        }

        // Click 2: validate and commit opening along the locked host wall
        const lockedWall = wallMap.get(openingAnchor.wallId);
        if (!lockedWall) {
          setOpeningAnchor(null);
          setOpeningSpanPreview(null);
          return;
        }
        const span = computeTwoPointOpeningSpan({
          wall: lockedWall,
          offset1: openingAnchor.offset1,
          cursorWorld: rawWorld,
          visibleWalls,
          visibleOpenings,
          snap,
          cameraScale: camera.scale,
          altKey: altDown,
        });
        if (!span.valid) {
          setOpeningSpanPreview(span);
          return;
        }

        const id = addOpening({
          wallId: lockedWall.id,
          offsetFromStart: span.centerOffset,
          width: span.width,
          height: draft.openingHeightCm,
          sillHeight: draft.openingType === 'window' ? draft.openingSillCm : 0,
          type: draft.openingType,
          swingDirection: openingSwingDirection,
        });
        triggerInvalidate3D();
        setSelection({ kind: 'opening', id });
        setOpeningAnchor(null);
        setOpeningSpanPreview(null);
        return;
      }

      // Classic 1-click fixed-width mode
      const hit = findNearestWall(rawWorld, visibleWalls, Math.max(25, 22 / camera.scale));
      if (!hit) {
        notify('Clicca direttamente su un muro esistente per inserire porte o finestre.', 'warn');
        return;
      }
      const wLen = wallLength(hit.wall);
      const openingW = Math.min(draft.openingWidthCm, Math.max(MIN_OPENING_WIDTH_CM, wLen - 10));
      const halfW = openingW / 2;
      const clampedOffset = Math.max(
        halfW,
        Math.min(Math.max(halfW, wLen - halfW), Math.round(hit.projection.offsetFromStart)),
      );
      const id = addOpening({
        wallId: hit.wall.id,
        offsetFromStart: clampedOffset,
        width: openingW,
        height: draft.openingHeightCm,
        sillHeight: draft.openingType === 'window' ? draft.openingSillCm : 0,
        type: draft.openingType,
        swingDirection: openingSwingDirection,
      });
      triggerInvalidate3D();
      setSelection({ kind: 'opening', id });
      return;
    }

    if (activeTool === 'room') {
      const firstPt = roomPoints[0];
      if (firstPt && roomPoints.length >= 3 && distance2D(snapped.point, firstPt) <= snapRadiusCm) {
        const nextIndex = activeFloor.rooms.length + 1;
        const id = addRoom({
          name: `${ROOM_TYPE_LABELS[draft.roomType]} ${nextIndex}`,
          type: draft.roomType,
          points: roomPoints,
          ceilingHeight: draft.roomCeilingCm,
        });
        setSelection({ kind: 'room', id });
        setRoomPoints([]);
        notify('Stanza chiusa e registrata.');
        return;
      }
      setRoomPoints((prev) => [...prev, snapped.point]);
      return;
    }

    if (activeTool === 'calibrate') {
      if (!activeFloor.underlay && !activeFloor.floorplan.dataUrl) {
        notify('Importa prima un sottofondo (PDF o Immagine) dal pulsante "Sottofondo" in alto.', 'warn');
        return;
      }
      // Calibration uses raw image coordinates (ortho allowed if Shift/ortho active, no forced coarse grid)
      const calSnap = computeMagneticSnap(rawWorld, [], {
        ...snap,
        grid: false,
        endpoints: false,
        midpoints: false,
      }, { anchorPoint: calibrateStart });

      if (!calibrateStart) {
        setCalibrateStart(calSnap.point);
      } else {
        const dist = distance2D(calibrateStart, calSnap.point);
        if (dist < 2) {
          notify('Traccia un segmento più lungo per calibrare con precisione.', 'warn');
          return;
        }
        setPendingCalibration({
          start: calibrateStart,
          end: calSnap.point,
          distanceCm: dist,
        });
        setCalibrateStart(null);
      }
      return;
    }

    if (activeTool === 'mep_node') {
      const wallSnap = snapMepNodeToWall(
        rawWorld,
        activeFloor.walls,
        Math.max(26, 22 / camera.scale),
      );
      const pos2D = wallSnap.snapped ? wallSnap.position2D : snapped.point;
      const room = findRoomAtPoint(pos2D, activeFloor.rooms, wallSnap.normal);
      const preset = MEP_NODE_PRESETS[draft.mepNodeSubtype];
      const smartZ =
        draft.mepNodeZCm === preset.defaultZCm
          ? getSmartDefaultNodeZ(draft.mepNodeSubtype, room, wallSnap.snapped)
          : draft.mepNodeZCm;

      const id = addMepNode({
        layer: preset.layer,
        subtype: draft.mepNodeSubtype,
        label: preset.label,
        position: { x: pos2D.x, y: pos2D.y, z: smartZ },
        wallId: wallSnap.wallId,
        normal: wallSnap.normal,
        circuit: draft.mepNodeCircuit || preset.defaultCircuit,
        roomId: room?.id,
      });
      setSelection({ kind: 'mep_node', id });
      notify(
        `${preset.label} posizionato (Z=${Math.round(smartZ)} cm${room ? ` · ${room.name}` : ''}${wallSnap.snapped ? ' · a filo muro' : ''}).`,
      );
      return;
    }

    if (activeTool === 'mep_route') {
      if (draft.mepRouteMode === 'node_to_node') {
        const hitNode = findNearestMepNode2D(
          rawWorld,
          activeFloor.mepNodes,
          Math.max(22, 20 / camera.scale),
        );
        if (!hitNode) {
          notify(
            'Clicca su un nodo impiantistico esistente (oppure passa a modalità "Polilinea" nell\'Inspector).',
            'warn',
          );
          return;
        }
        if (!routeStartNodeId) {
          setRouteStartNodeId(hitNode.id);
          return;
        }
        if (routeStartNodeId === hitNode.id) {
          setRouteStartNodeId(null);
          return;
        }
        const fromNode = activeFloor.mepNodes.find((n) => n.id === routeStartNodeId);
        if (!fromNode) {
          setRouteStartNodeId(hitNode.id);
          return;
        }

        const startRoom = fromNode.roomId
          ? activeFloor.rooms.find((r) => r.id === fromNode.roomId)
          : null;
        const ceilingH = startRoom?.ceilingHeight ?? 270;
        const points = buildOrthogonalRoutePoints(
          fromNode.position,
          hitNode.position,
          draft.mepRouteProfile,
          ceilingH,
        );

        const routeLayer = fromNode.layer;
        const matKey =
          draft.mepRouteLayer === routeLayer
            ? draft.mepRouteMaterial
            : getDefaultMaterialForLayer(routeLayer);
        const matPreset = MEP_MATERIAL_PRESETS[matKey];
        const diameterMm =
          draft.mepRouteLayer === routeLayer
            ? draft.mepRouteDiameterMm
            : matPreset.defaultDiameterMm;

        const id = addMepRoute({
          layer: routeLayer,
          materialType: matKey,
          diameterMm,
          points,
          circuit: fromNode.circuit || draft.mepRouteCircuit || undefined,
          fromNodeId: fromNode.id,
          toNodeId: hitNode.id,
        });
        setSelection({ kind: 'mep_route', id });
        setRouteStartNodeId(null);
        notify('Traccia 3D ortogonale creata tra i due nodi.');
        return;
      }

      // Manual polyline mode
      const nextPt3D: Point3D = {
        x: snapped.point.x,
        y: snapped.point.y,
        z: draft.mepRouteZCm,
      };
      setRoutePolylinePts((prev) => {
        const last = prev[prev.length - 1];
        if (last && distance2D(last, nextPt3D) < 2) return prev;
        return [...prev, nextPt3D];
      });
      return;
    }

    if (activeTool === 'furniture') {
      const preset = getFurniturePreset(draft.furniturePresetKey);
      const w = draft.furnitureWidthCm || preset.dimensions.w;
      const d = draft.furnitureDepthCm || preset.dimensions.d;
      const h = draft.furnitureHeightCm || preset.dimensions.h;
      const z = draft.furnitureZCm ?? preset.defaultZCm;
      const id = addFurniture({
        name: preset.name,
        category: preset.category,
        presetKey: preset.key,
        mode: 'box',
        dimensions: { w, d, h },
        position: { x: snapped.point.x, y: snapped.point.y, z },
        rotation: { x: 0, y: 0, z: placementRotation },
        color: preset.color,
      });
      setSelection({ kind: 'furniture', id });
      notify(`${preset.name} (${w}×${d}×${h} cm · ${placementRotation}°) posizionato.`);
      return;
    }

    if (activeTool === 'measure') {
      const mAnchor =
        measureSegment && measureSegment.end === null ? measureSegment.start : null;
      const mSnapped = computeMeasureSnap(
        rawWorld,
        mAnchor,
        evt.shiftKey || shiftPressedRef.current,
      );
      if (!measureSegment || measureSegment.end !== null) {
        setMeasureSegment({ start: mSnapped.point, end: null });
      } else {
        setMeasureSegment({ start: measureSegment.start, end: mSnapped.point });
      }
      return;
    }

    if (activeTool === 'site_note') {
      const count = (useProjectStore.getState().project.siteNotes ?? []).length;
      const id = addSiteNote({
        floorId: activeFloor.id,
        x: Math.round(rawWorld.x * 10) / 10,
        y: Math.round(rawWorld.y * 10) / 10,
        title: `Nota cantiere #${count + 1}`,
        description: '',
        status: 'open',
        category: 'general',
      });
      useUiStore.getState().setShowSiteNotes(true);
      setSelection({ kind: 'site_note', id });
      setActiveTool('select');
      notify('Spilla nota di cantiere posizionata.');
    }
  };

  /** Dedicated snap resolver for the free Measure tool (walls/rooms/furniture + Shift 45° lock). */
  const computeMeasureSnap = (
    rawWorld: Point2D,
    anchor: Point2D | null,
    shiftHeld: boolean,
  ): { point: Point2D; kind: SnapKind } => {
    const radius = Math.max(8, 16 / camera.scale);
    if (shiftHeld && anchor) {
      const dx = rawWorld.x - anchor.x;
      const dy = rawWorld.y - anchor.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.5) {
        const stepRad = Math.PI / 4; // 0°, 45°, 90°, ...
        const lockedAngle = Math.round(Math.atan2(dy, dx) / stepRad) * stepRad;
        const projDist =
          dx * Math.cos(lockedAngle) + dy * Math.sin(lockedAngle);
        const clampedDist = Math.max(1, Math.round(projDist * 10) / 10);
        return {
          point: {
            x: Math.round((anchor.x + Math.cos(lockedAngle) * clampedDist) * 10) / 10,
            y: Math.round((anchor.y + Math.sin(lockedAngle) * clampedDist) * 10) / 10,
          },
          kind: 'ortho',
        };
      }
    }

    // Collect room vertices + furniture corners & wall polygon corners for crisp measure snapping
    const extraPts: Point2D[] = [];
    for (const w of activeFloor.walls) {
      extraPts.push(...getWallPolygon(w));
    }
    for (const r of activeFloor.rooms) {
      extraPts.push(...r.points);
    }
    for (const f of activeFloor.furniture) {
      const rad = (f.rotation.z * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const hw = f.dimensions.w / 2;
      const hd = f.dimensions.d / 2;
      extraPts.push(
        { x: f.position.x + (-hw * c - -hd * s), y: f.position.y + (-hw * s + -hd * c) },
        { x: f.position.x + (hw * c - -hd * s), y: f.position.y + (hw * s + -hd * c) },
        { x: f.position.x + (hw * c - hd * s), y: f.position.y + (hw * s + hd * c) },
        { x: f.position.x + (-hw * c - hd * s), y: f.position.y + (-hw * s + hd * c) },
      );
    }

    const base = computeMagneticSnap(rawWorld, activeFloor.walls, snap, {
      anchorPoint: anchor,
      snapRadiusCm: radius,
      extraPoints: extraPts,
    });
    if (base.kind === 'endpoint' || base.kind === 'midpoint') {
      return base;
    }

    // Snap onto nearest wall face edge if within radius
    let bestWallFace: Point2D | null = null;
    let bestDist = radius * 0.85;
    for (const w of activeFloor.walls) {
      const poly = getWallPolygon(w);
      for (let i = 0; i < poly.length; i++) {
        const proj = projectPointOntoSegment(rawWorld, poly[i]!, poly[(i + 1) % poly.length]!);
        if (proj.distance <= bestDist) {
          bestDist = proj.distance;
          bestWallFace = proj.point;
        }
      }
    }
    if (bestWallFace) {
      return {
        point: {
          x: Math.round(bestWallFace.x * 10) / 10,
          y: Math.round(bestWallFace.y * 10) / 10,
        },
        kind: 'wall',
      };
    }
    return base;
  };

  const scheduleCursorFeedback = useCallback(
    (pt: Point2D, snapKind: SnapKind) => {
      pendingCursorRef.current = { pt, snap: snapKind };
      if (cursorRafRef.current !== null) return;
      cursorRafRef.current = window.requestAnimationFrame(() => {
        cursorRafRef.current = null;
        const pending = pendingCursorRef.current;
        if (pending) {
          setCursorFeedback(pending.pt, pending.snap);
        }
      });
    },
    [setCursorFeedback],
  );

  useEffect(() => {
    return () => {
      if (cursorRafRef.current !== null) {
        window.cancelAnimationFrame(cursorRafRef.current);
      }
    };
  }, []);

  const handleMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    // Active / pending pan camera updates are handled smoothly on window mousemove
    if (panRef.current.active) {
      return;
    }

    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition();
    if (!pointer) return;
    const rawWorld = screenToWorld(pointer.x, pointer.y);

    // Zero-rerender fast path in Select mode: update StatusBar coordinates via rAF without touching Canvas2D state
    if (activeTool === 'select') {
      scheduleCursorFeedback(rawWorld, 'none');
      return;
    }

    if (activeTool === 'door' || activeTool === 'window') {
      const altDown = Boolean(e.evt.altKey || altPressedRef.current);
      const mapOpeningSnap = (kind: OpeningSnapKind): SnapKind => {
        if (kind === 'midpoint') return 'midpoint';
        if (kind === 'opening_edge' || kind === 'wall_corner') return 'tracking';
        if (kind === 'grid') return 'grid';
        return 'wall';
      };

      if (openingPlacementMode === 'two-point') {
        setOpeningPreview(null);

        if (openingAnchor !== null) {
          const lockedWall = wallMap.get(openingAnchor.wallId);
          if (!lockedWall) {
            setOpeningAnchor(null);
            setOpeningSpanPreview(null);
            return;
          }
          const span = computeTwoPointOpeningSpan({
            wall: lockedWall,
            offset1: openingAnchor.offset1,
            cursorWorld: rawWorld,
            visibleWalls,
            visibleOpenings,
            snap,
            cameraScale: camera.scale,
            altKey: altDown,
          });
          setOpeningHoverStart(null);
          setOpeningSpanPreview(span);
          const endPt = pointAlongWall(lockedWall, span.offset2);
          const mappedSnap = mapOpeningSnap(span.snapKind);
          setHoverPoint(endPt);
          setHoverSnapKind(mappedSnap);
          scheduleCursorFeedback(endPt, mappedSnap);
          return;
        }

        setOpeningSpanPreview(null);
        const proj = projectOpeningStartPoint({
          cursorWorld: rawWorld,
          visibleWalls,
          visibleOpenings,
          snap,
          cameraScale: camera.scale,
          altKey: altDown,
        });
        setOpeningHoverStart(proj);
        if (proj) {
          const mappedSnap = mapOpeningSnap(proj.snapKind);
          setHoverPoint(proj.point);
          setHoverSnapKind(mappedSnap);
          scheduleCursorFeedback(proj.point, mappedSnap);
        } else {
          setHoverPoint(rawWorld);
          setHoverSnapKind('none');
          scheduleCursorFeedback(rawWorld, 'none');
        }
        return;
      }

      setOpeningHoverStart(null);
      setOpeningSpanPreview(null);
      const hit = findNearestWall(rawWorld, visibleWalls, Math.max(25, 22 / camera.scale));
      if (hit) {
        const wLen = wallLength(hit.wall);
        const halfW = Math.min(draft.openingWidthCm, wLen) / 2;
        const clampedOffset = Math.max(
          halfW,
          Math.min(Math.max(halfW, wLen - halfW), Math.round(hit.projection.offsetFromStart)),
        );
        setOpeningPreview({ wall: hit.wall, offsetFromStart: clampedOffset });
        setHoverPoint(hit.projection.point);
        setHoverSnapKind('wall');
        scheduleCursorFeedback(hit.projection.point, 'wall');
      } else {
        setOpeningPreview(null);
        setHoverPoint(rawWorld);
        setHoverSnapKind('none');
        scheduleCursorFeedback(rawWorld, 'none');
      }
      return;
    }

    setOpeningPreview(null);
    setOpeningHoverStart(null);
    setOpeningSpanPreview(null);

    if (activeTool === 'mep_node') {
      const wallSnap = snapMepNodeToWall(
        rawWorld,
        activeFloor.walls,
        Math.max(26, 22 / camera.scale),
      );
      const baseSnap = computeMagneticSnap(rawWorld, activeFloor.walls, snap, {
        snapRadiusCm: Math.max(8, 16 / camera.scale),
      });
      const pos2D = wallSnap.snapped ? wallSnap.position2D : baseSnap.point;
      const room = findRoomAtPoint(pos2D, activeFloor.rooms, wallSnap.normal);
      const preset = MEP_NODE_PRESETS[draft.mepNodeSubtype];
      const smartZ =
        draft.mepNodeZCm === preset.defaultZCm
          ? getSmartDefaultNodeZ(draft.mepNodeSubtype, room, wallSnap.snapped)
          : draft.mepNodeZCm;

      setMepNodePreview({
        position: { x: pos2D.x, y: pos2D.y, z: smartZ },
        wallId: wallSnap.wallId,
        normal: wallSnap.normal,
        roomName: room?.name,
      });
      setHoverPoint(pos2D);
      setHoverSnapKind(wallSnap.snapped ? 'wall' : baseSnap.kind);
      scheduleCursorFeedback(pos2D, wallSnap.snapped ? 'wall' : baseSnap.kind);
      setHoveredMepNodeId(null);
      return;
    }

    setMepNodePreview(null);

    if (activeTool === 'mep_route' && draft.mepRouteMode === 'node_to_node') {
      const hitNode = findNearestMepNode2D(
        rawWorld,
        activeFloor.mepNodes,
        Math.max(22, 20 / camera.scale),
      );
      setHoveredMepNodeId(hitNode?.id ?? null);
      const displayPt = hitNode ? { x: hitNode.position.x, y: hitNode.position.y } : rawWorld;
      setHoverPoint(displayPt);
      setHoverSnapKind(hitNode ? 'endpoint' : 'none');
      scheduleCursorFeedback(displayPt, hitNode ? 'endpoint' : 'none');
      return;
    }

    setHoveredMepNodeId(null);

    if (activeTool === 'measure') {
      const mAnchor =
        measureSegment && measureSegment.end === null ? measureSegment.start : null;
      const mSnapped = computeMeasureSnap(
        rawWorld,
        mAnchor,
        e.evt.shiftKey || shiftPressedRef.current,
      );
      setHoverPoint(mSnapped.point);
      setHoverSnapKind(mSnapped.kind);
      scheduleCursorFeedback(mSnapped.point, mSnapped.kind);
      return;
    }

    if (activeTool === 'wall') {
      rawCursorWorldRef.current = rawWorld;
      const wallSnapped = resolveWallSnap(rawWorld, {
        walls: visibleWalls,
        rooms: activeFloor.rooms,
        joinPolygons: wallJoins,
        snap,
        cameraScale: camera.scale,
        anchorPoint: wallAnchor,
        prevWallAngleRad: lastChainAngleRad,
        chainStartPoint: wallChainStart,
        altKey: e.evt.altKey || altPressedRef.current,
        shiftKey: e.evt.shiftKey || shiftPressedRef.current,
      });
      setWallSnapResult(wallSnapped);
      setHoverPoint(wallSnapped.point);
      setHoverSnapKind(wallSnapped.kind);
      scheduleCursorFeedback(wallSnapped.point, wallSnapped.kind);
      return;
    }

    if (wallSnapResult !== null) setWallSnapResult(null);

    const anchorForSnap =
      activeTool === 'room'
        ? roomPoints[roomPoints.length - 1] ?? null
        : activeTool === 'mep_route' && draft.mepRouteMode === 'polyline'
          ? routePolylinePts[routePolylinePts.length - 1] ?? null
          : activeTool === 'calibrate'
            ? calibrateStart
            : null;

    const effectiveSnap =
      activeTool === 'calibrate'
        ? { ...snap, grid: false, endpoints: false, midpoints: false }
        : snap;

    const snapped = computeMagneticSnap(rawWorld, activeFloor.walls, effectiveSnap, {
      anchorPoint: anchorForSnap,
      snapRadiusCm: Math.max(8, 16 / camera.scale),
      extraPoints: activeTool === 'room' ? roomPoints : undefined,
    });

    setHoverPoint(snapped.point);
    setHoverSnapKind(snapped.kind);
    scheduleCursorFeedback(snapped.point, snapped.kind);
  };

  const handleMouseUp = () => {
    // Finalized cleanly on window mouseup (handles drags ending outside Stage)
  };

  // Floorplan display dimensions in world cm
  const floorplanWorldWidth =
    activeFloor.floorplan.naturalWidth > 0
      ? (activeFloor.floorplan.naturalWidth / activeFloor.floorplan.pixelsPerMeter) * 100
      : 0;
  const floorplanWorldHeight =
    activeFloor.floorplan.naturalHeight > 0
      ? (activeFloor.floorplan.naturalHeight / activeFloor.floorplan.pixelsPerMeter) * 100
      : 0;

  // Map visible walls by ID for fast lookup (respecting active Gialli/Rossi phaseView)
  const wallMap = visibleWallMap;

  const selectedWall =
    selection?.kind === 'wall' ? visibleWallMap.get(selection.id) ?? null : null;
  const selectedRoom =
    selection?.kind === 'room'
      ? activeFloor.rooms.find((r) => r.id === selection.id) ?? null
      : null;

  const structureLayer = layers.structure;
  const annotationsLayer = layers.annotations;

  const cursorClass = isPanning
    ? 'cursor-grabbing'
    : spacePressed || activeTool === 'select'
      ? 'cursor-grab'
      : 'cursor-crosshair';

  const activeWallPreviewEnd = useMemo(() => {
    if (activeTool !== 'wall' || !wallAnchor || !hoverPoint) return null;
    if (typedLength.length > 0) {
      const parsed = Number(typedLength.replace(',', '.'));
      if (Number.isFinite(parsed) && parsed > 0) {
        const distCm = unit === 'm' ? parsed * 100 : parsed;
        const lockedRad =
          wallSnapResult?.angleLocked && wallSnapResult.lockedAngleDeg !== undefined
            ? (wallSnapResult.lockedAngleDeg * Math.PI) / 180
            : null;
        return pointAtExactRefDistance(wallAnchor, hoverPoint, distCm, lockedRad);
      }
    }
    return hoverPoint;
  }, [activeTool, wallAnchor, hoverPoint, typedLength, unit, wallSnapResult]);

  const handleSelectFloorplan = useCallback(
    () => setSelection({ kind: 'floorplan', id: 'floorplan' }),
    [setSelection],
  );
  const handleFloorplanDragEnd = useCallback(
    (offsetX: number, offsetY: number) => setFloorplan({ offsetX, offsetY }),
    [setFloorplan],
  );

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden bg-canvas-bg ${cursorClass}`}
      onContextMenu={(e) => e.preventDefault()}
      onMouseEnter={() => setCursorInCanvas2D(true)}
      onMouseLeave={() => setCursorInCanvas2D(false)}
      onMouseDown={(e) => {
        // Prevent browser middle-click autoscroll icon
        if (e.button === 1) e.preventDefault();
      }}
    >
      {/* Floating 2D Controls: Radiant Toggle + Wall Chases Map + Floor Trace Toggle */}
      <div className="absolute right-3 top-3 z-20 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => toggleLayerVisibility('heating')}
          title="Mostra/Nascondi il layer Termico / Riscaldamento a pavimento"
          className={`rounded-sm border px-2.5 py-1 font-mono text-[10px] font-medium shadow-sm transition-colors ${
            layers.heating.visible
              ? 'border-orange-400 bg-orange-50/95 text-orange-700'
              : 'border-canvas-borderStrong bg-canvas-surface/95 text-ink-muted hover:text-ink-primary'
          }`}
        >
          Radiante: {layers.heating.visible ? 'ON' : 'OFF'}
        </button>

        <button
          type="button"
          onClick={() => setHighlightWallChases(!highlightWallChases)}
          title="Evidenzia tracce da scavare a muro (arancio continuo) vs massetto (blu tratteggiato) e LAN (ciano)"
          className={`rounded-sm border px-2.5 py-1 font-mono text-[10px] font-medium shadow-sm transition-colors ${
            highlightWallChases
              ? 'border-orange-500 bg-orange-50 text-orange-700 font-semibold'
              : 'border-canvas-borderStrong bg-canvas-surface/95 text-ink-secondary hover:text-ink-primary'
          }`}
        >
          Tracce muro: {highlightWallChases ? 'ON' : 'OFF'}
        </button>

        {ghostFloors.length > 0 && (
          <button
            type="button"
            onClick={() => setShowGhostFloor2D(!showGhostFloor2D)}
            title="Mostra in trasparenza i muri dell'altro piano per allineare scarichi e montanti"
            className={`rounded-sm border px-2.5 py-1 font-mono text-[10px] font-medium shadow-sm transition-colors ${
              showGhostFloor2D
                ? 'border-ink-primary bg-ink-primary text-white'
                : 'border-canvas-borderStrong bg-canvas-surface/95 text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Ricalco {ghostFloors[0]?.name ?? 'altro piano'}: {showGhostFloor2D ? 'ON' : 'OFF'}
          </button>
        )}
      </div>

      {/* Floating CAD Wall Alignment Pill (Filo SX | Centro | Filo DX) */}
      {activeTool === 'wall' && (
        <div
          className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 px-2.5 py-1.5 font-mono text-[11px] text-ink-primary shadow-md backdrop-blur-[2px]"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <span className="text-[10px] uppercase tracking-wider text-ink-muted">Filo:</span>
          <div className="inline-flex rounded-sm border border-canvas-borderStrong bg-canvas-bg p-0.5">
            {(
              [
                ['left', 'Filo SX'],
                ['center', 'Centro'],
                ['right', 'Filo DX'],
              ] as const
            ).map(([mode, label]: readonly [WallDrawAlignment, string]) => {
              const active = wallDrawAlignment === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setWallDrawAlignment(mode)}
                  className={`rounded-sm px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                    active
                      ? 'bg-[#EA580C] text-white shadow-xs'
                      : 'text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <span className="hidden sm:inline text-canvas-borderStrong">|</span>
          <span className="hidden sm:inline text-[10px] text-ink-muted">
            Tab cambia filo · Shift libera angolo · Alt disattiva snap · Esc termina
          </span>
        </div>
      )}

      {/* Floating Opening Placement Mode Pill (Da punto a punto | Misura fissa) */}
      {(activeTool === 'door' || activeTool === 'window') && (
        <div
          className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 px-2.5 py-1.5 font-mono text-[11px] text-ink-primary shadow-md backdrop-blur-[2px]"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <span className="text-[10px] uppercase tracking-wider text-ink-muted">Inserimento:</span>
          <div className="inline-flex rounded-sm border border-canvas-borderStrong bg-canvas-bg p-0.5">
            {(
              [
                ['two-point', 'Da punto a punto'],
                ['fixed', 'Misura fissa'],
              ] as const
            ).map(([mode, label]: readonly [OpeningPlacementMode, string]) => {
              const active = openingPlacementMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setOpeningPlacementMode(mode)}
                  className={`rounded-sm px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                    active
                      ? 'bg-[#EA580C] text-white shadow-xs'
                      : 'text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <span className="hidden sm:inline text-canvas-borderStrong">|</span>
          <span className="hidden sm:inline text-[10px] text-ink-muted">
            {openingPlacementMode === 'two-point'
              ? 'Clic 1 stipite · Clic 2 larghezza · R verso porta · Alt no snap · Esc annulla'
              : `Clic su muro (${draft.openingWidthCm} cm) · R verso porta · Esc annulla`}
          </span>
        </div>
      )}

      {/* Floating CAD keyboard length input pill while drawing walls */}
      {activeTool === 'wall' && wallAnchor && (
        <div className="pointer-events-none absolute left-3 top-3 z-20 flex items-center gap-2 rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 px-2.5 py-1.5 font-mono text-[11px] text-ink-primary shadow-sm">
          <span className="text-ink-muted">Lunghezza diretta:</span>
          <span className="font-semibold tabular-nums">
            {typedLength.length > 0
              ? `${typedLength} ${unit}`
              : activeWallPreviewEnd
                ? formatLength(distance2D(wallAnchor, activeWallPreviewEnd), unit)
                : '—'}
          </span>
          <span className="text-ink-muted text-[10px]">(digita + Invio · Esc termina)</span>
        </div>
      )}

      {/* Room drafting helper pill */}
      {activeTool === 'room' && (
        <div className="pointer-events-none absolute left-3 top-3 z-20 flex items-center gap-2 rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 px-2.5 py-1.5 font-mono text-[11px] text-ink-primary shadow-sm">
          <span>
            Stanza: {roomPoints.length} vertici{' '}
            {roomPoints.length >= 3
              ? `(${computePolygonAreaSqm(roomPoints).toFixed(2)} mq — clicca sul primo punto o Invio per chiudere)`
              : '(clicca i vertici del perimetro)'}
          </span>
        </div>
      )}

      {/* Furniture drafting helper pill */}
      {activeTool === 'furniture' && (
        <div className="pointer-events-none absolute left-3 top-3 z-20 flex items-center gap-2 rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 px-2.5 py-1.5 font-mono text-[11px] text-ink-primary shadow-sm">
          <span>
            Arredo: {getFurniturePreset(draft.furniturePresetKey).name} (
            {draft.furnitureWidthCm}×{draft.furnitureDepthCm}×{draft.furnitureHeightCm} cm
            {draft.furnitureZCm > 0 ? ` · Z=${draft.furnitureZCm}` : ''}) ·{' '}
            <strong className="text-sky-700">{placementRotation}°</strong> · R ruota · Esc annulla
          </span>
        </div>
      )}

      {/* Calibration helper pill */}
      {activeTool === 'calibrate' && (
        <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-sm border border-status-warn bg-amber-50/95 px-2.5 py-1.5 font-mono text-[11px] text-status-warn shadow-sm">
          {calibrateStart
            ? 'Calibrazione: clicca il secondo punto noto (B) · Esc annulla'
            : 'Calibrazione: clicca il primo punto noto sul sottofondo (A) · Esc annulla'}
        </div>
      )}

      {/* Free Measure tool helper pill */}
      {activeTool === 'measure' && (
        <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-sm border border-orange-300 bg-orange-50/95 px-2.5 py-1.5 font-mono text-[11px] text-orange-800 shadow-sm">
          {!measureSegment
            ? 'Misura libera: clicca il punto A · Shift blocca a 0°/45°/90° · Esc annulla'
            : measureSegment.end === null
              ? 'Misura libera: clicca il punto B · Shift blocca a 0°/45°/90° · Esc annulla'
              : 'Misura fissata: clicca per una nuova misura · Esc cancella'}
        </div>
      )}

      {/* Site Note placement helper pill */}
      {activeTool === 'site_note' && (
        <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-sm border border-orange-300 bg-orange-50/95 px-2.5 py-1.5 font-mono text-[11px] text-orange-800 shadow-sm">
          Nota cantiere: clicca in pianta per piazzare una spilla · Esc annulla
        </div>
      )}

      {/* MEP Node placement helper pill */}
      {activeTool === 'mep_node' && (
        <div className="pointer-events-none absolute left-3 top-3 z-20 flex items-center gap-2 rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 px-2.5 py-1.5 font-mono text-[11px] text-ink-primary shadow-sm">
          <span
            className="h-2.5 w-2.5 rounded-[1px]"
            style={{ backgroundColor: LAYER_META[draft.mepNodeLayer].color }}
          />
          <span>
            {MEP_NODE_PRESETS[draft.mepNodeSubtype].label} · Z{' '}
            {Math.round(mepNodePreview?.position.z ?? draft.mepNodeZCm)} cm
            {mepNodePreview?.wallId ? ' · Aggancio muro' : ''}
            {mepNodePreview?.roomName ? ` · ${mepNodePreview.roomName}` : ''}
          </span>
        </div>
      )}

      {/* MEP Route drafting helper pill */}
      {activeTool === 'mep_route' && (
        <div className="pointer-events-none absolute left-3 top-3 z-20 flex items-center gap-2 rounded-sm border border-canvas-borderStrong bg-canvas-surface/95 px-2.5 py-1.5 font-mono text-[11px] text-ink-primary shadow-sm">
          <span
            className="h-2.5 w-2.5 rounded-[1px]"
            style={{ backgroundColor: LAYER_META[draft.mepRouteLayer].color }}
          />
          {draft.mepRouteMode === 'node_to_node' ? (
            <span>
              {routeStartNodeId
                ? 'Traccia Nodo → Nodo: clicca il nodo di destinazione (Esc annulla).'
                : 'Traccia Nodo → Nodo: clicca il nodo di partenza.'}
            </span>
          ) : (
            <span>
              Polilinea Z={draft.mepRouteZCm} cm · {routePolylinePts.length} vertici (Doppio click o Invio chiude · Esc annulla)
            </span>
          )}
        </div>
      )}

      {/* Offline Auto-Trace interactive floating panel (pan/zoom underneath remains free) */}
      {autoTraceActive && <AutoTracePanel />}

      <Stage
        ref={stageRef}
        width={size.width}
        height={size.height}
        x={camera.x}
        y={camera.y}
        scaleX={camera.scale}
        scaleY={camera.scale}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onContextMenu={(e) => {
          if (e.target === stageRef.current) {
            openCanvasContextMenu(e, null);
          }
        }}
        onDblClick={() => {
          if (activeTool === 'wall' && wallAnchor) {
            resetWallChain();
            return;
          }
          if (
            activeTool === 'mep_route' &&
            draft.mepRouteMode === 'polyline' &&
            routePolylinePts.length >= 2
          ) {
            const id = addMepRoute({
              layer: draft.mepRouteLayer,
              materialType: draft.mepRouteMaterial,
              diameterMm: draft.mepRouteDiameterMm,
              points: routePolylinePts,
              circuit: draft.mepRouteCircuit || undefined,
            });
            setSelection({ kind: 'mep_route', id });
            setRoutePolylinePts([]);
            notify('Traccia impianto salvata.');
          }
        }}
        onMouseLeave={() => {
          handleMouseUp();
          setCursorFeedback(null, 'none');
        }}
      >
        {/* Layer 1: Adaptive Drafting Grid + Origin (listening=false, memoized) */}
        <StaticGridLayer2D
          camX={camera.x}
          camY={camera.y}
          scale={camera.scale}
          width={size.width}
          height={size.height}
        />

        {/* Layer 1.5: Dedicated Local IndexedDB Survey Underlay (listening=false when locked) */}
        <StaticUnderlayLayer2D
          underlayImg={underlayImg}
          underlay={activeFloor.underlay}
          interactive={
            activeTool === 'select' &&
            !spacePressed &&
            Boolean(activeFloor.underlay && !activeFloor.underlay.locked)
          }
          onDragEnd={(x, y) => updateFloorUnderlay({ x, y }, activeFloor.id)}
        />

        {/* Layer 2: Background Floorplan Image (memoized) */}
        <StaticFloorplanLayer2D
          floorplanImg={floorplanImg}
          floorplan={activeFloor.floorplan}
          worldWidth={floorplanWorldWidth}
          worldHeight={floorplanWorldHeight}
          interactive={activeTool === 'select' && !spacePressed && !activeFloor.floorplan.locked}
          onSelect={handleSelectFloorplan}
          onDragEnd={handleFloorplanDragEnd}
        />

        {/* Layer 2.5: Optional Ghost Outline of Other Floor(s) (listening=false, memoized) */}
        <GhostFloorsLayer2D
          visible={showGhostFloor2D}
          ghostFloors={ghostFloors}
          scale={camera.scale}
        />

        {/* Layer 2.8: Non-Interactive Radiant Floor Heating Layer (single Canvas2D batch) */}
        <RadiantLayer2D
          heatingRoutes={heatingRoutes}
          layerState={layers.heating}
          scale={camera.scale}
        />

        {/* Layer 3: Rooms (Polygons + Automatic Area/Volume Labels) */}
        <Layer visible={structureLayer.visible} opacity={structureLayer.opacity}>
          {activeFloor.rooms.map((room) => {
            const isSelected = selection?.kind === 'room' && selection.id === room.id;
            const livePreview =
              roomEditPreview && roomEditPreview.roomId === room.id ? roomEditPreview : null;
            const displayPoints = livePreview ? livePreview.points : room.points;
            const isInvalidPreview = Boolean(livePreview && !livePreview.valid);
            const flatPoints = displayPoints.flatMap((p) => [p.x, p.y]);
            const labelPoint = computeRoomLabelPoint(displayPoints);
            const areaSqm = computePolygonAreaSqm(displayPoints);
            const volCum = computeRoomVolumeCum({ ...room, points: displayPoints });
            const fontSize = Math.max(10 / camera.scale, 11);

            return (
              <Group key={room.id}>
                <Line
                  name="room-hit-area"
                  dataRoomId={room.id}
                  points={flatPoints}
                  closed
                  fill={
                    isInvalidPreview
                      ? 'rgba(220, 38, 38, 0.16)'
                      : ROOM_FILL_BY_TYPE[room.type] ?? 'rgba(168, 162, 158, 0.16)'
                  }
                  stroke={
                    isInvalidPreview
                      ? '#DC2626'
                      : isSelected
                        ? '#0284C7'
                        : 'rgba(55, 58, 54, 0.35)'
                  }
                  strokeWidth={(isSelected ? 2 : 1) / camera.scale}
                  dash={isSelected ? undefined : [6 / camera.scale, 4 / camera.scale]}
                  perfectDrawEnabled={false}
                  shadowForStrokeEnabled={false}
                  onClick={(e) => {
                    if (
                      activeTool !== 'select' ||
                      spacePressed ||
                      panRef.current.didDrag ||
                      suppressNextClickRef.current
                    ) {
                      return;
                    }
                    e.cancelBubble = true;
                    setSelection({ kind: 'room', id: room.id });
                  }}
                  onContextMenu={(e) => {
                    e.cancelBubble = true;
                    openCanvasContextMenu(e, { kind: 'room', id: room.id });
                  }}
                />
                {annotationsLayer.visible && (
                  <Group x={labelPoint.x} y={labelPoint.y} listening={false}>
                    <Text
                      text={room.name}
                      fontSize={fontSize}
                      fontFamily="Inter, Segoe UI, sans-serif"
                      fontStyle="bold"
                      fill="#1E1F1D"
                      align="center"
                      offsetX={60}
                      width={120}
                      y={-fontSize * 1.1}
                    />
                    <Text
                      text={`${areaSqm.toFixed(2)} mq · ${volCum.toFixed(1)} mc`}
                      fontSize={fontSize * 0.82}
                      fontFamily="JetBrains Mono, Consolas, monospace"
                      fill="#52544F"
                      align="center"
                      offsetX={70}
                      width={140}
                      y={fontSize * 0.15}
                    />
                  </Group>
                )}
              </Group>
            );
          })}
        </Layer>

        {/* Layer 3.5: Architectural Staircases (2D CAD treads, cut line, SU / GIÙ arrows & stairwell void) */}
        <Layer visible={structureLayer.visible} opacity={structureLayer.opacity} listening={false}>
          {/* Host-floor ascending stairs (e.g. Piano Terra: SU) */}
          {(activeFloor.stairs ?? []).map((stair) => {
            const sw = Math.max(1 / camera.scale, 1.1);
            return (
              <Group key={`stair_up_${stair.id}`}>
                {/* Intermediate landings */}
                {stair.landings.map((land, lIdx) => (
                  <Line
                    key={`land_${lIdx}`}
                    points={land.points.flatMap((p) => [p.x, p.y])}
                    closed
                    fill="#E7E2D6"
                    stroke="#373A36"
                    strokeWidth={sw * 1.2}
                  />
                ))}

                {/* Flights with scaled treads + CAD directional arrow SU */}
                {stair.flights.map((fl, fIdx) => {
                  const dx = fl.end.x - fl.start.x;
                  const dy = fl.end.y - fl.start.y;
                  const len = Math.hypot(dx, dy);
                  if (len < 10) return null;
                  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
                  const halfW = fl.widthCm / 2;
                  const treads = Math.max(1, fl.risers - 1);
                  const stepLen = len / treads;
                  const isUpperFlight = fIdx > 0;

                  return (
                    <Group
                      key={`fl_${fIdx}`}
                      x={fl.start.x}
                      y={fl.start.y}
                      rotation={angleDeg}
                      opacity={isUpperFlight ? 0.55 : 1}
                    >
                      <Rect
                        x={0}
                        y={-halfW}
                        width={len}
                        height={fl.widthCm}
                        fill="#EFECE4"
                        stroke="#373A36"
                        strokeWidth={sw * 1.2}
                        dash={isUpperFlight ? [5 / camera.scale, 4 / camera.scale] : undefined}
                      />
                      {Array.from({ length: treads - 1 }).map((_, tIdx) => {
                        const tx = (tIdx + 1) * stepLen;
                        return (
                          <Line
                            key={tIdx}
                            points={[tx, -halfW, tx, halfW]}
                            stroke="#52544F"
                            strokeWidth={sw * 0.9}
                            dash={isUpperFlight ? [4 / camera.scale, 3 / camera.scale] : undefined}
                          />
                        );
                      })}
                      {/* Diagonal architectural cut line on lower flight */}
                      {!isUpperFlight && (
                        <Line
                          points={[len * 0.62, -halfW - 4, len * 0.78, halfW + 4]}
                          stroke="#1E1F1D"
                          strokeWidth={sw * 1.6}
                        />
                      )}
                      {/* Centerline arrow indicating ascent (SU) */}
                      <Line
                        points={[len * 0.12, 0, len * 0.88, 0]}
                        stroke="#1E1F1D"
                        strokeWidth={sw * 1.3}
                      />
                      <Line
                        points={[len * 0.78, -8, len * 0.88, 0, len * 0.78, 8]}
                        stroke="#1E1F1D"
                        strokeWidth={sw * 1.3}
                      />
                      {!isUpperFlight && (
                        <Text
                          x={len * 0.16}
                          y={-halfW + 6}
                          text="SU"
                          fontSize={Math.max(10 / camera.scale, 10)}
                          fontFamily="JetBrains Mono, Consolas, monospace"
                          fontStyle="bold"
                          fill="#1E1F1D"
                        />
                      )}
                    </Group>
                  );
                })}
              </Group>
            );
          })}

          {/* Upper-floor stairwell opening & arrival (e.g. Piano Primo: GIÙ) */}
          {incomingStairsFromBelow.map((stair) => {
            const sw = Math.max(1 / camera.scale, 1.1);
            return (
              <Group key={`stair_down_${stair.id}`}>
                {stair.slabCutoutPolygon && stair.slabCutoutPolygon.length >= 3 && (
                  <Line
                    points={stair.slabCutoutPolygon.flatMap((p) => [p.x, p.y])}
                    closed
                    fill="rgba(226, 232, 240, 0.45)"
                    stroke="#373A36"
                    strokeWidth={sw * 1.4}
                    dash={[6 / camera.scale, 4 / camera.scale]}
                  />
                )}
                {stair.landings.map((land, lIdx) => (
                  <Line
                    key={`ul_${lIdx}`}
                    points={land.points.flatMap((p) => [p.x, p.y])}
                    closed
                    fill="rgba(231, 226, 214, 0.55)"
                    stroke="#52544F"
                    strokeWidth={sw}
                  />
                ))}
                {stair.flights.map((fl, fIdx) => {
                  const dx = fl.end.x - fl.start.x;
                  const dy = fl.end.y - fl.start.y;
                  const len = Math.hypot(dx, dy);
                  if (len < 10) return null;
                  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
                  const halfW = fl.widthCm / 2;
                  const treads = Math.max(1, fl.risers - 1);
                  const stepLen = len / treads;
                  const isArrivalFlight = fIdx === stair.flights.length - 1;

                  return (
                    <Group
                      key={`uf_${fIdx}`}
                      x={fl.start.x}
                      y={fl.start.y}
                      rotation={angleDeg}
                      opacity={isArrivalFlight ? 0.95 : 0.42}
                    >
                      <Rect
                        x={0}
                        y={-halfW}
                        width={len}
                        height={fl.widthCm}
                        fill="#EFECE4"
                        stroke="#373A36"
                        strokeWidth={sw * 1.1}
                      />
                      {Array.from({ length: treads - 1 }).map((_, tIdx) => {
                        const tx = (tIdx + 1) * stepLen;
                        return (
                          <Line
                            key={tIdx}
                            points={[tx, -halfW, tx, halfW]}
                            stroke="#52544F"
                            strokeWidth={sw * 0.85}
                          />
                        );
                      })}
                      {/* Downward arrow (GIÙ) on the arriving upper flight */}
                      {isArrivalFlight && (
                        <>
                          <Line
                            points={[len * 0.88, 0, len * 0.14, 0]}
                            stroke="#1E1F1D"
                            strokeWidth={sw * 1.3}
                          />
                          <Line
                            points={[len * 0.24, -8, len * 0.14, 0, len * 0.24, 8]}
                            stroke="#1E1F1D"
                            strokeWidth={sw * 1.3}
                          />
                          <Text
                            x={len * 0.55}
                            y={-halfW + 6}
                            text="GIÙ"
                            fontSize={Math.max(10 / camera.scale, 10)}
                            fontFamily="JetBrains Mono, Consolas, monospace"
                            fontStyle="bold"
                            fill="#1E1F1D"
                          />
                        </>
                      )}
                    </Group>
                  );
                })}
                {/* Guardrail lines on upper floor */}
                {(stair.guardrailsUpper ?? []).map((rail, gIdx) => (
                  <Line
                    key={`ug_${gIdx}`}
                    points={[rail.start.x, rail.start.y, rail.end.x, rail.end.y]}
                    stroke="#0284C7"
                    strokeWidth={sw * 2.4}
                  />
                ))}
              </Group>
            );
          })}
        </Layer>

        {/* Layer 4: Walls & Attached Openings */}
        <Layer visible={structureLayer.visible} opacity={structureLayer.opacity}>
          {visibleWalls.map((wall) => {
            const isSelected = selection?.kind === 'wall' && selection.id === wall.id;
            const join: WallJoinResult | undefined = wallJoins.get(wall.id);
            const poly = join ? join.polygon : getWallPolygon(wall);
            const flatPoly = poly.flatMap((p) => [p.x, p.y]);
            const len = wallLength(wall);
            const mid = wallMidpoint(wall);
            const angle = wallAngleDeg(wall);
            const readableAngle = angle > 90 || angle < -90 ? angle + 180 : angle;

            const isCompDemolish = phaseView === 'comparative' && wall.phase === 'demolish';
            const isCompNew = phaseView === 'comparative' && wall.phase === 'new';
            const wallEffPhase = resolveConstructionPhase(wall.phase);
            const wallFill = isCompDemolish
              ? '#FACC15'
              : isCompNew
                ? '#EF4444'
                : wall.type === 'load_bearing'
                  ? '#373A36'
                  : '#63665E';
            const wallStroke = isSelected
              ? '#0284C7'
              : isCompDemolish
                ? '#A16207'
                : isCompNew
                  ? '#991B1B'
                  : '#1E1F1D';
            const strokeW = (isSelected ? 2.4 : isCompDemolish || isCompNew ? 1.5 : 1) / camera.scale;

            return (
              <Group key={wall.id}>
                {/* Filled mitered / T-joined footprint polygon (click/context hit area) */}
                <Line
                  points={flatPoly}
                  closed
                  fill={wallFill}
                  stroke={isSelected ? wallStroke : undefined}
                  strokeWidth={isSelected ? strokeW : 0}
                  strokeEnabled={isSelected}
                  perfectDrawEnabled={false}
                  shadowForStrokeEnabled={false}
                  onClick={(e) => {
                    if (activeTool !== 'select' || spacePressed) return;
                    e.cancelBubble = true;
                    setSelection({ kind: 'wall', id: wall.id });
                  }}
                  onContextMenu={(e) => {
                    e.cancelBubble = true;
                    openCanvasContextMenu(e, { kind: 'wall', id: wall.id });
                  }}
                />

                {/* Architectural perimeter outline omitting internal L-miter bisectors & fused T-mouth seams */}
                {!isSelected && (
                  <Shape
                    listening={false}
                    perfectDrawEnabled={false}
                    shadowForStrokeEnabled={false}
                    sceneFunc={(ctx) => {
                      ctx.save();
                      ctx.strokeStyle = wallStroke;
                      ctx.lineWidth = strokeW;
                      ctx.lineCap = 'square';
                      ctx.beginPath();

                      if (!join || len < 1e-3) {
                        const p0 = poly[0];
                        if (p0) {
                          ctx.moveTo(p0.x, p0.y);
                          for (let i = 1; i < poly.length; i++) {
                            ctx.lineTo(poly[i]!.x, poly[i]!.y);
                          }
                          ctx.closePath();
                        }
                      } else {
                        const ux = (wall.end.x - wall.start.x) / len;
                        const uy = (wall.end.y - wall.start.y) / len;
                        const nAx = -uy;
                        const nAy = ux;
                        const halfT = wall.thickness / 2;

                        const drawFaceWithBreaks = (
                          sStart: number,
                          sEnd: number,
                          sideSign: 1 | -1,
                          breaks: typeof join.sideABreaks,
                        ) => {
                          const ptAt = (s: number) => ({
                            x: wall.start.x + ux * s + nAx * halfT * sideSign,
                            y: wall.start.y + uy * s + nAy * halfT * sideSign,
                          });
                          const activeBreaks = breaks
                            .filter((b) =>
                              phaseView === 'comparative'
                                ? b.branchPhase === wallEffPhase
                                : b.branchType === wall.type,
                            )
                            .map((b) => [Math.max(sStart, b.s0), Math.min(sEnd, b.s1)] as [number, number])
                            .filter(([a, b]) => b - a > 0.5)
                            .sort((a, b) => a[0] - b[0]);

                          let cur = sStart;
                          for (const [b0, b1] of activeBreaks) {
                            if (b0 > cur + 0.25) {
                              const pA = ptAt(cur);
                              const pB = ptAt(b0);
                              ctx.moveTo(pA.x, pA.y);
                              ctx.lineTo(pB.x, pB.y);
                            }
                            cur = Math.max(cur, b1);
                          }
                          if (sEnd > cur + 0.25) {
                            const pA = ptAt(cur);
                            const pB = ptAt(sEnd);
                            ctx.moveTo(pA.x, pA.y);
                            ctx.lineTo(pB.x, pB.y);
                          }
                        };

                        drawFaceWithBreaks(join.start.sideA, join.end.sideA, 1, join.sideABreaks);
                        drawFaceWithBreaks(join.start.sideB, join.end.sideB, -1, join.sideBBreaks);

                        // End caps: only stroke unjoined free ends (omit internal miter bisector & T-contact seam)
                        if (!join.start.joined) {
                          ctx.moveTo(join.edgeA[0].x, join.edgeA[0].y);
                          ctx.lineTo(join.edgeB[0].x, join.edgeB[0].y);
                        } else if (join.start.beveled && join.start.bevelPoint) {
                          // Draw only the flat outer bevel cap segment for clamped acute corners
                          const distA = distance2D(join.edgeA[0], join.start.bevelPoint);
                          const distB = distance2D(join.edgeB[0], join.start.bevelPoint);
                          const outerPt = distA <= distB ? join.edgeA[0] : join.edgeB[0];
                          ctx.moveTo(outerPt.x, outerPt.y);
                          ctx.lineTo(join.start.bevelPoint.x, join.start.bevelPoint.y);
                        }

                        if (!join.end.joined) {
                          ctx.moveTo(join.edgeA[1].x, join.edgeA[1].y);
                          ctx.lineTo(join.edgeB[1].x, join.edgeB[1].y);
                        } else if (join.end.beveled && join.end.bevelPoint) {
                          const distA = distance2D(join.edgeA[1], join.end.bevelPoint);
                          const distB = distance2D(join.edgeB[1], join.end.bevelPoint);
                          const outerPt = distA <= distB ? join.edgeA[1] : join.edgeB[1];
                          ctx.moveTo(outerPt.x, outerPt.y);
                          ctx.lineTo(join.end.bevelPoint.x, join.end.bevelPoint.y);
                        }
                      }

                      ctx.stroke();
                      ctx.restore();
                    }}
                  />
                )}

                {/* Diagonal / cross hatch overlay for Gialli & Rossi comparative mode */}
                {(isCompDemolish || isCompNew) && len >= 6 && (
                  <Shape
                    listening={false}
                    perfectDrawEnabled={false}
                    shadowForStrokeEnabled={false}
                    sceneFunc={(ctx) => {
                      const p0 = poly[0];
                      if (!p0) return;
                      ctx.save();
                      ctx.beginPath();
                      ctx.moveTo(p0.x, p0.y);
                      for (let i = 1; i < poly.length; i++) {
                        ctx.lineTo(poly[i]!.x, poly[i]!.y);
                      }
                      ctx.closePath();
                      ctx.clip();

                      const rad = (angle * Math.PI) / 180;
                      ctx.translate(wall.start.x, wall.start.y);
                      ctx.rotate(rad);
                      const halfT = wall.thickness / 2;
                      const step = Math.max(8, Math.min(18, wall.thickness * 0.75));
                      ctx.strokeStyle = isCompDemolish ? '#854D0E' : '#991B1B';
                      ctx.lineWidth = Math.max(0.8 / camera.scale, 0.7);

                      ctx.beginPath();
                      for (let x = -wall.thickness; x <= len + wall.thickness; x += step) {
                        ctx.moveTo(x - halfT, -halfT);
                        ctx.lineTo(x + halfT, halfT);
                        if (isCompNew) {
                          ctx.moveTo(x + halfT, -halfT);
                          ctx.lineTo(x - halfT, halfT);
                        }
                      }
                      ctx.stroke();
                      ctx.restore();
                    }}
                  />
                )}

                {/* Wall dimension callout */}
                {annotationsLayer.visible && len >= 30 && (
                  <Group
                    x={mid.x}
                    y={mid.y}
                    rotation={readableAngle}
                    listening={false}
                    opacity={annotationsLayer.opacity}
                  >
                    <Text
                      text={formatLength(len, unit)}
                      fontSize={Math.max(10 / camera.scale, 9)}
                      fontFamily="JetBrains Mono, Consolas, monospace"
                      fill={isCompDemolish ? '#854D0E' : isCompNew ? '#991B1B' : '#1E1F1D'}
                      align="center"
                      width={90}
                      offsetX={45}
                      y={-(wall.thickness / 2) - 14 / camera.scale}
                    />
                  </Group>
                )}
              </Group>
            );
          })}

          {/* Openings attached to visible walls */}
          {visibleOpenings.map((opening) => {
            const hostWall = wallMap.get(opening.wallId);
            if (!hostWall) return null;
            const effPhase =
              phaseView === 'comparative'
                ? resolveOpeningEffectivePhase(opening, hostWall)
                : 'existing';
            const compPhase =
              effPhase === 'demolish' || effPhase === 'new' ? effPhase : null;
            return (
              <OpeningSymbol2D
                key={opening.id}
                opening={opening}
                wall={hostWall}
                selected={selection?.kind === 'opening' && selection.id === opening.id}
                scale={camera.scale}
                codeBadge={openingCodeMap?.get(opening.id)}
                comparativePhase={compPhase}
                draggable={activeTool === 'select' && !spacePressed}
                onSelect={() => {
                  if (activeTool === 'select' && !spacePressed) {
                    setSelection({ kind: 'opening', id: opening.id });
                  }
                }}
                onDragOffset={(nextOffset) =>
                  updateOpening(opening.id, { offsetFromStart: nextOffset })
                }
                onContextMenu={(e) => {
                  e.cancelBubble = true;
                  openCanvasContextMenu(e, { kind: 'opening', id: opening.id });
                }}
              />
            );
          })}

          {/* Selected wall draggable endpoint handles */}
          {activeTool === 'select' && selectedWall && (
            <Group>
              {(['start', 'end'] as const).map((endpointKey) => {
                const pt = selectedWall[endpointKey];
                const otherWalls = activeFloor.walls.filter((w) => w.id !== selectedWall.id);
                const oppositePt = endpointKey === 'start' ? selectedWall.end : selectedWall.start;

                return (
                  <Circle
                    key={endpointKey}
                    x={pt.x}
                    y={pt.y}
                    radius={6 / camera.scale}
                    fill="#FFFFFF"
                    stroke="#0284C7"
                    strokeWidth={2 / camera.scale}
                    draggable={!spacePressed}
                    onDragMove={(e) => {
                      const raw = { x: e.target.x(), y: e.target.y() };
                      const res = computeMagneticSnap(raw, otherWalls, snap, {
                        anchorPoint: oppositePt,
                        snapRadiusCm: Math.max(8, 16 / camera.scale),
                      });
                      e.target.position(res.point);
                    }}
                    onDragEnd={(e) => {
                      const raw = { x: e.target.x(), y: e.target.y() };
                      const res = computeMagneticSnap(raw, otherWalls, snap, {
                        anchorPoint: oppositePt,
                        snapRadiusCm: Math.max(8, 16 / camera.scale),
                      });
                      if (distance2D(res.point, oppositePt) >= 10) {
                        updateWall(selectedWall.id, { [endpointKey]: res.point });
                      }
                    }}
                  />
                );
              })}
            </Group>
          )}
        </Layer>

        {/* Layer 4.2: Furniture Footprints with Front-Edge Indicator */}
        <Layer
          visible={layers.furniture.visible}
          opacity={layers.furniture.opacity}
        >
          {activeFloor.furniture.map((item) => {
            const isSelected = selection?.kind === 'furniture' && selection.id === item.id;
            const isClashing = clashingFurnitureIds.has(item.id);
            const hw = item.dimensions.w / 2;
            const hd = item.dimensions.d / 2;
            const sw = Math.max(1.2 / camera.scale, 1.2);
            const strokeColor = isClashing
              ? '#DC2626'
              : isSelected
                ? '#0284C7'
                : '#52544F';
            const labelSize = Math.max(8 / camera.scale, Math.min(11, item.dimensions.d * 0.24));

            return (
              <Group
                key={item.id}
                x={item.position.x}
                y={item.position.y}
                rotation={item.rotation.z}
                draggable={activeTool === 'select' && !spacePressed}
                onClick={(e) => {
                  if (activeTool !== 'select' || spacePressed) return;
                  e.cancelBubble = true;
                  setSelection({ kind: 'furniture', id: item.id });
                }}
                onContextMenu={(e) => {
                  e.cancelBubble = true;
                  openCanvasContextMenu(e, { kind: 'furniture', id: item.id });
                }}
                onDragStart={(e) => {
                  draggingFurnitureRef.current = {
                    id: item.id,
                    currentRotZ: item.rotation.z,
                    node: e.target as Konva.Group,
                  };
                  setDraggingFurniture2D(true);
                  updateDynamicRulersForDrag(item, e.target.x(), e.target.y(), item.rotation.z);
                }}
                onDragMove={(e) => {
                  const cur = draggingFurnitureRef.current;
                  const liveRot = cur && cur.id === item.id ? cur.currentRotZ : item.rotation.z;
                  if (cur && cur.id === item.id && cur.currentRotZ !== item.rotation.z) {
                    setDragRotLabel({ rotZ: cur.currentRotZ, x: e.target.x(), y: e.target.y() });
                  }
                  updateDynamicRulersForDrag(item, e.target.x(), e.target.y(), liveRot);
                }}
                onDragEnd={(e) => {
                  const raw = { x: e.target.x(), y: e.target.y() };
                  const res = computeMagneticSnap(raw, activeFloor.walls, {
                    ...snap,
                    ortho: false,
                  });
                  e.target.position(res.point);
                  const finalRotZ =
                    draggingFurnitureRef.current?.id === item.id
                      ? draggingFurnitureRef.current.currentRotZ
                      : item.rotation.z;
                  draggingFurnitureRef.current = null;
                  setDragRotLabel(null);
                  setDraggingFurniture2D(false);
                  clearDynamicRulers();
                  updateFurniture(item.id, {
                    position: {
                      ...item.position,
                      x: Math.round(res.point.x * 10) / 10,
                      y: Math.round(res.point.y * 10) / 10,
                    },
                    rotation: {
                      ...item.rotation,
                      z: finalRotZ,
                    },
                  });
                }}
              >
                {(() => {
                  const key = resolveCanonicalPresetKey(item.presetKey);
                  const customPoly = getCustomFurniturePolygon2D(
                    key,
                    item.dimensions.w,
                    item.dimensions.d,
                  );
                  const isRound =
                    key === 'dining_table_round' ||
                    key === 'bar_stool' ||
                    key === 'plant_pot' ||
                    ((key === 'coffee_table' || key === 'rug') &&
                      Math.abs(item.dimensions.w - item.dimensions.d) < 2);

                  if (isRound) {
                    return (
                      <Circle
                        radius={Math.min(hw, hd)}
                        fill={item.color}
                        opacity={0.55}
                        stroke={strokeColor}
                        strokeWidth={isSelected || isClashing ? sw * 1.8 : sw}
                      />
                    );
                  }

                  if (customPoly) {
                    return (
                      <>
                        <Line
                          points={customPoly}
                          closed
                          fill={item.color}
                          opacity={0.58}
                          stroke={strokeColor}
                          strokeWidth={isSelected || isClashing ? sw * 1.8 : sw}
                        />
                        {key.startsWith('sofa') && (
                          <Line
                            points={[-hw, -hd + 18, hw, -hd + 18]}
                            stroke={strokeColor}
                            strokeWidth={sw * 0.9}
                            opacity={0.55}
                            listening={false}
                          />
                        )}
                      </>
                    );
                  }

                  return (
                    <>
                      <Rect
                        x={-hw}
                        y={-hd}
                        width={item.dimensions.w}
                        height={item.dimensions.d}
                        fill={item.color}
                        opacity={key === 'tv_standalone' ? 0.9 : 0.55}
                        stroke={strokeColor}
                        strokeWidth={isSelected || isClashing ? sw * 1.8 : sw}
                        dash={item.mode === 'glb' ? [6 / camera.scale, 3 / camera.scale] : undefined}
                      />
                      {/* Induction hob 4/5 cooking rings */}
                      {key === 'kitchen_hob' && (
                        <>
                          {[
                            [-hw * 0.42, -hd * 0.36, 9],
                            [hw * 0.42, -hd * 0.36, 11],
                            [-hw * 0.42, hd * 0.36, 11],
                            [hw * 0.42, hd * 0.36, 8],
                          ].map(([rx, ry, rad], i) => (
                            <Circle
                              key={i}
                              x={rx!}
                              y={ry!}
                              radius={Math.min(rad!, hw * 0.32, hd * 0.32)}
                              stroke="#1E1F1D"
                              strokeWidth={sw * 0.9}
                              listening={false}
                            />
                          ))}
                          {item.dimensions.w >= 85 && (
                            <Circle
                              x={0}
                              y={0}
                              radius={Math.min(10, hd * 0.28)}
                              stroke="#1E1F1D"
                              strokeWidth={sw * 0.9}
                              listening={false}
                            />
                          )}
                        </>
                      )}
                      {/* Sink / Vanity / Laundry recessed basin */}
                      {(key === 'kitchen_sink' ||
                        key === 'laundry_sink' ||
                        key === 'vanity_sink') && (
                        <>
                          <Rect
                            x={-hw * 0.62}
                            y={-hd * 0.56}
                            width={item.dimensions.w * 0.62}
                            height={item.dimensions.d * 0.56}
                            stroke="#475569"
                            strokeWidth={sw * 0.9}
                            fill="rgba(255,255,255,0.45)"
                            listening={false}
                          />
                          <Circle x={0} y={0} radius={2.5} fill="#475569" listening={false} />
                        </>
                      )}
                      {/* American double-door fridge center seam */}
                      {key === 'kitchen_fridge' && item.dimensions.w >= 80 && (
                        <Line
                          points={[0, -hd, 0, hd]}
                          stroke="#1E293B"
                          strokeWidth={sw * 1.2}
                          listening={false}
                        />
                      )}
                      {/* Oven dark glass door strip */}
                      {key === 'kitchen_oven' && (
                        <Line
                          points={[-hw * 0.72, hd - 2, hw * 0.72, hd - 2]}
                          stroke="#1E293B"
                          strokeWidth={sw * 2.8}
                          listening={false}
                        />
                      )}
                      {/* Washing machine / dryer / laundry tower circular porthole marker */}
                      {(key === 'washing_machine' ||
                        key === 'dryer' ||
                        key === 'laundry_tower') && (
                        <Circle
                          x={0}
                          y={hd * 0.15}
                          radius={Math.min(14, hw * 0.45, hd * 0.45)}
                          stroke="#334155"
                          strokeWidth={sw * 1.2}
                          listening={false}
                        />
                      )}
                      {/* EV Wallbox teal status LED bar */}
                      {key === 'ev_wallbox' && (
                        <Line
                          points={[-hw * 0.6, hd - 2, hw * 0.6, hd - 2]}
                          stroke="#14B8A6"
                          strokeWidth={sw * 3}
                          listening={false}
                        />
                      )}
                      {/* PC Workstation: 1 or 2 monitors + keyboard + office chair */}
                      {key === 'pc_workstation' && (
                        <>
                          {item.dimensions.w >= 140 ? (
                            <>
                              <Rect x={-hw * 0.62} y={-hd * 0.65} width={hw * 0.54} height={5} fill="#111827" listening={false} />
                              <Rect x={hw * 0.08} y={-hd * 0.65} width={hw * 0.54} height={5} fill="#111827" listening={false} />
                            </>
                          ) : (
                            <Rect x={-hw * 0.4} y={-hd * 0.65} width={hw * 0.8} height={5} fill="#111827" listening={false} />
                          )}
                          <Rect x={-18} y={-hd * 0.1} width={36} height={10} fill="#475569" listening={false} />
                          <Circle x={0} y={hd + 18} radius={18} fill="#64748B" opacity={0.5} stroke={strokeColor} strokeWidth={sw} listening={false} />
                        </>
                      )}
                      {/* TV Unit with 55" flat-screen bar */}
                      {key === 'tv_unit_with_tv' && (
                        <Line
                          points={[-hw * 0.72, -hd * 0.12, hw * 0.72, -hd * 0.12]}
                          stroke="#111827"
                          strokeWidth={sw * 3}
                          listening={false}
                        />
                      )}
                      {/* Walk-in shower single front-left glass screen */}
                      {key === 'shower_walkin' && (
                        <Line
                          points={[-hw, hd - 2, -hw + item.dimensions.w * 0.62, hd - 2]}
                          stroke="#0284C7"
                          strokeWidth={sw * 3.2}
                          listening={false}
                        />
                      )}
                    </>
                  );
                })()}
                {/* Front-edge indicator (+d/2) so opening/facing side is unmistakable */}
                {(() => {
                  const key = resolveCanonicalPresetKey(item.presetKey);
                  const isRound =
                    key === 'dining_table_round' ||
                    key === 'bar_stool' ||
                    key === 'plant_pot' ||
                    key === 'rug' ||
                    (key === 'coffee_table' &&
                      Math.abs(item.dimensions.w - item.dimensions.d) < 2);
                  if (isRound) return null;
                  return (
                    <>
                      <Line
                        points={
                          key === 'sofa_l_left'
                            ? [-hw, hd, -hw + Math.min(100, item.dimensions.w * 0.38), hd]
                            : key === 'sofa_l_right' || key === 'sofa_corner' || key === 'desk_l' || key === 'kitchen_corner'
                              ? [hw - Math.min(100, item.dimensions.w * 0.42), hd, hw, hd]
                              : [-hw, hd, hw, hd]
                        }
                        stroke={strokeColor}
                        strokeWidth={sw * 2.4}
                        listening={false}
                      />
                      <Line
                        points={[-Math.min(10, hw * 0.35), hd - Math.min(8, hd * 0.28), 0, hd, Math.min(10, hw * 0.35), hd - Math.min(8, hd * 0.28)]}
                        stroke={strokeColor}
                        strokeWidth={sw * 1.3}
                        listening={false}
                      />
                    </>
                  );
                })()}
                <Text
                  text={item.name}
                  fontSize={labelSize}
                  fontFamily="Inter, Segoe UI, sans-serif"
                  fontStyle="bold"
                  fill="#1E1F1D"
                  align="center"
                  verticalAlign="middle"
                  x={-hw + 2}
                  y={-hd + 2}
                  width={Math.max(10, item.dimensions.w - 4)}
                  height={Math.max(10, item.dimensions.d - 6)}
                  listening={false}
                />
              </Group>
            );
          })}
        </Layer>

        {/* Layer 4.5: Interactive MEP Routes (Electrical/TV/LAN/Plumbing; Radiant is on RadiantLayer2D) & MEP Nodes */}
        <Layer>
          {nonHeatingRoutes.map((route) => {
            const layerState = layers[route.layer];
            if (!layerState.visible || route.points.length < 2) return null;
            const isSelected = selection?.kind === 'mep_route' && selection.id === route.id;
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

            const baseColor = isSelected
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
            const baseLineW = Math.max(2.2 / camera.scale, (route.diameterMm / 10) * 0.72);

            const handleSelectRoute = (e: Konva.KonvaEventObject<MouseEvent>) => {
              if (activeTool !== 'select' || spacePressed) return;
              e.cancelBubble = true;
              setSelection({ kind: 'mep_route', id: route.id });
            };

            const handleContextRoute = (e: Konva.KonvaEventObject<PointerEvent>) => {
              e.cancelBubble = true;
              openCanvasContextMenu(e, { kind: 'mep_route', id: route.id });
            };

            const supportsChaseMode =
              route.layer === 'electrical' || route.layer === 'plumbing';

            if (!highlightWallChases || !supportsChaseMode) {
              const flatPts = route.points.flatMap((p) => [p.x, p.y]);
              return (
                <Line
                  key={route.id}
                  points={flatPts}
                  stroke={baseColor}
                  strokeWidth={isSelected ? baseLineW * 1.45 : baseLineW}
                  hitStrokeWidth={12 / camera.scale}
                  opacity={layerState.opacity}
                  lineCap="round"
                  lineJoin="miter"
                  perfectDrawEnabled={false}
                  shadowForStrokeEnabled={false}
                  onClick={handleSelectRoute}
                  onContextMenu={handleContextRoute}
                />
              );
            }

            // Mappa Canalette / Tracce mode: distinguish wall chases (solid thick) vs floor screed (dashed) across Electrical, LAN, TV, Cold/Hot Water & Drains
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

            const screedColor = isSelected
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
                        : '#0284C7';

            return (
              <Group
                key={route.id}
                opacity={layerState.opacity}
                onClick={handleSelectRoute}
                onContextMenu={handleContextRoute}
              >
                {route.points.slice(0, -1).map((p0, idx) => {
                  const p1 = route.points[idx + 1]!;
                  const zone = classifySegmentZone(p0, p1);
                  const isVerticalChase = Math.abs(p1.z - p0.z) >= 5 && distance2D(p0, p1) < 2;

                  if (isVerticalChase) {
                    return (
                      <Circle
                        key={`${route.id}_v_${idx}`}
                        x={p0.x}
                        y={p0.y}
                        radius={Math.max(4.5 / camera.scale, 4)}
                        fill={chaseAccentColor}
                        stroke="#FFFFFF"
                        strokeWidth={1.2 / camera.scale}
                      />
                    );
                  }

                  const segColor =
                    zone === 'wall_chase' ? chaseAccentColor : screedColor;
                  const segDash =
                    zone === 'floor_screed'
                      ? [7 / camera.scale, 5 / camera.scale]
                      : zone === 'ceiling'
                        ? [3 / camera.scale, 4 / camera.scale]
                        : undefined;
                  const segWidth =
                    zone === 'wall_chase'
                      ? baseLineW * 1.65
                      : isSelected
                        ? baseLineW * 1.35
                        : baseLineW;

                  return (
                    <Line
                      key={`${route.id}_s_${idx}`}
                      points={[p0.x, p0.y, p1.x, p1.y]}
                      stroke={segColor}
                      strokeWidth={segWidth}
                      dash={segDash}
                      hitStrokeWidth={12 / camera.scale}
                      lineCap="round"
                      perfectDrawEnabled={false}
                      shadowForStrokeEnabled={false}
                    />
                  );
                })}
              </Group>
            );
          })}

          {activeFloor.mepNodes.map((node) => {
            const layerState = layers[node.layer];
            if (!layerState.visible) return null;
            const isSelected = selection?.kind === 'mep_node' && selection.id === node.id;
            const isHighlighted =
              routeStartNodeId === node.id || hoveredMepNodeId === node.id;

            return (
              <Group key={node.id} opacity={layerState.opacity}>
                <MepNodeSymbol2D
                  node={node}
                  selected={isSelected}
                  highlighted={isHighlighted}
                  scale={camera.scale}
                  draggable={activeTool === 'select' && !spacePressed}
                  onSelect={() => {
                    if (activeTool === 'select' && !spacePressed) {
                      setSelection({ kind: 'mep_node', id: node.id });
                    }
                  }}
                  onContextMenu={(e) => {
                    e.cancelBubble = true;
                    openCanvasContextMenu(e, { kind: 'mep_node', id: node.id });
                  }}
                  onDragEnd={(pos) => {
                    const wallSnap = snapMepNodeToWall(
                      pos,
                      activeFloor.walls,
                      Math.max(26, 22 / camera.scale),
                    );
                    const finalPos2D = wallSnap.snapped ? wallSnap.position2D : pos;
                    const room = findRoomAtPoint(finalPos2D, activeFloor.rooms, wallSnap.normal);
                    updateMepNode(node.id, {
                      position: {
                        x: Math.round(finalPos2D.x * 10) / 10,
                        y: Math.round(finalPos2D.y * 10) / 10,
                        z: node.position.z,
                      },
                      wallId: wallSnap.wallId,
                      normal: wallSnap.normal,
                      roomId: room?.id,
                    });
                  }}
                />
              </Group>
            );
          })}
        </Layer>

        {/* Layer 4.9: Interactive Selected Room Polygon Handles (Vertices, Edges, "+" Midpoints) */}
        {activeTool === 'select' && selectedRoom && structureLayer.visible && (
          <Layer>
            <RoomEditHandles2D
              room={selectedRoom}
              preview={roomEditPreview}
              walls={activeFloor.walls}
              rooms={activeFloor.rooms}
              snap={snap}
              scale={camera.scale}
              onPreviewChange={setRoomEditPreview}
              onCommitPoints={(nextPoints, msg) => {
                updateRoom(selectedRoom.id, { points: nextPoints }, activeFloor.id);
                if (msg) notify(msg, 'info');
              }}
              onInvalidEdit={(reason) => notify(reason, 'error')}
            />
          </Layer>
        )}

        {/* Layer 4.95: Interactive Site Note Pins (zoom-independent, draggable in Select mode) */}
        {showSiteNotes && activeFloorSiteNotes.length > 0 && (
          <Layer>
            {activeFloorSiteNotes.map((note, idx) => {
              const isSelected = selection?.kind === 'site_note' && selection.id === note.id;
              const isResolved = note.status === 'resolved';
              const inv = 1 / camera.scale;
              const pinR = 11 * inv;
              const pinY = -16 * inv;
              const fillColor = isResolved ? '#16A34A' : '#EA580C';
              const hasPhotos = (note.photos?.length ?? 0) > 0;

              return (
                <Group
                  key={note.id}
                  x={note.x}
                  y={note.y}
                  opacity={isResolved && !isSelected ? 0.8 : 1}
                  draggable={activeTool === 'select' && !spacePressed}
                  onClick={(e) => {
                    if (activeTool !== 'select' || spacePressed) return;
                    e.cancelBubble = true;
                    setSelection({ kind: 'site_note', id: note.id });
                  }}
                  onContextMenu={(e) => {
                    e.cancelBubble = true;
                    openCanvasContextMenu(e, { kind: 'site_note', id: note.id });
                  }}
                  onDragEnd={(e) => {
                    updateSiteNote(note.id, {
                      x: Math.round(e.target.x() * 10) / 10,
                      y: Math.round(e.target.y() * 10) / 10,
                    });
                  }}
                >
                  {/* Selection halo */}
                  {isSelected && (
                    <Circle
                      x={0}
                      y={pinY}
                      radius={pinR + 4.5 * inv}
                      fill="rgba(2, 132, 199, 0.18)"
                      stroke="#0284C7"
                      strokeWidth={1.6 * inv}
                    />
                  )}
                  {/* Pin pointer tail anchored precisely at (x, y) */}
                  <Line
                    points={[-5.5 * inv, pinY + 7 * inv, 0, 0, 5.5 * inv, pinY + 7 * inv]}
                    closed
                    fill={fillColor}
                    stroke="#FFFFFF"
                    strokeWidth={1.5 * inv}
                    shadowColor="rgba(0,0,0,0.28)"
                    shadowBlur={4 * inv}
                    shadowOffsetY={1.5 * inv}
                  />
                  {/* Main pin head */}
                  <Circle
                    x={0}
                    y={pinY}
                    radius={pinR}
                    fill={fillColor}
                    stroke="#FFFFFF"
                    strokeWidth={2 * inv}
                    shadowColor="rgba(0,0,0,0.25)"
                    shadowBlur={5 * inv}
                    shadowOffsetY={1.5 * inv}
                  />
                  {/* Pin index or resolved checkmark */}
                  <Text
                    x={-pinR}
                    y={pinY - 5 * inv}
                    width={pinR * 2}
                    align="center"
                    text={isResolved ? '✓' : String(idx + 1)}
                    fontSize={10 * inv}
                    fontFamily="JetBrains Mono, Consolas, monospace"
                    fontStyle="bold"
                    fill="#FFFFFF"
                    listening={false}
                  />
                  {/* Tiny photo attachment dot badge */}
                  {hasPhotos && (
                    <Circle
                      x={pinR * 0.72}
                      y={pinY - pinR * 0.72}
                      radius={3.8 * inv}
                      fill="#1E1F1D"
                      stroke="#FFFFFF"
                      strokeWidth={1.2 * inv}
                      listening={false}
                    />
                  )}
                </Group>
              );
            })}
          </Layer>
        )}

        {/* Layer 5: Live Drafting Previews, Snap Markers, Calibration & Ruler */}
        <Layer listening={false}>
          {/* Live Wall Preview (with reference-edge highlight & live cm / ° callout) */}
          {activeTool === 'wall' && wallAnchor && activeWallPreviewEnd && (() => {
            const previewLen = distance2D(wallAnchor, activeWallPreviewEnd);
            const previewAngle = Math.round(
              ((wallAngleDeg({ start: wallAnchor, end: activeWallPreviewEnd }) % 360) + 360) % 360,
            );
            const centerSeg = computeWallCenterlineFromRef(
              wallAnchor,
              activeWallPreviewEnd,
              draft.wallThicknessCm,
              wallDrawAlignment,
            );
            const previewPoly = getWallPolygon({
              id: '_preview',
              start: centerSeg.start,
              end: centerSeg.end,
              thickness: draft.wallThicknessCm,
              height: draft.wallHeightCm,
              type: draft.wallType,
            });
            const flatPreviewPoly = previewPoly.flatMap((p) => [p.x, p.y]);
            const alignTag =
              wallDrawAlignment === 'left'
                ? 'SX'
                : wallDrawAlignment === 'right'
                  ? 'DX'
                  : 'C';
            const midX = (wallAnchor.x + activeWallPreviewEnd.x) / 2;
            const midY = (wallAnchor.y + activeWallPreviewEnd.y) / 2;
            const calloutText = `${Math.round(previewLen)} cm · ${previewAngle}° · ${alignTag}`;
            const badgeW = (calloutText.length * 6.8 + 14) / camera.scale;
            const badgeH = 18 / camera.scale;

            return (
              <Group>
                {previewLen >= 1 && (
                  <Line
                    points={flatPreviewPoly}
                    closed
                    fill="rgba(2, 132, 199, 0.22)"
                    stroke="#0284C7"
                    strokeWidth={1.2 / camera.scale}
                  />
                )}
                {/* Centerline dashed guide when tracing an offset edge */}
                {wallDrawAlignment !== 'center' && previewLen >= 1 && (
                  <Line
                    points={[
                      centerSeg.start.x,
                      centerSeg.start.y,
                      centerSeg.end.x,
                      centerSeg.end.y,
                    ]}
                    stroke="#0284C7"
                    strokeWidth={1 / camera.scale}
                    dash={[5 / camera.scale, 4 / camera.scale]}
                    opacity={0.7}
                  />
                )}
                {/* Active reference edge highlighted in terracotta (#EA580C) */}
                <Line
                  points={[
                    wallAnchor.x,
                    wallAnchor.y,
                    activeWallPreviewEnd.x,
                    activeWallPreviewEnd.y,
                  ]}
                  stroke="#EA580C"
                  strokeWidth={2.2 / camera.scale}
                />
                <Circle
                  x={wallAnchor.x}
                  y={wallAnchor.y}
                  radius={4 / camera.scale}
                  fill="#EA580C"
                  stroke="#FFFFFF"
                  strokeWidth={1.2 / camera.scale}
                />
                <Group x={midX} y={midY - 20 / camera.scale}>
                  <Rect
                    x={-badgeW / 2}
                    y={-badgeH / 2}
                    width={badgeW}
                    height={badgeH}
                    cornerRadius={3 / camera.scale}
                    fill="rgba(255, 255, 255, 0.94)"
                    stroke="#EA580C"
                    strokeWidth={1 / camera.scale}
                  />
                  <Text
                    x={-badgeW / 2}
                    y={-badgeH / 2 + 3.5 / camera.scale}
                    width={badgeW}
                    align="center"
                    text={calloutText}
                    fontSize={11 / camera.scale}
                    fontFamily="JetBrains Mono, Consolas, monospace"
                    fontStyle="bold"
                    fill="#1E1F1D"
                  />
                </Group>
              </Group>
            );
          })()}

          {/* OSNAP Alignment Tracking Guide Lines */}
          {activeTool === 'wall' && wallSnapResult && wallSnapResult.guides.length > 0 && (
            <Group>
              {wallSnapResult.guides.map((g, idx) => (
                <Group key={`${g.axis}-${idx}`}>
                  <Line
                    points={[g.from.x, g.from.y, g.to.x, g.to.y]}
                    stroke="#EA580C"
                    strokeWidth={1.1 / camera.scale}
                    dash={[5 / camera.scale, 4 / camera.scale]}
                    opacity={0.85}
                  />
                  <Circle
                    x={g.from.x}
                    y={g.from.y}
                    radius={3 / camera.scale}
                    fill="#EA580C"
                  />
                </Group>
              ))}
            </Group>
          )}

          {/* Live Opening Placement Ghost (Fixed 1-click mode) */}
          {openingPreview && (
            <OpeningSymbol2D
              opening={{
                id: 'preview',
                wallId: openingPreview.wall.id,
                offsetFromStart: openingPreview.offsetFromStart,
                width: Math.min(draft.openingWidthCm, wallLength(openingPreview.wall)),
                height: draft.openingHeightCm,
                sillHeight: draft.openingSillCm,
                type: draft.openingType,
                swingDirection: openingSwingDirection,
              }}
              wall={openingPreview.wall}
              selected
              previewState="valid"
              scale={camera.scale}
              onSelect={() => {}}
              onDragOffset={() => {}}
            />
          )}

          {/* Live Two-Point Opening Placement: State 0 (Hover jamb tick + wall end distances) */}
          {openingPlacementMode === 'two-point' && openingHoverStart && !openingSpanPreview && (() => {
            const w = openingHoverStart.wall;
            const angleDeg = wallAngleDeg(w);
            const halfT = w.thickness / 2;
            const tickOverhang = 5 / camera.scale;
            const blocked =
              openingHoverStart.blockedByExistingOpening || !openingHoverStart.hasMinSpace;
            const accent = blocked ? '#DC2626' : '#EA580C';
            const badgeText = openingHoverStart.blockedByExistingOpening
              ? 'Occupato'
              : !openingHoverStart.hasMinSpace
                ? `Spazio < ${MIN_OPENING_WIDTH_CM} cm`
                : `← ${openingHoverStart.distFromStart} | ${openingHoverStart.distFromEnd} → cm`;
            const snapTag =
              !blocked &&
              openingHoverStart.snapLabel &&
              openingHoverStart.snapKind !== 'grid'
                ? ` · ${openingHoverStart.snapLabel}`
                : '';
            const fullText = `${badgeText}${snapTag}`;
            const badgeW = Math.max(84, fullText.length * 6.4 + 14) / camera.scale;
            const badgeH = 19 / camera.scale;
            return (
              <Group
                x={openingHoverStart.point.x}
                y={openingHoverStart.point.y}
                rotation={angleDeg}
                listening={false}
              >
                <Line
                  points={[0, -(halfT + tickOverhang), 0, halfT + tickOverhang]}
                  stroke={accent}
                  strokeWidth={2.4 / camera.scale}
                  lineCap="round"
                />
                <Circle
                  x={0}
                  y={0}
                  radius={3.5 / camera.scale}
                  fill={accent}
                  stroke="#FFFFFF"
                  strokeWidth={1.2 / camera.scale}
                />
                <Group
                  x={0}
                  y={-(halfT + 18 / camera.scale)}
                  rotation={-angleDeg}
                  listening={false}
                >
                  <Rect
                    x={-badgeW / 2}
                    y={-badgeH / 2}
                    width={badgeW}
                    height={badgeH}
                    cornerRadius={3 / camera.scale}
                    fill={blocked ? '#DC2626' : '#1E1F1D'}
                    stroke={accent}
                    strokeWidth={1.1 / camera.scale}
                    opacity={0.95}
                  />
                  <Text
                    x={-badgeW / 2}
                    y={-5.5 / camera.scale}
                    width={badgeW}
                    align="center"
                    text={fullText}
                    fontSize={10.5 / camera.scale}
                    fontFamily="JetBrains Mono, Consolas, monospace"
                    fontStyle="bold"
                    fill="#FFFFFF"
                  />
                </Group>
              </Group>
            );
          })()}

          {/* Live Two-Point Opening Placement: State 1 (Stretched opening preview + width badge) */}
          {openingPlacementMode === 'two-point' && openingSpanPreview && (() => {
            const span = openingSpanPreview;
            const w = span.wall;
            const angleDeg = wallAngleDeg(w);
            const halfT = w.thickness / 2;
            const tickOverhang = 6 / camera.scale;
            const accent = span.valid ? '#EA580C' : '#DC2626';
            const p1 = pointAlongWall(w, span.offset1);
            const p2 = pointAlongWall(w, span.offset2);
            const centerPt = pointAlongWall(w, span.centerOffset);
            const widthNum = Math.round(span.width);
            const widthLabel =
              span.invalidReason === 'overlap'
                ? 'Sovrapposizione'
                : span.invalidReason === 'too_narrow'
                  ? `${widthNum} cm · Min. ${MIN_OPENING_WIDTH_CM} cm`
                  : `${widthNum} cm`;
            const extraTag =
              span.valid && span.snapLabel && span.snapKind !== 'grid'
                ? ` · ${span.snapLabel}`
                : '';
            const fullLabel = `${widthLabel}${extraTag}`;
            const badgeW = Math.max(66, fullLabel.length * 7.2 + 18) / camera.scale;
            const badgeH = 22 / camera.scale;
            const blockerPt =
              span.clampedByAdjacentOpening && span.blockingEdgeOffset !== undefined
                ? pointAlongWall(w, span.blockingEdgeOffset)
                : null;

            return (
              <Group listening={false}>
                {span.width >= 1 && (
                  <OpeningSymbol2D
                    opening={{
                      id: 'preview-2pt',
                      wallId: w.id,
                      offsetFromStart: span.centerOffset,
                      width: span.width,
                      height: draft.openingHeightCm,
                      sillHeight: draft.openingType === 'window' ? draft.openingSillCm : 0,
                      type: draft.openingType,
                      swingDirection: openingSwingDirection,
                    }}
                    wall={w}
                    selected
                    previewState={span.valid ? 'valid' : 'invalid'}
                    scale={camera.scale}
                    onSelect={() => {}}
                    onDragOffset={() => {}}
                  />
                )}

                {/* Locked first jamb marker (P1) */}
                <Group x={p1.x} y={p1.y} rotation={angleDeg}>
                  <Line
                    points={[0, -(halfT + tickOverhang), 0, halfT + tickOverhang]}
                    stroke="#EA580C"
                    strokeWidth={2.5 / camera.scale}
                    lineCap="round"
                  />
                  <Circle
                    x={0}
                    y={0}
                    radius={3.8 / camera.scale}
                    fill="#EA580C"
                    stroke="#FFFFFF"
                    strokeWidth={1.3 / camera.scale}
                  />
                </Group>

                {/* Live second jamb marker (P2) */}
                <Group x={p2.x} y={p2.y} rotation={angleDeg}>
                  <Line
                    points={[0, -(halfT + tickOverhang), 0, halfT + tickOverhang]}
                    stroke={accent}
                    strokeWidth={2.2 / camera.scale}
                    lineCap="round"
                  />
                  <Circle
                    x={0}
                    y={0}
                    radius={3.2 / camera.scale}
                    fill={accent}
                    stroke="#FFFFFF"
                    strokeWidth={1.1 / camera.scale}
                  />
                </Group>

                {/* Red stop marker if clamped against an adjacent opening */}
                {blockerPt && (
                  <Group x={blockerPt.x} y={blockerPt.y} rotation={angleDeg}>
                    <Line
                      points={[0, -(halfT + tickOverhang * 1.4), 0, halfT + tickOverhang * 1.4]}
                      stroke="#DC2626"
                      strokeWidth={3 / camera.scale}
                      lineCap="round"
                    />
                  </Group>
                )}

                {/* Prominent upright live width badge */}
                <Group x={centerPt.x} y={centerPt.y} rotation={angleDeg}>
                  <Group x={0} y={-(halfT + 22 / camera.scale)} rotation={-angleDeg}>
                    <Rect
                      x={-badgeW / 2}
                      y={-badgeH / 2}
                      width={badgeW}
                      height={badgeH}
                      cornerRadius={4 / camera.scale}
                      fill={accent}
                      stroke="#FFFFFF"
                      strokeWidth={1.2 / camera.scale}
                    />
                    <Text
                      x={-badgeW / 2}
                      y={-6 / camera.scale}
                      width={badgeW}
                      align="center"
                      text={fullLabel}
                      fontSize={11.5 / camera.scale}
                      fontFamily="JetBrains Mono, Consolas, monospace"
                      fontStyle="bold"
                      fill="#FFFFFF"
                    />
                  </Group>
                </Group>
              </Group>
            );
          })()}

          {/* Live Room Polygon Preview */}
          {activeTool === 'room' && roomPoints.length > 0 && (
            <Group>
              <Line
                points={[
                  ...roomPoints.flatMap((p) => [p.x, p.y]),
                  ...(hoverPoint ? [hoverPoint.x, hoverPoint.y] : []),
                ]}
                closed={roomPoints.length >= 2}
                fill="rgba(2, 132, 199, 0.12)"
                stroke="#0284C7"
                strokeWidth={1.6 / camera.scale}
                dash={[5 / camera.scale, 4 / camera.scale]}
              />
              {roomPoints.map((pt, idx) => (
                <Circle
                  key={`${pt.x}-${pt.y}-${idx}`}
                  x={pt.x}
                  y={pt.y}
                  radius={(idx === 0 ? 6 : 3.5) / camera.scale}
                  fill={idx === 0 ? '#FFFFFF' : '#0284C7'}
                  stroke="#0284C7"
                  strokeWidth={2 / camera.scale}
                />
              ))}
            </Group>
          )}

          {/* Live 2-Point Calibration Crosshairs (A -> B) */}
          {activeTool === 'calibrate' && hoverPoint && !calibrateStart && (
            <Group>
              <Line
                points={[hoverPoint.x - 10 / camera.scale, hoverPoint.y, hoverPoint.x + 10 / camera.scale, hoverPoint.y]}
                stroke="#B45309"
                strokeWidth={1.5 / camera.scale}
              />
              <Line
                points={[hoverPoint.x, hoverPoint.y - 10 / camera.scale, hoverPoint.x, hoverPoint.y + 10 / camera.scale]}
                stroke="#B45309"
                strokeWidth={1.5 / camera.scale}
              />
              <Circle
                x={hoverPoint.x}
                y={hoverPoint.y}
                radius={5 / camera.scale}
                stroke="#B45309"
                strokeWidth={1.5 / camera.scale}
              />
              <Text
                x={hoverPoint.x + 8 / camera.scale}
                y={hoverPoint.y - 14 / camera.scale}
                text="A"
                fontSize={11 / camera.scale}
                fontFamily="JetBrains Mono, Consolas, monospace"
                fontStyle="bold"
                fill="#B45309"
              />
            </Group>
          )}
          {activeTool === 'calibrate' && calibrateStart && hoverPoint && (() => {
            const calDistCm = distance2D(calibrateStart, hoverPoint);
            const midX = (calibrateStart.x + hoverPoint.x) / 2;
            const midY = (calibrateStart.y + hoverPoint.y) / 2;
            const pillText = `A → B: ${Math.round(calDistCm)} cm`;
            const fontSize = 11 / camera.scale;
            const pillW = (pillText.length * 6.8 + 14) / camera.scale;
            const pillH = 20 / camera.scale;
            const cross = 9 / camera.scale;
            return (
              <Group>
                <Line
                  points={[calibrateStart.x, calibrateStart.y, hoverPoint.x, hoverPoint.y]}
                  stroke="#B45309"
                  strokeWidth={2 / camera.scale}
                  dash={[6 / camera.scale, 4 / camera.scale]}
                />
                {/* Crosshair A */}
                <Line
                  points={[calibrateStart.x - cross, calibrateStart.y, calibrateStart.x + cross, calibrateStart.y]}
                  stroke="#B45309"
                  strokeWidth={1.6 / camera.scale}
                />
                <Line
                  points={[calibrateStart.x, calibrateStart.y - cross, calibrateStart.x, calibrateStart.y + cross]}
                  stroke="#B45309"
                  strokeWidth={1.6 / camera.scale}
                />
                <Circle
                  x={calibrateStart.x}
                  y={calibrateStart.y}
                  radius={4.5 / camera.scale}
                  fill="#FFFBEB"
                  stroke="#B45309"
                  strokeWidth={1.8 / camera.scale}
                />
                <Text
                  x={calibrateStart.x + 7 / camera.scale}
                  y={calibrateStart.y - 15 / camera.scale}
                  text="A"
                  fontSize={11 / camera.scale}
                  fontFamily="JetBrains Mono, Consolas, monospace"
                  fontStyle="bold"
                  fill="#B45309"
                />
                {/* Crosshair B */}
                <Line
                  points={[hoverPoint.x - cross, hoverPoint.y, hoverPoint.x + cross, hoverPoint.y]}
                  stroke="#B45309"
                  strokeWidth={1.6 / camera.scale}
                />
                <Line
                  points={[hoverPoint.x, hoverPoint.y - cross, hoverPoint.x, hoverPoint.y + cross]}
                  stroke="#B45309"
                  strokeWidth={1.6 / camera.scale}
                />
                <Circle
                  x={hoverPoint.x}
                  y={hoverPoint.y}
                  radius={4.5 / camera.scale}
                  fill="#B45309"
                />
                <Text
                  x={hoverPoint.x + 7 / camera.scale}
                  y={hoverPoint.y - 15 / camera.scale}
                  text="B"
                  fontSize={11 / camera.scale}
                  fontFamily="JetBrains Mono, Consolas, monospace"
                  fontStyle="bold"
                  fill="#B45309"
                />
                <Rect
                  x={midX - pillW / 2}
                  y={midY - pillH - 8 / camera.scale}
                  width={pillW}
                  height={pillH}
                  cornerRadius={3 / camera.scale}
                  fill="#FFFBEB"
                  stroke="#B45309"
                  strokeWidth={1.2 / camera.scale}
                />
                <Text
                  x={midX - pillW / 2}
                  y={midY - pillH - 4 / camera.scale}
                  width={pillW}
                  align="center"
                  text={pillText}
                  fontSize={fontSize}
                  fontFamily="JetBrains Mono, Consolas, monospace"
                  fontStyle="bold"
                  fill="#92400E"
                />
              </Group>
            );
          })()}

          {/* Free Measure Tool (2-point with ΔX, ΔY, angle badge & ticks) */}
          {activeTool === 'measure' && measureSegment && (measureSegment.end || hoverPoint) && (
            (() => {
              const endPt = measureSegment.end ?? hoverPoint!;
              const rawDx = endPt.x - measureSegment.start.x;
              const rawDy = endPt.y - measureSegment.start.y;
              const dist = Math.hypot(rawDx, rawDy);
              const dx = Math.abs(rawDx);
              const dy = Math.abs(rawDy);
              // Display angle in [0°, 180°] relative to horizontal axis
              const angleDeg = dist > 0.01 ? (Math.atan2(-rawDy, rawDx) * 180) / Math.PI : 0;
              const normAngle = Math.round(((angleDeg % 360) + 360) % 360 * 10) / 10;
              const midX = (measureSegment.start.x + endPt.x) / 2;
              const midY = (measureSegment.start.y + endPt.y) / 2;
              const tickLen = 6 / camera.scale;
              const ux = dist > 0.01 ? rawDx / dist : 1;
              const uy = dist > 0.01 ? rawDy / dist : 0;
              const nx = -uy;
              const ny = ux;
              const labelText = `${formatLength(dist, unit)}  ·  ΔX ${Math.round(dx)}  ·  ΔY ${Math.round(dy)} cm  ·  ${normAngle.toFixed(1)}°`;
              const fontSize = 11 / camera.scale;
              const pillW = (labelText.length * 6.4 + 16) / camera.scale;
              const pillH = 22 / camera.scale;
              return (
                <Group>
                  <Line
                    points={[measureSegment.start.x, measureSegment.start.y, endPt.x, endPt.y]}
                    stroke="#EA580C"
                    strokeWidth={2 / camera.scale}
                    dash={measureSegment.end ? undefined : [6 / camera.scale, 3.5 / camera.scale]}
                  />
                  {/* Perpendicular end ticks */}
                  <Line
                    points={[
                      measureSegment.start.x - nx * tickLen,
                      measureSegment.start.y - ny * tickLen,
                      measureSegment.start.x + nx * tickLen,
                      measureSegment.start.y + ny * tickLen,
                    ]}
                    stroke="#EA580C"
                    strokeWidth={1.8 / camera.scale}
                  />
                  <Line
                    points={[
                      endPt.x - nx * tickLen,
                      endPt.y - ny * tickLen,
                      endPt.x + nx * tickLen,
                      endPt.y + ny * tickLen,
                    ]}
                    stroke="#EA580C"
                    strokeWidth={1.8 / camera.scale}
                  />
                  <Circle
                    x={measureSegment.start.x}
                    y={measureSegment.start.y}
                    radius={4 / camera.scale}
                    fill="#FFF7ED"
                    stroke="#EA580C"
                    strokeWidth={1.8 / camera.scale}
                  />
                  <Circle
                    x={endPt.x}
                    y={endPt.y}
                    radius={4 / camera.scale}
                    fill="#EA580C"
                  />
                  <Rect
                    x={midX - pillW / 2}
                    y={midY - pillH - 10 / camera.scale}
                    width={pillW}
                    height={pillH}
                    cornerRadius={3 / camera.scale}
                    fill="#FFF7ED"
                    stroke="#EA580C"
                    strokeWidth={1.2 / camera.scale}
                  />
                  <Text
                    x={midX - pillW / 2}
                    y={midY - pillH - 5 / camera.scale}
                    width={pillW}
                    align="center"
                    text={labelText}
                    fontSize={fontSize}
                    fontFamily="JetBrains Mono, Consolas, monospace"
                    fontStyle="bold"
                    fill="#C2410C"
                  />
                </Group>
              );
            })()
          )}

          {/* Live Furniture Ghost Preview */}
          {activeTool === 'furniture' && hoverPoint && (() => {
            const preset = getFurniturePreset(draft.furniturePresetKey);
            const w = draft.furnitureWidthCm || preset.dimensions.w;
            const d = draft.furnitureDepthCm || preset.dimensions.d;
            const hw = w / 2;
            const hd = d / 2;
            const customPoly = getCustomFurniturePolygon2D(preset.key, w, d);
            const isRound =
              preset.key === 'dining_table_round' ||
              preset.key === 'bar_stool' ||
              preset.key === 'plant_pot' ||
              ((preset.key === 'coffee_table' || preset.key === 'rug') &&
                Math.abs(w - d) < 2);
            const badgeOffsetY = Math.max(hw, hd) + 14 / camera.scale;
            const badgeText = `${placementRotation}° · R ruota`;
            const badgeFont = 10 / camera.scale;
            const badgeW = 92 / camera.scale;
            const badgeH = 18 / camera.scale;
            return (
              <Group>
                <Group
                  x={hoverPoint.x}
                  y={hoverPoint.y}
                  rotation={placementRotation}
                  opacity={0.65}
                >
                  {isRound ? (
                    <Circle
                      radius={Math.min(hw, hd)}
                      fill={preset.color}
                      stroke="#0284C7"
                      strokeWidth={1.8 / camera.scale}
                      dash={[5 / camera.scale, 3 / camera.scale]}
                    />
                  ) : customPoly ? (
                    <Line
                      points={customPoly}
                      closed
                      fill={preset.color}
                      stroke="#0284C7"
                      strokeWidth={1.8 / camera.scale}
                      dash={[5 / camera.scale, 3 / camera.scale]}
                    />
                  ) : (
                    <>
                      <Rect
                        x={-hw}
                        y={-hd}
                        width={w}
                        height={d}
                        fill={preset.color}
                        stroke="#0284C7"
                        strokeWidth={1.8 / camera.scale}
                        dash={[5 / camera.scale, 3 / camera.scale]}
                      />
                      <Line
                        points={[-hw, hd, hw, hd]}
                        stroke="#0284C7"
                        strokeWidth={3 / camera.scale}
                      />
                    </>
                  )}
                </Group>
                <Group x={hoverPoint.x} y={hoverPoint.y + badgeOffsetY}>
                  <Rect
                    x={-badgeW / 2}
                    y={-badgeH / 2}
                    width={badgeW}
                    height={badgeH}
                    cornerRadius={4 / camera.scale}
                    fill="rgba(30, 31, 29, 0.84)"
                  />
                  <Text
                    x={-badgeW / 2}
                    y={-badgeFont * 0.55}
                    width={badgeW}
                    align="center"
                    text={badgeText}
                    fontSize={badgeFont}
                    fontFamily="JetBrains Mono, Consolas, monospace"
                    fontStyle="bold"
                    fill="#FFFFFF"
                  />
                </Group>
              </Group>
            );
          })()}

          {/* Live Angle Badge While Rotating a Dragged Furniture Item */}
          {dragRotLabel && (
            <Group x={dragRotLabel.x} y={dragRotLabel.y - 24 / camera.scale}>
              <Rect
                x={-34 / camera.scale}
                y={-9 / camera.scale}
                width={68 / camera.scale}
                height={18 / camera.scale}
                cornerRadius={4 / camera.scale}
                fill="rgba(2, 132, 199, 0.92)"
              />
              <Text
                x={-34 / camera.scale}
                y={-5.5 / camera.scale}
                width={68 / camera.scale}
                align="center"
                text={`${dragRotLabel.rotZ}°`}
                fontSize={10.5 / camera.scale}
                fontFamily="JetBrains Mono, Consolas, monospace"
                fontStyle="bold"
                fill="#FFFFFF"
              />
            </Group>
          )}

          {/* Live MEP Node Ghost Preview */}
          {activeTool === 'mep_node' && mepNodePreview && (
            <Group opacity={0.75}>
              <MepNodeSymbol2D
                node={{
                  id: 'preview_mep',
                  layer: draft.mepNodeLayer,
                  subtype: draft.mepNodeSubtype,
                  position: mepNodePreview.position,
                  normal: mepNodePreview.normal,
                }}
                selected={false}
                highlighted
                scale={camera.scale}
              />
            </Group>
          )}

          {/* Live MEP Route Preview (Node-to-Node orthogonal projection) */}
          {activeTool === 'mep_route' &&
            draft.mepRouteMode === 'node_to_node' &&
            routeStartNodeId &&
            hoverPoint &&
            (() => {
              const startNode = activeFloor.mepNodes.find((n) => n.id === routeStartNodeId);
              if (!startNode) return null;
              const targetNode = hoveredMepNodeId
                ? activeFloor.mepNodes.find((n) => n.id === hoveredMepNodeId)
                : null;
              const end3D: Point3D = targetNode
                ? targetNode.position
                : { x: hoverPoint.x, y: hoverPoint.y, z: startNode.position.z };
              const previewPts = buildOrthogonalRoutePoints(
                startNode.position,
                end3D,
                draft.mepRouteProfile,
              );
              return (
                <Line
                  points={previewPts.flatMap((p) => [p.x, p.y])}
                  stroke={LAYER_META[startNode.layer].color}
                  strokeWidth={2.5 / camera.scale}
                  dash={[6 / camera.scale, 4 / camera.scale]}
                />
              );
            })()}

          {/* Live MEP Route Preview (Manual Polyline) */}
          {activeTool === 'mep_route' &&
            draft.mepRouteMode === 'polyline' &&
            routePolylinePts.length > 0 && (
              <Group>
                <Line
                  points={[
                    ...routePolylinePts.flatMap((p) => [p.x, p.y]),
                    ...(hoverPoint ? [hoverPoint.x, hoverPoint.y] : []),
                  ]}
                  stroke={LAYER_META[draft.mepRouteLayer].color}
                  strokeWidth={2.5 / camera.scale}
                  dash={[6 / camera.scale, 4 / camera.scale]}
                />
                {routePolylinePts.map((pt, idx) => (
                  <Circle
                    key={`rp_${idx}`}
                    x={pt.x}
                    y={pt.y}
                    radius={3.5 / camera.scale}
                    fill={LAYER_META[draft.mepRouteLayer].color}
                  />
                ))}
              </Group>
            )}

          {/* Magnetic OSNAP Cursor Indicator (fixed screen-pixel markers + micro-label) */}
          {activeTool !== 'select' && hoverPoint && (() => {
            const inv = 1 / camera.scale;
            const snapBadge =
              activeTool === 'wall' && wallSnapResult?.label ? wallSnapResult.label : null;
            return (
              <Group x={hoverPoint.x} y={hoverPoint.y}>
                {(hoverSnapKind === 'corner' || hoverSnapKind === 'endpoint') && (
                  <Rect
                    x={-5 * inv}
                    y={-5 * inv}
                    width={10 * inv}
                    height={10 * inv}
                    stroke={hoverSnapKind === 'corner' ? '#EA580C' : '#0284C7'}
                    strokeWidth={2 * inv}
                    fill={
                      hoverSnapKind === 'corner'
                        ? 'rgba(234, 88, 12, 0.18)'
                        : 'rgba(2, 132, 199, 0.16)'
                    }
                  />
                )}
                {hoverSnapKind === 'perpendicular' && (
                  <>
                    <Line
                      points={[-6 * inv, 4 * inv, 6 * inv, 4 * inv]}
                      stroke="#0284C7"
                      strokeWidth={2 * inv}
                    />
                    <Line
                      points={[0, 4 * inv, 0, -6 * inv]}
                      stroke="#0284C7"
                      strokeWidth={2 * inv}
                    />
                  </>
                )}
                {hoverSnapKind === 'intersection' && (
                  <>
                    <Line
                      points={[-5 * inv, -5 * inv, 5 * inv, 5 * inv]}
                      stroke="#EA580C"
                      strokeWidth={2 * inv}
                    />
                    <Line
                      points={[5 * inv, -5 * inv, -5 * inv, 5 * inv]}
                      stroke="#EA580C"
                      strokeWidth={2 * inv}
                    />
                  </>
                )}
                {hoverSnapKind === 'midpoint' && (
                  <Line
                    points={[0, -6 * inv, 5.5 * inv, 4.5 * inv, -5.5 * inv, 4.5 * inv]}
                    closed
                    stroke="#15803D"
                    strokeWidth={2 * inv}
                    fill="rgba(21, 128, 61, 0.16)"
                  />
                )}
                {hoverSnapKind === 'on_wall' && (
                  <Line
                    points={[0, -5.5 * inv, 5.5 * inv, 0, 0, 5.5 * inv, -5.5 * inv, 0]}
                    closed
                    stroke="#0284C7"
                    strokeWidth={1.8 * inv}
                    fill="rgba(2, 132, 199, 0.14)"
                  />
                )}
                {hoverSnapKind === 'tracking' && (
                  <>
                    <Line
                      points={[-6 * inv, 0, 6 * inv, 0]}
                      stroke="#EA580C"
                      strokeWidth={1.6 * inv}
                    />
                    <Line
                      points={[0, -6 * inv, 0, 6 * inv]}
                      stroke="#EA580C"
                      strokeWidth={1.6 * inv}
                    />
                  </>
                )}
                {(hoverSnapKind === 'grid' || hoverSnapKind === 'ortho') && (
                  <>
                    <Line
                      points={[-6 * inv, 0, 6 * inv, 0]}
                      stroke="#1E1F1D"
                      strokeWidth={1.2 * inv}
                    />
                    <Line
                      points={[0, -6 * inv, 0, 6 * inv]}
                      stroke="#1E1F1D"
                      strokeWidth={1.2 * inv}
                    />
                  </>
                )}
                {snapBadge && (
                  <Group x={9 * inv} y={-14 * inv}>
                    <Rect
                      x={0}
                      y={0}
                      width={(snapBadge.length * 5.8 + 8) * inv}
                      height={14 * inv}
                      cornerRadius={2 * inv}
                      fill="rgba(30, 31, 29, 0.88)"
                    />
                    <Text
                      x={4 * inv}
                      y={2.5 * inv}
                      text={snapBadge}
                      fontSize={9.5 * inv}
                      fontFamily="JetBrains Mono, Consolas, monospace"
                      fontStyle="bold"
                      fill="#FFFFFF"
                    />
                  </Group>
                )}
              </Group>
            );
          })()}
        </Layer>

        {/* Layer 5b: Architectural Auto-Dimension Chains (CATENE toggle) */}
        {showAutoDimensions && autoDimensions && autoDimensions.all.length > 0 && (
          <Layer listening={false}>
            <Shape
              listening={false}
              perfectDrawEnabled={false}
              shadowForStrokeEnabled={false}
              sceneFunc={(ctx) => {
                const invSc = 1 / camera.scale;
                const tick = 5.5 * invSc;
                const fontPx = Math.max(9.5 * invSc, 8);
                const extOvershoot = 6 * invSc;
                const extGap = 10;

                ctx.save();
                ctx.font = `600 ${fontPx}px "JetBrains Mono", Consolas, monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';

                for (const seg of autoDimensions.all) {
                  const isInterior = seg.side === 'interior';
                  const lineColor = isInterior
                    ? '#64748B'
                    : seg.tier === 3
                      ? '#1E1F1D'
                      : '#475569';
                  const extColor = isInterior ? '#94A3B8' : '#CBD5E1';

                  // Extension lines for exterior chains
                  if (!isInterior) {
                    ctx.strokeStyle = extColor;
                    ctx.lineWidth = 0.75 * invSc;
                    ctx.beginPath();
                    if (seg.orientation === 'horizontal') {
                      const dir = seg.y1 < seg.ext1From.y ? -1 : 1;
                      const startY = seg.ext1From.y + dir * extGap;
                      const endY = seg.y1 + dir * extOvershoot;
                      ctx.moveTo(seg.x1, startY);
                      ctx.lineTo(seg.x1, endY);
                      ctx.moveTo(seg.x2, startY);
                      ctx.lineTo(seg.x2, endY);
                    } else {
                      const dir = seg.x1 < seg.ext1From.x ? -1 : 1;
                      const startX = seg.ext1From.x + dir * extGap;
                      const endX = seg.x1 + dir * extOvershoot;
                      ctx.moveTo(startX, seg.y1);
                      ctx.lineTo(endX, seg.y1);
                      ctx.moveTo(startX, seg.y2);
                      ctx.lineTo(endX, seg.y2);
                    }
                    ctx.stroke();
                  }

                  // Dimension line
                  ctx.strokeStyle = lineColor;
                  ctx.lineWidth = (seg.tier === 3 ? 1.25 : 0.95) * invSc;
                  ctx.beginPath();
                  ctx.moveTo(seg.x1, seg.y1);
                  ctx.lineTo(seg.x2, seg.y2);
                  ctx.stroke();

                  // 45° architectural tick marks at both ends
                  ctx.lineWidth = 1.45 * invSc;
                  ctx.beginPath();
                  ctx.moveTo(seg.x1 - tick, seg.y1 + tick);
                  ctx.lineTo(seg.x1 + tick, seg.y1 - tick);
                  ctx.moveTo(seg.x2 - tick, seg.y2 + tick);
                  ctx.lineTo(seg.x2 + tick, seg.y2 - tick);
                  ctx.stroke();

                  // Dimension text (staggered outward when short < 35 cm)
                  const mx = (seg.x1 + seg.x2) / 2;
                  const my = (seg.y1 + seg.y2) / 2;
                  const textOffset = (seg.staggered ? 18 : 9) * invSc;

                  ctx.save();
                  if (seg.orientation === 'horizontal') {
                    const dy = seg.side === 'bottom' ? textOffset : -textOffset;
                    ctx.translate(mx, my + dy);
                  } else {
                    const dx = seg.side === 'right' ? textOffset : -textOffset;
                    ctx.translate(mx + dx, my);
                    ctx.rotate(-Math.PI / 2);
                  }
                  ctx.fillStyle = isInterior ? '#475569' : '#1E1F1D';
                  ctx.fillText(seg.label, 0, 0);
                  ctx.restore();
                }

                ctx.restore();
              }}
            />
          </Layer>
        )}

        {/* Layer 5c: Offline Auto-Trace Live Preview Overlay (strictly listening=false so pan/zoom stay free) */}
        {autoTraceActive && autoTraceResult && (
          <Layer listening={false}>
            <Shape
              listening={false}
              perfectDrawEnabled={false}
              shadowForStrokeEnabled={false}
              sceneFunc={(ctx) => {
                const invSc = 1 / camera.scale;
                ctx.save();

                // 1. Proposed rooms (light fill + dashed outline + label)
                for (const room of autoTraceResult.rooms) {
                  if (room.points.length < 3) continue;
                  ctx.beginPath();
                  ctx.moveTo(room.points[0]!.x, room.points[0]!.y);
                  for (let i = 1; i < room.points.length; i++) {
                    ctx.lineTo(room.points[i]!.x, room.points[i]!.y);
                  }
                  ctx.closePath();
                  ctx.fillStyle = 'rgba(234, 88, 12, 0.08)';
                  ctx.fill();
                  ctx.strokeStyle = 'rgba(234, 88, 12, 0.35)';
                  ctx.lineWidth = 1.1 * invSc;
                  ctx.setLineDash([6 * invSc, 4 * invSc]);
                  ctx.stroke();
                  ctx.setLineDash([]);

                  const center = computePolygonCentroid(room.points);
                  const fontPx = Math.max(10.5 * invSc, 9);
                  ctx.font = `600 ${fontPx}px "JetBrains Mono", Consolas, monospace`;
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';
                  ctx.fillStyle = 'rgba(154, 52, 18, 0.9)';
                  ctx.fillText(room.name, center.x, center.y - fontPx * 0.55);
                  ctx.font = `500 ${fontPx * 0.88}px "JetBrains Mono", Consolas, monospace`;
                  ctx.fillStyle = 'rgba(194, 65, 12, 0.85)';
                  ctx.fillText(`${room.areaSqm.toFixed(1)} mq`, center.x, center.y + fontPx * 0.6);
                }

                // 2. Proposed walls (real thickness terracotta/orange overlay)
                const wallByTempId = new Map(
                  autoTraceResult.walls.map((w) => [w.tempId, w] as const),
                );
                for (const wall of autoTraceResult.walls) {
                  const poly = getWallPolygon({
                    id: wall.tempId,
                    start: wall.start,
                    end: wall.end,
                    thickness: wall.thickness,
                    height: wall.height,
                    type: wall.type,
                  });
                  if (poly.length < 4) continue;
                  ctx.beginPath();
                  ctx.moveTo(poly[0]!.x, poly[0]!.y);
                  for (let i = 1; i < poly.length; i++) {
                    ctx.lineTo(poly[i]!.x, poly[i]!.y);
                  }
                  ctx.closePath();
                  ctx.fillStyle = 'rgba(234, 88, 12, 0.42)';
                  ctx.fill();
                  ctx.strokeStyle = '#EA580C';
                  ctx.lineWidth = 1.4 * invSc;
                  ctx.stroke();
                }

                // 3. Proposed openings (distinct cyan/light-blue markers across host wall)
                for (const op of autoTraceResult.openings) {
                  const host = wallByTempId.get(op.wallTempId);
                  if (!host) continue;
                  const len = Math.hypot(
                    host.end.x - host.start.x,
                    host.end.y - host.start.y,
                  );
                  if (len < 1) continue;
                  const ux = (host.end.x - host.start.x) / len;
                  const uy = (host.end.y - host.start.y) / len;
                  const nx = -uy;
                  const ny = ux;
                  const halfW = op.width * 0.5;
                  const halfT = host.thickness * 0.5 + 2;

                  const cx = host.start.x + ux * op.offsetFromStart;
                  const cy = host.start.y + uy * op.offsetFromStart;

                  const x1 = cx - ux * halfW;
                  const y1 = cy - uy * halfW;
                  const x2 = cx + ux * halfW;
                  const y2 = cy + uy * halfW;

                  ctx.beginPath();
                  ctx.moveTo(x1 + nx * halfT, y1 + ny * halfT);
                  ctx.lineTo(x2 + nx * halfT, y2 + ny * halfT);
                  ctx.lineTo(x2 - nx * halfT, y2 - ny * halfT);
                  ctx.lineTo(x1 - nx * halfT, y1 - ny * halfT);
                  ctx.closePath();
                  ctx.fillStyle = 'rgba(14, 165, 233, 0.72)';
                  ctx.fill();
                  ctx.strokeStyle = '#0369A1';
                  ctx.lineWidth = 1.6 * invSc;
                  ctx.stroke();

                  // Center opening width label
                  const badgeFont = Math.max(9.5 * invSc, 8.5);
                  ctx.font = `600 ${badgeFont}px "JetBrains Mono", Consolas, monospace`;
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';
                  ctx.fillStyle = '#0C4A6E';
                  ctx.fillText(`${Math.round(op.width)}`, cx, cy);
                }

                ctx.restore();
              }}
            />
          </Layer>
        )}

        {/* Layer 6: Zero-Rerender 60 FPS Dynamic Distance Rulers during 2D Furniture Drag */}
        <Layer ref={dynamicRulersLayerRef} listening={false}>
          <Shape
            listening={false}
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
            sceneFunc={(ctx) => {
              const segs = dynamicRulersRef.current;
              if (!segs || segs.length === 0) return;

              const sc = camera.scale;
              const invSc = 1 / sc;
              const tick = 4.5 * invSc;
              const fontPx = 10.5 * invSc;
              const padX = 5 * invSc;
              const pillH = 17 * invSc;
              const placedBoxes: { x1: number; y1: number; x2: number; y2: number }[] = [];

              ctx.save();
              ctx.font = `600 ${fontPx}px "JetBrains Mono", Consolas, monospace`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';

              for (let i = 0; i < segs.length; i++) {
                const seg = segs[i]!;
                const isHoriz = seg.side === 'left' || seg.side === 'right';
                const color = seg.targetKind === 'wall' ? '#EA580C' : '#0284C7';

                // Dimension line + perpendicular end ticks
                ctx.beginPath();
                ctx.moveTo(seg.x1, seg.y1);
                ctx.lineTo(seg.x2, seg.y2);
                if (isHoriz) {
                  ctx.moveTo(seg.x1, seg.y1 - tick);
                  ctx.lineTo(seg.x1, seg.y1 + tick);
                  ctx.moveTo(seg.x2, seg.y2 - tick);
                  ctx.lineTo(seg.x2, seg.y2 + tick);
                } else {
                  ctx.moveTo(seg.x1 - tick, seg.y1);
                  ctx.lineTo(seg.x1 + tick, seg.y1);
                  ctx.moveTo(seg.x2 - tick, seg.y2);
                  ctx.lineTo(seg.x2 + tick, seg.y2);
                }
                ctx.strokeStyle = color;
                ctx.lineWidth = 1.25 * invSc;
                ctx.stroke();

                // Dimension pill (offset cleanly for short gaps < 18 cm to avoid crowding/overlap)
                const label = `${Math.round(seg.distanceCm)} cm`;
                const textW = ctx.measureText(label).width;
                const pillW = textW + padX * 2;
                let cx = (seg.x1 + seg.x2) / 2;
                let cy = (seg.y1 + seg.y2) / 2;

                if (seg.distanceCm < 18) {
                  if (isHoriz) {
                    cy -= pillH * 0.85;
                  } else {
                    cx += pillW * 0.72;
                  }
                }

                const box = {
                  x1: cx - pillW / 2,
                  y1: cy - pillH / 2,
                  x2: cx + pillW / 2,
                  y2: cy + pillH / 2,
                };
                const overlaps = placedBoxes.some(
                  (b) =>
                    !(
                      box.x2 < b.x1 - 2 * invSc ||
                      box.x1 > b.x2 + 2 * invSc ||
                      box.y2 < b.y1 - 2 * invSc ||
                      box.y1 > b.y2 + 2 * invSc
                    ),
                );
                if (overlaps) continue;
                placedBoxes.push(box);

                const r = 3 * invSc;
                ctx.beginPath();
                ctx.moveTo(box.x1 + r, box.y1);
                ctx.lineTo(box.x2 - r, box.y1);
                ctx.quadraticCurveTo(box.x2, box.y1, box.x2, box.y1 + r);
                ctx.lineTo(box.x2, box.y2 - r);
                ctx.quadraticCurveTo(box.x2, box.y2, box.x2 - r, box.y2);
                ctx.lineTo(box.x1 + r, box.y2);
                ctx.quadraticCurveTo(box.x1, box.y2, box.x1, box.y2 - r);
                ctx.lineTo(box.x1, box.y1 + r);
                ctx.quadraticCurveTo(box.x1, box.y1, box.x1 + r, box.y1);
                ctx.closePath();

                ctx.fillStyle = seg.targetKind === 'wall' ? '#FFF7ED' : '#F0F9FF';
                ctx.fill();
                ctx.strokeStyle = color;
                ctx.lineWidth = 1 * invSc;
                ctx.stroke();

                ctx.fillStyle = seg.targetKind === 'wall' ? '#C2410C' : '#0369A1';
                ctx.fillText(label, cx, cy + 0.5 * invSc);
              }
              ctx.restore();
            }}
          />
        </Layer>
      </Stage>
    </div>
  );
}
