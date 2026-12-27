import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { CM_TO_M, toWorld3D } from '@/engine/wallExtrusion';
import type { Staircase, StairFlight, StairLanding } from '@/types/project';

function LandingMesh3D({
  landing,
  opacity,
  transparent,
  wireframe,
}: {
  landing: StairLanding;
  opacity: number;
  transparent: boolean;
  wireframe: boolean;
}) {
  const slabThickM = 0.16;
  const treadThickM = 0.035;

  const { slabGeom, treadGeom } = useMemo(() => {
    if (landing.points.length < 3) return { slabGeom: null, treadGeom: null };
    const shape = new THREE.Shape();
    const p0 = landing.points[0]!;
    shape.moveTo(p0.x * CM_TO_M, -p0.y * CM_TO_M);
    for (let i = 1; i < landing.points.length; i++) {
      const p = landing.points[i]!;
      shape.lineTo(p.x * CM_TO_M, -p.y * CM_TO_M);
    }
    shape.closePath();

    const slab = new THREE.ExtrudeGeometry(shape, {
      depth: slabThickM,
      bevelEnabled: false,
      curveSegments: 1,
    });
    const tread = new THREE.ExtrudeGeometry(shape, {
      depth: treadThickM,
      bevelEnabled: false,
      curveSegments: 1,
    });
    slab.computeVertexNormals();
    tread.computeVertexNormals();
    return { slabGeom: slab, treadGeom: tread };
  }, [landing.points]);

  useEffect(() => {
    return () => {
      slabGeom?.dispose();
      treadGeom?.dispose();
    };
  }, [slabGeom, treadGeom]);

  if (!slabGeom || !treadGeom) return null;
  const topY = landing.elevationCm * CM_TO_M;

  return (
    <group>
      {/* Concrete structural landing underside */}
      <mesh
        geometry={slabGeom}
        position={[0, topY - treadThickM - slabThickM, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        castShadow={!transparent}
        receiveShadow={!transparent}
      >
        <meshStandardMaterial
          color="#D5D2C9"
          roughness={0.88}
          transparent={transparent}
          opacity={opacity}
          depthWrite={!transparent}
          wireframe={wireframe}
        />
      </mesh>
      {/* Warm oak top finish */}
      <mesh
        geometry={treadGeom}
        position={[0, topY - treadThickM, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        castShadow={!transparent}
        receiveShadow={!transparent}
      >
        <meshStandardMaterial
          color="#C2A37E"
          roughness={0.76}
          transparent={transparent}
          opacity={opacity}
          depthWrite={!transparent}
          wireframe={wireframe}
        />
      </mesh>
    </group>
  );
}

function FlightMesh3D({
  flight,
  opacity,
  transparent,
  wireframe,
}: {
  flight: StairFlight;
  opacity: number;
  transparent: boolean;
  wireframe: boolean;
}) {
  const dxCm = flight.end.x - flight.start.x;
  const dyCm = flight.end.y - flight.start.y;
  const runCm = Math.hypot(dxCm, dyCm);
  const riseCm = flight.endElevationCm - flight.startElevationCm;
  if (runCm < 20 || riseCm < 10 || flight.risers < 1) return null;

  const angle2D = Math.atan2(dyCm, dxCm);
  const widthM = flight.widthCm * CM_TO_M;
  const risers = flight.risers;
  // Last riser steps onto the upper landing/floor, so horizontal treads = risers - 1
  const treadCount = Math.max(1, risers - 1);
  const treadDepthM = (runCm / treadCount) * CM_TO_M;
  const riserHeightM = (riseCm / risers) * CM_TO_M;
  const startY = flight.startElevationCm * CM_TO_M;
  const treadCapThickM = 0.036;
  const waistDropM = 0.16;

  // Build sloped concrete stair profile as a single crisp ExtrudeGeometry along widthM
  const { concreteGeom, handrailGeom } = useMemo(() => {
    const shape = new THREE.Shape();
    const runM = runCm * CM_TO_M;
    const riseM = riseCm * CM_TO_M;

    // Trace stepped top edge (up to risers - 1 treads)
    shape.moveTo(0, 0);
    for (let i = 0; i < treadCount; i++) {
      const yStep = (i + 1) * riserHeightM - treadCapThickM;
      const x0 = i * treadDepthM;
      const x1 = (i + 1) * treadDepthM;
      shape.lineTo(x0, Math.max(0, yStep));
      shape.lineTo(x1, Math.max(0, yStep));
    }
    // Final rise & underside waist slab back to start
    const topUnderY = Math.max(0.05, riseM - riserHeightM - waistDropM);
    shape.lineTo(runM, topUnderY);
    shape.lineTo(Math.min(runM, treadDepthM * 0.7), 0);
    shape.closePath();

    const cg = new THREE.ExtrudeGeometry(shape, {
      depth: widthM,
      bevelEnabled: false,
      curveSegments: 1,
    });
    cg.translate(0, 0, -widthM / 2);
    cg.computeVertexNormals();

    // Minimalist Braun/CAD tubular handrail along flight slope (offset to inner side)
    const slopeLen = Math.hypot(runM, riseM);
    const hg = new THREE.BoxGeometry(slopeLen, 0.036, 0.036);

    return { concreteGeom: cg, handrailGeom: hg };
  }, [runCm, riseCm, treadCount, treadDepthM, riserHeightM, widthM]);

  useEffect(() => {
    return () => {
      concreteGeom.dispose();
      handrailGeom.dispose();
    };
  }, [concreteGeom, handrailGeom]);

  const runM = runCm * CM_TO_M;
  const riseM = riseCm * CM_TO_M;
  const slopeAngle = Math.atan2(riseM, runM);
  const origin3D = toWorld3D(flight.start.x, flight.start.y, flight.startElevationCm);
  const railZ = widthM / 2 - 0.04; // Inner open stairwell edge of both U-stair flights

  return (
    <group position={origin3D} rotation={[0, -angle2D, 0]}>
      {/* Structural concrete stepped flight */}
      <mesh
        geometry={concreteGeom}
        castShadow={!transparent}
        receiveShadow={!transparent}
      >
        <meshStandardMaterial
          color="#D5D2C9"
          roughness={0.88}
          transparent={transparent}
          opacity={opacity}
          depthWrite={!transparent}
          wireframe={wireframe}
        />
      </mesh>

      {/* Warm oak wooden tread caps with subtle nosing */}
      {Array.from({ length: treadCount }).map((_, i) => {
        const stepTopY = (i + 1) * riserHeightM;
        const stepCenterX = (i + 0.5) * treadDepthM - 0.008;
        return (
          <mesh
            key={i}
            position={[stepCenterX, stepTopY - treadCapThickM / 2, 0]}
            castShadow={!transparent}
            receiveShadow={!transparent}
          >
            <boxGeometry args={[treadDepthM + 0.02, treadCapThickM, widthM + 0.01]} />
            <meshStandardMaterial
              color="#C2A37E"
              roughness={0.76}
              transparent={transparent}
              opacity={opacity}
              depthWrite={!transparent}
              wireframe={wireframe}
            />
          </mesh>
        );
      })}

      {/* Minimalist anthracite handrail & vertical posts */}
      <mesh
        geometry={handrailGeom}
        position={[runM / 2, riseM / 2 + 0.92, railZ]}
        rotation={[0, 0, slopeAngle]}
        castShadow={!transparent}
      >
        <meshStandardMaterial
          color="#373A36"
          roughness={0.5}
          metalness={0.25}
          transparent={transparent}
          opacity={opacity}
        />
      </mesh>
      {[0.08, 0.5, 0.92].map((frac, idx) => {
        const px = runM * frac;
        const py = riseM * frac;
        return (
          <mesh key={idx} position={[px, py + 0.46, railZ]}>
            <boxGeometry args={[0.024, 0.92, 0.024]} />
            <meshStandardMaterial
              color="#52544F"
              roughness={0.5}
              metalness={0.25}
              transparent={transparent}
              opacity={opacity}
            />
          </mesh>
        );
      })}

      {/* Keep startY referenced cleanly for future floor-offset extensions */}
      {startY < -999 && null}
    </group>
  );
}

export function Staircase3D({
  stair,
  layerOpacity,
  xrayEnabled,
  xrayOpacity,
  xrayWireframe,
}: {
  stair: Staircase;
  layerOpacity: number;
  xrayEnabled: boolean;
  xrayOpacity: number;
  xrayWireframe: boolean;
}) {
  const effectiveOpacity = xrayEnabled
    ? Math.max(0.22, xrayOpacity * layerOpacity)
    : layerOpacity;
  const isTransparent = xrayEnabled || effectiveOpacity < 0.99;

  return (
    <group>
      {stair.landings.map((landing, idx) => (
        <LandingMesh3D
          key={`${stair.id}_land_${idx}`}
          landing={landing}
          opacity={effectiveOpacity}
          transparent={isTransparent}
          wireframe={xrayEnabled && xrayWireframe}
        />
      ))}

      {stair.flights.map((flight, idx) => (
        <FlightMesh3D
          key={`${stair.id}_fl_${idx}`}
          flight={flight}
          opacity={effectiveOpacity}
          transparent={isTransparent}
          wireframe={xrayEnabled && xrayWireframe}
        />
      ))}

      {/* Upper-floor stairwell safety guardrail (parapetto vetro + corrimano antracite) */}
      {(stair.guardrailsUpper ?? []).map((rail, idx) => {
        const dx = rail.end.x - rail.start.x;
        const dy = rail.end.y - rail.start.y;
        const lenM = Math.hypot(dx, dy) * CM_TO_M;
        if (lenM < 0.1) return null;
        const angle = Math.atan2(dy, dx);
        const mx = ((rail.start.x + rail.end.x) / 2) * CM_TO_M;
        const mz = ((rail.start.y + rail.end.y) / 2) * CM_TO_M;
        const baseY = stair.totalRiseCm * CM_TO_M;
        const railH = 1.0;

        return (
          <group
            key={`${stair.id}_guard_${idx}`}
            position={[mx, baseY, mz]}
            rotation={[0, -angle, 0]}
          >
            {/* Top anthracite handrail */}
            <mesh position={[0, railH, 0]}>
              <boxGeometry args={[lenM, 0.04, 0.04]} />
              <meshStandardMaterial color="#373A36" roughness={0.45} metalness={0.3} />
            </mesh>
            {/* Translucent safety glass panel */}
            <mesh position={[0, railH / 2, 0]}>
              <boxGeometry args={[lenM - 0.04, railH - 0.06, 0.016]} />
              <meshStandardMaterial
                color="#BAE6FD"
                roughness={0.15}
                transparent
                opacity={0.28 * effectiveOpacity}
                depthWrite={false}
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}
