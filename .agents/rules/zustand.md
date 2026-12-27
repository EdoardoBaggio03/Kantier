---
trigger: glob
globs: "**/src/store/**/*.ts, **/src/types/**/*.ts"
description: "Zustand 5 & zundo 2 rules: atomic selectors, useShallow, immutable updates."
---
# Zustand 5 & Zundo 2 Store Rules

- Read `src/types/` contracts and store interfaces before editing code.
- Consume stores via atomic selectors (`useStore((s) => s.field)`).
- Never subscribe to the whole store (`useStore()`) in components/hooks.
- Use `useShallow` (`zustand/react/shallow`) only for multi-field selectors.
- Select actions individually or keep them separate for stable refs.
- `immer` is not installed: write pure immutable updates with spreads.
- Never mutate nested arrays/records in place inside `set(...)`.
- Use functional `set((s) => ...)` when next state depends on current.
- Keep `zundo` `partialize` minimal: track only undoable project state.
- Exclude ephemeral UI state (selection, hover, camera, drag) from undo.
- Keep high-frequency pointer/drag state out of `useProjectStore`.
- Guard indexed/record lookups for `strict` + `noUncheckedIndexedAccess`.
- Keep derived metrics in selectors or `src/engine/`, not in state.
- Preserve `.kantier.json` compatibility on schema changes.
