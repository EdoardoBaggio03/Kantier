---
trigger: glob
globs: "**/src/components/viewport2d/**/*.ts, **/src/components/viewport2d/**/*.tsx"
description: "Konva 9 & react-konva 18 rules: layer split, listening, drag perf."
---
# Konva 2D Canvas (`konva` 9.3, `react-konva` 18.2)

- Set `listening={false}` on non-interactive shapes (grids, labels, fills).
- Set `listening={false}` on static `<Layer>` nodes needing no hit tests.
- Split static layers (bg, grid, walls) from dynamic (drag, snap, selection).
- Keep `perfectDrawEnabled={false}` unless blend artifacts appear.
- Use `.cache()` sparingly on static groups; `.clearCache()` before mutation.
- Prefer `layer.batchDraw()` over `draw()` for imperative repaints.
- Avoid inline objects/arrays/callbacks in `onDragMove` and `onWheel`.
- Buffer drag/pan coords in refs; commit to Zustand only on `onDragEnd`.
- Type Konva refs (`Konva.Stage`, `Konva.Layer`) and null-check before use.
- Clean up imperative stage/window listeners and animations on unmount.
- Memoize static wall/room point arrays to avoid prop churn on pan/zoom.
- Prefer `hitStrokeWidth` over `hitFunc`; toggle `visible` vs remounting.
- Guard indexed point/vertex accesses for `noUncheckedIndexedAccess`.
