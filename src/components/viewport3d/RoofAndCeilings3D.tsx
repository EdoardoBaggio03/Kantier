import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { CM_TO_M, getWallTransform3D } from '@/engine/wallExtrusion';
import { wallLength } from '@/engine/geometry';
import { getBleachedWoodPbrSpec, getPbrMaterialSpec } from '@/engine/pbrMaterials';
import { useUiStore } from '@/store/useUiStore';
import type { FloorLevel, Point2D } from '@/types/project';

const NOOP_RAYCAST = () => {};

// Verified on sezione_aa.png & site photos: eave intradosso 284 cm at Y=40/750, ridge 391 cm at Y=395
const ROOF_RIDGE_Y_CM = 395;
const ROOF_RIDGE_INTRADOS_CM = 391;
const ROOF_EAVE_INNER_HALF_SPAN_CM = 355;
const ROOF_SLOPE = (ROOF_RIDGE_INTRADOS_CM - 284) / ROOF_EAVE_INNER_HALF_SPAN_CM;

// Site-verified finishes (finished habitable house — bleached spruce intrados + dark testa di moro flashings)
const BLEACHED_DECK_COLOR = '#F1ECE4';
const BLEACHED_RAFTER_COLOR = '#E7E1D6';
const BLEACHED_BEAM_COLOR = '#E2DBCF';
const FLASHING_DARK_COLOR = '#35302D';
const ROOF_COVER_COLOR = '#433F3C';
const PORTICO_PLASTER_COLOR = '#DFDCD2';
const PORTICO_SOFFIT_COLOR = '#EFECE6';

/** Returns the Piano Primo sloped roof intradosso height (cm) at 2D world coords `(x, y)`. */
export function getRoofIntradosHeightCm(_x: number, y: number): number {
  return ROOF_RIDGE_INTRADOS_CM - Math.abs(y - ROOF_RIDGE_Y_CM) * ROOF_SLOPE;
}

/** Returns Three.js X-axis pitch (rad) so downward ceiling fixtures sit flush on the P1 slope. */
export function getRoofSlopePitchRad(y: number): number {
  const dy = y - ROOF_RIDGE_Y_CM;
  if (Math.abs(dy) < 2) return 0;
  // North slope (y < 395) rises toward +Z_3d -> negative X rotation aligns local -Y with inward normal
  return dy < 0 ? -Math.atan(ROOF_SLOPE) : Math.atan(ROOF_SLOPE);
}

/** True when `(x, y)` lies under the main P1 gable roof (including overhangs, excluding south terrace). */
export function isWithinGableRoofSpan(x: number, y: number): boolean {
  return x >= -42 && x <= 962 && y >= -52 && y <= 842;
}

/** Lightweight procedural bleached-spruce plank texture for the sloped P1 intradosso. */
function createBleachedWoodPlankTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = BLEACHED_DECK_COLOR;
  ctx.fillRect(0, 0, size, size);

  let seed = 4081;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Horizontal tongue-and-groove bleached planks running parallel to the ridge
  const plankH = 32;
  for (let row = 0; row < size / plankH; row++) {
    const y = row * plankH;
    const shift = Math.round((rand() - 0.5) * 7);
    ctx.fillStyle = `rgb(${241 + shift}, ${236 + shift}, ${228 + shift})`;
    ctx.fillRect(0, y, size, plankH);

    // Subtle bleached spruce grain streaks
    ctx.strokeStyle = 'rgba(175, 165, 150, 0.14)';
    ctx.lineWidth = 1;
    for (let g = 0; g < 5; g++) {
      const gy = y + 3 + rand() * (plankH - 6);
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(size, gy + (rand() - 0.5) * 1.5);
      ctx.stroke();
    }

    // Crisp V-groove seam between boards
    ctx.strokeStyle = 'rgba(155, 146, 134, 0.28)';
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Builds a watertight two-slope chevron roof layer prism with crisp outward flat normals and plank UVs. */
function buildGableRoofLayerGeometry(
  alongX: boolean,
  u0: number,
  u1: number,
  vLeft: number,
  vRidge: number,
  vRight: number,
  yLeftBot: number,
  yRidgeBot: number,
  yRightBot: number,
  vertThick: number,
): THREE.BufferGeometry {
  const mk = (u: number, y: number, v: number): [number, number, number] =>
    alongX ? [u, y, v] : [v, y, u];

  const b0L = mk(u0, yLeftBot, vLeft);
  const b0M = mk(u0, yRidgeBot, vRidge);
  const b0R = mk(u0, yRightBot, vRight);
  const b1L = mk(u1, yLeftBot, vLeft);
  const b1M = mk(u1, yRidgeBot, vRidge);
  const b1R = mk(u1, yRightBot, vRight);

  const t0L = mk(u0, yLeftBot + vertThick, vLeft);
  const t0M = mk(u0, yRidgeBot + vertThick, vRidge);
  const t0R = mk(u0, yRightBot + vertThick, vRight);
  const t1L = mk(u1, yLeftBot + vertThick, vLeft);
  const t1M = mk(u1, yRidgeBot + vertThick, vRidge);
  const t1R = mk(u1, yRightBot + vertThick, vRight);

  const positions: number[] = [];
  const uvs: number[] = [];
  const uvOf = (p: [number, number, number]): [number, number] => {
    const uCoord = alongX ? p[0] : p[2];
    const vCoord = alongX ? p[2] : p[0];
    return [uCoord * 0.65, vCoord * 0.85];
  };
  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
  ) => {
    const [p0, p1, p2] = alongX ? [a, b, c] : [a, c, b];
    positions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    const uv0 = uvOf(p0);
    const uv1 = uvOf(p1);
    const uv2 = uvOf(p2);
    uvs.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
  };
  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ) => {
    pushTri(a, b, c);
    pushTri(a, c, d);
  };

  // Top slopes (+Y outward)
  pushQuad(t0L, t0M, t1M, t1L);
  pushQuad(t0M, t0R, t1R, t1M);
  // Bottom intrados (-Y outward)
  pushQuad(b0L, b1L, b1M, b0M);
  pushQuad(b0M, b1M, b1R, b0R);
  // Start gable fascia (-u outward)
  pushQuad(b0L, b0M, t0M, t0L);
  pushQuad(b0M, b0R, t0R, t0M);
  // End gable fascia (+u outward)
  pushQuad(b1L, t1L, t1M, b1M);
  pushQuad(b1M, t1M, t1R, b1R);
  // Left & right eave fascias
  pushQuad(b0L, t0L, t1L, b1L);
  pushQuad(b0R, b1R, t1R, t0R);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/** Builds an extruded flat horizontal slab from 2D cm vertices (`points` in world cm). */
function buildFlatSlabGeometry(points: Point2D[], thicknessM: number): THREE.ExtrudeGeometry | null {
  if (points.length < 3) return null;
  const first = points[0];
  if (!first) return null;

  const shape = new THREE.Shape();
  shape.moveTo(first.x * CM_TO_M, -first.y * CM_TO_M);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (!p) continue;
    shape.lineTo(p.x * CM_TO_M, -p.y * CM_TO_M);
  }
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: thicknessM,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1,
  });
  geom.computeVertexNormals();
  return geom;
}

interface WallInfillEntry {
  key: string;
  geometry: THREE.ExtrudeGeometry;
  position: [number, number, number];
  rotationY: number;
  color: string;
  map: THREE.CanvasTexture | null;
  roughnessMap: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
  bumpScale: number;
  roughness: number;
  metalness: number;
  envMapIntensity: number;
}

interface BeamEntry {
  key: string;
  position: [number, number, number];
  size: [number, number, number];
  rotation?: [number, number, number];
  color?: string;
  roughness?: number;
  metalness?: number;
}

interface FlatCeilingEntry {
  key: string;
  slabGeom: THREE.ExtrudeGeometry | null;
  capGeom: THREE.ExtrudeGeometry;
  bottomYM: number;
  thicknessM: number;
  flashingBars?: BeamEntry[];
}

export interface RoofAndCeilings3DProps {
  floors: FloorLevel[];
  shadowsEnabled: boolean;
  layerOpacity: number;
  xrayEnabled: boolean;
  xrayOpacity: number;
  xrayWireframe: boolean;
}

/**
 * CAD-accurate pitched gable roof (`sezione_aa.png`: intradosso colmo 391 cm,
 * gronda interna 284 cm, estradosso colmo 417 cm, sporti con travi lignee),
 * triangular gable tympanums / P1 partition top infills, and ground-floor flat
 * ceilings for Garage (H=250 cm) and Portico (H=270 / 308 cm).
 */
export const RoofAndCeilings3D = memo(function RoofAndCeilings3D({
  floors,
  shadowsEnabled,
  layerOpacity,
  xrayEnabled,
  xrayOpacity,
  xrayWireframe,
}: RoofAndCeilings3DProps) {
  const rafterInstRef = useRef<THREE.InstancedMesh>(null);
  const renderRealistic = useUiStore((s) => s.renderQuality === 'realistic');

  const bleachedDeckMap = useMemo(() => createBleachedWoodPlankTexture(), []);
  const bleachedWoodPbr = useMemo(
    () => getBleachedWoodPbrSpec(renderRealistic),
    [renderRealistic],
  );
  useEffect(() => {
    return () => {
      bleachedDeckMap?.dispose();
    };
  }, [bleachedDeckMap]);

  const sharedBoxGeom = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  useEffect(() => {
    return () => {
      sharedBoxGeom.dispose();
    };
  }, [sharedBoxGeom]);

  const topFloor = useMemo(() => {
    if (floors.length === 0) return null;
    return floors.reduce((best, f) => (f.elevationCm >= best.elevationCm ? f : best), floors[0]!);
  }, [floors]);

  const groundFloor = useMemo(() => {
    if (floors.length === 0) return null;
    return floors.reduce((low, f) => (f.elevationCm <= low.elevationCm ? f : low), floors[0]!);
  }, [floors]);

  // 1. Pitched gable roof, exposed timber beams & wall-top infills on top floor
  const gableData = useMemo(() => {
    if (!topFloor) return null;
    const highWalls = topFloor.walls.filter((w) => w.height >= 220);
    if (highWalls.length === 0) return null;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const w of highWalls) {
      const halfT = w.thickness / 2;
      minX = Math.min(minX, w.start.x - halfT, w.end.x - halfT);
      maxX = Math.max(maxX, w.start.x + halfT, w.end.x + halfT);
      minY = Math.min(minY, w.start.y - halfT, w.end.y - halfT);
      maxY = Math.max(maxY, w.start.y + halfT, w.end.y + halfT);
    }
    if (!Number.isFinite(minX)) return null;

    const eaveWallH = Math.max(...highWalls.map((w) => w.height));
    const ridgeAlongX = maxX - minX >= maxY - minY;

    const spanMin = ridgeAlongX ? minY : minX;
    const spanMax = ridgeAlongX ? maxY : maxX;
    const runMin = ridgeAlongX ? minX : minY;
    const runMax = ridgeAlongX ? maxX : maxY;

    const eaveWalls = highWalls.filter((w) => {
      const cStart = ridgeAlongX ? w.start.y : w.start.x;
      const cEnd = ridgeAlongX ? w.end.y : w.end.x;
      return Math.abs(cStart - cEnd) < 5 && (Math.abs(cStart - spanMin) < 45 || Math.abs(cStart - spanMax) < 45);
    });
    const eaveWallThick = eaveWalls.length > 0 ? Math.max(...eaveWalls.map((w) => w.thickness)) : 30;

    const ridgeCoord = (spanMin + spanMax) / 2;
    const innerHalfSpan = Math.max(50, ridgeCoord - (spanMin + eaveWallThick));
    // CAD slope verified on sezione_aa.png: (391 - 284) / 355 = 107 / 355 ≈ 0.301408
    const CAD_SLOPE = 107 / 355;
    const maxRoomH = Math.max(eaveWallH, ...topFloor.rooms.map((r) => r.ceilingHeight));
    const ridgeInnerHCm = Math.max(eaveWallH + innerHalfSpan * CAD_SLOPE, maxRoomH);
    const slope = (ridgeInnerHCm - eaveWallH) / innerHalfSpan;

    const intradossoCm = (coord: number) => ridgeInnerHCm - Math.abs(coord - ridgeCoord) * slope;

    const overhangEave = 52;
    const overhangGable = 42;
    const vLeftCm = spanMin - overhangEave;
    const vRightCm = spanMax + overhangEave;
    const u0Cm = runMin - overhangGable;
    const u1Cm = runMax + overhangGable;

    const yLeftBotM = intradossoCm(vLeftCm) * CM_TO_M;
    const yRidgeBotM = ridgeInnerHCm * CM_TO_M;
    const yRightBotM = intradossoCm(vRightCm) * CM_TO_M;
    const deckThickM = 0.055;
    const coverThickM = 0.19;

    const deckGeom = buildGableRoofLayerGeometry(
      ridgeAlongX,
      u0Cm * CM_TO_M,
      u1Cm * CM_TO_M,
      vLeftCm * CM_TO_M,
      ridgeCoord * CM_TO_M,
      vRightCm * CM_TO_M,
      yLeftBotM,
      yRidgeBotM,
      yRightBotM,
      deckThickM,
    );

    const coverGeom = buildGableRoofLayerGeometry(
      ridgeAlongX,
      u0Cm * CM_TO_M,
      u1Cm * CM_TO_M,
      vLeftCm * CM_TO_M,
      ridgeCoord * CM_TO_M,
      vRightCm * CM_TO_M,
      yLeftBotM + deckThickM,
      yRidgeBotM + deckThickM,
      yRightBotM + deckThickM,
      coverThickM,
    );

    const ridgeCapLenM = (u1Cm - u0Cm + 4) * CM_TO_M;
    const ridgeCapCenterU = ((u0Cm + u1Cm) / 2) * CM_TO_M;
    const ridgeCapGeom = new THREE.BoxGeometry(
      ridgeAlongX ? ridgeCapLenM : 0.22,
      0.075,
      ridgeAlongX ? 0.22 : ridgeCapLenM,
    );
    const ridgeCapPos: [number, number, number] = ridgeAlongX
      ? [ridgeCapCenterU, yRidgeBotM + deckThickM + coverThickM + 0.018, ridgeCoord * CM_TO_M]
      : [ridgeCoord * CM_TO_M, yRidgeBotM + deckThickM + coverThickM + 0.018, ridgeCapCenterU];

    // Dense bleached-spruce sloped rafters (`travetti sbiancati`) rendered via single InstancedMesh
    // Verified on site photos IMG_4063 / IMG_4068 / IMG_4078–4082: ~13 rafter lines spaced ~80 cm
    const rafterCountPerSlope = Math.max(7, Math.min(18, Math.round((u1Cm - u0Cm) / 80) + 1));
    const rafterWidthM = 0.11;
    const rafterHeightM = 0.16;
    const ridgeM = ridgeCoord * CM_TO_M;
    const halfSpanM = (vRightCm - ridgeCoord) * CM_TO_M;
    const riseM = yRidgeBotM - yRightBotM;
    const slopeLenM = Math.hypot(halfSpanM, riseM);
    const pitchRad = Math.atan2(riseM, halfSpanM);
    const rafterInsetU = 0.14;
    const uStartM = u0Cm * CM_TO_M + rafterInsetU;
    const uEndM = u1Cm * CM_TO_M - rafterInsetU;
    const rafterMatrices: THREE.Matrix4[] = [];
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3();
    const tmpEuler = new THREE.Euler();

    for (let i = 0; i < rafterCountPerSlope; i++) {
      const fracU = rafterCountPerSlope > 1 ? i / (rafterCountPerSlope - 1) : 0.5;
      const uM = uStartM + fracU * (uEndM - uStartM);
      for (const side of [-1, 1] as const) {
        const vMid = ridgeM + side * (halfSpanM / 2);
        const yIntrMid = (yRidgeBotM + (side < 0 ? yLeftBotM : yRightBotM)) / 2;
        const perpDrop = rafterHeightM / 2 - 0.004;
        const yCenter = yIntrMid - perpDrop * Math.cos(pitchRad);
        const vCenter = vMid - side * perpDrop * Math.sin(pitchRad);

        if (ridgeAlongX) {
          tmpPos.set(uM, yCenter, vCenter);
          tmpEuler.set(side * pitchRad, 0, 0, 'XYZ');
          tmpScale.set(rafterWidthM, rafterHeightM, slopeLenM);
        } else {
          tmpPos.set(vCenter, yCenter, uM);
          tmpEuler.set(0, 0, -side * pitchRad, 'XYZ');
          tmpScale.set(slopeLenM, rafterHeightM, rafterWidthM);
        }
        tmpQuat.setFromEuler(tmpEuler);
        const m = new THREE.Matrix4().compose(tmpPos, tmpQuat, tmpScale);
        rafterMatrices.push(m);
      }
    }

    // Exposed bleached longitudinal ridge beam (`trave longitudinale a vista in appoggio sui tramezzi`)
    // + bleached eave fascia boards behind gutters
    const beamLenM = Math.max(0.5, (u1Cm - u0Cm - 6) * CM_TO_M);
    const beams: BeamEntry[] = [];
    const mkBeamPos = (uM: number, yM: number, vM: number): [number, number, number] =>
      ridgeAlongX ? [uM, yM, vM] : [vM, yM, uM];

    // Ridge beam sits immediately beneath the sloped rafters (bearing on central P1 partition spine, IMG_4080)
    const ridgeBeamH = 0.2;
    const ridgeBeamW = 0.16;
    beams.push({
      key: 'beam_ridge',
      position: mkBeamPos(
        ridgeCapCenterU,
        yRidgeBotM - rafterHeightM / Math.cos(pitchRad) - ridgeBeamH / 2 + 0.01,
        ridgeM,
      ),
      size: ridgeAlongX ? [beamLenM, ridgeBeamH, ridgeBeamW] : [ridgeBeamW, ridgeBeamH, beamLenM],
      color: BLEACHED_BEAM_COLOR,
      roughness: 0.84,
      metalness: 0,
    });

    // Bleached wooden eave fascia boards (`tavole di gronda` behind gutters, IMG_4078)
    const eaveLenM = (u1Cm - u0Cm + 1) * CM_TO_M;
    for (const side of [-1, 1] as const) {
      const vEaveM = (side < 0 ? vLeftCm : vRightCm) * CM_TO_M;
      const yEaveBot = side < 0 ? yLeftBotM : yRightBotM;
      beams.push({
        key: `eave_fascia_${side}`,
        position: mkBeamPos(ridgeCapCenterU, yEaveBot - 0.04, vEaveM + side * 0.015),
        size: ridgeAlongX ? [eaveLenM, 0.18, 0.03] : [0.03, 0.18, eaveLenM],
        color: BLEACHED_DECK_COLOR,
        roughness: 0.85,
        metalness: 0,
      });
    }

    // Dark testa di moro / anthracite metal gutters (`grondaie`) & gable rake flashings (`scossaline`)
    const flashings: BeamEntry[] = [];
    const gutterLenM = (u1Cm - u0Cm + 6) * CM_TO_M;
    for (const side of [-1, 1] as const) {
      const vEaveM = (side < 0 ? vLeftCm : vRightCm) * CM_TO_M;
      const yEaveTop = (side < 0 ? yLeftBotM : yRightBotM) + deckThickM + coverThickM;
      // Box/channel gutter tucked cleanly outside the eave fascia board
      flashings.push({
        key: `gutter_${side}`,
        position: mkBeamPos(ridgeCapCenterU, yEaveTop - 0.13, vEaveM + side * 0.085),
        size: ridgeAlongX ? [gutterLenM, 0.11, 0.11] : [0.11, 0.11, gutterLenM],
        color: FLASHING_DARK_COLOR,
        roughness: 0.44,
        metalness: 0.34,
      });
      // Eave drip flashing strip capping top of fascia above gutter
      flashings.push({
        key: `eave_flashing_${side}`,
        position: mkBeamPos(ridgeCapCenterU, yEaveTop - 0.025, vEaveM + side * 0.025),
        size: ridgeAlongX ? [gutterLenM, 0.07, 0.04] : [0.04, 0.07, gutterLenM],
        color: FLASHING_DARK_COLOR,
        roughness: 0.42,
        metalness: 0.36,
      });
    }

    // East & West gable rake bargeboard flashings (`scossaline laterali`, IMG_4063 / IMG_4066 / IMG_4078)
    const rakeLenM = slopeLenM + 0.08;
    const rakeThickM = 0.045;
    const rakeFaceH = 0.16;
    for (const [endKey, uEdgeCm, uDir] of [
      ['west', u0Cm, -1],
      ['east', u1Cm, 1],
    ] as const) {
      const uEdgeM = uEdgeCm * CM_TO_M + uDir * (rakeThickM / 2 - 0.008);
      for (const side of [-1, 1] as const) {
        const vMid = ridgeM + side * (halfSpanM / 2);
        const yTopMid =
          ((yRidgeBotM + (side < 0 ? yLeftBotM : yRightBotM)) / 2) +
          deckThickM +
          coverThickM -
          rakeFaceH / 2 +
          0.02;
        flashings.push({
          key: `rake_${endKey}_${side}`,
          position: mkBeamPos(uEdgeM, yTopMid, vMid),
          size: ridgeAlongX ? [rakeThickM, rakeFaceH, rakeLenM] : [rakeLenM, rakeFaceH, rakeThickM],
          rotation: ridgeAlongX ? [side * pitchRad, 0, 0] : [0, 0, -side * pitchRad],
          color: FLASHING_DARK_COLOR,
          roughness: 0.42,
          metalness: 0.36,
        });
      }
    }

    // Seal every P1 wall top (`>= 220 cm`) up to intradosso + 2 cm (exterior gables + interior partitions)
    const infills: WallInfillEntry[] = [];
    for (const wall of highWalls) {
      const lenCm = wallLength(wall);
      if (lenCm < 5) continue;

      const uStops: number[] = [0, lenCm];
      const c0 = ridgeAlongX ? wall.start.y : wall.start.x;
      const c1 = ridgeAlongX ? wall.end.y : wall.end.x;
      if ((c0 - ridgeCoord) * (c1 - ridgeCoord) < 0) {
        const uRidge = ((ridgeCoord - c0) / (c1 - c0)) * lenCm;
        if (uRidge > 0.5 && uRidge < lenCm - 0.5) {
          uStops.push(uRidge);
        }
      }
      uStops.sort((a, b) => a - b);

      const hTops = uStops.map((u) => {
        const coord = c0 + (u / lenCm) * (c1 - c0);
        return Math.max(wall.height, intradossoCm(coord) + 2);
      });
      if (Math.max(...hTops) <= wall.height + 1) continue;

      const shape = new THREE.Shape();
      shape.moveTo(0, wall.height * CM_TO_M);
      for (let i = 0; i < uStops.length; i++) {
        shape.lineTo(uStops[i]! * CM_TO_M, hTops[i]! * CM_TO_M);
      }
      shape.lineTo(lenCm * CM_TO_M, wall.height * CM_TO_M);
      shape.closePath();

      const depthM = Math.max(0.02, wall.thickness * CM_TO_M);
      const geom = new THREE.ExtrudeGeometry(shape, {
        depth: depthM,
        bevelEnabled: false,
        curveSegments: 1,
        steps: 1,
      });
      geom.translate(0, 0, -depthM / 2);
      geom.computeVertexNormals();

      const tf = getWallTransform3D(wall);
      const baseColor = wall.type === 'load_bearing' ? '#C8C4BB' : '#E5E2D9';
      const pbr = xrayEnabled
        ? {
            color: baseColor,
            roughness: 0.9,
            metalness: 0.01,
            map: null,
            roughnessMap: null,
            bumpMap: null,
            bumpScale: 0,
            envMapIntensity: 1,
          }
        : getPbrMaterialSpec(wall.material, baseColor, renderRealistic);

      infills.push({
        key: `infill_${wall.id}`,
        geometry: geom,
        position: tf.position,
        rotationY: tf.rotationY,
        color: pbr.color,
        map: pbr.map,
        roughnessMap: pbr.roughnessMap,
        bumpMap: pbr.bumpMap,
        bumpScale: pbr.bumpScale,
        roughness: pbr.roughness,
        metalness: pbr.metalness,
        envMapIntensity: pbr.envMapIntensity,
      });
    }

    // Dark metal coping caps (`scossaline`) on P1 terrace parapet walls (50 < H < 150 cm)
    const parapetWalls = topFloor.walls.filter((w) => w.height >= 50 && w.height <= 150);
    for (const pw of parapetWalls) {
      const lenM = wallLength(pw) * CM_TO_M;
      if (lenM < 0.2) continue;
      const tf = getWallTransform3D(pw);
      const midX = ((pw.start.x + pw.end.x) / 2) * CM_TO_M;
      const midZ = ((pw.start.y + pw.end.y) / 2) * CM_TO_M;
      flashings.push({
        key: `parapet_cap_${pw.id}`,
        position: [midX, pw.height * CM_TO_M + 0.018, midZ],
        size: [lenM + 0.02, 0.036, Math.max(0.14, pw.thickness * CM_TO_M + 0.035)],
        rotation: [0, tf.rotationY, 0],
        color: FLASHING_DARK_COLOR,
        roughness: 0.45,
        metalness: 0.32,
      });
    }

    return {
      elevationM: topFloor.elevationCm * CM_TO_M,
      deckGeom,
      coverGeom,
      ridgeCapGeom,
      ridgeCapPos,
      rafterMatrices,
      beams,
      flashings,
      infills,
    };
  }, [topFloor, xrayEnabled, renderRealistic]);

  useLayoutEffect(() => {
    const inst = rafterInstRef.current;
    if (!inst || !gableData) return;
    for (let i = 0; i < gableData.rafterMatrices.length; i++) {
      inst.setMatrixAt(i, gableData.rafterMatrices[i]!);
    }
    inst.count = gableData.rafterMatrices.length;
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
  }, [gableData]);

  useEffect(() => {
    return () => {
      if (!gableData) return;
      gableData.deckGeom.dispose();
      gableData.coverGeom.dispose();
      gableData.ridgeCapGeom.dispose();
      for (const inf of gableData.infills) {
        inf.geometry.dispose();
      }
    };
  }, [gableData]);

  // 2. Ground-floor flat ceilings / roofs outside the P1 slab (Garage & Portico)
  const flatCeilings = useMemo<FlatCeilingEntry[]>(() => {
    if (!groundFloor || floors.length <= 1) return [];
    const entries: FlatCeilingEntry[] = [];
    const capThickM = 0.012;

    // Garage flat roof (H=250 cm intradosso, 28 cm slab per sezione_bb.png)
    const garageRoom = groundFloor.rooms.find(
      (r) => r.id === 'pt_r_garage' || /garage/i.test(r.name),
    );
    if (garageRoom) {
      const gWalls = groundFloor.walls.filter(
        (w) => Math.max(w.start.x, w.end.x) >= 910 && Math.min(w.start.x, w.end.x) >= 890,
      );
      let gMinX = 920;
      let gMaxX = 1465;
      let gMinY = -5;
      let gMaxY = 685;

      if (gWalls.length > 0) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const w of gWalls) {
          const halfT = w.thickness / 2;
          minX = Math.min(minX, w.start.x - halfT, w.end.x - halfT);
          maxX = Math.max(maxX, w.start.x + halfT, w.end.x + halfT);
          minY = Math.min(minY, w.start.y - halfT, w.end.y - halfT);
          maxY = Math.max(maxY, w.start.y + halfT, w.end.y + halfT);
        }
        gMinX = minX;
        gMaxX = maxX + 5;
        gMinY = minY - 5;
        gMaxY = maxY + 5;
      } else if (garageRoom.points.length >= 3) {
        const xs = garageRoom.points.map((p) => p.x);
        const ys = garageRoom.points.map((p) => p.y);
        gMinX = Math.min(...xs);
        gMaxX = Math.max(...xs) + 35;
        gMinY = Math.min(...ys) - 35;
        gMaxY = Math.max(...ys) + 35;
      }

      const garagePoly: Point2D[] = [
        { x: gMinX, y: gMinY },
        { x: gMaxX, y: gMinY },
        { x: gMaxX, y: gMaxY },
        { x: gMinX, y: gMaxY },
      ];
      const thicknessM = 0.28;
      const slabGeom = buildFlatSlabGeometry(garagePoly, thicknessM - capThickM);
      const capGeom = buildFlatSlabGeometry(garagePoly, capThickM);
      if (slabGeom && capGeom) {
        const gBottomYM = garageRoom.ceilingHeight * CM_TO_M;
        const gTopYM = gBottomYM + thicknessM;
        const gCx = ((gMinX + gMaxX) / 2) * CM_TO_M;
        const gCz = ((gMinY + gMaxY) / 2) * CM_TO_M;
        const gW = (gMaxX - gMinX) * CM_TO_M;
        const gD = (gMaxY - gMinY) * CM_TO_M;
        const copH = 0.045;
        const copW = 0.14;
        const garageFlashings: BeamEntry[] = [
          {
            key: 'gar_cop_n',
            position: [gCx, gTopYM + copH / 2, gMinY * CM_TO_M + copW / 2 - 0.01],
            size: [gW + 0.02, copH, copW],
          },
          {
            key: 'gar_cop_s',
            position: [gCx, gTopYM + copH / 2, gMaxY * CM_TO_M - copW / 2 + 0.01],
            size: [gW + 0.02, copH, copW],
          },
          {
            key: 'gar_cop_e',
            position: [gMaxX * CM_TO_M - copW / 2 + 0.01, gTopYM + copH / 2, gCz],
            size: [copW, copH, gD + 0.02],
          },
        ];
        entries.push({
          key: 'ceil_garage',
          slabGeom,
          capGeom,
          bottomYM: gBottomYM,
          thicknessM,
          flashingBars: garageFlashings,
        });
      }
    }

    // Portico L-shaped ceiling soffit + dropped perimeter edge beam (`trave di bordo ribassata`)
    // Verified on site photos IMG_4063 / IMG_4064 / IMG_4066: perimeter beam drops ~32 cm below soffit
    const porticoRoom = groundFloor.rooms.find(
      (r) => r.id === 'pt_r_portico' || /portico/i.test(r.name),
    );
    const p1 = floors.find((f) => f.elevationCm > groundFloor.elevationCm);
    if (porticoRoom && p1?.slabOutline && p1.slabOutline.length >= 4) {
      const p1CoversFullPortico = p1.slabOutline.some((pt) => pt.x <= -100);
      const bottomYM =
        p1.elevationCm * CM_TO_M - Math.max(0.15, (p1.slabThicknessCm || 30) * CM_TO_M) - 0.002;
      const topYM = 3.08;
      const thicknessM = Math.max(0.18, topYM - bottomYM);

      // Clean bright plaster ceiling cap under the full L-shaped portico
      const porticoSoffitPoly: Point2D[] = [
        { x: -160, y: 200 },
        { x: 0, y: 200 },
        { x: 0, y: 790 },
        { x: 541, y: 790 },
        { x: 541, y: 1190 },
        { x: -160, y: 1190 },
      ];
      const capGeom = buildFlatSlabGeometry(porticoSoffitPoly, capThickM);

      // Legacy fallback: add complementary outer flat roof slab only if P1 slabOutline doesn't cover the L-portico
      let slabGeom: THREE.ExtrudeGeometry | null = null;
      if (!p1CoversFullPortico) {
        const porticoOuterPoly: Point2D[] = [
          { x: -160, y: 200 },
          { x: 0, y: 200 },
          { x: 0, y: 990 },
          { x: 541, y: 990 },
          { x: 541, y: 1190 },
          { x: -160, y: 1190 },
        ];
        slabGeom = buildFlatSlabGeometry(porticoOuterPoly, thicknessM - capThickM);
      }

      if (capGeom) {
        entries.push({
          key: 'ceil_portico',
          slabGeom,
          capGeom,
          bottomYM: bottomYM - 0.004,
          thicknessM,
        });
      }
    }

    return entries;
  }, [groundFloor, floors]);

  // Portico dropped perimeter edge beams spanning open bays between piers (zero coplanar overlap)
  // Verified on site photos IMG_4063 / IMG_4064 / IMG_4066: perimeter beam drops ~32 cm below soffit
  const porticoEdgeBeams = useMemo<BeamEntry[]>(() => {
    if (!groundFloor || floors.length <= 1) return [];
    const porticoRoom = groundFloor.rooms.find(
      (r) => r.id === 'pt_r_portico' || /portico/i.test(r.name),
    );
    const p1 = floors.find((f) => f.elevationCm > groundFloor.elevationCm);
    if (!porticoRoom || !p1) return [];

    const soffitY =
      p1.elevationCm * CM_TO_M - Math.max(0.15, (p1.slabThicknessCm || 30) * CM_TO_M) - 0.002;
    const beamH = 0.32; // Drops cleanly from Y=2.70 m to Y=2.38 m (above 230 cm doors & Walk camera)
    const beamCenterY = soffitY - beamH / 2;

    const hasMidPillar = groundFloor.walls.some((w) => w.id === 'pt_w_port_s_pillar');
    const beams: BeamEntry[] = [
      // West bay between NW pier (Z=3.05) and SW pier (Z=10.85)
      {
        key: 'portico_beam_west',
        position: [-1.4, beamCenterY, 6.95],
        size: [0.4, beamH, 7.8],
      },
      // East bay between South house facade (Z=7.90) and SE pier (Z=10.85)
      {
        key: 'portico_beam_east',
        position: [5.21, beamCenterY, 9.375],
        size: [0.4, beamH, 2.95],
      },
    ];

    if (hasMidPillar) {
      // Split South beam cleanly around intermediate South pillar (X = 1.73..2.05)
      beams.push(
        {
          key: 'portico_beam_south_w',
          position: [0.265, beamCenterY, 11.7],
          size: [2.93, beamH, 0.4],
        },
        {
          key: 'portico_beam_south_e',
          position: [3.53, beamCenterY, 11.7],
          size: [2.96, beamH, 0.4],
        },
      );
    } else {
      beams.push({
        key: 'portico_beam_south',
        position: [1.905, beamCenterY, 11.7],
        size: [6.21, beamH, 0.4],
      });
    }

    return beams;
  }, [groundFloor, floors]);

  const porticoBeamPbr = useMemo(
    () =>
      xrayEnabled
        ? {
            color: PORTICO_PLASTER_COLOR,
            roughness: 0.9,
            metalness: 0,
            map: null,
            roughnessMap: null,
            bumpMap: null,
            bumpScale: 0,
            envMapIntensity: 1,
          }
        : getPbrMaterialSpec('raw_plaster', PORTICO_PLASTER_COLOR, renderRealistic),
    [xrayEnabled, renderRealistic],
  );

  useEffect(() => {
    return () => {
      for (const c of flatCeilings) {
        c.slabGeom?.dispose();
        c.capGeom.dispose();
      }
    };
  }, [flatCeilings]);

  const effectiveOpacity = xrayEnabled
    ? Math.max(0.08, xrayOpacity * layerOpacity)
    : layerOpacity;
  const isTransparent = xrayEnabled || effectiveOpacity < 0.99;

  return (
    <group>
      {/* Top-floor Pitched Gable Roof, Bleached Timber Rafters, Flashings & Tympanum Infills */}
      {gableData && (
        <group position={[0, gableData.elevationM, 0]}>
          {/* Light bleached-spruce intradosso deck (visible looking up inside P1) */}
          <mesh
            geometry={gableData.deckGeom}
            castShadow={shadowsEnabled && !isTransparent}
            receiveShadow={shadowsEnabled && !isTransparent}
            raycast={NOOP_RAYCAST}
          >
            <meshStandardMaterial
              color={
                xrayEnabled
                  ? BLEACHED_DECK_COLOR
                  : renderRealistic
                    ? bleachedWoodPbr.color
                    : bleachedDeckMap
                      ? '#FFFFFF'
                      : BLEACHED_DECK_COLOR
              }
              map={xrayEnabled ? null : renderRealistic ? bleachedWoodPbr.map : bleachedDeckMap}
              roughnessMap={xrayEnabled || !renderRealistic ? null : bleachedWoodPbr.roughnessMap}
              bumpMap={xrayEnabled || !renderRealistic ? null : bleachedWoodPbr.bumpMap}
              bumpScale={renderRealistic ? bleachedWoodPbr.bumpScale : 0}
              roughness={renderRealistic && !xrayEnabled ? bleachedWoodPbr.roughness : 0.86}
              metalness={0}
              envMapIntensity={renderRealistic ? bleachedWoodPbr.envMapIntensity : 1}
              transparent={isTransparent}
              opacity={effectiveOpacity}
              depthWrite={!isTransparent}
              wireframe={xrayEnabled && xrayWireframe}
            />
          </mesh>

          {/* Dark matte tile estradosso */}
          <mesh
            geometry={gableData.coverGeom}
            castShadow={shadowsEnabled && !isTransparent}
            receiveShadow={shadowsEnabled && !isTransparent}
            raycast={NOOP_RAYCAST}
          >
            <meshStandardMaterial
              color={ROOF_COVER_COLOR}
              roughness={0.84}
              metalness={0.06}
              transparent={isTransparent}
              opacity={effectiveOpacity}
              depthWrite={!isTransparent}
              wireframe={xrayEnabled && xrayWireframe}
            />
          </mesh>

          {/* Dark testa di moro ridge cap */}
          <mesh
            geometry={gableData.ridgeCapGeom}
            position={gableData.ridgeCapPos}
            castShadow={shadowsEnabled && !isTransparent}
            raycast={NOOP_RAYCAST}
          >
            <meshStandardMaterial
              color={FLASHING_DARK_COLOR}
              roughness={renderRealistic ? 0.34 : 0.46}
              metalness={renderRealistic ? 0.54 : 0.32}
              envMapIntensity={renderRealistic ? 1.15 : 1}
              transparent={isTransparent}
              opacity={effectiveOpacity}
              depthWrite={!isTransparent}
            />
          </mesh>

          {/* Dense bleached-spruce sloped rafters (`travetti sbiancati`) in a single InstancedMesh */}
          {gableData.rafterMatrices.length > 0 && (
            <instancedMesh
              ref={rafterInstRef}
              args={[sharedBoxGeom, undefined, gableData.rafterMatrices.length]}
              castShadow={shadowsEnabled && !isTransparent}
              receiveShadow={shadowsEnabled && !isTransparent}
              raycast={NOOP_RAYCAST}
              frustumCulled={false}
            >
              <meshStandardMaterial
                color={BLEACHED_RAFTER_COLOR}
                roughnessMap={xrayEnabled || !renderRealistic ? null : bleachedWoodPbr.roughnessMap}
                bumpMap={xrayEnabled || !renderRealistic ? null : bleachedWoodPbr.bumpMap}
                bumpScale={renderRealistic ? 0.004 : 0}
                roughness={renderRealistic && !xrayEnabled ? 1.0 : 0.84}
                metalness={0}
                envMapIntensity={renderRealistic ? 0.65 : 1}
                transparent={isTransparent}
                opacity={effectiveOpacity}
                depthWrite={!isTransparent}
              />
            </instancedMesh>
          )}

          {/* Exposed bleached longitudinal ridge beam & eave fascia boards */}
          {gableData.beams.map((beam) => (
            <mesh
              key={beam.key}
              geometry={sharedBoxGeom}
              position={beam.position}
              scale={beam.size}
              rotation={beam.rotation}
              castShadow={shadowsEnabled && !isTransparent}
              receiveShadow={shadowsEnabled && !isTransparent}
              raycast={NOOP_RAYCAST}
            >
              <meshStandardMaterial
                color={beam.color ?? BLEACHED_BEAM_COLOR}
                roughness={beam.roughness ?? 0.84}
                metalness={beam.metalness ?? 0}
                transparent={isTransparent}
                opacity={effectiveOpacity}
                depthWrite={!isTransparent}
              />
            </mesh>
          ))}

          {/* Dark testa di moro gutters, gable rake flashings & terrace parapet coping */}
          {gableData.flashings.map((fl) => (
            <mesh
              key={fl.key}
              geometry={sharedBoxGeom}
              position={fl.position}
              scale={fl.size}
              rotation={fl.rotation}
              castShadow={shadowsEnabled && !isTransparent}
              receiveShadow={shadowsEnabled && !isTransparent}
              raycast={NOOP_RAYCAST}
            >
              <meshStandardMaterial
                color={fl.color ?? FLASHING_DARK_COLOR}
                roughness={renderRealistic ? 0.34 : (fl.roughness ?? 0.44)}
                metalness={renderRealistic ? 0.54 : (fl.metalness ?? 0.34)}
                envMapIntensity={renderRealistic ? 1.15 : 1}
                transparent={isTransparent}
                opacity={effectiveOpacity}
                depthWrite={!isTransparent}
              />
            </mesh>
          ))}

          {/* Gable tympanums & interior partition top infills */}
          {gableData.infills.map((inf) => (
            <mesh
              key={inf.key}
              geometry={inf.geometry}
              position={inf.position}
              rotation={[0, inf.rotationY, 0]}
              castShadow={shadowsEnabled && !isTransparent}
              receiveShadow={shadowsEnabled && !isTransparent}
              raycast={NOOP_RAYCAST}
            >
              <meshStandardMaterial
                color={inf.color}
                map={inf.map}
                roughnessMap={inf.roughnessMap}
                bumpMap={inf.bumpMap}
                bumpScale={inf.bumpScale}
                roughness={inf.roughness}
                metalness={inf.metalness}
                envMapIntensity={inf.envMapIntensity}
                transparent={isTransparent}
                opacity={effectiveOpacity}
                depthWrite={!isTransparent}
                wireframe={xrayEnabled && xrayWireframe}
              />
            </mesh>
          ))}
        </group>
      )}

      {/* Ground-floor flat ceilings / roofs outside P1 slab (Garage & Portico) */}
      {flatCeilings.map((ceil) => (
        <group key={ceil.key}>
          {/* Bright plaster intradosso cap facing downward */}
          <mesh
            geometry={ceil.capGeom}
            position={[0, ceil.bottomYM, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            receiveShadow={shadowsEnabled && !isTransparent}
            raycast={NOOP_RAYCAST}
          >
            <meshStandardMaterial
              color={PORTICO_SOFFIT_COLOR}
              roughness={0.92}
              metalness={0}
              transparent={isTransparent}
              opacity={effectiveOpacity}
              depthWrite={!isTransparent}
            />
          </mesh>
          {/* Structural flat roof slab above cap (skipped when P1 slabOutline already covers full portico) */}
          {ceil.slabGeom && (
            <mesh
              geometry={ceil.slabGeom}
              position={[0, ceil.bottomYM + 0.012, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              castShadow={shadowsEnabled && !isTransparent}
              receiveShadow={shadowsEnabled && !isTransparent}
              raycast={NOOP_RAYCAST}
            >
              <meshStandardMaterial
                color="#A8A49B"
                roughness={0.9}
                metalness={0}
                transparent={isTransparent}
                opacity={effectiveOpacity}
                depthWrite={!isTransparent}
                wireframe={xrayEnabled && xrayWireframe}
              />
            </mesh>
          )}
          {/* Perimeter dark metal coping on flat Garage roof */}
          {ceil.flashingBars?.map((bar) => (
            <mesh
              key={bar.key}
              geometry={sharedBoxGeom}
              position={bar.position}
              scale={bar.size}
              castShadow={shadowsEnabled && !isTransparent}
              raycast={NOOP_RAYCAST}
            >
              <meshStandardMaterial
                color={FLASHING_DARK_COLOR}
                roughness={0.44}
                metalness={0.34}
                transparent={isTransparent}
                opacity={effectiveOpacity}
                depthWrite={!isTransparent}
              />
            </mesh>
          ))}
        </group>
      ))}

      {/* Portico dropped perimeter edge beams (`trave di bordo ribassata`) */}
      {porticoEdgeBeams.map((beam) => (
        <mesh
          key={beam.key}
          geometry={sharedBoxGeom}
          position={beam.position}
          scale={beam.size}
          castShadow={shadowsEnabled && !isTransparent}
          receiveShadow={shadowsEnabled && !isTransparent}
          raycast={NOOP_RAYCAST}
        >
          <meshStandardMaterial
            color={porticoBeamPbr.color}
            map={porticoBeamPbr.map}
            roughnessMap={porticoBeamPbr.roughnessMap}
            bumpMap={porticoBeamPbr.bumpMap}
            bumpScale={porticoBeamPbr.bumpScale}
            roughness={porticoBeamPbr.roughness}
            metalness={porticoBeamPbr.metalness}
            envMapIntensity={porticoBeamPbr.envMapIntensity}
            transparent={isTransparent}
            opacity={effectiveOpacity}
            depthWrite={!isTransparent}
            wireframe={xrayEnabled && xrayWireframe}
          />
        </mesh>
      ))}
    </group>
  );
});
