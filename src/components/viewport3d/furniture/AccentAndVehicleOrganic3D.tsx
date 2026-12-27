import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { LatheMesh, RoundedBlock, TubeMesh } from './organicGeometry';
import { getOrganicPalette, getTintedOrganicCabinet } from './organicMaterials';
import type { OrganicPieceProps } from './LivingOrganic3D';

/**
 * Sculpted Organic Natural Plants, Minimalist White Electric Fastback Sedan (`car_sedan`),
 * Moto/Bike, EV Wallbox, Garage Shelf, and refined fallback block.
 *
 * NOTE: The garage electric sedan is a clean, unbranded minimalist fastback EV
 * (zero trademarks or logos).
 */
export function AccentAndVehicleOrganic3D({
  preset,
  wM,
  dM,
  hM,
  color,
  opacity,
  selected,
}: OrganicPieceProps) {
  const pal = getOrganicPalette();
  const isTransparent = opacity < 0.99;
  const cast = !isTransparent;
  const fallbackMat = useMemo(
    () => (selected ? getTintedOrganicCabinet('#93C5FD', opacity) : getTintedOrganicCabinet(color, opacity)),
    [selected, color, opacity],
  );

  // Sculpted leaf blade geometry for procedural indoor plants
  const leafGeom = useMemo(() => {
    if (preset !== 'plant_pot') return null;
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.bezierCurveTo(0.055, 0.04, 0.07, 0.15, 0, 0.24);
    shape.bezierCurveTo(-0.07, 0.15, -0.055, 0.04, 0, 0);
    const g = new THREE.ShapeGeometry(shape, 8);
    g.computeVertexNormals();
    return g;
  }, [preset]);

  // Sculpted fastback EV body silhouette (ExtrudeGeometry with bevel along local Z width)
  const evGeometries = useMemo(() => {
    if (preset !== 'car_sedan') return null;
    const len = wM;
    const wid = dM;
    const h = hM;
    const halfL = len / 2;
    const groundClear = Math.max(0.14, h * 0.1);
    const beltY = h * 0.54;
    const hoodY = h * 0.48;
    const trunkY = h * 0.56;
    const roofY = h * 0.96;

    // Lower body profile (X = length, +X front nose, -X rear tail)
    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(-halfL + 0.14, groundClear);
    bodyShape.lineTo(halfL - 0.16, groundClear);
    bodyShape.quadraticCurveTo(halfL, groundClear + 0.06, halfL, groundClear + 0.22);
    bodyShape.quadraticCurveTo(halfL - 0.04, hoodY - 0.04, halfL - 0.24, hoodY);
    bodyShape.quadraticCurveTo(halfL * 0.55, hoodY + 0.07, halfL * 0.24, beltY);
    bodyShape.lineTo(-halfL * 0.72, trunkY);
    bodyShape.quadraticCurveTo(-halfL + 0.06, trunkY - 0.02, -halfL, trunkY - 0.16);
    bodyShape.lineTo(-halfL + 0.03, groundClear + 0.08);
    bodyShape.quadraticCurveTo(-halfL + 0.06, groundClear, -halfL + 0.14, groundClear);

    const bodyWidth = Math.max(0.8, wid - 0.16);
    const bodyGeom = new THREE.ExtrudeGeometry(bodyShape, {
      depth: bodyWidth,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 4,
      curveSegments: 24,
    });
    bodyGeom.translate(0, 0, -bodyWidth / 2);

    // Continuous aerodynamic fastback greenhouse & panoramic glass canopy
    const cabinShape = new THREE.Shape();
    cabinShape.moveTo(-halfL * 0.68, trunkY - 0.02);
    cabinShape.lineTo(halfL * 0.34, beltY - 0.02);
    cabinShape.bezierCurveTo(
      halfL * 0.12,
      roofY + 0.02,
      -halfL * 0.22,
      roofY + 0.04,
      -halfL * 0.68,
      trunkY - 0.02,
    );

    const cabinWidth = Math.max(0.65, wid * 0.72);
    const cabinGeom = new THREE.ExtrudeGeometry(cabinShape, {
      depth: cabinWidth,
      bevelEnabled: true,
      bevelThickness: 0.07,
      bevelSize: 0.04,
      bevelSegments: 3,
      curveSegments: 24,
    });
    cabinGeom.translate(0, 0, -cabinWidth / 2);

    // Roof pearl-white side rails framing the dark panoramic glass
    const railShape = new THREE.Shape();
    railShape.moveTo(-halfL * 0.64, trunkY);
    railShape.bezierCurveTo(
      -halfL * 0.2,
      roofY + 0.02,
      halfL * 0.1,
      roofY + 0.01,
      halfL * 0.3,
      beltY,
    );
    railShape.lineTo(halfL * 0.24, beltY + 0.04);
    railShape.bezierCurveTo(
      halfL * 0.08,
      roofY - 0.04,
      -halfL * 0.18,
      roofY - 0.03,
      -halfL * 0.58,
      trunkY + 0.03,
    );
    const railGeom = new THREE.ExtrudeGeometry(railShape, {
      depth: 0.055,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.012,
      bevelSegments: 2,
      curveSegments: 20,
    });

    return { bodyGeom, cabinGeom, railGeom, cabinWidth };
  }, [preset, wM, dM, hM]);

  useEffect(() => {
    return () => {
      leafGeom?.dispose();
      evGeometries?.bodyGeom.dispose();
      evGeometries?.cabinGeom.dispose();
      evGeometries?.railGeom.dispose();
    };
  }, [leafGeom, evGeometries]);

  // 1. SCULPTED INDOOR PLANT (Lathe terracotta/travertine pot + dark soil + curved Tube stems + oriented leaf clusters)
  if (preset === 'plant_pot' && leafGeom) {
    const potR = Math.min(wM, dM) * 0.38;
    const potH = Math.min(0.42, hM * 0.34);
    const stemTop = Math.max(potH + 0.22, hM * 0.9);
    const branches = [
      { ang: 0.2, lean: potR * 0.85, top: stemTop },
      { ang: 1.45, lean: potR * 0.95, top: stemTop * 0.88 },
      { ang: 2.75, lean: potR * 0.78, top: stemTop * 0.94 },
      { ang: 4.05, lean: potR * 0.9, top: stemTop * 0.82 },
      { ang: 5.2, lean: potR * 0.72, top: stemTop * 0.74 },
    ];
    const potMat = hM > 1.4 ? pal.travertine : pal.terracotta;

    return (
      <group>
        {/* Turned organic ceramic/terracotta planter */}
        <LatheMesh
          points={[
            [0.0, 0.0],
            [potR * 0.68, 0.0],
            [potR * 0.98, potH * 0.45],
            [potR, potH * 0.88],
            [potR * 0.92, potH],
            [potR * 0.82, potH * 0.9],
            [0.0, potH * 0.88],
          ]}
          segments={24}
          material={potMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Dark potting soil disk */}
        <mesh position={[0, potH * 0.88, 0]} material={pal.soilDark} receiveShadow={cast}>
          <cylinderGeometry args={[potR * 0.83, potR * 0.83, 0.02, 20]} />
        </mesh>
        {/* Curved stems + multi-leaf organic clusters */}
        {branches.map((b, idx) => {
          const dx = Math.cos(b.ang) * b.lean;
          const dz = Math.sin(b.ang) * b.lean;
          const midY = potH + (b.top - potH) * 0.55;
          const leafScale = Math.max(0.65, Math.min(1.45, hM * 0.82));
          return (
            <group key={idx}>
              <TubeMesh
                points={[
                  [dx * 0.12, potH * 0.86, dz * 0.12],
                  [dx * 0.45, midY, dz * 0.45],
                  [dx, b.top, dz],
                ]}
                radius={0.008}
                tubularSegments={12}
                radialSegments={6}
                material={pal.foliageOlive}
                castShadow={cast}
              />
              {[0, 1, 2].map((li) => {
                const subAng = b.ang + (li - 1) * 0.95;
                const pitch = 0.55 + li * 0.25;
                const frac = 0.72 + li * 0.13;
                return (
                  <mesh
                    key={li}
                    geometry={leafGeom}
                    material={li % 2 === 0 ? pal.foliageSage : pal.foliageOlive}
                    position={[dx * frac, potH + (b.top - potH) * frac, dz * frac]}
                    rotation={[pitch, subAng, (li - 1) * 0.25]}
                    scale={[leafScale, leafScale, leafScale]}
                    castShadow={cast}
                    receiveShadow={cast}
                  />
                );
              })}
            </group>
          );
        })}
      </group>
    );
  }

  // 2. MINIMALIST PEARL-WHITE ELECTRIC FASTBACK SEDAN (`car_sedan`, zero logos/trademarks)
  if (preset === 'car_sedan' && evGeometries) {
    const wheelR = Math.min(0.35, hM * 0.245);
    const wheelW = 0.23;
    const axleFrontX = wM * 0.305;
    const axleRearX = -wM * 0.305;
    const wheelZ = dM / 2 - wheelW * 0.52;
    const bodyPaint = selected ? getTintedOrganicCabinet('#93C5FD', opacity) : pal.evPearlPaint;

    return (
      <group>
        {/* Sculpted pearl-white aerodynamic fastback body */}
        <mesh
          geometry={evGeometries.bodyGeom}
          material={bodyPaint}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Continuous dark panoramic glass canopy */}
        <mesh
          geometry={evGeometries.cabinGeom}
          material={pal.evPanoramicGlass}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Pearl-white roof arch side rails */}
        {[-evGeometries.cabinWidth / 2 - 0.025, evGeometries.cabinWidth / 2 - 0.03].map((rz, i) => (
          <mesh
            key={i}
            geometry={evGeometries.railGeom}
            position={[0, 0, rz]}
            material={bodyPaint}
            castShadow={cast}
          />
        ))}
        {/* Dark lower aero rocker skirt */}
        <RoundedBlock
          size={[wM * 0.62, 0.06, dM * 0.92]}
          radius={0.015}
          position={[0, Math.max(0.14, hM * 0.1), 0]}
          material={pal.matteBlack}
          castShadow={cast}
        />
        {/* Slim front LED headlight strip & rear full-width LED tail light bar */}
        <RoundedBlock
          size={[0.04, 0.042, dM * 0.26]}
          radius={0.012}
          position={[wM / 2 - 0.04, hM * 0.42, dM * 0.28]}
          material={pal.ledHeadlight}
          castShadow={false}
        />
        <RoundedBlock
          size={[0.04, 0.042, dM * 0.26]}
          radius={0.012}
          position={[wM / 2 - 0.04, hM * 0.42, -dM * 0.28]}
          material={pal.ledHeadlight}
          castShadow={false}
        />
        <RoundedBlock
          size={[0.035, 0.04, dM * 0.78]}
          radius={0.01}
          position={[-wM / 2 + 0.015, hM * 0.5, 0]}
          material={pal.ledTaillight}
          castShadow={false}
        />
        {/* Sculpted wing mirrors */}
        {[-dM / 2 - 0.045, dM / 2 + 0.045].map((mz, i) => (
          <RoundedBlock
            key={i}
            size={[0.14, 0.075, 0.15]}
            radius={0.025}
            position={[wM * 0.14, hM * 0.58, mz]}
            material={bodyPaint}
            castShadow={cast}
          />
        ))}
        {/* 4 Recessed wheel wells + dark aero alloy wheels */}
        {[
          [axleFrontX, wheelZ],
          [axleFrontX, -wheelZ],
          [axleRearX, wheelZ],
          [axleRearX, -wheelZ],
        ].map(([wx, wz], idx) => (
          <group key={idx} position={[wx!, wheelR, wz!]}>
            <mesh rotation={[Math.PI / 2, 0, 0]} material={pal.tireRubber} castShadow={cast} receiveShadow={cast}>
              <cylinderGeometry args={[wheelR, wheelR, wheelW, 24]} />
            </mesh>
            <mesh rotation={[Math.PI / 2, 0, 0]} material={pal.aeroRimDark}>
              <cylinderGeometry args={[wheelR * 0.66, wheelR * 0.66, wheelW + 0.012, 18]} />
            </mesh>
            <mesh rotation={[Math.PI / 2, 0, 0]} material={pal.matteBlack}>
              <cylinderGeometry args={[wheelR * 0.18, wheelR * 0.18, wheelW + 0.02, 12]} />
            </mesh>
          </group>
        ))}
      </group>
    );
  }

  // 3. MOTO / BIKE
  if (preset === 'moto_bike') {
    const wheelR = Math.min(0.32, hM * 0.28);
    return (
      <group>
        {[-wM * 0.34, wM * 0.34].map((wx, i) => (
          <mesh key={i} position={[wx, wheelR, 0]} rotation={[Math.PI / 2, 0, 0]} material={pal.tireRubber} castShadow={cast}>
            <torusGeometry args={[wheelR - 0.04, 0.045, 10, 22]} />
          </mesh>
        ))}
        <RoundedBlock
          size={[wM * 0.62, hM * 0.32, dM * 0.36]}
          radius={0.06}
          position={[0, wheelR + hM * 0.24, 0]}
          material={pal.matteBlack}
          castShadow={cast}
        />
        <mesh position={[wM * 0.24, hM * 0.86, 0]} rotation={[Math.PI / 2, 0, 0]} material={pal.chromeSteel}>
          <cylinderGeometry args={[0.015, 0.015, dM * 0.84, 10]} />
        </mesh>
      </group>
    );
  }

  // 4. EV WALLBOX
  if (preset === 'ev_wallbox') {
    return (
      <group>
        <RoundedBlock
          size={[wM, hM, dM]}
          radius={0.022}
          position={[0, hM / 2, 0]}
          material={pal.ceramicMatte}
          castShadow={cast}
          receiveShadow={cast}
        />
        <RoundedBlock
          size={[wM * 0.72, hM * 0.68, 0.014]}
          radius={0.012}
          position={[0, hM * 0.54, dM / 2 + 0.004]}
          material={pal.glassDark}
        />
        <mesh position={[0, hM * 0.82, dM / 2 + 0.013]}>
          <boxGeometry args={[wM * 0.42, 0.014, 0.006]} />
          <meshStandardMaterial color="#14B8A6" emissive="#0D9488" emissiveIntensity={1.0} />
        </mesh>
      </group>
    );
  }

  // 5. GARAGE SHELF
  if (preset === 'garage_shelf') {
    const levels = Math.max(4, Math.min(6, Math.round(hM / 0.4)));
    return (
      <group>
        {[
          [-wM / 2 + 0.02, -dM / 2 + 0.02],
          [wM / 2 - 0.02, -dM / 2 + 0.02],
          [-wM / 2 + 0.02, dM / 2 - 0.02],
          [wM / 2 - 0.02, dM / 2 - 0.02],
        ].map(([x, z], i) => (
          <mesh key={i} position={[x!, hM / 2, z!]} material={pal.matteBlack} castShadow={cast}>
            <boxGeometry args={[0.032, hM, 0.032]} />
          </mesh>
        ))}
        {Array.from({ length: levels }).map((_, idx) => {
          const y = 0.08 + (idx / Math.max(1, levels - 1)) * (hM - 0.14);
          return (
            <RoundedBlock
              key={idx}
              size={[wM - 0.01, 0.028, dM - 0.01]}
              radius={0.005}
              position={[0, y, 0]}
              material={pal.oakNatural}
              castShadow={cast}
              receiveShadow={cast}
            />
          );
        })}
      </group>
    );
  }

  // Default beveled Organic Natural architectural block (`custom_box` or any unknown preset)
  return (
    <RoundedBlock
      size={[wM, hM, dM]}
      radius={0.022}
      position={[0, hM / 2, 0]}
      material={fallbackMat}
      castShadow={cast}
      receiveShadow={cast}
    />
  );
}
