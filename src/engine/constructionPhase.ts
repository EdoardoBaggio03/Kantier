import type {
  ConstructionPhase,
  FloorLevel,
  Opening,
  PhaseViewMode,
  Wall,
} from '@/types/project';

export const CONSTRUCTION_PHASE_ORDER: readonly ConstructionPhase[] = [
  'existing',
  'demolish',
  'new',
];

export const CONSTRUCTION_PHASE_META: Record<
  ConstructionPhase,
  {
    label: string;
    shortLabel: string;
    dotColor: string;
    fill2D: string;
    stroke2D: string;
    hatch2D: string;
  }
> = {
  existing: {
    label: 'Esistente',
    shortLabel: 'Esist.',
    dotColor: '#64748B',
    fill2D: '#373A36',
    stroke2D: '#1E1F1D',
    hatch2D: '#1E1F1D',
  },
  demolish: {
    label: 'Da demolire',
    shortLabel: 'Demol.',
    dotColor: '#EAB308',
    fill2D: '#FACC15',
    stroke2D: '#A16207',
    hatch2D: '#854D0E',
  },
  new: {
    label: 'Nuovo',
    shortLabel: 'Nuovo',
    dotColor: '#DC2626',
    fill2D: '#EF4444',
    stroke2D: '#991B1B',
    hatch2D: '#991B1B',
  },
};

export const PHASE_VIEW_OPTIONS: {
  id: PhaseViewMode;
  label: string;
  fullLabel: string;
  description: string;
}[] = [
  {
    id: 'existing',
    label: 'Fatto',
    fullLabel: 'Stato di Fatto',
    description: 'Mostra elementi esistenti e da demolire (nasconde i nuovi)',
  },
  {
    id: 'comparative',
    label: 'G/R',
    fullLabel: 'Comparativa Gialli e Rossi',
    description: 'Mostra tutto: esistenti grigio/nero, demolizioni in giallo, nuovi in rosso',
  },
  {
    id: 'proposed',
    label: 'Progetto',
    fullLabel: 'Stato di Progetto',
    description: 'Mostra elementi esistenti e nuovi (nasconde le demolizioni)',
  },
];

export function resolveConstructionPhase(
  phase: ConstructionPhase | undefined,
): ConstructionPhase {
  return phase ?? 'existing';
}

/**
 * Pure visibility predicate for Italian renovation drawings ("Gialli e Rossi"):
 * - 'existing' (Stato di Fatto): shows 'existing' and 'demolish', hides 'new'.
 * - 'comparative' (Gialli e Rossi): shows all elements with color coding.
 * - 'proposed' (Stato di Progetto): shows 'existing' and 'new', hides 'demolish'.
 */
export function isElementVisibleInPhase(
  phase: ConstructionPhase | undefined,
  viewMode: PhaseViewMode,
): boolean {
  const effective = phase ?? 'existing';
  if (viewMode === 'existing') {
    return effective === 'existing' || effective === 'demolish';
  }
  if (viewMode === 'proposed') {
    return effective === 'existing' || effective === 'new';
  }
  return true;
}

/**
 * Returns the effective visual phase of an opening in comparative drawings:
 * an opening with explicit 'demolish'/'new' uses its own phase; otherwise
 * an 'existing' (default) opening inherits its host wall's phase when the wall
 * itself is being demolished or built new.
 */
export function resolveOpeningEffectivePhase(
  opening: Pick<Opening, 'phase'>,
  hostWall?: Pick<Wall, 'phase'>,
): ConstructionPhase {
  if (opening.phase === 'demolish' || opening.phase === 'new') {
    return opening.phase;
  }
  const wallPhase = hostWall?.phase ?? 'existing';
  return wallPhase;
}

export function isOpeningVisibleInPhase(
  opening: Pick<Opening, 'phase'>,
  hostWall: Pick<Wall, 'phase'> | undefined,
  viewMode: PhaseViewMode,
): boolean {
  if (!hostWall) return false;
  if (!isElementVisibleInPhase(hostWall.phase, viewMode)) return false;
  return isElementVisibleInPhase(opening.phase, viewMode);
}

/** Returns visible walls & openings for a floor under the requested PhaseViewMode. */
export function getVisibleFloorStructure(
  floor: FloorLevel,
  viewMode: PhaseViewMode,
): { walls: Wall[]; openings: Opening[]; wallMap: Map<string, Wall> } {
  const walls: Wall[] = [];
  const wallMap = new Map<string, Wall>();
  for (const w of floor.walls) {
    if (isElementVisibleInPhase(w.phase, viewMode)) {
      walls.push(w);
      wallMap.set(w.id, w);
    }
  }
  const openings: Opening[] = [];
  for (const op of floor.openings) {
    const host = wallMap.get(op.wallId);
    if (host && isElementVisibleInPhase(op.phase, viewMode)) {
      openings.push(op);
    }
  }
  return { walls, openings, wallMap };
}

/** Checks whether a floor (or list of floors) contains any renovation ('demolish' or 'new') element. */
export function hasRenovationPhases(floors: FloorLevel[]): boolean {
  for (const fl of floors) {
    if (fl.walls.some((w) => w.phase === 'demolish' || w.phase === 'new')) return true;
    if (fl.openings.some((o) => o.phase === 'demolish' || o.phase === 'new')) return true;
  }
  return false;
}
