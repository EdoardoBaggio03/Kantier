import { Component, memo, useEffect, useMemo, useRef } from 'react';
import type { MutableRefObject, ReactNode } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import { EffectComposer, N8AO, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import type { EffectComposer as EffectComposerImpl } from 'postprocessing';
import { CM_TO_M } from '@/engine/wallExtrusion';
import { clearPbrTextureCache, setPbrMaxAnisotropy } from '@/engine/pbrMaterials';
import type { FloorLevel } from '@/types/project';
import type { RenderQuality3D } from '@/types/tools';

const NOOP_RAYCAST = () => {};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

const _colorA = new THREE.Color();
const _colorB = new THREE.Color();
function lerpColorHex(hexA: string, hexB: string, t: number): string {
  _colorA.set(hexA);
  _colorB.set(hexB);
  _colorA.lerp(_colorB, clamp01(t));
  return `#${_colorA.getHexString()}`;
}

export interface SunAtmosphereState {
  sunDir: [number, number, number];
  sunPosition: [number, number, number];
  lightPosition: [number, number, number];
  lightColor: string;
  lightIntensity: number;
  fillPosition: [number, number, number];
  fillIntensity: number;
  fillColor: string;
  ambientIntensity: number;
  ambientColor: string;
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  zenithColor: string;
  midSkyColor: string;
  horizonColor: string;
  groundHazeColor: string;
  sunGlowColor: string;
  fogColor: string;
  fogDensity: number;
  turbidity: number;
  rayleigh: number;
  exposure: number;
  envIntensity: number;
  skyLightformerColor: string;
  sunLightformerColor: string;
  groundLightformerColor: string;
  goldenFactor: number;
  nightFactor: number;
  sunVisible: number;
  /** Multiplier for indoor warm light_point fixtures (gentle by day, rich at dusk/night). */
  indoorLightBoost: number;
  isNight: boolean;
}

/**
 * Physical architectural sun & sky model calibrated for clean studio rendering
 * (crisp whites at midday, warm golden hour, soft cool moonlight at night).
 */
export function computeSunAtmosphere(
  hours: number,
  cx: number,
  cz: number,
): SunAtmosphereState {
  const h = Math.max(6, Math.min(21.5, hours));
  const dayProgress = (h - 6) / 13.75; // 0 at 06:00, ~0.51 at 13:00, 1.0 at 19:45
  const clampedDay = clamp01(dayProgress);

  // Sweep East (+X) -> South (+Z) -> West (-X) -> twilight WNW
  const azimuthRad =
    -Math.PI * 0.48 + Math.min(1.12, Math.max(0, dayProgress)) * Math.PI * 0.96;
  const rawElevDeg =
    h <= 19.75
      ? Math.sin(clampedDay * Math.PI) * 60
      : lerp(0, -7, clamp01((h - 19.75) / 1.75));
  const elevRad = (Math.max(-7, rawElevDeg) * Math.PI) / 180;

  const cosElev = Math.cos(elevRad);
  const sunX = Math.sin(azimuthRad) * cosElev * -1; // +X morning, -X evening
  const sunY = Math.sin(elevRad);
  const sunZ = Math.cos(azimuthRad) * cosElev; // +Z South midday
  const sunDir: [number, number, number] = [sunX, sunY, sunZ];

  const skyRadius = 120;
  const sunPosition: [number, number, number] = [
    cx + sunX * skyRadius,
    sunY * skyRadius,
    cz + sunZ * skyRadius,
  ];

  const goldenDawn = 1 - clamp01((h - 6.0) / 2.3);
  const goldenDusk = clamp01((h - 17.25) / 2.2) * (1 - clamp01((h - 19.8) / 0.85));
  const goldenFactor = Math.max(goldenDawn, goldenDusk);
  const nightFactor = clamp01((h - 19.25) / 1.15);
  const noonFactor = clamp01(Math.sin(clampedDay * Math.PI));
  const sunVisible = clamp01((rawElevDeg + 2.5) / 6.0) * (1 - nightFactor * 0.9);

  // Keep directional shadow caster safely above horizon; smoothly transition to moonlight at night
  const sunLightDist = 32;
  const clampedLightElev = Math.max(0.2, elevRad);
  const lightPosition: [number, number, number] =
    nightFactor > 0.65
      ? [cx - 14, 20, cz + 14]
      : [
          cx + Math.sin(azimuthRad) * Math.cos(clampedLightElev) * -1 * sunLightDist,
          Math.max(6.5, Math.sin(clampedLightElev) * sunLightDist),
          cz + Math.cos(azimuthRad) * Math.cos(clampedLightElev) * sunLightDist,
        ];

  const fillPosition: [number, number, number] = [
    cx - sunX * 18,
    14,
    cz - sunZ * 18,
  ];

  // Physical sun color temperature: neutral crisp daylight at noon, warm amber at dawn/dusk, cool lunar at night
  let lightColor = lerpColorHex('#FFF5E6', '#FFFDF9', noonFactor);
  lightColor = lerpColorHex(lightColor, '#FFA758', goldenFactor * 0.85);
  lightColor = lerpColorHex(lightColor, '#7E9FD6', nightFactor);

  const daySunIntensity = lerp(1.65, 2.35, noonFactor);
  const lightIntensity = lerp(
    lerp(daySunIntensity, 1.45, goldenFactor * 0.55),
    0.22,
    nightFactor,
  );

  const fillIntensity = lerp(lerp(0.32, 0.2, goldenFactor * 0.5), 0.08, nightFactor);
  const fillColor = lerpColorHex('#D8E8FA', '#3E5782', nightFactor);

  const ambientIntensity = lerp(lerp(0.18, 0.14, goldenFactor * 0.4), 0.06, nightFactor);
  const ambientColor = lerpColorHex(
    lerpColorHex('#F4F6FA', '#F7D7BC', goldenFactor * 0.55),
    '#1F2D47',
    nightFactor,
  );

  const hemiSkyColor = lerpColorHex(
    lerpColorHex('#CFE3F8', '#F2C59E', goldenFactor * 0.65),
    '#344B73',
    nightFactor,
  );
  const hemiGroundColor = lerpColorHex(
    lerpColorHex('#A9A596', '#9C8A76', goldenFactor * 0.5),
    '#171D28',
    nightFactor,
  );
  const hemiIntensity = lerp(lerp(0.58, 0.44, goldenFactor * 0.35), 0.14, nightFactor);

  // Sky dome palette (clean European architectural photography look — never oversaturated)
  let zenithColor = lerpColorHex('#6A9AD0', '#4D82BD', noonFactor);
  zenithColor = lerpColorHex(zenithColor, '#556C94', goldenFactor * 0.72);
  zenithColor = lerpColorHex(zenithColor, '#0D1729', nightFactor);

  let midSkyColor = lerpColorHex('#B6D2EC', '#9EC2E4', noonFactor);
  midSkyColor = lerpColorHex(midSkyColor, '#D8B19A', goldenFactor * 0.75);
  midSkyColor = lerpColorHex(midSkyColor, '#17253F', nightFactor);

  let horizonColor = lerpColorHex('#E6ECEF', '#DFE8F0', noonFactor);
  horizonColor = lerpColorHex(horizonColor, '#F2C9A4', goldenFactor * 0.88);
  horizonColor = lerpColorHex(horizonColor, '#1F2D45', nightFactor);

  const groundHazeColor = lerpColorHex(
    lerpColorHex('#D4D8CE', '#D6BCA4', goldenFactor * 0.75),
    '#151E2E',
    nightFactor,
  );

  const sunGlowColor = lerpColorHex(
    lerpColorHex('#FFF4DE', '#FFAD66', goldenFactor * 0.9),
    '#7D9ED6',
    nightFactor,
  );

  const fogColor = horizonColor;
  const fogDensity = lerp(lerp(0.0095, 0.0115, goldenFactor), 0.0135, nightFactor);

  const turbidity = lerp(lerp(2.6, 5.8, goldenFactor), 10, nightFactor);
  const rayleigh = lerp(lerp(0.9, 2.2, goldenFactor), 0.25, nightFactor);

  // Calibrated exposure for AgX (clean whites without clipping)
  const exposure = lerp(lerp(1.03, 1.05, goldenFactor * 0.4), 1.08, nightFactor);
  const envIntensity = lerp(lerp(0.68, 0.52, goldenFactor * 0.45), 0.16, nightFactor);

  const skyLightformerColor = lerpColorHex(
    lerpColorHex('#DCEBFB', '#F0C9A8', goldenFactor * 0.55),
    '#30466D',
    nightFactor,
  );
  const sunLightformerColor = lerpColorHex(
    lerpColorHex('#FFF7E8', '#FFB36B', goldenFactor * 0.85),
    '#6D8CC4',
    nightFactor,
  );
  const groundLightformerColor = lerpColorHex('#9FA08F', '#1B2230', nightFactor);

  // Indoor lights gently accent interiors during day, become primary warm source at dusk/night
  const indoorLightBoost = lerp(0.55, 1.25, clamp01(goldenFactor * 0.55 + nightFactor));

  return {
    sunDir,
    sunPosition,
    lightPosition,
    lightColor,
    lightIntensity,
    fillPosition,
    fillIntensity,
    fillColor,
    ambientIntensity,
    ambientColor,
    hemiSkyColor,
    hemiGroundColor,
    hemiIntensity,
    zenithColor,
    midSkyColor,
    horizonColor,
    groundHazeColor,
    sunGlowColor,
    fogColor,
    fogDensity,
    turbidity,
    rayleigh,
    exposure,
    envIntensity,
    skyLightformerColor,
    sunLightformerColor,
    groundLightformerColor,
    goldenFactor,
    nightFactor,
    sunVisible,
    indoorLightBoost,
    isNight: h >= 20,
  };
}

export interface BuildingShadowBounds {
  centerX: number;
  centerY: number;
  centerZ: number;
  halfExtent: number;
  cameraFar: number;
}

/**
 * Computes a tight orthographic shadow frustum enclosing the full multi-floor building
 * plus a ~7 m margin for portico eaves and surrounding ground shadows.
 */
export function computeBuildingShadowBounds(floors: FloorLevel[]): BuildingShadowBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxY = 3;

  for (const floor of floors) {
    const baseY = floor.elevationCm * CM_TO_M;
    for (const w of floor.walls) {
      const ht = w.thickness / 2;
      minX = Math.min(minX, (w.start.x - ht) * CM_TO_M, (w.end.x - ht) * CM_TO_M);
      maxX = Math.max(maxX, (w.start.x + ht) * CM_TO_M, (w.end.x + ht) * CM_TO_M);
      minZ = Math.min(minZ, (w.start.y - ht) * CM_TO_M, (w.end.y - ht) * CM_TO_M);
      maxZ = Math.max(maxZ, (w.start.y + ht) * CM_TO_M, (w.end.y + ht) * CM_TO_M);
      maxY = Math.max(maxY, baseY + w.height * CM_TO_M + 1.4);
    }
    for (const r of floor.rooms) {
      for (const p of r.points) {
        minX = Math.min(minX, p.x * CM_TO_M);
        maxX = Math.max(maxX, p.x * CM_TO_M);
        minZ = Math.min(minZ, p.y * CM_TO_M);
        maxZ = Math.max(maxZ, p.y * CM_TO_M);
      }
      maxY = Math.max(maxY, baseY + r.ceilingHeight * CM_TO_M);
    }
  }

  if (!Number.isFinite(minX)) {
    return { centerX: 0, centerY: 1.5, centerZ: 0, halfExtent: 14, cameraFar: 75 };
  }

  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  const centerY = maxY * 0.35;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  const diagHalf = Math.hypot(spanX, spanZ) * 0.5;
  const marginM = 7.0;
  const halfExtent = Math.max(11, Math.min(44, diagHalf + marginM));
  const cameraFar = Math.max(70, halfExtent * 3.4);

  return { centerX, centerY, centerZ, halfExtent, cameraFar };
}

/**
 * 100% offline procedural GLSL physical sky dome with Rayleigh-style zenith-to-horizon
 * gradient, soft atmospheric solar halo, and natural dawn/midday/sunset/night transitions.
 */
export const PhysicalSkyDome3D = memo(function PhysicalSkyDome3D({
  centerX,
  centerZ,
  atmosphere,
}: {
  centerX: number;
  centerZ: number;
  atmosphere: SunAtmosphereState;
}) {
  const geometry = useMemo(() => new THREE.SphereGeometry(185, 32, 20), []);

  const material = useMemo(() => {
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      toneMapped: true,
      uniforms: {
        uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
        uZenithColor: { value: new THREE.Color('#5A8EC8') },
        uMidSkyColor: { value: new THREE.Color('#A8CBE9') },
        uHorizonColor: { value: new THREE.Color('#E2EBF2') },
        uGroundHazeColor: { value: new THREE.Color('#D4D8CE') },
        uSunGlowColor: { value: new THREE.Color('#FFF4DE') },
        uSunVisible: { value: 1.0 },
        uGoldenFactor: { value: 0.0 },
        uNightFactor: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vSkyDir;
        void main() {
          vSkyDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform vec3 uZenithColor;
        uniform vec3 uMidSkyColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uGroundHazeColor;
        uniform vec3 uSunGlowColor;
        uniform float uSunVisible;
        uniform float uGoldenFactor;
        uniform float uNightFactor;
        varying vec3 vSkyDir;

        void main() {
          vec3 dir = normalize(vSkyDir);
          float h = dir.y;

          // Upper hemisphere: smooth horizon -> mid-sky -> zenith Rayleigh gradient
          float up = clamp(h, 0.0, 1.0);
          float midBlend = pow(up, 0.42);
          float zenBlend = pow(up, 0.95);
          vec3 sky = mix(uHorizonColor, uMidSkyColor, midBlend);
          sky = mix(sky, uZenithColor, zenBlend);

          // Subtle warm horizon scatter band
          float horizonBand = exp(-abs(h) * 8.5);
          sky = mix(sky, uHorizonColor, horizonBand * 0.45);

          // Lower hemisphere blends cleanly into ground haze
          float below = smoothstep(0.0, -0.18, h);
          sky = mix(sky, uGroundHazeColor, below);

          // Atmospheric Mie halo + soft physical sun disk
          vec3 sunDir = normalize(uSunDir);
          float sunDot = max(dot(dir, sunDir), 0.0);
          float broadHalo = pow(sunDot, 5.0) * (0.22 + 0.34 * uGoldenFactor);
          float tightHalo = pow(sunDot, 64.0) * (0.45 + 0.35 * uGoldenFactor);
          float sunDisk = smoothstep(0.9986, 0.99965, sunDot) * 2.1;
          sky += uSunGlowColor * (broadHalo + tightHalo + sunDisk) * uSunVisible * (1.0 - below);

          // Soft nocturnal moonlight hint when sun is below horizon
          if (uNightFactor > 0.05) {
            vec3 moonDir = normalize(vec3(-0.42, 0.62, 0.46));
            float moonDot = max(dot(dir, moonDir), 0.0);
            float moonHalo = pow(moonDot, 24.0) * 0.16;
            float moonDisk = smoothstep(0.9992, 0.99975, moonDot) * 0.85;
            sky += vec3(0.42, 0.56, 0.82) * (moonHalo + moonDisk) * uNightFactor * (1.0 - below);
          }

          gl_FragColor = vec4(sky, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
  }, []);

  useEffect(() => {
    material.uniforms.uSunDir!.value.set(
      atmosphere.sunDir[0],
      atmosphere.sunDir[1],
      atmosphere.sunDir[2],
    ).normalize();
    material.uniforms.uZenithColor!.value.set(atmosphere.zenithColor);
    material.uniforms.uMidSkyColor!.value.set(atmosphere.midSkyColor);
    material.uniforms.uHorizonColor!.value.set(atmosphere.horizonColor);
    material.uniforms.uGroundHazeColor!.value.set(atmosphere.groundHazeColor);
    material.uniforms.uSunGlowColor!.value.set(atmosphere.sunGlowColor);
    material.uniforms.uSunVisible!.value = atmosphere.sunVisible;
    material.uniforms.uGoldenFactor!.value = atmosphere.goldenFactor;
    material.uniforms.uNightFactor!.value = atmosphere.nightFactor;
  }, [material, atmosphere]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  return (
    <mesh
      position={[centerX, 0, centerZ]}
      geometry={geometry}
      material={material}
      raycast={NOOP_RAYCAST}
      renderOrder={-10}
    />
  );
});

/**
 * Multi-scale procedural architectural lawn with world-space organic tonal variation
 * (zero tiling seams) and smooth radial fade into the horizon fog color.
 * Built on MeshStandardMaterial via `onBeforeCompile` so it receives crisp soft shadows.
 */
export const ProceduralGrassGround3D = memo(function ProceduralGrassGround3D({
  centerX,
  centerZ,
  horizonColor,
  shadowsEnabled,
}: {
  centerX: number;
  centerZ: number;
  horizonColor: string;
  shadowsEnabled: boolean;
}) {
  const geometry = useMemo(() => new THREE.PlaneGeometry(240, 240, 1, 1), []);

  const uniformsRef = useRef({
    uCenterXZ: { value: new THREE.Vector2(centerX, centerZ) },
    uHorizonColor: { value: new THREE.Color(horizonColor) },
    uFadeStart: { value: 24.0 },
    uFadeEnd: { value: 82.0 },
  });

  const material = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: '#8EA07F',
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.42,
    });

    mat.customProgramCacheKey = () => 'kantier-procedural-grass-v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uCenterXZ = uniformsRef.current.uCenterXZ;
      shader.uniforms.uHorizonColor = uniformsRef.current.uHorizonColor;
      shader.uniforms.uFadeStart = uniformsRef.current.uFadeStart;
      shader.uniforms.uFadeEnd = uniformsRef.current.uFadeEnd;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vGrassWorldPos;`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vGrassWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec2 uCenterXZ;
          uniform vec3 uHorizonColor;
          uniform float uFadeStart;
          uniform float uFadeEnd;
          varying vec3 vGrassWorldPos;

          float grassHash(vec2 p) {
            vec3 p3 = fract(vec3(p.xyx) * 0.1031);
            p3 += dot(p3, p3.yzx + 33.33);
            return fract((p3.x + p3.y) * p3.z);
          }

          float grassNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(grassHash(i), grassHash(i + vec2(1.0, 0.0)), u.x),
              mix(grassHash(i + vec2(0.0, 1.0)), grassHash(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }

          float grassFbm(vec2 p) {
            float v = 0.0;
            float a = 0.5;
            mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
            for (int i = 0; i < 4; i++) {
              v += a * grassNoise(p);
              p = rot * p * 2.05 + vec2(17.1, 31.7);
              a *= 0.5;
            }
            return v;
          }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec2 wp = vGrassWorldPos.xz;
          float macro = grassFbm(wp * 0.075);
          float medium = grassFbm(wp * 0.38 + vec2(5.2, 1.3));
          float blade = grassNoise(wp * 4.8);
          float micro = grassNoise(wp * 14.0);

          // Architectural muted meadow palette (natural sage, olive, subtle warm dry grass)
          vec3 colLush = vec3(0.24, 0.32, 0.19);
          vec3 colOlive = vec3(0.31, 0.35, 0.22);
          vec3 colDry = vec3(0.39, 0.38, 0.26);

          vec3 grassCol = mix(colLush, colOlive, smoothstep(0.28, 0.72, macro));
          grassCol = mix(grassCol, colDry, smoothstep(0.55, 0.88, medium) * 0.45);
          grassCol *= (0.91 + 0.14 * blade + 0.06 * micro);
          diffuseColor.rgb = grassCol;`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = clamp(0.88 + 0.09 * grassNoise(vGrassWorldPos.xz * 2.6), 0.84, 0.98);`,
        )
        .replace(
          '#include <fog_fragment>',
          `#include <fog_fragment>
          float radialDist = length(vGrassWorldPos.xz - uCenterXZ);
          float radialFade = smoothstep(uFadeStart, uFadeEnd, radialDist);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uHorizonColor, radialFade);`,
        );
    };
    return mat;
  }, []);

  useEffect(() => {
    uniformsRef.current.uCenterXZ.value.set(centerX, centerZ);
    uniformsRef.current.uHorizonColor.value.set(horizonColor);
  }, [centerX, centerZ, horizonColor]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  return (
    <mesh
      position={[centerX, -0.15, centerZ]}
      rotation={[-Math.PI / 2, 0, 0]}
      geometry={geometry}
      material={material}
      receiveShadow={shadowsEnabled}
      raycast={NOOP_RAYCAST}
    />
  );
});

/**
 * 100% offline procedural IBL using drei `<Environment frames={1}>` + `<Lightformer>`.
 * Re-bakes only when quantized hour bucket changes, keeping idle GPU cost at 0%.
 */
export const ProceduralIblEnvironment3D = memo(function ProceduralIblEnvironment3D({
  sunTimeHours,
  atmosphere,
}: {
  sunTimeHours: number;
  atmosphere: SunAtmosphereState;
}) {
  const invalidate = useThree((s) => s.invalidate);
  // Quantize to 1-hour buckets so dragging the time slider never rebuilds cubemaps every frame
  const envBucket = Math.round(sunTimeHours);

  const [sx, sy, sz] = atmosphere.sunDir;
  const sunFormPos: [number, number, number] = [
    sx * 12,
    Math.max(1.8, sy * 12),
    sz * 12,
  ];
  const sunFormIntensity = lerp(lerp(4.2, 3.0, atmosphere.goldenFactor), 0.65, atmosphere.nightFactor);

  useEffect(() => {
    const id = window.requestAnimationFrame(() => invalidate());
    return () => window.cancelAnimationFrame(id);
  }, [envBucket, atmosphere.envIntensity, invalidate]);

  return (
    <Environment
      key={envBucket}
      resolution={256}
      frames={1}
      environmentIntensity={atmosphere.envIntensity}
    >
      {/* Cool sky dome overhead ring */}
      <Lightformer
        form="ring"
        intensity={lerp(1.45, 0.35, atmosphere.nightFactor)}
        color={atmosphere.skyLightformerColor}
        scale={18}
        position={[0, 10, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      {/* Directional warm solar panel for crisp specular highlights on glass, metal, ceramic */}
      <Lightformer
        form="circle"
        intensity={sunFormIntensity}
        color={atmosphere.sunLightformerColor}
        scale={5.5}
        position={sunFormPos}
        target={[0, 0, 0]}
      />
      {/* Gentle opposite-sky neutral architectural fill */}
      <Lightformer
        form="rect"
        intensity={lerp(0.85, 0.2, atmosphere.nightFactor)}
        color={atmosphere.fillColor}
        scale={[16, 8, 1]}
        position={[-sx * 12, 5, -sz * 12]}
        target={[0, 0, 0]}
      />
      {/* Warm muted ground bounce underneath */}
      <Lightformer
        form="rect"
        intensity={lerp(0.65, 0.14, atmosphere.nightFactor)}
        color={atmosphere.groundLightformerColor}
        scale={[26, 26, 1]}
        position={[0, -6, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
      />
    </Environment>
  );
});

/**
 * Physical sun + hemisphere bounce + soft opposite fill with dynamic orthographic
 * shadow frustum centered strictly on the building bounding box.
 */
export const RealisticSunLights3D = memo(function RealisticSunLights3D({
  atmosphere,
  shadowBounds,
  shadowsEnabled,
  shadowMapSize,
}: {
  atmosphere: SunAtmosphereState;
  shadowBounds: BuildingShadowBounds;
  shadowsEnabled: boolean;
  shadowMapSize: [number, number];
}) {
  const dirLightRef = useRef<THREE.DirectionalLight>(null);
  const { scene, invalidate } = useThree();

  useEffect(() => {
    const light = dirLightRef.current;
    if (!light) return;
    light.target.position.set(shadowBounds.centerX, shadowBounds.centerY, shadowBounds.centerZ);
    if (!light.target.parent) {
      scene.add(light.target);
    }
    light.target.updateMatrixWorld();
    light.shadow.camera.left = -shadowBounds.halfExtent;
    light.shadow.camera.right = shadowBounds.halfExtent;
    light.shadow.camera.top = shadowBounds.halfExtent;
    light.shadow.camera.bottom = -shadowBounds.halfExtent;
    light.shadow.camera.near = 1;
    light.shadow.camera.far = shadowBounds.cameraFar;
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.needsUpdate = true;
    invalidate();
  }, [scene, shadowBounds, atmosphere.lightPosition, shadowsEnabled, shadowMapSize, invalidate]);

  useEffect(() => {
    const light = dirLightRef.current;
    return () => {
      if (light?.target.parent) {
        light.target.parent.remove(light.target);
      }
    };
  }, []);

  return (
    <>
      <ambientLight intensity={atmosphere.ambientIntensity} color={atmosphere.ambientColor} />
      <hemisphereLight
        args={[atmosphere.hemiSkyColor, atmosphere.hemiGroundColor, atmosphere.hemiIntensity]}
      />
      <directionalLight
        ref={dirLightRef}
        position={atmosphere.lightPosition}
        intensity={atmosphere.lightIntensity}
        color={atmosphere.lightColor}
        castShadow={shadowsEnabled}
        shadow-mapSize={shadowMapSize}
        shadow-bias={-0.00025}
        shadow-normalBias={0.028}
        shadow-radius={2.5}
        shadow-camera-near={1}
        shadow-camera-far={shadowBounds.cameraFar}
        shadow-camera-left={-shadowBounds.halfExtent}
        shadow-camera-right={shadowBounds.halfExtent}
        shadow-camera-top={shadowBounds.halfExtent}
        shadow-camera-bottom={-shadowBounds.halfExtent}
      />
      <directionalLight
        position={atmosphere.fillPosition}
        intensity={atmosphere.fillIntensity}
        color={atmosphere.fillColor}
        castShadow={false}
      />
    </>
  );
});

/**
 * Configures renderer color space, PCFSoftShadowMap, anisotropy, tone mapping
 * (avoiding double tone mapping when EffectComposer is active), and graceful WebGL context recovery.
 */
export function RendererSetup3D({
  realistic,
  postProcessingActive,
  exposure,
  onContextLost,
}: {
  realistic: boolean;
  postProcessingActive: boolean;
  exposure: number;
  onContextLost?: () => void;
}) {
  const { gl, scene, invalidate } = useThree();

  useEffect(() => {
    setPbrMaxAnisotropy(gl.capabilities.getMaxAnisotropy());
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.shadowMap.type = THREE.PCFSoftShadowMap;
  }, [gl]);

  useEffect(() => {
    gl.outputColorSpace = THREE.SRGBColorSpace;
    if (realistic && postProcessingActive) {
      // EffectComposer applies AgX tone mapping once at the end of the pipeline
      gl.toneMapping = THREE.NoToneMapping;
      gl.toneMappingExposure = exposure;
    } else if (realistic) {
      gl.toneMapping =
        typeof THREE.AgXToneMapping === 'number'
          ? THREE.AgXToneMapping
          : THREE.ACESFilmicToneMapping;
      gl.toneMappingExposure = exposure;
    } else {
      gl.toneMapping = THREE.ACESFilmicToneMapping;
      gl.toneMappingExposure = 1.0;
      scene.environment = null;
      scene.environmentIntensity = 1.0;
    }
    invalidate();
  }, [gl, scene, realistic, postProcessingActive, exposure, invalidate]);

  useEffect(() => {
    const dom = gl.domElement;
    const handleLost = (e: Event) => {
      e.preventDefault();
      clearPbrTextureCache();
      onContextLost?.();
    };
    const handleRestored = () => {
      setPbrMaxAnisotropy(gl.capabilities.getMaxAnisotropy());
      invalidate();
    };
    dom.addEventListener('webglcontextlost', handleLost, false);
    dom.addEventListener('webglcontextrestored', handleRestored, false);
    return () => {
      dom.removeEventListener('webglcontextlost', handleLost, false);
      dom.removeEventListener('webglcontextrestored', handleRestored, false);
    };
  }, [gl, invalidate, onContextLost]);

  return null;
}

interface PostProcErrorBoundaryProps {
  onError: () => void;
  children: ReactNode;
}

interface PostProcErrorBoundaryState {
  hasError: boolean;
}

class PostProcessingErrorBoundary extends Component<
  PostProcErrorBoundaryProps,
  PostProcErrorBoundaryState
> {
  state: PostProcErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): PostProcErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(): void {
    this.props.onError();
  }

  render(): ReactNode {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

/**
 * Clean architectural post-processing pass mounted ONLY in Realistic mode:
 * - Subtle N8AO ambient occlusion grounding wall/floor/ceiling/furniture joints
 * - Single AgX tone mapping pass (zero Bloom, zero vignette, zero chromatic aberration)
 * - Wrapped in an ErrorBoundary for guaranteed fallback on legacy GPUs
 */
function RealisticComposerInner({
  composerRef,
  antialias,
  qualityTier,
}: {
  composerRef: MutableRefObject<EffectComposerImpl | null>;
  antialias: boolean;
  qualityTier: RenderQuality3D;
}) {
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    invalidate();
    return () => {
      // Release composer GPU buffers cleanly when switching back to Simple mode
      const c = composerRef.current;
      composerRef.current = null;
      c?.dispose();
      invalidate();
    };
  }, [composerRef, invalidate]);

  return (
    <EffectComposer
      ref={composerRef as unknown as React.Ref<unknown>}
      multisampling={antialias ? 4 : 0}
      frameBufferType={THREE.HalfFloatType}
    >
      <N8AO
        aoRadius={0.62}
        distanceFalloff={0.85}
        intensity={1.32}
        color="#1D232C"
        quality={qualityTier === 'high' ? 'medium' : 'low'}
        halfRes={qualityTier !== 'high'}
        depthAwareUpsampling
      />
      <ToneMapping mode={ToneMappingMode.AGX} />
    </EffectComposer>
  );
}

export const RealisticPostProcessing3D = memo(function RealisticPostProcessing3D({
  composerRef,
  antialias,
  qualityTier,
  onFallback,
}: {
  composerRef: MutableRefObject<EffectComposerImpl | null>;
  antialias: boolean;
  qualityTier: RenderQuality3D;
  onFallback: () => void;
}) {
  return (
    <PostProcessingErrorBoundary onError={onFallback}>
      <RealisticComposerInner
        composerRef={composerRef}
        antialias={antialias}
        qualityTier={qualityTier}
      />
    </PostProcessingErrorBoundary>
  );
});
