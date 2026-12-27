---
trigger: glob
globs: "**/src/components/viewport3d/**/*.ts, **/src/components/viewport3d/**/*.tsx, **/src/engine/pbrMaterials.ts, **/src/engine/wallExtrusion.ts"
description: "Three.js 0.169 & R3F 8 rules: disposal, instancing, zero-alloc useFrame."
---
# Three.js & R3F (`three` 0.169, `r3f` 8)

- Call `.dispose()` in `useEffect` cleanup for manual geometries/materials.
- Dispose old procedural geometry (`wallExtrusion.ts`) on `useMemo` rebuild.
- Cache/share materials (`pbrMaterials.ts`); never create in render.
- Use `InstancedMesh`/merged buffers for repeated furniture/MEP parts.
- Zero `Vector3`/`Matrix4`/`Quaternion`/`Color` allocs in `useFrame`.
- Hoist scratch math objects to module scope or `useRef`.
- Never call `setState` in `useFrame`; mutate Three.js refs directly.
- Use atomic Zustand selectors; never read full store in 3D nodes.
- Add pointer/key listeners in `useEffect` with symmetrical cleanup.
- Prefer R3F `useThree` size/camera over manual `window.resize`.
- Guard typed-array/attribute reads for `noUncheckedIndexedAccess`.
- Enable shadows selectively; skip fine MEP/decorative meshes.
- Memoize geometries with stable deps; avoid `.clone()`.
