import type {
  FloorLevel,
  KantierProject,
  Opening,
  OpeningType,
  PhaseViewMode,
  Point2D,
  SwingDirection,
  Wall,
} from '@/types/project';
import { wallAngleRad } from '@/engine/geometry';
import { findRoomAtPoint } from '@/engine/mepRouting';
import { isElementVisibleInPhase } from '@/engine/constructionPhase';

export interface OpeningScheduleEntry {
  code: string;
  openingId: string;
  wallId: string;
  floorId: string;
  floorName: string;
  roomsLabel: string;
  type: OpeningType;
  isEntryDoor: boolean;
  typeLabel: string;
  widthCm: number;
  heightCm: number;
  sillHeightCm: number;
  lintelHeightCm: number;
  leaves: number;
  swingDirection: SwingDirection;
  openingDirection: string;
  glazedAreaMq: number;
  grossAreaMq: number;
  notes: string;
}

export interface GroupedOpeningScheduleEntry {
  groupKey: string;
  count: number;
  codes: string[];
  codesLabel: string;
  type: OpeningType;
  isEntryDoor: boolean;
  typeLabel: string;
  floorsLabel: string;
  roomsLabel: string;
  widthCm: number;
  heightCm: number;
  sillHeightCm: number;
  lintelHeightCm: number;
  leaves: number;
  swingDirection: SwingDirection;
  openingDirection: string;
  unitGrossAreaMq: number;
  totalGrossAreaMq: number;
  totalGlazedAreaMq: number;
  notes: string;
}

function getOpeningCenter2D(opening: Opening, wall: Wall): Point2D {
  const rad = wallAngleRad(wall);
  return {
    x: wall.start.x + Math.cos(rad) * opening.offsetFromStart,
    y: wall.start.y + Math.sin(rad) * opening.offsetFromStart,
  };
}

function detectAdjacentRooms(
  opening: Opening,
  wall: Wall,
  floor: FloorLevel,
): { rooms: string[]; isPerimeter: boolean } {
  const rad = wallAngleRad(wall);
  const nx = -Math.sin(rad);
  const ny = Math.cos(rad);
  const center = getOpeningCenter2D(opening, wall);
  const probeDist = wall.thickness / 2 + 28;

  const sideA = findRoomAtPoint(
    { x: center.x + nx * probeDist, y: center.y + ny * probeDist },
    floor.rooms,
  );
  const sideB = findRoomAtPoint(
    { x: center.x - nx * probeDist, y: center.y - ny * probeDist },
    floor.rooms,
  );

  const names: string[] = [];
  if (sideA) names.push(sideA.name);
  if (sideB && sideB.id !== sideA?.id) names.push(sideB.name);

  const isPerimeter =
    wall.type === 'load_bearing' && (sideA === null || sideB === null);

  return { rooms: names, isPerimeter };
}

function formatOpeningDirection(
  type: OpeningType,
  swing: SwingDirection,
  leaves: number,
): string {
  const leafSuffix = leaves > 1 ? ` · ${leaves} ante` : ' · 1 anta';
  if (type === 'window' || type === 'french_door') {
    const side = swing === 'left_in' || swing === 'left_out' ? 'SX' : 'DX';
    const mode = swing === 'left_in' || swing === 'right_in' ? 'int.' : 'est.';
    return `Battente ${side} (${mode})${leafSuffix}`;
  }
  switch (swing) {
    case 'left_in':
      return `SX a spingere (int.)${leafSuffix}`;
    case 'right_in':
      return `DX a spingere (int.)${leafSuffix}`;
    case 'left_out':
      return `SX a tirare (est.)${leafSuffix}`;
    case 'right_out':
      return `DX a tirare (est.)${leafSuffix}`;
    default:
      return `Battente${leafSuffix}`;
  }
}

/**
 * Builds a deterministic, sorted openings schedule across all floors of a project.
 * Floors are ordered from lowest elevation upward; openings within each floor are ordered
 * stably top-to-bottom (Y bands) then left-to-right (X) so codes never flicker.
 */
export function buildOpeningsSchedule(
  project: KantierProject,
  phaseView: PhaseViewMode = 'proposed',
): OpeningScheduleEntry[] {
  const sortedFloors = [...project.floors]
    .map((floor, originalIndex) => ({ floor, originalIndex }))
    .sort((a, b) =>
      a.floor.elevationCm !== b.floor.elevationCm
        ? a.floor.elevationCm - b.floor.elevationCm
        : a.originalIndex - b.originalIndex,
    );

  const counters = {
    PB: 0,
    P: 0,
    F: 0,
    PF: 0,
    V: 0,
  };

  const entries: OpeningScheduleEntry[] = [];

  for (const { floor } of sortedFloors) {
    const wallById = new Map<string, Wall>();
    for (const w of floor.walls) {
      if (isElementVisibleInPhase(w.phase, phaseView)) {
        wallById.set(w.id, w);
      }
    }

    const sortable = floor.openings
      .filter((op) => {
        const wall = wallById.get(op.wallId);
        return Boolean(wall) && isElementVisibleInPhase(op.phase, phaseView);
      })
      .map((op) => {
        const wall = wallById.get(op.wallId);
        const center = wall ? getOpeningCenter2D(op, wall) : { x: 0, y: 0 };
        return { op, wall, center };
      })
      .sort((a, b) => {
        const yBandA = Math.round(a.center.y / 25);
        const yBandB = Math.round(b.center.y / 25);
        if (yBandA !== yBandB) return yBandA - yBandB;
        const xDiff = Math.round(a.center.x) - Math.round(b.center.x);
        if (xDiff !== 0) return xDiff;
        return a.op.id.localeCompare(b.op.id);
      });

    for (const { op, wall } of sortable) {
      const { rooms, isPerimeter } = wall
        ? detectAdjacentRooms(op, wall, floor)
        : { rooms: [], isPerimeter: false };

      const isEntryDoor = op.type === 'door' && isPerimeter && op.width >= 85;
      let prefix: keyof typeof counters;
      let typeLabel: string;

      if (op.type === 'window') {
        prefix = 'F';
        typeLabel = 'Finestra';
      } else if (op.type === 'french_door') {
        prefix = 'PF';
        typeLabel = 'Portafinestra';
      } else if (isEntryDoor) {
        prefix = 'PB';
        typeLabel = 'Porta blindata / Ingresso';
      } else if (op.type === 'door') {
        prefix = 'P';
        typeLabel = 'Porta interna';
      } else {
        prefix = 'V';
        typeLabel = 'Varco';
      }

      counters[prefix] += 1;
      const code = `${prefix}${counters[prefix]}`;

      const widthCm = Math.round(op.width);
      const heightCm = Math.round(op.height);
      const sillHeightCm = Math.round(op.sillHeight);
      const lintelHeightCm = sillHeightCm + heightCm;
      const leaves =
        (op.type === 'window' || op.type === 'french_door') && widthCm >= 140 ? 2 : 1;

      const grossAreaMq = Math.round(((widthCm * heightCm) / 10_000) * 100) / 100;
      const glazedAreaMq =
        op.type === 'window' || op.type === 'french_door' ? grossAreaMq : 0;

      let roomsLabel = '—';
      if (rooms.length >= 2) {
        roomsLabel = `${rooms[0]} ↔ ${rooms[1]}`;
      } else if (rooms.length === 1) {
        roomsLabel = isPerimeter ? `${rooms[0]} → Esterno` : rooms[0]!;
      } else if (isPerimeter) {
        roomsLabel = 'Esterno';
      }

      const notes =
        op.type === 'window' && sillHeightCm > 0
          ? `Parapetto ${sillHeightCm} cm · Architrave ${lintelHeightCm} cm`
          : isEntryDoor
            ? 'Ingresso su muratura perimetrale'
            : op.type === 'french_door'
              ? 'Soglia a pavimento'
              : '';

      entries.push({
        code,
        openingId: op.id,
        wallId: op.wallId,
        floorId: floor.id,
        floorName: floor.name,
        roomsLabel,
        type: op.type,
        isEntryDoor,
        typeLabel,
        widthCm,
        heightCm,
        sillHeightCm,
        lintelHeightCm,
        leaves,
        swingDirection: op.swingDirection,
        openingDirection: formatOpeningDirection(op.type, op.swingDirection, leaves),
        glazedAreaMq,
        grossAreaMq,
        notes,
      });
    }
  }

  return entries;
}

/** Fast lookup map `openingId -> code` (e.g. `F1`, `P2`, `PF1`) for 2D labels & wall elevations. */
export function getOpeningCodeMap(
  project: KantierProject,
  phaseView: PhaseViewMode = 'proposed',
): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of buildOpeningsSchedule(project, phaseView)) {
    map.set(entry.openingId, entry.code);
  }
  return map;
}

/** Groups identical openings by type, dimensions, sill height, leaves & opening direction. */
export function groupOpeningsSchedule(
  entries: OpeningScheduleEntry[],
): GroupedOpeningScheduleEntry[] {
  const map = new Map<
    string,
    {
      sample: OpeningScheduleEntry;
      codes: string[];
      floors: Set<string>;
      rooms: Set<string>;
      totalGross: number;
      totalGlazed: number;
    }
  >();

  for (const e of entries) {
    const key = [
      e.type,
      e.isEntryDoor ? 'entry' : 'std',
      e.widthCm,
      e.heightCm,
      e.sillHeightCm,
      e.leaves,
      e.openingDirection,
    ].join('|');

    const existing = map.get(key);
    if (existing) {
      existing.codes.push(e.code);
      existing.floors.add(e.floorName);
      if (e.roomsLabel !== '—') existing.rooms.add(e.roomsLabel);
      existing.totalGross += e.grossAreaMq;
      existing.totalGlazed += e.glazedAreaMq;
    } else {
      map.set(key, {
        sample: e,
        codes: [e.code],
        floors: new Set([e.floorName]),
        rooms: new Set(e.roomsLabel !== '—' ? [e.roomsLabel] : []),
        totalGross: e.grossAreaMq,
        totalGlazed: e.glazedAreaMq,
      });
    }
  }

  const out: GroupedOpeningScheduleEntry[] = [];
  for (const [groupKey, g] of map.entries()) {
    const s = g.sample;
    out.push({
      groupKey,
      count: g.codes.length,
      codes: g.codes,
      codesLabel: g.codes.join(', '),
      type: s.type,
      isEntryDoor: s.isEntryDoor,
      typeLabel: s.typeLabel,
      floorsLabel: Array.from(g.floors).join(', '),
      roomsLabel: g.rooms.size > 0 ? Array.from(g.rooms).join(' · ') : '—',
      widthCm: s.widthCm,
      heightCm: s.heightCm,
      sillHeightCm: s.sillHeightCm,
      lintelHeightCm: s.lintelHeightCm,
      leaves: s.leaves,
      swingDirection: s.swingDirection,
      openingDirection: s.openingDirection,
      unitGrossAreaMq: s.grossAreaMq,
      totalGrossAreaMq: Math.round(g.totalGross * 100) / 100,
      totalGlazedAreaMq: Math.round(g.totalGlazed * 100) / 100,
      notes: s.notes,
    });
  }
  return out;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[;"\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatItalianMq(mq: number): string {
  return mq.toFixed(2).replace('.', ',');
}

/**
 * Generates an Italian Excel-ready CSV string (UTF-8 BOM `\uFEFF`, `;` separator,
 * comma decimal on `mq`, strict quote/newline escaping).
 */
export function exportOpeningsCsv(
  entries: OpeningScheduleEntry[],
  grouped: boolean,
): string {
  const lines: string[] = [];

  if (grouped) {
    const groups = groupOpeningsSchedule(entries);
    lines.push(
      [
        'Codici',
        'Quantità',
        'Tipo',
        'Piani',
        'Locali',
        'Larghezza (cm)',
        'Altezza (cm)',
        'Parapetto (cm)',
        'Architrave (cm)',
        'Verso / Ante',
        'Superficie Totale (mq)',
        'Superficie Vetrata (mq)',
        'Note',
      ]
        .map(escapeCsvCell)
        .join(';'),
    );
    for (const g of groups) {
      lines.push(
        [
          g.codesLabel,
          g.count,
          g.typeLabel,
          g.floorsLabel,
          g.roomsLabel,
          g.widthCm,
          g.heightCm,
          g.sillHeightCm,
          g.lintelHeightCm,
          g.openingDirection,
          formatItalianMq(g.totalGrossAreaMq),
          formatItalianMq(g.totalGlazedAreaMq),
          g.notes,
        ]
          .map(escapeCsvCell)
          .join(';'),
      );
    }
  } else {
    lines.push(
      [
        'Codice',
        'Tipo',
        'Piano',
        'Locali',
        'Larghezza (cm)',
        'Altezza (cm)',
        'Parapetto (cm)',
        'Architrave (cm)',
        'Verso / Ante',
        'Superficie Lorda (mq)',
        'Superficie Vetrata (mq)',
        'Note',
      ]
        .map(escapeCsvCell)
        .join(';'),
    );
    for (const e of entries) {
      lines.push(
        [
          e.code,
          e.typeLabel,
          e.floorName,
          e.roomsLabel,
          e.widthCm,
          e.heightCm,
          e.sillHeightCm,
          e.lintelHeightCm,
          e.openingDirection,
          formatItalianMq(e.grossAreaMq),
          formatItalianMq(e.glazedAreaMq),
          e.notes,
        ]
          .map(escapeCsvCell)
          .join(';'),
      );
    }
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
