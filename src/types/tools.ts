import type {
  MepLayerId,
  MepMaterialType,
  MepNodeSubtype,
  OpeningType,
  RoomType,
  WallType,
} from './project';

export type EditorTool =
  | 'select'
  | 'calibrate'
  | 'wall'
  | 'door'
  | 'window'
  | 'room'
  | 'mep_node'
  | 'mep_route'
  | 'furniture'
  | 'measure'
  | 'site_note';

export type ViewMode = '2d' | '3d' | 'split';

export type RenderQuality3D = 'eco' | 'normal' | 'high';

export type RenderStyle3D = 'simple' | 'realistic';

export type RoofMode3D = 'auto' | 'on' | 'off';

export type AppModuleTab = 'project' | 'bom' | 'compliance' | 'pricelist';

export type SelectionKind =
  | 'wall'
  | 'opening'
  | 'room'
  | 'mep_node'
  | 'mep_route'
  | 'furniture'
  | 'floorplan'
  | 'site_note';

export interface SelectionTarget {
  kind: SelectionKind;
  id: string;
}

export interface SnapSettings {
  enabled: boolean;
  grid: boolean;
  gridSizeCm: number;
  ortho: boolean;
  endpoints: boolean;
  midpoints: boolean;
}

export type WallDrawAlignment = 'left' | 'center' | 'right';

export type OpeningPlacementMode = 'two-point' | 'fixed';

export type SnapKind =
  | 'corner'
  | 'endpoint'
  | 'perpendicular'
  | 'intersection'
  | 'midpoint'
  | 'on_wall'
  | 'tracking'
  | 'ortho'
  | 'grid'
  | 'wall'
  | 'none';

export type MepRouteMode = 'node_to_node' | 'polyline';

export type MepRouteProfile = 'floor' | 'ceiling' | 'wall';

export interface DraftToolSettings {
  wallType: WallType;
  wallThicknessCm: number;
  wallHeightCm: number;
  openingType: OpeningType;
  openingWidthCm: number;
  openingHeightCm: number;
  openingSillCm: number;
  roomType: RoomType;
  roomCeilingCm: number;
  mepNodeLayer: MepLayerId;
  mepNodeSubtype: MepNodeSubtype;
  mepNodeZCm: number;
  mepNodeCircuit: string;
  mepRouteMode: MepRouteMode;
  mepRouteProfile: MepRouteProfile;
  mepRouteLayer: MepLayerId;
  mepRouteMaterial: MepMaterialType;
  mepRouteDiameterMm: number;
  mepRouteZCm: number;
  mepRouteCircuit: string;
  furniturePresetKey: string;
  furnitureVariantIndex: number;
  furnitureWidthCm: number;
  furnitureDepthCm: number;
  furnitureHeightCm: number;
  furnitureZCm: number;
}
