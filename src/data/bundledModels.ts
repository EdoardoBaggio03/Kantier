/**
 * Bundled 100% offline CC0 hero `.glb` models from Poly Haven (`public/models/`).
 * Loaded strictly in Realistic mode (`renderQuality === 'realistic'`) with Draco
 * decoding via `./draco/`. See `public/models/ATTRIBUTION.md` for full CC0 credits.
 */
export interface BundledGlbEntry {
  /** Relative URL resolved against app root (works in Vite dev, preview, and Tauri). */
  url: string;
  /** Poly Haven asset identifier for attribution reference. */
  assetId: string;
  /** Default corrective Y-axis rotation in degrees so the model faces local +Z. */
  rotationYDeg: number;
  /** Fine uniform scale hint (default 1.0). */
  scaleHint: number;
}

export const BUNDLED_MODELS: Record<string, BundledGlbEntry> = {
  armchair: {
    url: './models/lounge-chair.glb',
    assetId: 'mid_century_lounge_chair',
    rotationYDeg: 0,
    scaleHint: 1.0,
  },
  dining_chair: {
    url: './models/dining-chair.glb',
    assetId: 'dining_chair_02',
    rotationYDeg: 0,
    scaleHint: 1.0,
  },
  coffee_table: {
    url: './models/coffee-table.glb',
    assetId: 'modern_coffee_table_01',
    rotationYDeg: 90,
    scaleHint: 1.0,
  },
  dining_table_round: {
    url: './models/round-table.glb',
    assetId: 'round_wooden_table_01',
    rotationYDeg: 0,
    scaleHint: 1.0,
  },
  bar_stool: {
    url: './models/bar-stool.glb',
    assetId: 'bar_chair_round_01',
    rotationYDeg: 0,
    scaleHint: 1.0,
  },
  nightstand: {
    url: './models/side-table.glb',
    assetId: 'side_table_01',
    rotationYDeg: 0,
    scaleHint: 1.0,
  },
  plant_pot_small: {
    url: './models/plant-small.glb',
    assetId: 'potted_plant_04',
    rotationYDeg: 0,
    scaleHint: 1.0,
  },
  plant_pot_medium: {
    url: './models/plant-medium.glb',
    assetId: 'potted_plant_01',
    rotationYDeg: 0,
    scaleHint: 1.0,
  },
  plant_pot_tall: {
    url: './models/plant-tall.glb',
    assetId: 'potted_plant_02',
    rotationYDeg: 0,
    scaleHint: 1.0,
  },
};

/**
 * Resolves the bundled CC0 hero `.glb` model for a canonical furniture preset key
 * (selecting among 3 distinct potted plant models based on height for `plant_pot`).
 */
export function getBundledModelForFurniture(
  canonicalPresetKey: string,
  dimensions: { w: number; d: number; h: number },
): BundledGlbEntry | null {
  if (canonicalPresetKey === 'plant_pot') {
    if (dimensions.h <= 100) return BUNDLED_MODELS.plant_pot_small ?? null;
    if (dimensions.h >= 125) return BUNDLED_MODELS.plant_pot_medium ?? null;
    return BUNDLED_MODELS.plant_pot_tall ?? null;
  }
  return BUNDLED_MODELS[canonicalPresetKey] ?? null;
}
