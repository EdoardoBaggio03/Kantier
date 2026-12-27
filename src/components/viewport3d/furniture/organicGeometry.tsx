import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/** Reusable RoundedBox mesh with explicit geometry disposal on unmount/resize. */
export function RoundedBlock({
  size,
  radius = 0.025,
  segments = 3,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  material,
  castShadow = true,
  receiveShadow = true,
}: {
  size: [number, number, number];
  radius?: number;
  segments?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  material: THREE.Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
}) {
  const [w, h, d] = size;
  const safeR = Math.max(0.002, Math.min(radius, w * 0.45, h * 0.45, d * 0.45));
  const geom = useMemo(
    () => new RoundedBoxGeometry(Math.max(0.005, w), Math.max(0.005, h), Math.max(0.005, d), segments, safeR),
    [w, h, d, segments, safeR],
  );

  useEffect(() => () => geom.dispose(), [geom]);

  return (
    <mesh
      geometry={geom}
      material={material}
      position={position}
      rotation={rotation}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
    />
  );
}

/** Reusable LatheGeometry mesh (for sculpted vases, ceramic WC/bidet bowls, rounded pots). */
export function LatheMesh({
  points,
  segments = 24,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = [1, 1, 1],
  material,
  castShadow = true,
  receiveShadow = true,
}: {
  points: [number, number][];
  segments?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
  material: THREE.Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
}) {
  const key = points.map(([r, y]) => `${r.toFixed(4)},${y.toFixed(4)}`).join('|');
  const geom = useMemo(() => {
    const vecs = points.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y));
    return new THREE.LatheGeometry(vecs, segments);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, segments]);

  useEffect(() => () => geom.dispose(), [geom]);

  return (
    <mesh
      geometry={geom}
      material={material}
      position={position}
      rotation={rotation}
      scale={scale}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
    />
  );
}

/** Reusable TubeGeometry mesh along a CatmullRomCurve3 (faucets, shower arms, plant stems). */
export function TubeMesh({
  points,
  radius,
  tubularSegments = 20,
  radialSegments = 10,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  material,
  castShadow = true,
  receiveShadow = true,
}: {
  points: [number, number, number][];
  radius: number;
  tubularSegments?: number;
  radialSegments?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  material: THREE.Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
}) {
  const key = points.map(([x, y, z]) => `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`).join('|');
  const geom = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    return new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, radius, tubularSegments, radialSegments]);

  useEffect(() => () => geom.dispose(), [geom]);

  return (
    <mesh
      geometry={geom}
      material={material}
      position={position}
      rotation={rotation}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
    />
  );
}
