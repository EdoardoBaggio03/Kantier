import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { LatheMesh, RoundedBlock, TubeMesh } from './organicGeometry';
import {
  getOrganicPalette,
  getTintedOrganicCabinet,
  getTintedOrganicFabric,
} from './organicMaterials';
import type { OrganicPieceProps } from './LivingOrganic3D';

/**
 * Sculpted Organic Natural Bathroom, Laundry, Bedroom & Study furniture:
 * - Bathroom: LatheGeometry WC & bidet with seat/lid + flush plate, fluted vanity with oval basin
 *   & curved gooseneck brass faucet, slim-framed mirror, walk-in / enclosure shower with curved arm
 *   & rain head, oval freestanding bathtub, towel warmer, washer/dryer with glass porthole.
 * - Bedroom & Study: upholstered beds with plush mattress, draped duvet & angled pillows,
 *   rounded nightstands, wardrobes with vertical reveals & long minimal pulls, organic desks & PC.
 */
export function BathAndBedroomOrganic3D({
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
  const paintedCabinetMat = useMemo(
    () => (selected ? getTintedOrganicCabinet('#93C5FD', opacity) : getTintedOrganicCabinet(color, opacity)),
    [selected, color, opacity],
  );

  // Sculpted oval freestanding bathtub outer & inner hollow shell
  const tubOuterGeom = useMemo(() => {
    if (preset !== 'bathtub') return null;
    const shape = new THREE.Shape();
    shape.absellipse(0, 0, wM / 2, dM / 2, 0, Math.PI * 2, false, 0);
    const hole = new THREE.Path();
    hole.absellipse(0, 0, Math.max(0.15, wM / 2 - 0.065), Math.max(0.12, dM / 2 - 0.065), 0, Math.PI * 2, true, 0);
    shape.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.3, hM - 0.08),
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.02,
      bevelSegments: 4,
      curveSegments: 36,
    });
    g.rotateX(-Math.PI / 2);
    return g;
  }, [preset, wM, dM, hM]);

  const tubFloorGeom = useMemo(() => {
    if (preset !== 'bathtub') return null;
    const shape = new THREE.Shape();
    shape.absellipse(0, 0, Math.max(0.15, wM / 2 - 0.05), Math.max(0.12, dM / 2 - 0.05), 0, Math.PI * 2, false, 0);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false, curveSegments: 32 });
    g.rotateX(-Math.PI / 2);
    return g;
  }, [preset, wM, dM]);

  useEffect(() => {
    return () => {
      tubOuterGeom?.dispose();
      tubFloorGeom?.dispose();
    };
  }, [tubOuterGeom, tubFloorGeom]);

  // 1. WC & BIDET (sculpted LatheGeometry ceramic bowls + seat/lid + flush plate / faucet)
  if (preset === 'wc' || preset === 'bidet') {
    const isWc = preset === 'wc';
    const bowlH = Math.min(0.41, hM);
    const rx = Math.min(0.19, wM * 0.48);
    const rz = Math.min(0.27, dM * 0.48);
    const scaleZ = rz / Math.max(0.05, rx);

    return (
      <group>
        {/* Sculpted oval ceramic bowl (LatheGeometry stretched along Z) */}
        <LatheMesh
          points={[
            [0.0, 0.0],
            [rx * 0.62, 0.0],
            [rx * 0.68, bowlH * 0.32],
            [rx * 0.92, bowlH * 0.65],
            [rx, bowlH * 0.94],
            [rx * 0.86, bowlH],
            [rx * 0.72, bowlH * 0.92],
            [rx * 0.52, bowlH * 0.48],
            [0.0, bowlH * 0.44],
          ]}
          segments={28}
          position={[0, 0, 0.02]}
          scale={[1, 1, scaleZ]}
          material={pal.ceramicSatin}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Back ceramic wall-coupling shroud */}
        <RoundedBlock
          size={[wM * 0.78, bowlH * 0.96, dM * 0.36]}
          radius={0.03}
          position={[0, bowlH * 0.48, -dM / 2 + dM * 0.18]}
          material={pal.ceramicSatin}
          castShadow={cast}
          receiveShadow={cast}
        />
        {isWc ? (
          <>
            {/* Slim soft-close seat & lid */}
            <mesh
              position={[0, bowlH + 0.014, 0.02]}
              scale={[1, 1, scaleZ * 0.95]}
              material={pal.ceramicMatte}
              castShadow={cast}
            >
              <cylinderGeometry args={[rx * 0.96, rx * 0.98, 0.024, 24]} />
            </mesh>
            {/* Minimal wall-mounted dual-flush plate in brushed brass/matte black */}
            <RoundedBlock
              size={[0.21, 0.14, 0.012]}
              radius={0.005}
              position={[0, Math.max(0.95, bowlH + 0.56), -dM / 2 + 0.008]}
              material={pal.matteBlack}
              castShadow={false}
            />
            <mesh position={[-0.035, Math.max(0.95, bowlH + 0.56), -dM / 2 + 0.016]} material={pal.brassBrushed}>
              <boxGeometry args={[0.055, 0.06, 0.005]} />
            </mesh>
            <mesh position={[0.04, Math.max(0.95, bowlH + 0.56), -dM / 2 + 0.016]} material={pal.brassBrushed}>
              <boxGeometry args={[0.038, 0.06, 0.005]} />
            </mesh>
          </>
        ) : (
          /* Bidet curved brass mixer spout */
          <TubeMesh
            points={[
              [0, bowlH - 0.01, -dM / 2 + 0.09],
              [0, bowlH + 0.09, -dM / 2 + 0.09],
              [0, bowlH + 0.11, -dM / 2 + 0.16],
            ]}
            radius={0.01}
            material={pal.brassBrushed}
            castShadow={cast}
          />
        )}
      </group>
    );
  }

  // 2. VANITY SINK & LAUNDRY SINK (fluted oak cabinet + travertine top + oval vessel basin + gooseneck brass mixer)
  if (preset === 'vanity_sink' || preset === 'laundry_sink') {
    const isFloating = preset === 'vanity_sink';
    const baseY = isFloating ? Math.min(0.24, hM * 0.28) : 0.05;
    const cabH = Math.max(0.32, hM - baseY - 0.03);
    const slats = Math.min(20, Math.max(6, Math.floor((wM - 0.08) / 0.055)));
    const basinR = Math.min(0.24, wM * 0.28, dM * 0.36);

    return (
      <group>
        <RoundedBlock
          size={[wM, cabH, dM]}
          radius={0.014}
          position={[0, baseY + cabH / 2, 0]}
          material={cabinetMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Fluted front oak slats */}
        {Array.from({ length: slats }).map((_, i) => {
          const frac = slats > 1 ? i / (slats - 1) - 0.5 : 0;
          return (
            <mesh
              key={i}
              position={[frac * (wM - 0.08), baseY + cabH / 2, dM / 2 + 0.005]}
              material={pal.walnutWarm}
              castShadow={cast}
            >
              <boxGeometry args={[0.014, cabH - 0.04, 0.01]} />
            </mesh>
          );
        })}
        {/* Travertine countertop */}
        <RoundedBlock
          size={[wM + 0.01, 0.03, dM + 0.012]}
          radius={0.007}
          position={[0, hM - 0.015, 0.004]}
          material={pal.travertine}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Sculpted oval ceramic countertop basin */}
        <LatheMesh
          points={[
            [0.0, 0.0],
            [basinR * 0.72, 0.0],
            [basinR * 0.96, 0.04],
            [basinR, 0.115],
            [basinR * 0.9, 0.12],
            [basinR * 0.84, 0.03],
            [0.0, 0.025],
          ]}
          segments={28}
          position={[0, hM, 0.03]}
          scale={[1.25, 1, 0.85]}
          material={pal.ceramicSatin}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Curved brushed-brass gooseneck basin mixer */}
        <TubeMesh
          points={[
            [0, hM, -dM * 0.34],
            [0, hM + 0.21, -dM * 0.34],
            [0, hM + 0.27, -dM * 0.22],
            [0, hM + 0.22, -dM * 0.12],
          ]}
          radius={0.009}
          material={pal.brassBrushed}
          castShadow={cast}
        />
      </group>
    );
  }

  // 3. BATHROOM MIRROR (slim brushed-brass or matte-black pill/rounded frame + reflective glass)
  if (preset === 'bath_mirror') {
    const r = Math.min(wM, hM) * 0.48;
    const isRound = Math.abs(wM - hM) < 0.12;
    return (
      <group>
        {isRound ? (
          <>
            <mesh position={[0, hM / 2, 0]} rotation={[Math.PI / 2, 0, 0]} material={pal.brassBrushed} castShadow={cast}>
              <cylinderGeometry args={[r, r, 0.024, 36]} />
            </mesh>
            <mesh position={[0, hM / 2, 0.013]} material={pal.mirrorGlass}>
              <circleGeometry args={[r - 0.016, 36]} />
            </mesh>
          </>
        ) : (
          <>
            <RoundedBlock
              size={[wM, hM, 0.024]}
              radius={0.025}
              position={[0, hM / 2, 0]}
              material={pal.brassBrushed}
              castShadow={cast}
            />
            <mesh position={[0, hM / 2, 0.013]} material={pal.mirrorGlass}>
              <planeGeometry args={[wM - 0.03, hM - 0.03]} />
            </mesh>
          </>
        )}
      </group>
    );
  }

  // 4. SHOWER WALK-IN & SHOWER BOX (low stone tray, physical glass, curved shower arm + rain head)
  if (preset === 'shower_walkin' || preset === 'shower_box') {
    const isWalkIn = preset === 'shower_walkin';
    const glassW = isWalkIn ? wM * 0.64 : wM - 0.02;
    const trayH = 0.045;
    const headY = Math.min(2.08, hM - 0.05);
    return (
      <group>
        {/* Low matte stone shower tray */}
        <RoundedBlock
          size={[wM, trayH, dM]}
          radius={0.012}
          position={[0, trayH / 2, 0]}
          material={pal.travertine}
          castShadow={false}
          receiveShadow={cast}
        />
        {/* Linear stainless floor drain */}
        <mesh position={[0, trayH + 0.002, -dM / 2 + 0.14]} material={pal.matteBlack}>
          <boxGeometry args={[wM * 0.65, 0.004, 0.045]} />
        </mesh>
        {/* Curved overhead shower arm (TubeGeometry) + thin round rain showerhead */}
        <TubeMesh
          points={[
            [0, headY - 0.06, -dM / 2 + 0.02],
            [0, headY, -dM / 2 + 0.14],
            [0, headY - 0.01, -dM / 2 + 0.34],
            [0, headY - 0.06, -dM / 2 + 0.36],
          ]}
          radius={0.011}
          material={pal.matteBlack}
          castShadow={cast}
        />
        <mesh position={[0, headY - 0.07, -dM / 2 + 0.36]} material={pal.matteBlack} castShadow={cast}>
          <cylinderGeometry args={[0.13, 0.13, 0.014, 24]} />
        </mesh>
        {/* Thermostatic wall bar mixer */}
        <mesh position={[0, 1.05, -dM / 2 + 0.05]} rotation={[0, 0, Math.PI / 2]} material={pal.matteBlack}>
          <cylinderGeometry args={[0.018, 0.018, 0.24, 14]} />
        </mesh>
        {/* Clear Fresnel architectural glass panel(s) + slim matte-black profile */}
        {isWalkIn ? (
          <>
            <mesh position={[-wM / 2 + glassW / 2, trayH + (hM - trayH) / 2, dM / 2 - 0.015]} material={pal.glassClear}>
              <boxGeometry args={[glassW, hM - trayH, 0.012]} />
            </mesh>
            <mesh position={[-wM / 2 + glassW, hM - 0.03, 0]} material={pal.matteBlack}>
              <boxGeometry args={[0.016, 0.016, dM]} />
            </mesh>
          </>
        ) : (
          <>
            <mesh position={[0, trayH + (hM - trayH) / 2, dM / 2 - 0.012]} material={pal.glassClear}>
              <boxGeometry args={[glassW, hM - trayH, 0.012]} />
            </mesh>
            <mesh position={[wM / 2 - 0.012, trayH + (hM - trayH) / 2, 0]} material={pal.glassClear}>
              <boxGeometry args={[0.012, hM - trayH, dM - 0.02]} />
            </mesh>
            <mesh position={[wM / 2 - 0.012, hM - 0.015, dM / 2 - 0.012]} material={pal.matteBlack}>
              <boxGeometry args={[0.022, hM, 0.022]} />
            </mesh>
          </>
        )}
      </group>
    );
  }

  // 5. FREESTANDING OVAL BATHTUB + FLOOR-MOUNTED MIXER
  if (preset === 'bathtub' && tubOuterGeom && tubFloorGeom) {
    return (
      <group>
        <mesh geometry={tubOuterGeom} position={[0, 0.04, 0]} material={pal.ceramicSatin} castShadow={cast} receiveShadow={cast} />
        <mesh geometry={tubFloorGeom} position={[0, 0.0, 0]} material={pal.ceramicSatin} receiveShadow={cast} />
        {/* Floor-standing slender brushed-brass tub filler */}
        <TubeMesh
          points={[
            [0, 0, -dM / 2 - 0.06],
            [0, hM + 0.24, -dM / 2 - 0.06],
            [0, hM + 0.3, -dM / 2 + 0.06],
            [0, hM + 0.23, -dM / 2 + 0.14],
          ]}
          radius={0.014}
          material={pal.brassBrushed}
          castShadow={cast}
        />
      </group>
    );
  }

  // 6. TOWEL WARMER
  if (preset === 'towel_warmer') {
    const bars = Math.max(6, Math.min(16, Math.round(hM / 0.11)));
    return (
      <group>
        {[-wM / 2 + 0.02, wM / 2 - 0.02].map((sx, i) => (
          <mesh key={i} position={[sx, hM / 2, 0]} material={pal.matteBlack} castShadow={cast}>
            <cylinderGeometry args={[0.016, 0.016, hM, 12]} />
          </mesh>
        ))}
        {Array.from({ length: bars }).map((_, idx) => {
          const y = 0.09 + (idx / Math.max(1, bars - 1)) * (hM - 0.18);
          return (
            <mesh key={idx} position={[0, y, 0]} rotation={[0, 0, Math.PI / 2]} material={pal.matteBlack} castShadow={cast}>
              <cylinderGeometry args={[0.009, 0.009, wM - 0.04, 10]} />
            </mesh>
          );
        })}
      </group>
    );
  }

  // 7. WASHING MACHINE, DRYER, LAUNDRY TOWER (rounded shell + dark glass porthole ring + detergent drawer)
  if (preset === 'washing_machine' || preset === 'dryer' || preset === 'laundry_tower') {
    const isTower = preset === 'laundry_tower';
    const units = isTower ? [0, hM / 2] : [0];
    const unitH = isTower ? hM / 2 - 0.008 : hM;
    return (
      <group>
        {units.map((y0, idx) => {
          const portholeR = Math.min(wM, unitH) * 0.29;
          return (
            <group key={idx} position={[0, y0, 0]}>
              <RoundedBlock
                size={[wM, unitH, dM]}
                radius={0.018}
                position={[0, unitH / 2, 0]}
                material={pal.ceramicMatte}
                castShadow={cast}
                receiveShadow={cast}
              />
              {/* Top control fascia & detergent drawer line */}
              <RoundedBlock
                size={[wM - 0.024, unitH * 0.14, 0.012]}
                radius={0.005}
                position={[0, unitH * 0.9, dM / 2 + 0.004]}
                material={pal.matteBlack}
              />
              {/* Chrome dial */}
              <mesh position={[0, unitH * 0.9, dM / 2 + 0.016]} rotation={[Math.PI / 2, 0, 0]} material={pal.chromeSteel}>
                <cylinderGeometry args={[0.022, 0.022, 0.018, 16]} />
              </mesh>
              {/* Outer porthole bezel + dark tinted drum glass */}
              <mesh position={[0, unitH * 0.48, dM / 2 + 0.014]} rotation={[Math.PI / 2, 0, 0]} material={pal.matteBlack} castShadow={cast}>
                <torusGeometry args={[portholeR, 0.022, 12, 28]} />
              </mesh>
              <mesh position={[0, unitH * 0.48, dM / 2 + 0.01]} rotation={[Math.PI / 2, 0, 0]} material={pal.glassDark}>
                <cylinderGeometry args={[portholeR - 0.01, portholeR - 0.01, 0.018, 24]} />
              </mesh>
            </group>
          );
        })}
      </group>
    );
  }

  // 8. BEDS (Double / Queen / Single — upholstered bedframe, soft headboard, rounded mattress, draped duvet, angled pillows)
  if (preset === 'bed_double' || preset === 'bed_queen' || preset === 'bed_single') {
    const legH = 0.09;
    const frameH = 0.2;
    const mattressH = 0.22;
    const mattressTopY = legH + frameH + mattressH;
    const headDepth = 0.12;
    const isDouble = preset !== 'bed_single' || wM >= 1.25;

    return (
      <group>
        {/* 4 short turned oak feet */}
        {[
          [-wM / 2 + 0.09, -dM / 2 + 0.1],
          [wM / 2 - 0.09, -dM / 2 + 0.1],
          [-wM / 2 + 0.09, dM / 2 - 0.09],
          [wM / 2 - 0.09, dM / 2 - 0.09],
        ].map(([lx, lz], i) => (
          <mesh key={i} position={[lx!, legH / 2, lz!]} material={pal.oakNatural} castShadow={cast}>
            <cylinderGeometry args={[0.025, 0.016, legH, 12]} />
          </mesh>
        ))}
        {/* Upholstered bedframe surround */}
        <RoundedBlock
          size={[wM, frameH, dM - headDepth * 0.4]}
          radius={0.04}
          position={[0, legH + frameH / 2, headDepth * 0.2]}
          material={fabricMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Soft rounded headboard + subtle vertical oak accent slats */}
        <RoundedBlock
          size={[wM + 0.06, Math.max(0.82, hM), headDepth]}
          radius={0.05}
          position={[0, Math.max(0.82, hM) / 2, -dM / 2 + headDepth / 2]}
          material={pal.boucleSand}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Plush beveled ecru mattress */}
        <RoundedBlock
          size={[wM - 0.08, mattressH, dM - headDepth - 0.08]}
          radius={0.055}
          position={[0, legH + frameH + mattressH / 2 - 0.03, headDepth / 2]}
          material={pal.linenEcru}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Draped folded duvet covering lower 68% of bed */}
        <RoundedBlock
          size={[wM + 0.03, mattressH * 0.85, (dM - headDepth) * 0.66]}
          radius={0.065}
          position={[0, legH + frameH + mattressH * 0.56, headDepth / 2 + (dM - headDepth) * 0.16]}
          material={pal.boucleSand}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Soft angled pillows */}
        {(isDouble ? [-wM * 0.23, wM * 0.23] : [0]).map((px, i) => (
          <group key={i}>
            <RoundedBlock
              size={[isDouble ? wM * 0.39 : wM * 0.64, 0.14, 0.36]}
              radius={0.055}
              position={[px, mattressTopY + 0.05, -dM / 2 + headDepth + 0.23]}
              rotation={[-0.24, 0, 0]}
              material={pal.linenEcru}
              castShadow={cast}
              receiveShadow={cast}
            />
            <RoundedBlock
              size={[isDouble ? wM * 0.28 : wM * 0.42, 0.12, 0.22]}
              radius={0.045}
              position={[px, mattressTopY + 0.04, -dM / 2 + headDepth + 0.44]}
              rotation={[-0.36, i === 0 ? 0.08 : -0.08, 0]}
              material={pal.terracotta}
              castShadow={cast}
            />
          </group>
        ))}
      </group>
    );
  }

  // 9. BUNK BED
  if (preset === 'bed_bunk') {
    const postR = 0.026;
    const lx = wM / 2 - 0.04;
    const lz = dM / 2 - 0.04;
    const lowerY = 0.34;
    const upperY = Math.max(1.08, hM - 0.38);
    return (
      <group>
        {[
          [-lx, -lz],
          [lx, -lz],
          [-lx, lz],
          [lx, lz],
        ].map(([x, z], i) => (
          <mesh key={i} position={[x!, hM / 2, z!]} material={pal.oakNatural} castShadow={cast}>
            <cylinderGeometry args={[postR, postR, hM, 14]} />
          </mesh>
        ))}
        {[lowerY, upperY].map((y, idx) => (
          <group key={idx}>
            <RoundedBlock
              size={[wM - 0.06, 0.18, dM - 0.06]}
              radius={0.045}
              position={[0, y, 0]}
              material={pal.linenEcru}
              castShadow={cast}
              receiveShadow={cast}
            />
            <RoundedBlock
              size={[wM * 0.62, 0.1, 0.3]}
              radius={0.04}
              position={[0, y + 0.12, -dM / 2 + 0.25]}
              rotation={[-0.2, 0, 0]}
              material={pal.boucleSand}
              castShadow={cast}
            />
          </group>
        ))}
        {/* Upper safety rail */}
        <RoundedBlock
          size={[0.028, 0.14, dM * 0.66]}
          radius={0.01}
          position={[wM / 2 - 0.02, upperY + 0.2, -0.14]}
          material={pal.oakNatural}
          castShadow={cast}
        />
      </group>
    );
  }

  // 10. NIGHTSTAND / DRESSER / ENTRY SHOE CABINET / BATH TALL CABINET
  if (
    preset === 'nightstand' ||
    preset === 'dresser' ||
    preset === 'entry_shoe_cabinet' ||
    preset === 'bath_tall_cabinet'
  ) {
    const legH = preset === 'bath_tall_cabinet' ? 0.08 : 0.14;
    const bodyH = Math.max(0.24, hM - legH);
    const drawers = preset === 'nightstand' ? 2 : preset === 'bath_tall_cabinet' ? 1 : Math.max(3, Math.min(5, Math.round(bodyH / 0.22)));
    const drawerH = (bodyH - 0.03) / drawers;

    return (
      <group>
        {[
          [-wM / 2 + 0.06, -dM / 2 + 0.06],
          [wM / 2 - 0.06, -dM / 2 + 0.06],
          [-wM / 2 + 0.06, dM / 2 - 0.06],
          [wM / 2 - 0.06, dM / 2 - 0.06],
        ].map(([lx, lz], i) => (
          <mesh key={i} position={[lx!, legH / 2, lz!]} material={pal.oakNatural} castShadow={cast}>
            <cylinderGeometry args={[0.018, 0.012, legH, 12]} />
          </mesh>
        ))}
        <RoundedBlock
          size={[wM, bodyH, dM]}
          radius={0.024}
          position={[0, legH + bodyH / 2, 0]}
          material={cabinetMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {Array.from({ length: drawers }).map((_, idx) => {
          const cy = legH + 0.015 + drawerH / 2 + idx * drawerH;
          return (
            <group key={idx}>
              <RoundedBlock
                size={[wM - 0.04, drawerH - 0.012, 0.018]}
                radius={0.008}
                position={[0, cy, dM / 2 + 0.004]}
                material={cabinetMat}
                castShadow={cast}
              />
              <mesh position={[0, cy + drawerH * 0.14, dM / 2 + 0.018]} material={pal.brassBrushed}>
                <boxGeometry args={[Math.min(0.14, wM * 0.3), 0.01, 0.014]} />
              </mesh>
            </group>
          );
        })}
      </group>
    );
  }

  // 11. WARDROBES (Hinged & Sliding — separate beveled door leaves + slim shadow grooves + tall minimal handles)
  if (preset === 'wardrobe_hinged' || preset === 'wardrobe_sliding') {
    const isSliding = preset === 'wardrobe_sliding';
    const plinthH = 0.06;
    const bodyH = Math.max(0.6, hM - plinthH);
    const doorCount = isSliding
      ? Math.max(2, Math.min(3, Math.round(wM / 0.95)))
      : Math.max(2, Math.min(6, Math.round(wM / 0.52)));
    const gap = 0.008;
    const doorW = (wM - gap * (doorCount + 1)) / doorCount;

    return (
      <group>
        <mesh position={[0, plinthH / 2, -0.02]} material={pal.walnutWarm} receiveShadow={cast}>
          <boxGeometry args={[wM - 0.02, plinthH, dM - 0.04]} />
        </mesh>
        <RoundedBlock
          size={[wM, bodyH, dM - 0.026]}
          radius={0.01}
          position={[0, plinthH + bodyH / 2, -0.013]}
          material={paintedCabinetMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {Array.from({ length: doorCount }).map((_, idx) => {
          const cx = -wM / 2 + gap + doorW / 2 + idx * (doorW + gap);
          const zOff = isSliding && idx % 2 === 1 ? 0.014 : 0;
          const handleX = isSliding
            ? cx + (idx === 0 ? -doorW * 0.42 : doorW * 0.42)
            : cx + (idx % 2 === 0 ? doorW * 0.4 : -doorW * 0.4);
          return (
            <group key={idx}>
              <RoundedBlock
                size={[doorW, bodyH - 0.016, 0.022]}
                radius={0.006}
                position={[cx, plinthH + bodyH / 2, dM / 2 - 0.012 + zOff]}
                material={paintedCabinetMat}
                castShadow={cast}
                receiveShadow={cast}
              />
              {/* Long minimal architectural brass pull */}
              <mesh
                position={[handleX, plinthH + bodyH * 0.46, dM / 2 + 0.008 + zOff]}
                material={pal.brassBrushed}
                castShadow={cast}
              >
                <boxGeometry args={[0.01, Math.min(0.62, bodyH * 0.28), 0.016]} />
              </mesh>
            </group>
          );
        })}
      </group>
    );
  }

  // 12. DESKS & PC WORKSTATION
  if (preset === 'desk' || preset === 'desk_l' || preset === 'pc_workstation') {
    const topH = 0.036;
    const deskY = preset === 'pc_workstation' ? 0.74 : hM;
    const legH = Math.max(0.4, deskY - topH);
    const lx = Math.max(0.15, wM / 2 - 0.09);
    const lz = Math.max(0.12, dM / 2 - 0.08);
    return (
      <group>
        <RoundedBlock
          size={[wM, topH, dM]}
          radius={0.014}
          position={[0, deskY - topH / 2, 0]}
          material={cabinetMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {[
          [-lx, -lz],
          [lx, -lz],
          [-lx, lz],
          [lx, lz],
        ].map(([x, z], i) => (
          <mesh key={i} position={[x!, legH / 2, z!]} material={pal.matteBlack} castShadow={cast}>
            <cylinderGeometry args={[0.02, 0.014, legH, 12]} />
          </mesh>
        ))}
        {preset === 'pc_workstation' && (
          <group>
            {/* Ultra-slim widescreen monitor on slender anodized stand */}
            <mesh position={[0, deskY + 0.008, -dM * 0.22]} material={pal.matteBlack}>
              <boxGeometry args={[0.22, 0.012, 0.14]} />
            </mesh>
            <mesh position={[0, deskY + 0.12, -dM * 0.25]} material={pal.matteBlack} castShadow={cast}>
              <boxGeometry args={[0.036, 0.22, 0.02]} />
            </mesh>
            <RoundedBlock
              size={[Math.min(0.68, wM * 0.56), 0.38, 0.018]}
              radius={0.006}
              position={[0, deskY + 0.3, -dM * 0.22]}
              material={pal.matteBlack}
              castShadow={cast}
            />
            <mesh position={[0, deskY + 0.3, -dM * 0.22 + 0.01]} material={pal.oledScreen}>
              <planeGeometry args={[Math.min(0.66, wM * 0.54), 0.355]} />
            </mesh>
            {/* Slim aluminum keyboard & mouse */}
            <RoundedBlock
              size={[0.34, 0.01, 0.12]}
              radius={0.004}
              position={[-0.04, deskY + 0.006, dM * 0.14]}
              material={pal.chromeSteel}
            />
            <RoundedBlock
              size={[0.06, 0.022, 0.1]}
              radius={0.01}
              position={[0.2, deskY + 0.011, dM * 0.14]}
              material={pal.matteBlack}
            />
          </group>
        )}
      </group>
    );
  }

  return null;
}
