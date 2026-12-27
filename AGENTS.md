# KANTIER — Agent Working Instructions

## Stack & Commands
- **App**: React 18.3, TypeScript 5.7 (`strict`, `noUncheckedIndexedAccess`, `@/*` -> `src/*`), Vite 6, Tailwind CSS 3.4, Tauri 2 (`src-tauri/`).
- **2D / 3D / State**: `konva` + `react-konva` (2D), `three` + `@react-three/fiber` + `@react-three/drei` (3D), `zustand` 5 + `zundo` (undo/redo), `pdfjs-dist`, `lucide-react`.
- **Scripts**: `npm run dev` | `npm run typecheck` (`tsc --noEmit`) | `npm run build` (`tsc --noEmit && vite build`) | `npm run preview` | `npm run tauri`.

## Directory Map
- `src/types/` — Shared domain types and interfaces (read first).
- `src/store/` — Zustand stores and `zundo` temporal history contracts.
- `src/engine/` — Core geometry, CAD/layout calculation, and scene logic.
- `src/components/` — React UI, 2D Konva canvas, and 3D R3F views.
- `src/services/` — Persistence, import/export, and Tauri FS/dialog adapters.
- `src/data/` — Static catalogs, presets, and default configurations.
- `src-tauri/` — Tauri 2 Rust shell, capabilities, and desktop config.
- `scripts/pdf-import/` — Standalone PDF extraction/import utilities.
- `public/` — Sample `.kantier.json` project fixtures.
- `docs/` — Project notes (`progetti/`, `_tmp/` ignored in git).

## Read Protocol (`Search → Outline → Target`)
- Never read files > 250 lines in full. Always locate symbols via grep/search first, inspect signatures/outline, then read only the needed `StartLine`..`EndLine` window.
- If `graphify-out/graph.json` exists, query it (`graphify query "..."`) before tracing cross-file dependencies manually; never rebuild the graph unless explicitly requested.

## MCP Tool Policy
- **`token-optimizer`**: Prefer `smart_glob` / `smart_grep` / `smart_read` / `smart_edit` / `smart_write` over raw full-file reads on large files; use `expand` only when a compact summary needs detail, and `optimize_session` when context grows heavy.
- **`context7`**: Call `resolve-library-id` + `query-docs` only for uncertain external API details (e.g. Konva, R3F, Drei, Zustand 5, Tauri 2). Never call for standard TS/React syntax.

## React / Konva / Three.js / Zustand Conventions
- Read `src/types/` interfaces and `src/store/` state/action contracts before opening component or engine implementations.
- Respect `strict` + `noUncheckedIndexedAccess`: guard indexed accesses explicitly; avoid `any`.
- Keep Zustand selectors granular (avoid whole-store subscriptions in 2D/3D render loops) and keep Konva/R3F render paths allocation-light.

## Editing & Output Style (`ponytail`)
- Smallest diff that fully solves the task. Zero out-of-scope refactors, renames, or formatting churn.
- Comments only for non-obvious "why" (invariants, math/coordinate quirks, workarounds).
- Concise replies: state what changed and verification result; skip narrative recaps.
- Windows PowerShell 5.1: chain with `;` (not `&&`), filter build/typecheck/test output to errors/tail, e.g. `npm run typecheck 2>&1 | Select-Object -Last 30`.

## Session Hygiene
- After each completed micro-feature, update `STATE.md` briefly (current goal, last step, active files, next task).
- When a session gets long or switches domain (e.g. 2D Konva → 3D R3F → Tauri), remind the user to start a fresh chat using `STATE.md`.

## Release Automation
- Whenever the user asks to release a version (e.g. *"rilascia la vX.Y.Z"* / *"rilascia una patch/minor"*), strictly follow `.agents/workflows/release.md` (mandatory privacy audit, version bump across JS/Tauri/Cargo, `tsc --noEmit` + `npm run build` + `cargo check`, commit/push on `main`, tag `vX.Y.Z`, and GitHub Actions check; never run `npm run tauri build` locally and never alter `identifier: "it.kantier.app"`).
