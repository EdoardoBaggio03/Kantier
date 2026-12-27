import { useMemo } from 'react';
import { RoundedBlock, TubeMesh } from './organicGeometry';
import { getOrganicPalette, getTintedOrganicCabinet } from './organicMaterials';
import type { OrganicPieceProps } from './LivingOrganic3D';

/**
 * Sculpted Organic Natural Kitchen cabinetry & appliances:
 * Beveled fronts, recessed toe-kick plinth, matte travertine/stone worktop,
 * recessed sink with curved gooseneck faucet (TubeGeometry), induction glass hob,
 * dark-glass oven with brushed-brass/black handle, split-door fridge, hood.
 */
export function KitchenOrganic3D({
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
  const frontMat = useMemo(
    () =>
      selected
        ? getTintedOrganicCabinet('#93C5FD', opacity)
        : getTintedOrganicCabinet(color === '#E5E7EB' ? '#EAE5DC' : color, opacity),
    [selected, color, opacity],
  );
  const worktopMat = pal.travertine;
  const toeKickH = Math.min(0.11, hM * 0.13);
  const worktopH = 0.032;
  const cabinetH = Math.max(0.2, hM - toeKickH - worktopH);
  const doors = Math.max(1, Math.min(3, Math.round(wM / 0.55)));

  // 1. WALL UNIT (pensile)
  if (preset === 'kitchen_wall_unit') {
    return (
      <group>
        <RoundedBlock
          size={[wM, hM, dM - 0.02]}
          radius={0.01}
          position={[0, hM / 2, -0.01]}
          material={frontMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {Array.from({ length: doors }).map((_, i) => {
          const dw = (wM - 0.008 * (doors + 1)) / doors;
          const cx = -wM / 2 + 0.008 + dw / 2 + i * (dw + 0.008);
          return (
            <RoundedBlock
              key={i}
              size={[dw, hM - 0.014, 0.02]}
              radius={0.006}
              position={[cx, hM / 2, dM / 2 - 0.01]}
              material={frontMat}
              castShadow={cast}
              receiveShadow={cast}
            />
          );
        })}
      </group>
    );
  }

  // 2. KITCHEN HOOD
  if (preset === 'kitchen_hood') {
    const canopyH = Math.min(0.14, hM * 0.3);
    const flueH = Math.max(0.2, hM - canopyH);
    return (
      <group>
        <RoundedBlock
          size={[wM, canopyH, dM]}
          radius={0.012}
          position={[0, canopyH / 2, 0]}
          material={pal.ceramicMatte}
          castShadow={cast}
          receiveShadow={cast}
        />
        <RoundedBlock
          size={[wM * 0.34, flueH, dM * 0.48]}
          radius={0.01}
          position={[0, canopyH + flueH / 2, -dM * 0.22]}
          material={pal.ceramicMatte}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Recessed matte-black grease filter panel underneath */}
        <mesh position={[0, 0.004, 0]} material={pal.matteBlack}>
          <boxGeometry args={[wM * 0.78, 0.008, dM * 0.7]} />
        </mesh>
      </group>
    );
  }

  // 3. FRIDGE (split doors + subtle recessed handle channel)
  if (preset === 'kitchen_fridge') {
    const freezerH = hM * 0.33;
    const fridgeH = hM - freezerH - 0.025;
    return (
      <group>
        <RoundedBlock
          size={[wM, hM, dM - 0.03]}
          radius={0.014}
          position={[0, hM / 2, -0.015]}
          material={pal.ceramicMatte}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Lower freezer door */}
        <RoundedBlock
          size={[wM - 0.012, freezerH - 0.01, 0.032]}
          radius={0.009}
          position={[0, freezerH / 2 + 0.005, dM / 2 - 0.016]}
          material={frontMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Upper fridge door */}
        <RoundedBlock
          size={[wM - 0.012, fridgeH - 0.01, 0.032]}
          radius={0.009}
          position={[0, freezerH + 0.02 + fridgeH / 2, dM / 2 - 0.016]}
          material={frontMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {/* Recessed shadow groove & vertical brushed-brass handle */}
        <mesh position={[0, freezerH + 0.01, dM / 2 - 0.012]} material={pal.matteBlack}>
          <boxGeometry args={[wM - 0.02, 0.016, 0.02]} />
        </mesh>
        <mesh position={[-wM / 2 + 0.05, freezerH + 0.28, dM / 2 + 0.012]} material={pal.brassBrushed} castShadow={cast}>
          <boxGeometry args={[0.012, 0.32, 0.018]} />
        </mesh>
      </group>
    );
  }

  // 4. OVEN (base or tall column)
  if (preset === 'kitchen_oven') {
    const isTall = hM >= 1.5;
    const ovenY = isTall ? 1.05 : toeKickH + cabinetH * 0.5;
    const ovenH = Math.min(0.58, isTall ? 0.58 : cabinetH * 0.88);
    return (
      <group>
        {/* Recessed toe-kick */}
        <mesh position={[0, toeKickH / 2, -0.03]} material={pal.matteBlack} receiveShadow={cast}>
          <boxGeometry args={[wM - 0.01, toeKickH, dM - 0.06]} />
        </mesh>
        <RoundedBlock
          size={[wM, hM - toeKickH - (isTall ? 0 : worktopH), dM]}
          radius={0.01}
          position={[0, toeKickH + (hM - toeKickH - (isTall ? 0 : worktopH)) / 2, 0]}
          material={frontMat}
          castShadow={cast}
          receiveShadow={cast}
        />
        {!isTall && (
          <RoundedBlock
            size={[wM + 0.006, worktopH, dM + 0.014]}
            radius={0.007}
            position={[0, hM - worktopH / 2, 0.007]}
            material={worktopMat}
            castShadow={cast}
            receiveShadow={cast}
          />
        )}
        {/* Dark glass oven cavity door + brushed brass bar handle */}
        <RoundedBlock
          size={[wM - 0.03, ovenH, 0.022]}
          radius={0.008}
          position={[0, ovenY, dM / 2 + 0.008]}
          material={pal.glassDark}
          castShadow={cast}
        />
        <mesh position={[0, ovenY + ovenH * 0.36, dM / 2 + 0.03]} material={pal.brassBrushed} castShadow={cast}>
          <boxGeometry args={[wM * 0.72, 0.016, 0.018]} />
        </mesh>
        {isTall && (
          <RoundedBlock
            size={[wM - 0.03, 0.36, 0.022]}
            radius={0.008}
            position={[0, 1.56, dM / 2 + 0.008]}
            material={pal.glassDark}
            castShadow={cast}
          />
        )}
      </group>
    );
  }

  // 5. BASE CABINETS, CORNER, ISLAND, DISHWASHER, HOB, SINK
  const isSink = preset === 'kitchen_sink';
  const isHob = preset === 'kitchen_hob';
  const isIsland = preset === 'kitchen_island';

  return (
    <group>
      {/* Recessed dark toe-kick plinth */}
      <mesh
        position={[0, toeKickH / 2, isIsland ? 0 : -0.028]}
        material={pal.matteBlack}
        receiveShadow={cast}
      >
        <boxGeometry args={[wM - 0.04, toeKickH, dM - (isIsland ? 0.08 : 0.056)]} />
      </mesh>
      {/* Cabinet carcass */}
      <RoundedBlock
        size={[wM, cabinetH, dM - 0.02]}
        radius={0.008}
        position={[0, toeKickH + cabinetH / 2, -0.01]}
        material={frontMat}
        castShadow={cast}
        receiveShadow={cast}
      />
      {/* Beveled door/drawer fronts with clean shadow reveals */}
      {Array.from({ length: doors }).map((_, i) => {
        const dw = (wM - 0.008 * (doors + 1)) / doors;
        const cx = -wM / 2 + 0.008 + dw / 2 + i * (dw + 0.008);
        return (
          <group key={i}>
            <RoundedBlock
              size={[dw, cabinetH - 0.012, 0.02]}
              radius={0.006}
              position={[cx, toeKickH + cabinetH / 2, dM / 2 - 0.01]}
              material={frontMat}
              castShadow={cast}
              receiveShadow={cast}
            />
            <mesh
              position={[cx, toeKickH + cabinetH - 0.045, dM / 2 + 0.008]}
              material={pal.brassBrushed}
              castShadow={cast}
            >
              <boxGeometry args={[Math.min(0.14, dw * 0.42), 0.01, 0.014]} />
            </mesh>
          </group>
        );
      })}
      {/* Matte travertine / natural stone worktop */}
      <RoundedBlock
        size={[wM + 0.006, worktopH, dM + 0.016]}
        radius={0.007}
        position={[0, hM - worktopH / 2, isIsland ? 0 : 0.008]}
        material={worktopMat}
        castShadow={cast}
        receiveShadow={cast}
      />

      {/* Induction ceramic-glass hob */}
      {isHob && (
        <group>
          <RoundedBlock
            size={[Math.min(wM * 0.84, 0.78), 0.012, Math.min(dM * 0.82, 0.52)]}
            radius={0.004}
            position={[0, hM + 0.005, 0]}
            material={pal.glassDark}
            castShadow={false}
          />
          {[
            [-0.16, -0.11, 0.082],
            [0.16, -0.11, 0.095],
            [-0.16, 0.11, 0.095],
            [0.16, 0.11, 0.075],
          ].map(([bx, bz, br], idx) => (
            <mesh
              key={idx}
              position={[bx! * Math.min(1, wM / 0.75), hM + 0.012, bz!]}
              rotation={[-Math.PI / 2, 0, 0]}
              material={pal.chromeSteel}
            >
              <ringGeometry args={[br! * 0.84, br!, 24]} />
            </mesh>
          ))}
        </group>
      )}

      {/* Recessed stainless/stone sink basin + curved gooseneck brass faucet (TubeGeometry) */}
      {isSink && (
        <group>
          <RoundedBlock
            size={[Math.min(wM * 0.68, 0.64), 0.014, Math.min(dM * 0.66, 0.44)]}
            radius={0.006}
            position={[0, hM + 0.002, 0.02]}
            material={pal.chromeSteel}
            receiveShadow={cast}
          />
          <RoundedBlock
            size={[Math.min(wM * 0.58, 0.54), 0.01, Math.min(dM * 0.54, 0.36)]}
            radius={0.005}
            position={[0, hM + 0.007, 0.02]}
            material={pal.matteBlack}
          />
          {/* Faucet escutcheon base */}
          <mesh position={[0, hM + 0.015, -dM * 0.34]} material={pal.brassBrushed} castShadow={cast}>
            <cylinderGeometry args={[0.022, 0.024, 0.03, 14]} />
          </mesh>
          {/* Curved gooseneck spout */}
          <TubeMesh
            points={[
              [0, hM + 0.02, -dM * 0.34],
              [0, hM + 0.22, -dM * 0.34],
              [0, hM + 0.3, -dM * 0.25],
              [0, hM + 0.28, -dM * 0.14],
              [0, hM + 0.2, -dM * 0.12],
            ]}
            radius={0.01}
            material={pal.brassBrushed}
            castShadow={cast}
          />
        </group>
      )}
    </group>
  );
}
