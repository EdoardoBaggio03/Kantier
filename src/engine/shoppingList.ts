import type {
  FurnitureShoppingInfo,
  KantierProject,
  ShoppingStatus,
} from '@/types/project';
import { findRoomAtPoint } from '@/engine/mepRouting';

export const SHOPPING_STATUS_LABELS: Record<ShoppingStatus, string> = {
  proposed: 'Proposto',
  approved: 'Approvato',
  ordered: 'Ordinato',
  delivered: 'Consegnato',
};

export interface ShoppingListEntry {
  furnitureId: string;
  floorId: string;
  floorName: string;
  roomName: string;
  name: string;
  presetKey?: string;
  brand: string;
  model: string;
  supplier: string;
  url: string | null;
  rawUrl: string;
  unitPrice: number | null;
  status: ShoppingStatus;
  notes: string;
  hasShoppingCard: boolean;
}

export interface GroupedShoppingListEntry {
  groupKey: string;
  furnitureIds: string[];
  quantity: number;
  name: string;
  presetKey?: string;
  brand: string;
  model: string;
  supplier: string;
  url: string | null;
  unitPrice: number | null;
  subtotal: number;
  status: ShoppingStatus;
  floorsLabel: string;
  roomsLabel: string;
  notes: string;
}

export interface ShoppingSummary {
  totalProposed: number;
  totalApproved: number;
  totalOrdered: number;
  totalDelivered: number;
  grandTotal: number;
  pricedCount: number;
  totalCount: number;
}

/**
 * Strictly validates an external product URL, permitting ONLY `http:` and `https:`.
 * Rejects `javascript:`, `data:`, `file:`, relative paths, and malformed URLs.
 */
export function sanitizeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function hasPopulatedShoppingInfo(info?: FurnitureShoppingInfo): boolean {
  if (!info) return false;
  return Boolean(
    info.brand?.trim() ||
      info.model?.trim() ||
      info.supplier?.trim() ||
      info.url?.trim() ||
      info.notes?.trim() ||
      (typeof info.unitPrice === 'number' && Number.isFinite(info.unitPrice) && info.unitPrice > 0) ||
      info.status !== undefined,
  );
}

/**
 * Builds the furniture shopping list & budget summary across all floors (strictly separate
 * from `computeBom()` construction totals).
 */
export function buildShoppingList(
  project: KantierProject,
  options?: { includeUnassigned?: boolean; floorId?: string | 'all' },
): { entries: ShoppingListEntry[]; summary: ShoppingSummary } {
  const includeUnassigned = options?.includeUnassigned ?? false;
  const floorFilter = options?.floorId ?? 'all';

  const entries: ShoppingListEntry[] = [];
  let totalProposed = 0;
  let totalApproved = 0;
  let totalOrdered = 0;
  let totalDelivered = 0;
  let pricedCount = 0;

  for (const floor of project.floors) {
    if (floorFilter !== 'all' && floor.id !== floorFilter) continue;

    for (const item of floor.furniture) {
      const hasCard = hasPopulatedShoppingInfo(item.shopping);
      if (!includeUnassigned && !hasCard) continue;

      const s = item.shopping;
      const room = findRoomAtPoint(item.position, floor.rooms);
      const status: ShoppingStatus = s?.status ?? 'proposed';
      const unitPrice =
        typeof s?.unitPrice === 'number' && Number.isFinite(s.unitPrice) && s.unitPrice >= 0
          ? Math.round(s.unitPrice * 100) / 100
          : null;

      if (unitPrice !== null && unitPrice > 0) {
        pricedCount += 1;
        if (status === 'proposed') totalProposed += unitPrice;
        else if (status === 'approved') totalApproved += unitPrice;
        else if (status === 'ordered') totalOrdered += unitPrice;
        else totalDelivered += unitPrice;
      }

      entries.push({
        furnitureId: item.id,
        floorId: floor.id,
        floorName: floor.name,
        roomName: room?.name ?? '—',
        name: item.name,
        presetKey: item.presetKey,
        brand: s?.brand?.trim() ?? '',
        model: s?.model?.trim() ?? '',
        supplier: s?.supplier?.trim() ?? '',
        url: sanitizeExternalUrl(s?.url),
        rawUrl: s?.url?.trim() ?? '',
        unitPrice,
        status,
        notes: s?.notes?.trim() ?? '',
        hasShoppingCard: hasCard,
      });
    }
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const grandTotal = round2(totalProposed + totalApproved + totalOrdered + totalDelivered);

  return {
    entries,
    summary: {
      totalProposed: round2(totalProposed),
      totalApproved: round2(totalApproved),
      totalOrdered: round2(totalOrdered),
      totalDelivered: round2(totalDelivered),
      grandTotal,
      pricedCount,
      totalCount: entries.length,
    },
  };
}

/** Groups identical furniture shopping entries by presetKey + brand + model + unitPrice + status. */
export function groupShoppingList(
  entries: ShoppingListEntry[],
): GroupedShoppingListEntry[] {
  const map = new Map<
    string,
    {
      sample: ShoppingListEntry;
      ids: string[];
      floors: Set<string>;
      rooms: Set<string>;
    }
  >();

  for (const e of entries) {
    const key = [
      e.presetKey ?? e.name.toLowerCase(),
      e.brand.toLowerCase(),
      e.model.toLowerCase(),
      e.unitPrice ?? 'none',
      e.status,
    ].join('|');

    const existing = map.get(key);
    if (existing) {
      existing.ids.push(e.furnitureId);
      existing.floors.add(e.floorName);
      if (e.roomName !== '—') existing.rooms.add(e.roomName);
    } else {
      map.set(key, {
        sample: e,
        ids: [e.furnitureId],
        floors: new Set([e.floorName]),
        rooms: new Set(e.roomName !== '—' ? [e.roomName] : []),
      });
    }
  }

  const out: GroupedShoppingListEntry[] = [];
  for (const [groupKey, g] of map.entries()) {
    const s = g.sample;
    const qty = g.ids.length;
    const subtotal =
      s.unitPrice !== null ? Math.round(s.unitPrice * qty * 100) / 100 : 0;

    out.push({
      groupKey,
      furnitureIds: g.ids,
      quantity: qty,
      name: s.name,
      presetKey: s.presetKey,
      brand: s.brand,
      model: s.model,
      supplier: s.supplier,
      url: s.url,
      unitPrice: s.unitPrice,
      subtotal,
      status: s.status,
      floorsLabel: Array.from(g.floors).join(', '),
      roomsLabel: g.rooms.size > 0 ? Array.from(g.rooms).join(' · ') : '—',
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

function formatCsvPrice(val: number | null): string {
  if (val === null) return '';
  return val.toFixed(2).replace('.', ',');
}

/** Generates an Italian Excel-ready CSV string (UTF-8 BOM `\uFEFF`, `;` separator, comma decimal). */
export function exportShoppingCsv(
  entries: ShoppingListEntry[],
  grouped: boolean,
): string {
  const lines: string[] = [];

  if (grouped) {
    const groups = groupShoppingList(entries);
    lines.push(
      [
        'Arredo',
        'Qtà',
        'Marca',
        'Modello / Cod.',
        'Fornitore',
        'Piani',
        'Locali',
        'Prezzo Unitario (EUR)',
        'Subtotale (EUR)',
        'Stato',
        'Link',
        'Note',
      ]
        .map(escapeCsvCell)
        .join(';'),
    );
    for (const g of groups) {
      lines.push(
        [
          g.name,
          g.quantity,
          g.brand,
          g.model,
          g.supplier,
          g.floorsLabel,
          g.roomsLabel,
          formatCsvPrice(g.unitPrice),
          formatCsvPrice(g.unitPrice !== null ? g.subtotal : null),
          SHOPPING_STATUS_LABELS[g.status],
          g.url ?? '',
          g.notes,
        ]
          .map(escapeCsvCell)
          .join(';'),
      );
    }
  } else {
    lines.push(
      [
        'Arredo',
        'Piano',
        'Stanza',
        'Marca',
        'Modello / Cod.',
        'Fornitore',
        'Prezzo Unitario (EUR)',
        'Stato',
        'Link',
        'Note',
      ]
        .map(escapeCsvCell)
        .join(';'),
    );
    for (const e of entries) {
      lines.push(
        [
          e.name,
          e.floorName,
          e.roomName,
          e.brand,
          e.model,
          e.supplier,
          formatCsvPrice(e.unitPrice),
          SHOPPING_STATUS_LABELS[e.status],
          e.url ?? '',
          e.notes,
        ]
          .map(escapeCsvCell)
          .join(';'),
      );
    }
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
