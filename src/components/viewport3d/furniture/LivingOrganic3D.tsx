import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBlock } from './organicGeometry';
import {
  getOrganicPalette,
  getTintedOrganicCabinet,
  getTintedOrganicFabric,
} from './organicMaterials';

export interface OrganicPieceProps {
  preset: string;
  wM: number;
  dM: number;
  hM: number;
  color: string;
  opacity: number;
  selected: boolean;
}

/** Turned wooden tapered leg resting at y = 0. */
function TurnedLeg({
  position,
  height,
  radiusTop = 0.024,
  radiusBottom = 0.014,
  tiltX = 0,
  tiltZ = 0,
  material,
  castShadow,
}: {
  position: [number, number, number];
  height: number;
  radiusTop?: number;
  radiusBottom?: number;
  tiltX?: number;
  tiltZ?: number;
  material: THREE.Material;
  castShadow: boolean;
}) {
  return (
    <mesh
      position={[position[0], height / 2, position[2]]}
      rotation={[tiltX, 0, tiltZ]}
      material={material}
      castShadow={castShadow}
      receiveShadow={castShadow}
    >
      <cylinderGeometry args={[radiusTop, radiusBottom, height, 12]} />
    </mesh>
  );
}

/**
 * Sculpted Organic Natural Living Room & Dining furniture:
 * Sofas (linear/L/corner/U/outdoor), armchairs, dining & office chairs, stools,
 * rounded/oval tables, fluted TV units with slim OLED TV, sideboards, bookcases, rugs.
 */
export function LivingOrganic3D({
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
  const fabricMat = useMemo(
    () => (selected ? getTintedOrganicFabric('#93C5FD', opacity) : getTintedOrganicFabric(color, opacity)),
    [selected, color, opacity],
  );
  const cabinetMat = useMemo(
    () => (selected ? getTintedOrganicCabinet('#93C5FD', opacity) : pal.oakNatural),
    [selected, opacity, pal.oakNatural],
  );
  const legMat = pal.oakNatural;
  const accentPillowMat = pal.linenEcru;
  const secondaryPillowMat = pal.boucleSand;

  // Oval/beveled tabletop geometry for dining_table_round / coffee_table
  const ovalTopGeom = useMemo(() => {
    if (preset !== 'dining_table_round' && preset !== 'coffee_table') return null;
    const isOval = preset === 'coffee_table' && wM / Math.max(0.1, dM) > 1.25;
    if (!isOval) return null;
    const shape = new THREE.Shape();
    shape.absellipse(0, 0, wM / 2, dM / 2, 0, Math.PI * 2, false, 0);
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: 0.028,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.01,
      bevelSegments: 3,
      curveSegments: 36,
    });
    g.rotateX(-Math.PI / 2);
    return g;
  }, [preset, wM, dM]);

  useEffect(() => () => ovalTopGeom?.dispose(), [ovalTopGeom]);

  // 1. LINEAR SOFA / OUTDOOR LOUNGE
  if (preset === 'sofa_linear' || preset === 'outdoor_lounge') {
    const legH = Math.min(0.13, hM * 0.16);
    const armW = Math.max(0.11, Math.min(0.18, wM * 0.085));
    const backD = Math.max(0.16, Math.min(0.24, dM * 0.25));
    const baseH = Math.min(0.15, hM * 0.19);
    const seatCushionH = Math.min(0.16, hM * 0.2);
    const seatTopY = legH + baseH + seatCushionH;
    const backH = Math.max(0.28, hM - legH - baseH * 0.5);
    const innerW = Math.max(0.4, wM - armW * 2);
    const seatD = Math.max(0.35, dM - backD);
    const cushions = Math.max(2, Math.min(4, Math.round(innerW / 0.68)));
    const cw = (innerW - 0.02 * (cushions - 1)) / cushions;

    return (
      <group>
        {/* 4 Turned oak legs */}
        {[
          [-wM / 2 + 0.09, -dM / 2 + 0.09],
          [wM / 2 - 0.09, -dM / 2 + 0.09],
          [-wM / 2 + 0.09, dM / 2 - 0.09],
          [wM / 2 - 0.09, dM / 2 - 0.09],
        ].map(([lx, lz], i) => (
          <TurnedLeg
            key={i}
            position={[lx!, 0, lz!]}
            height={legH}
            radiusTop={0.026}
            radiusBottom={0.015}
            material={legMat}
            castShadow={cast}
          />
        ))}
        {/* Rounded upholstered base frame */}
        <RoundedBlock
          size={[wM, baseH, dM]}
          radius={0.04}
          position={[0, legH + baseH / 2, 0]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Rounded armrests */}
        <RoundedBlock
          size={[armW, hM * 0.56, dM * 0.96]}
          radius={0.055}
          position={[-wM / 2 + armW / 2, legH + (hM * 0.56) / 2, 0.01]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        <RoundedBlock
          size={[armW, hM * 0.56, dM * 0.96]}
          radius={0.055}
          position={[wM / 2 - armW / 2, legH + (hM * 0.56) / 2, 0.01]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Sculpted back frame */}
        <RoundedBlock
          size={[wM - 0.02, backH, backD]}
          radius={0.06}
          position={[0, legH + baseH * 0.5 + backH / 2, -dM / 2 + backD / 2]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Separated plump seat cushions & angled back cushions */}
        {Array.from({ length: cushions }).map((_, idx) => {
          const cx = -innerW / 2 + cw / 2 + idx * (cw + 0.02);
          return (
            <group key={idx}>
              <RoundedBlock
                size={[cw - 0.008, seatCushionH, seatD + 0.03]}
                radius={0.055}
                position={[cx, legH + baseH + seatCushionH / 2 - 0.01, backD / 2 + 0.01]}
                material={fabricMat}
                castShadow={cast}
                receiveShadow={cast}
              />
              <RoundedBlock
                size={[cw - 0.02, Math.max(0.24, hM - seatTopY + 0.06), 0.16]}
                radius={0.06}
                position={[cx, seatTopY + Math.max(0.12, (hM - seatTopY) * 0.48), -dM / 2 + backD + 0.05]}
                rotation={[-0.16, 0, 0]}
                material={fabricMat}
                castShadow={cast}
                receiveShadow={cast}
              />
            </group>
          );
        })}
        {/* Angled decorative throw pillows */}
        <RoundedBlock
          size={[0.34, 0.32, 0.11]}
          radius={0.045}
          position={[-innerW / 2 + 0.22, seatTopY + 0.15, -dM / 2 + backD + 0.16]}
          rotation={[-0.18, 0.42, 0.08]}
          material={accentPillowMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        <RoundedBlock
          size={[0.32, 0.3, 0.11]}
          radius={0.045}
          position={[innerW / 2 - 0.22, seatTopY + 0.14, -dM / 2 + backD + 0.16]}
          rotation={[-0.2, -0.38, -0.06]}
          material={secondaryPillowMat}
          castShadow={cast}
          receiveShadow={cast}
        />
      </group>
    );
  }

  // 2. L-SHAPED, CORNER & U-SHAPED SOFAS
  if (
    preset === 'sofa_l_left' ||
    preset === 'sofa_l_right' ||
    preset === 'sofa_corner' ||
    preset === 'sofa_u'
  ) {
    const legH = Math.min(0.12, hM * 0.15);
    const baseH = Math.min(0.15, hM * 0.19);
    const seatH = Math.min(0.16, hM * 0.2);
    const backD = Math.min(0.22, dM * 0.15);
    const armW = 0.15;
    const mainD = Math.min(0.96, dM * 0.56);
    const chaiseW = Math.min(0.98, wM * 0.34);
    const backZ = -dM / 2 + backD / 2;
    const seatTopY = legH + baseH + seatH;
    const backH = Math.max(0.32, hM - legH - baseH * 0.5);

    const hasLeftWing = preset === 'sofa_l_left' || preset === 'sofa_u';
    const hasRightWing = preset === 'sofa_l_right' || preset === 'sofa_corner' || preset === 'sofa_u';
    const legPoints: [number, number][] = [
      [-wM / 2 + 0.1, -dM / 2 + 0.1],
      [wM / 2 - 0.1, -dM / 2 + 0.1],
      [0, -dM / 2 + mainD - 0.1],
    ];
    if (hasLeftWing) legPoints.push([-wM / 2 + 0.1, dM / 2 - 0.1], [-wM / 2 + chaiseW - 0.1, dM / 2 - 0.1]);
    else legPoints.push([-wM / 2 + 0.1, -dM / 2 + mainD - 0.1]);
    if (hasRightWing) legPoints.push([wM / 2 - 0.1, dM / 2 - 0.1], [wM / 2 - chaiseW + 0.1, dM / 2 - 0.1]);
    else legPoints.push([wM / 2 - 0.1, -dM / 2 + mainD - 0.1]);

    const mainCushions = Math.max(2, Math.min(4, Math.round((wM - armW * 2) / 0.72)));
    const innerMainW = Math.max(0.5, wM - armW * 2);
    const mcw = (innerMainW - 0.02 * (mainCushions - 1)) / mainCushions;

    return (
      <group>
        {legPoints.map(([lx, lz], i) => (
          <TurnedLeg
            key={i}
            position={[lx!, 0, lz!]}
            height={legH}
            radiusTop={0.024}
            radiusBottom={0.015}
            material={legMat}
            castShadow={cast}
          />
        ))}
        {/* Main horizontal sofa run */}
        <RoundedBlock
          size={[wM, baseH, mainD]}
          radius={0.04}
          position={[0, legH + baseH / 2, -dM / 2 + mainD / 2]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        <RoundedBlock
          size={[wM, backH, backD]}
          radius={0.055}
          position={[0, legH + baseH * 0.5 + backH / 2, backZ]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Outer armrests */}
        <RoundedBlock
          size={[armW, hM * 0.56, hasLeftWing ? dM * 0.85 : mainD]}
          radius={0.05}
          position={[
            -wM / 2 + armW / 2,
            legH + (hM * 0.56) / 2,
            hasLeftWing ? -dM / 2 + (dM * 0.85) / 2 : -dM / 2 + mainD / 2,
          ]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        <RoundedBlock
          size={[armW, hM * 0.56, hasRightWing ? dM * 0.85 : mainD]}
          radius={0.05}
          position={[
            wM / 2 - armW / 2,
            legH + (hM * 0.56) / 2,
            hasRightWing ? -dM / 2 + (dM * 0.85) / 2 : -dM / 2 + mainD / 2,
          ]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Seat & back cushions along main run */}
        {Array.from({ length: mainCushions }).map((_, i) => {
          const cx = -innerMainW / 2 + mcw / 2 + i * (mcw + 0.02);
          return (
            <group key={i}>
              <RoundedBlock
                size={[mcw - 0.008, seatH, mainD - backD + 0.02]}
                radius={0.05}
                position={[cx, legH + baseH + seatH / 2 - 0.01, -dM / 2 + backD + (mainD - backD) / 2]}
                material={fabricMat}
                castShadow={cast}
                receiveShadow={cast}
              />
              <RoundedBlock
                size={[mcw - 0.02, Math.max(0.24, hM - seatTopY + 0.06), 0.15]}
                radius={0.055}
                position={[cx, seatTopY + (hM - seatTopY) * 0.48, -dM / 2 + backD + 0.06]}
                rotation={[-0.15, 0, 0]}
                material={fabricMat}
                castShadow={cast}
                receiveShadow={cast}
              />
            </group>
          );
        })}
        {/* Left chaise wing */}
        {hasLeftWing && (
          <group>
            <RoundedBlock
              size={[chaiseW, baseH, dM - mainD + 0.06]}
              radius={0.04}
              position={[-wM / 2 + chaiseW / 2, legH + baseH / 2, -dM / 2 + mainD + (dM - mainD) / 2 - 0.03]}
              material={fabricMat}
              castShadow={cast}
              receiveShadow={cast}
            />
            <RoundedBlock
              size={[chaiseW - armW * 0.5, seatH, dM - mainD + 0.04]}
              radius={0.055}
              position={[-wM / 2 + armW * 0.25 + (chaiseW - armW * 0.5) / 2, legH + baseH + seatH / 2 - 0.01, -dM / 2 + mainD + (dM - mainD) / 2 - 0.02]}
              material={fabricMat}
              castShadow={cast}
              receiveShadow={cast}
            />
          </group>
        )}
        {/* Right chaise / corner wing */}
        {hasRightWing && (
          <group>
            <RoundedBlock
              size={[chaiseW, baseH, dM - mainD + 0.06]}
              radius={0.04}
              position={[wM / 2 - chaiseW / 2, legH + baseH / 2, -dM / 2 + mainD + (dM - mainD) / 2 - 0.03]}
              material={fabricMat}
              castShadow={cast}
              receiveShadow={cast}
            />
            <RoundedBlock
              size={[chaiseW - armW * 0.5, seatH, dM - mainD + 0.04]}
              radius={0.055}
              position={[wM / 2 - armW * 0.25 - (chaiseW - armW * 0.5) / 2, legH + baseH + seatH / 2 - 0.01, -dM / 2 + mainD + (dM - mainD) / 2 - 0.02]}
              material={fabricMat}
              castShadow={cast}
              receiveShadow={cast}
            />
            {preset === 'sofa_corner' && (
              <RoundedBlock
                size={[backD, backH, dM - mainD]}
                radius={0.055}
                position={[wM / 2 - backD / 2, legH + baseH * 0.5 + backH / 2, -dM / 2 + mainD + (dM - mainD) / 2]}
                material={fabricMat}
                castShadow={cast}
                receiveShadow={cast}
              />
            )}
          </group>
        )}
        {/* Warm linen accent pillows */}
        <RoundedBlock
          size={[0.36, 0.34, 0.11]}
          radius={0.045}
          position={[-wM / 2 + armW + 0.24, seatTopY + 0.16, -dM / 2 + backD + 0.18]}
          rotation={[-0.18, 0.45, 0.06]}
          material={accentPillowMat}
          castShadow={cast}
        />
        <RoundedBlock
          size={[0.34, 0.32, 0.11]}
          radius={0.045}
          position={[wM / 2 - armW - 0.24, seatTopY + 0.15, -dM / 2 + backD + 0.18]}
          rotation={[-0.18, -0.42, -0.06]}
          material={secondaryPillowMat}
          castShadow={cast}
        />
      </group>
    );
  }

  // 3. ARMCHAIR / OUTDOOR CHAIR
  if (preset === 'armchair' || preset === 'outdoor_chair') {
    const legH = Math.min(0.2, hM * 0.24);
    const seatH = Math.min(0.18, hM * 0.22);
    const armW = Math.max(0.09, Math.min(0.14, wM * 0.16));
    const backD = Math.max(0.14, Math.min(0.2, dM * 0.24));
    return (
      <group>
        {[
          [-wM / 2 + 0.09, -dM / 2 + 0.09, -0.08, 0.08],
          [wM / 2 - 0.09, -dM / 2 + 0.09, -0.08, -0.08],
          [-wM / 2 + 0.09, dM / 2 - 0.09, 0.08, 0.08],
          [wM / 2 - 0.09, dM / 2 - 0.09, 0.08, -0.08],
        ].map(([lx, lz, tx, tz], i) => (
          <TurnedLeg
            key={i}
            position={[lx!, 0, lz!]}
            height={legH}
            radiusTop={0.022}
            radiusBottom={0.013}
            tiltX={tx!}
            tiltZ={tz!}
            material={legMat}
            castShadow={cast}
          />
        ))}
        {/* Rounded enveloping seat shell */}
        <RoundedBlock
          size={[wM * 0.94, seatH, dM * 0.92]}
          radius={0.06}
          position={[0, legH + seatH / 2, 0.01]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Curved-look enveloping back & armrests */}
        <RoundedBlock
          size={[wM * 0.96, hM - legH - 0.04, backD]}
          radius={0.07}
          position={[0, legH + (hM - legH) / 2, -dM / 2 + backD / 2 + 0.02]}
          rotation={[-0.1, 0, 0]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        <RoundedBlock
          size={[armW, hM * 0.42, dM * 0.78]}
          radius={0.05}
          position={[-wM / 2 + armW / 2, legH + seatH * 0.5 + hM * 0.16, 0.02]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        <RoundedBlock
          size={[armW, hM * 0.42, dM * 0.78]}
          radius={0.05}
          position={[wM / 2 - armW / 2, legH + seatH * 0.5 + hM * 0.16, 0.02]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Soft lumbar pillow */}
        <RoundedBlock
          size={[wM * 0.52, 0.24, 0.09]}
          radius={0.04}
          position={[0, legH + seatH + 0.13, -dM / 2 + backD + 0.08]}
          rotation={[-0.16, 0, 0]}
          material={accentPillowMat}
          castShadow={cast}
        />
      </group>
    );
  }

  // 4. POUF / OTTOMAN
  if (preset === 'pouf') {
    const r = Math.min(wM, dM) / 2;
    const isRound = Math.abs(wM - dM) < 0.08;
    return (
      <group>
        {/* Subtle recessed oak plinth */}
        <mesh position={[0, 0.02, 0]} material={legMat} castShadow={cast} receiveShadow={cast}>
          <cylinderGeometry args={[r * 0.86, r * 0.88, 0.04, 28]} />
        </mesh>
        {isRound ? (
          <mesh position={[0, hM * 0.52, 0]} material={fabricMat} castShadow={cast} receiveShadow={cast}>
            <cylinderGeometry args={[r * 0.96, r, hM - 0.06, 32]} />
          </mesh>
        ) : (
          <RoundedBlock
            size={[wM, hM - 0.04, dM]}
            radius={Math.min(0.11, hM * 0.28)}
            position={[0, 0.04 + (hM - 0.04) / 2, 0]}
            material={fabricMat}
            castShadow={cast}
            receiveShadow={cast}
          />
        )}
      </group>
    );
  }

  // 5. DINING CHAIR & OFFICE CHAIR
  if (preset === 'dining_chair' || preset === 'office_chair') {
    const seatY = Math.min(0.46, hM * 0.52);
    const isOffice = preset === 'office_chair';
    return (
      <group>
        {isOffice ? (
          <>
            {/* Matte black 5-star caster base + gas column */}
            <mesh position={[0, seatY / 2, 0]} material={pal.matteBlack} castShadow={cast}>
              <cylinderGeometry args={[0.024, 0.028, seatY - 0.06, 14]} />
            </mesh>
            {[0, 1, 2, 3, 4].map((idx) => {
              const ang = (idx * Math.PI * 2) / 5;
              const armLen = Math.min(wM, dM) * 0.44;
              return (
                <group key={idx} rotation={[0, ang, 0]}>
                  <mesh position={[0, 0.055, armLen / 2]} rotation={[0.12, 0, 0]} material={pal.matteBlack} castShadow={cast}>
                    <boxGeometry args={[0.032, 0.024, armLen]} />
                  </mesh>
                  <mesh position={[0, 0.022, armLen - 0.01]} material={pal.matteBlack}>
                    <cylinderGeometry args={[0.022, 0.022, 0.02, 10]} />
                  </mesh>
                </group>
              );
            })}
          </>
        ) : (
          <>
            {/* 4 splayed tapered oak legs */}
            {[
              [-wM * 0.36, -dM * 0.36, -0.07, 0.07],
              [wM * 0.36, -dM * 0.36, -0.07, -0.07],
              [-wM * 0.36, dM * 0.36, 0.07, 0.07],
              [wM * 0.36, dM * 0.36, 0.07, -0.07],
            ].map(([lx, lz, tx, tz], i) => (
              <TurnedLeg
                key={i}
                position={[lx!, 0, lz!]}
                height={seatY}
                radiusTop={0.018}
                radiusBottom={0.011}
                tiltX={tx!}
                tiltZ={tz!}
                material={legMat}
                castShadow={cast}
              />
            ))}
          </>
        )}
        {/* Rounded upholstered seat cushion */}
        <RoundedBlock
          size={[wM * 0.88, 0.065, dM * 0.86]}
          radius={0.028}
          position={[0, seatY, 0.01]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Sculpted curved-profile wooden/upholstered backrest */}
        <RoundedBlock
          size={[wM * 0.84, Math.max(0.22, hM - seatY - 0.08), 0.055]}
          radius={0.026}
          position={[0, seatY + (hM - seatY) * 0.55, -dM * 0.38]}
          rotation={[-0.14, 0, 0]}
          material={isOffice ? fabricMat : legMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Backrest side stiles */}
        {!isOffice &&
          [-wM * 0.32, wM * 0.32].map((sx, i) => (
            <mesh
              key={i}
              position={[sx, seatY + (hM - seatY) * 0.32, -dM * 0.36]}
              rotation={[-0.14, 0, 0]}
              material={legMat}
              castShadow={cast}
            >
              <cylinderGeometry args={[0.015, 0.017, (hM - seatY) * 0.68, 10]} />
            </mesh>
          ))}
      </group>
    );
  }

  // 6. BAR STOOL
  if (preset === 'bar_stool') {
    const seatR = Math.min(wM, dM) * 0.45;
    const seatY = Math.max(0.55, hM - 0.05);
    return (
      <group>
        {[0, 1, 2, 3].map((i) => {
          const ang = (i * Math.PI) / 2 + Math.PI / 4;
          const dist = seatR * 0.72;
          return (
            <TurnedLeg
              key={i}
              position={[Math.cos(ang) * dist, 0, Math.sin(ang) * dist]}
              height={seatY}
              radiusTop={0.016}
              radiusBottom={0.011}
              tiltX={Math.sin(ang) * 0.08}
              tiltZ={-Math.cos(ang) * 0.08}
              material={legMat}
              castShadow={cast}
            />
          );
        })}
        {/* Footrest ring in matte black steel */}
        <mesh position={[0, seatY * 0.34, 0]} rotation={[Math.PI / 2, 0, 0]} material={pal.matteBlack}>
          <torusGeometry args={[seatR * 0.78, 0.008, 10, 24]} />
        </mesh>
        {/* Rounded upholstered seat pad */}
        <mesh position={[0, seatY, 0]} material={fabricMat} castShadow={cast} receiveShadow={cast}>
          <cylinderGeometry args={[seatR, seatR * 0.96, 0.06, 24]} />
        </mesh>
      </group>
    );
  }

  // 7. ROUND DINING TABLE & COFFEE TABLE
  if (preset === 'dining_table_round' || preset === 'coffee_table') {
    const isRound = preset === 'dining_table_round' || Math.abs(wM - dM) < 0.12;
    const topThick = 0.036;
    const topMat = preset === 'coffee_table' ? pal.travertine : pal.oakNatural;
    const baseMat = preset === 'coffee_table' ? pal.oakNatural : pal.oakNatural;
    const r = Math.min(wM, dM) / 2;

    return (
      <group>
        {ovalTopGeom ? (
          <mesh
            geometry={ovalTopGeom}
            position={[0, hM - 0.036, 0]}
            material={topMat}
            castShadow={cast}
            receiveShadow={cast}
          />
        ) : isRound ? (
          <mesh position={[0, hM - topThick / 2, 0]} material={topMat} castShadow={cast} receiveShadow={cast}>
            <cylinderGeometry args={[r, r * 0.985, topThick, 36]} />
          </mesh>
        ) : (
          <RoundedBlock
            size={[wM, topThick, dM]}
            radius={0.016}
            position={[0, hM - topThick / 2, 0]}
            material={topMat}
            castShadow={cast}
            receiveShadow={cast}
          />
        )}
        {/* Sculpted sculptural fluted pedestal or 3 tapered cylindrical legs */}
        {isRound ? (
          <>
            <mesh position={[0, (hM - topThick) / 2, 0]} material={baseMat} castShadow={cast} receiveShadow={cast}>
              <cylinderGeometry args={[r * 0.24, r * 0.32, hM - topThick, 24]} />
            </mesh>
            <mesh position={[0, 0.015, 0]} material={baseMat} receiveShadow={cast}>
              <cylinderGeometry args={[r * 0.44, r * 0.46, 0.03, 28]} />
            </mesh>
          </>
        ) : (
          [
            [-wM * 0.34, -dM * 0.3],
            [wM * 0.34, -dM * 0.3],
            [-wM * 0.34, dM * 0.3],
            [wM * 0.34, dM * 0.3],
          ].map(([lx, lz], i) => (
            <TurnedLeg
              key={i}
              position={[lx!, 0, lz!]}
              height={hM - topThick}
              radiusTop={0.026}
              radiusBottom={0.018}
              material={baseMat}
              castShadow={cast}
            />
          ))
        )}
      </group>
    );
  }

  // 8. RECTANGULAR / SQUARE / OUTDOOR TABLES
  if (
    preset === 'dining_table_rect' ||
    preset === 'dining_table_square' ||
    preset === 'outdoor_table'
  ) {
    const topThick = 0.042;
    const legH = Math.max(0.2, hM - topThick);
    const lx = Math.max(0.15, wM / 2 - 0.12);
    const lz = Math.max(0.15, dM / 2 - 0.11);
    return (
      <group>
        {/* Chamfered solid oak tabletop */}
        <RoundedBlock
          size={[wM, topThick, dM]}
          radius={0.016}
          position={[0, hM - topThick / 2, 0]}
          material={cabinetMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Recessed apron frame */}
        <RoundedBlock
          size={[wM - 0.18, 0.045, dM - 0.16]}
          radius={0.01}
          position={[0, hM - topThick - 0.022, 0]}
          material={pal.walnutWarm}
          castShadow={cast}
        />
        {/* 4 tapered cylindrical oak legs */}
        {[
          [-lx, -lz],
          [lx, -lz],
          [-lx, lz],
          [lx, lz],
        ].map(([x, z], idx) => (
          <TurnedLeg
            key={idx}
            position={[x!, 0, z!]}
            height={legH}
            radiusTop={0.03}
            radiusBottom={0.02}
            material={cabinetMat}
            castShadow={cast}
          />
        ))}
      </group>
    );
  }

  // 9. TV UNIT, TV UNIT WITH TV, STANDALONE TV
  if (preset === 'tv_unit' || preset === 'tv_unit_with_tv' || preset === 'tv_standalone') {
    const isStandalone = preset === 'tv_standalone';
    const hasTv = preset === 'tv_unit_with_tv' || isStandalone;
    const consoleH = isStandalone ? 0 : preset === 'tv_unit_with_tv' ? Math.min(0.46, hM * 0.4) : hM;
    const legH = 0.11;
    const bodyH = Math.max(0.22, consoleH - legH);
    const slatCount = Math.min(28, Math.max(8, Math.floor((wM - 0.1) / 0.065)));
    const tvW = isStandalone ? wM : Math.min(wM * 0.76, 1.38);
    const tvH = isStandalone ? hM : Math.max(0.45, Math.min(0.78, hM - consoleH - 0.08));
    const tvBottomY = isStandalone ? 0 : consoleH + 0.08;

    return (
      <group>
        {!isStandalone && (
          <>
            {[
              [-wM / 2 + 0.12, -dM / 2 + 0.08],
              [wM / 2 - 0.12, -dM / 2 + 0.08],
              [-wM / 2 + 0.12, dM / 2 - 0.08],
              [wM / 2 - 0.12, dM / 2 - 0.08],
            ].map(([lx, lz], i) => (
              <TurnedLeg
                key={i}
                position={[lx!, 0, lz!]}
                height={legH}
                radiusTop={0.018}
                radiusBottom={0.013}
                material={pal.matteBlack}
                castShadow={cast}
              />
            ))}
            {/* Rounded oak credenza carcass + travertine top */}
            <RoundedBlock
              size={[wM, bodyH - 0.02, dM]}
              radius={0.018}
              position={[0, legH + (bodyH - 0.02) / 2, 0]}
              material={cabinetMat}
              castShadow={cast}
              receiveShadow={cast}
            />
            <RoundedBlock
              size={[wM + 0.008, 0.024, dM + 0.008]}
              radius={0.008}
              position={[0, consoleH - 0.012, 0]}
              material={pal.travertine}
              castShadow={cast}
              receiveShadow={cast}
            />
            {/* Architectural fluted oak slats along front (+Z) */}
            {Array.from({ length: slatCount }).map((_, idx) => {
              const frac = slatCount > 1 ? idx / (slatCount - 1) - 0.5 : 0;
              const sx = frac * (wM - 0.09);
              return (
                <mesh
                  key={idx}
                  position={[sx, legH + (bodyH - 0.04) / 2, dM / 2 + 0.005]}
                  material={pal.walnutWarm}
                  castShadow={cast}
                >
                  <boxGeometry args={[0.016, bodyH - 0.06, 0.01]} />
                </mesh>
              );
            })}
          </>
        )}

        {hasTv && (
          <group>
            {!isStandalone && (
              <>
                <mesh position={[0, consoleH + 0.04, -dM * 0.08]} material={pal.matteBlack} castShadow={cast}>
                  <boxGeometry args={[0.26, 0.014, 0.16]} />
                </mesh>
                <mesh position={[0, consoleH + 0.075, -dM * 0.08]} material={pal.matteBlack} castShadow={cast}>
                  <boxGeometry args={[0.06, 0.07, 0.03]} />
                </mesh>
              </>
            )}
            {/* Ultra-slim matte black bezel + satin dark OLED panel */}
            <RoundedBlock
              size={[tvW, tvH, 0.024]}
              radius={0.006}
              position={[0, tvBottomY + tvH / 2, isStandalone ? 0 : -dM * 0.08]}
              material={pal.matteBlack}
              castShadow={cast}
            />
            <mesh
              position={[0, tvBottomY + tvH / 2, (isStandalone ? 0 : -dM * 0.08) + 0.013]}
              material={pal.oledScreen}
            >
              <planeGeometry args={[tvW - 0.024, tvH - 0.024]} />
            </mesh>
          </group>
        )}
      </group>
    );
  }

  // 10. SIDEBOARD / BOOKCASE
  if (preset === 'sideboard' || preset === 'bookcase') {
    const isBookcase = preset === 'bookcase';
    const legH = isBookcase ? 0.06 : 0.14;
    const bodyH = Math.max(0.3, hM - legH);
    const doors = Math.max(2, Math.min(4, Math.round(wM / 0.55)));
    const shelves = Math.max(3, Math.min(6, Math.round(hM / 0.38)));

    return (
      <group>
        {[
          [-wM / 2 + 0.1, -dM / 2 + 0.07],
          [wM / 2 - 0.1, -dM / 2 + 0.07],
          [-wM / 2 + 0.1, dM / 2 - 0.07],
          [wM / 2 - 0.1, dM / 2 - 0.07],
        ].map(([lx, lz], i) => (
          <TurnedLeg
            key={i}
            position={[lx!, 0, lz!]}
            height={legH}
            radiusTop={0.018}
            radiusBottom={0.012}
            material={isBookcase ? pal.matteBlack : legMat}
            castShadow={cast}
          />
        ))}
        {isBookcase ? (
          <>
            {/* Open oak shelves + slender side uprights & back */}
            <mesh position={[0, legH + bodyH / 2, -dM / 2 + 0.012]} material={pal.linenEcru} receiveShadow={cast}>
              <boxGeometry args={[wM - 0.02, bodyH, 0.018]} />
            </mesh>
            {[-wM / 2 + 0.016, wM / 2 - 0.016].map((sx, i) => (
              <RoundedBlock
                key={i}
                size={[0.03, bodyH, dM]}
                radius={0.006}
                position={[sx, legH + bodyH / 2, 0]}
                material={cabinetMat}
                castShadow={cast}
                receiveShadow={cast}
              />
            ))}
            {Array.from({ length: shelves + 1 }).map((_, idx) => {
              const sy = legH + 0.015 + (idx / shelves) * (bodyH - 0.03);
              return (
                <RoundedBlock
                  key={idx}
                  size={[wM - 0.02, 0.026, dM]}
                  radius={0.005}
                  position={[0, sy, 0]}
                  material={cabinetMat}
                  castShadow={cast}
                  receiveShadow={cast}
                />
              );
            })}
          </>
        ) : (
          <>
            <RoundedBlock
              size={[wM, bodyH - 0.02, dM]}
              radius={0.018}
              position={[0, legH + (bodyH - 0.02) / 2, 0]}
              material={cabinetMat}
              castShadow={cast}
              receiveShadow={cast}
            />
            <RoundedBlock
              size={[wM + 0.01, 0.024, dM + 0.01]}
              radius={0.008}
              position={[0, hM - 0.012, 0]}
              material={pal.travertine}
              castShadow={cast}
              receiveShadow={cast}
            />
            {/* Minimal door gap reveals & brushed brass pulls */}
            {Array.from({ length: doors }).map((_, idx) => {
              const dw = wM / doors;
              const cx = -wM / 2 + dw / 2 + idx * dw;
              return (
                <mesh
                  key={idx}
                  position={[cx, legH + bodyH * 0.72, dM / 2 + 0.012]}
                  material={pal.brassBrushed}
                  castShadow={cast}
                >
                  <boxGeometry args={[0.09, 0.01, 0.014]} />
                </mesh>
              );
            })}
          </>
        )}
      </group>
    );
  }

  // 11. DECORATIVE WOVEN RUG
  if (preset === 'rug') {
    const isRoundRug = Math.abs(wM - dM) < 0.04;
    return isRoundRug ? (
      <mesh position={[0, 0.009, 0]} material={fabricMat} receiveShadow={cast}>
        <cylinderGeometry args={[wM / 2, wM / 2, 0.018, 40]} />
      </mesh>
    ) : (
      <RoundedBlock
        size={[wM, 0.018, dM]}
        radius={0.007}
        position={[0, 0.009, 0]}
        material={fabricMat}
        castShadow={false}
        receiveShadow={cast}
      />
    );
  }

  return null;
}
