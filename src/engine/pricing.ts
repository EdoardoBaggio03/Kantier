import type {
  KantierProject,
  LayerId,
  PriceListEntry,
  PriceListItem,
  PriceUnit,
  ProjectPricingConfig,
  VatRate,
} from '@/types/project';
import { createDefaultPriceList, LAYER_META } from '@/data/defaults';

export const VALID_VAT_RATES: readonly VatRate[] = [4, 10, 22];
export const DEFAULT_VAT_RATE: VatRate = 10;
export const DEFAULT_PRICELIST_STORAGE_KEY = 'kantier.defaultPriceList';

export interface ResolvedPriceEntry extends PriceListEntry {
  id: string;
  layer: LayerId;
  categoryLabel: string;
  description: string;
  unit: PriceUnit;
  wastePercent: number;
  unitCost: number;
  unitSalePrice: number;
  isModified: boolean;
  hasExplicitVatOverride: boolean;
  hasExplicitMarkupOverride: boolean;
}

export interface PriceListCsvImportResult {
  entries: PriceListEntry[];
  matchedCount: number;
  unknownCodes: string[];
  errors: string[];
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function isValidVatRate(value: unknown): value is VatRate {
  return value === 4 || value === 10 || value === 22;
}

export function computeUnitCost(materialCost: number, laborCost: number): number {
  return round2(Math.max(0, materialCost) + Math.max(0, laborCost));
}

export function computeUnitSalePrice(unitCost: number, markupPct: number): number {
  return round2(Math.max(0, unitCost) * (1 + markupPct / 100));
}

export function computeMarkupFromSalePrice(unitCost: number, salePrice: number): number {
  if (!Number.isFinite(unitCost) || unitCost <= 0) return 0;
  if (!Number.isFinite(salePrice) || salePrice < 0) return 0;
  return round2(((salePrice / unitCost) - 1) * 100);
}

/**
 * Returns the canonical default price catalog derived directly from KANTIER's
 * built-in `createDefaultPriceList()`, with `markupPct = 0` and `vatRate = 10`
 * so unmodified projects have zero total drift vs v0.8.0.
 */
export function getDefaultPriceList(): ResolvedPriceEntry[] {
  return createDefaultPriceList().map((item) => {
    const unitCost = computeUnitCost(item.unitCostMaterial, item.unitCostLabor);
    return {
      id: item.id,
      code: item.key,
      layer: item.layer,
      categoryLabel: LAYER_META[item.layer]?.label ?? item.layer,
      description: item.label,
      unit: item.unit,
      materialCost: item.unitCostMaterial,
      laborCost: item.unitCostLabor,
      wastePercent: item.wastePercent,
      markupPct: 0,
      vatRate: DEFAULT_VAT_RATE,
      unitCost,
      unitSalePrice: unitCost,
      isModified: false,
      hasExplicitVatOverride: false,
      hasExplicitMarkupOverride: false,
    };
  });
}

const DEFAULT_CATALOG_BY_CODE = new Map<string, PriceListItem>(
  createDefaultPriceList().map((item) => [item.key, item]),
);

function normalizePriceUnit(raw: string | undefined, fallback: PriceUnit): PriceUnit {
  if (raw === 'm' || raw === 'pz' || raw === 'mq' || raw === 'mc') return raw;
  return fallback;
}

/**
 * Resolves the effective pricing parameters for a single BOM code using the
 * strict precedence order:
 * - Costs/Label/Unit/Waste: `project.pricing.overrides[code]` -> `project.priceList` -> built-in default
 * - Markup: `override.markupPct` -> `project.pricing.defaultMarkupPct` -> `0`
 * - VAT: `override.vatRate` -> `project.pricing.categoryVatRates[category]` -> `project.pricing.defaultVatRate` -> `fallbackVatRate`
 */
export function resolvePriceForCode(
  project: KantierProject,
  code: string,
  category: string,
  fallbackUnit: PriceUnit,
  fallbackVatRate: VatRate | 0 = DEFAULT_VAT_RATE,
): {
  materialCost: number;
  laborCost: number;
  unitCost: number;
  markupPct: number;
  unitSalePrice: number;
  vatRate: VatRate | 0;
  wastePercent: number;
  label?: string;
  unit: PriceUnit;
} {
  const exactBase =
    project.priceList.find((p) => p.key === code) ?? DEFAULT_CATALOG_BY_CODE.get(code);
  const sameLayerBase =
    exactBase ??
    project.priceList.find((p) => p.layer === category && p.unit === fallbackUnit);

  const baseMaterial = sameLayerBase?.unitCostMaterial ?? 0;
  const baseLabor = sameLayerBase?.unitCostLabor ?? 0;
  const baseWaste = sameLayerBase?.wastePercent ?? (fallbackUnit === 'm' ? 10 : 0);

  const pricing = project.pricing;
  const override = pricing?.overrides?.[code];

  const materialCost =
    typeof override?.materialCost === 'number' && Number.isFinite(override.materialCost)
      ? Math.max(0, override.materialCost)
      : baseMaterial;
  const laborCost =
    typeof override?.laborCost === 'number' && Number.isFinite(override.laborCost)
      ? Math.max(0, override.laborCost)
      : baseLabor;
  const wastePercent =
    typeof override?.wastePercent === 'number' && Number.isFinite(override.wastePercent)
      ? Math.max(0, override.wastePercent)
      : baseWaste;

  const markupPct =
    typeof override?.markupPct === 'number' && Number.isFinite(override.markupPct)
      ? override.markupPct
      : typeof pricing?.defaultMarkupPct === 'number' &&
          Number.isFinite(pricing.defaultMarkupPct)
        ? pricing.defaultMarkupPct
        : 0;

  const categoryVat = pricing?.categoryVatRates?.[category];
  const resolvedVat: VatRate | 0 = isValidVatRate(override?.vatRate)
    ? override.vatRate
    : isValidVatRate(categoryVat)
      ? categoryVat
      : isValidVatRate(pricing?.defaultVatRate)
        ? pricing.defaultVatRate
        : fallbackVatRate;

  const unitCost = computeUnitCost(materialCost, laborCost);
  const unitSalePrice = computeUnitSalePrice(unitCost, markupPct);

  return {
    materialCost,
    laborCost,
    unitCost,
    markupPct,
    unitSalePrice,
    vatRate: resolvedVat,
    wastePercent,
    label: override?.description?.trim() || exactBase?.label || sameLayerBase?.label,
    unit: normalizePriceUnit(override?.unit, exactBase?.unit ?? fallbackUnit),
  };
}

/**
 * Resolves the full editable price list for the UI `Listino` tab & CSV export.
 */
export function resolveProjectPriceList(
  project: KantierProject,
  fallbackVatRate: VatRate = DEFAULT_VAT_RATE,
): ResolvedPriceEntry[] {
  const pricing = project.pricing;
  const defaultMarkup =
    typeof pricing?.defaultMarkupPct === 'number' && Number.isFinite(pricing.defaultMarkupPct)
      ? pricing.defaultMarkupPct
      : 0;
  const defaultVat: VatRate = isValidVatRate(pricing?.defaultVatRate)
    ? pricing.defaultVatRate
    : fallbackVatRate;

  return project.priceList.map((item) => {
    const override = pricing?.overrides?.[item.key];
    const builtin = DEFAULT_CATALOG_BY_CODE.get(item.key);

    const materialCost =
      typeof override?.materialCost === 'number' && Number.isFinite(override.materialCost)
        ? Math.max(0, override.materialCost)
        : item.unitCostMaterial;
    const laborCost =
      typeof override?.laborCost === 'number' && Number.isFinite(override.laborCost)
        ? Math.max(0, override.laborCost)
        : item.unitCostLabor;
    const wastePercent =
      typeof override?.wastePercent === 'number' && Number.isFinite(override.wastePercent)
        ? Math.max(0, override.wastePercent)
        : item.wastePercent;

    const hasExplicitMarkupOverride =
      typeof override?.markupPct === 'number' && Number.isFinite(override.markupPct);
    const markupPct = hasExplicitMarkupOverride ? override.markupPct! : defaultMarkup;

    const hasExplicitVatOverride = isValidVatRate(override?.vatRate);
    const categoryVat = pricing?.categoryVatRates?.[item.layer];
    const vatRate: VatRate = hasExplicitVatOverride
      ? override!.vatRate!
      : isValidVatRate(categoryVat)
        ? categoryVat
        : defaultVat;

    const description = override?.description?.trim() || item.label;
    const unit = normalizePriceUnit(override?.unit, item.unit);
    const unitCost = computeUnitCost(materialCost, laborCost);
    const unitSalePrice = computeUnitSalePrice(unitCost, markupPct);

    const isModified =
      !builtin ||
      Math.abs(materialCost - builtin.unitCostMaterial) > 1e-6 ||
      Math.abs(laborCost - builtin.unitCostLabor) > 1e-6 ||
      Math.abs(wastePercent - builtin.wastePercent) > 1e-6 ||
      Math.abs(markupPct) > 1e-6 ||
      vatRate !== DEFAULT_VAT_RATE ||
      description !== builtin.label ||
      unit !== builtin.unit;

    return {
      id: item.id,
      code: item.key,
      layer: item.layer,
      categoryLabel: LAYER_META[item.layer]?.label ?? item.layer,
      description,
      unit,
      materialCost,
      laborCost,
      wastePercent,
      markupPct,
      vatRate,
      unitCost,
      unitSalePrice,
      isModified,
      hasExplicitVatOverride,
      hasExplicitMarkupOverride,
    };
  });
}

// ---------------------------------------------------------------------------
// Local-only user default price list persistence (`localStorage`)
// ---------------------------------------------------------------------------

export function loadSavedDefaultPricing(): ProjectPricingConfig | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(DEFAULT_PRICELIST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ProjectPricingConfig;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveDefaultPricing(config: ProjectPricingConfig): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(DEFAULT_PRICELIST_STORAGE_KEY, JSON.stringify(config));
}

export function hasSavedDefaultPricing(): boolean {
  return loadSavedDefaultPricing() !== null;
}

export function clearSavedDefaultPricing(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(DEFAULT_PRICELIST_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Builds a clean `ProjectPricingConfig` snapshot from resolved entries so it can
 * be stored in `localStorage` as the user's personal default price list.
 */
export function buildPricingSnapshotFromResolved(
  entries: ResolvedPriceEntry[],
  currentConfig?: ProjectPricingConfig,
): ProjectPricingConfig {
  const overrides: Record<string, Partial<PriceListEntry>> = {};
  for (const e of entries) {
    overrides[e.code] = {
      code: e.code,
      materialCost: e.materialCost,
      laborCost: e.laborCost,
      markupPct: e.markupPct,
      vatRate: e.vatRate,
      description: e.description,
      unit: e.unit,
      wastePercent: e.wastePercent,
    };
  }
  return {
    defaultMarkupPct: currentConfig?.defaultMarkupPct ?? 0,
    defaultVatRate: currentConfig?.defaultVatRate ?? DEFAULT_VAT_RATE,
    ...(currentConfig?.categoryVatRates
      ? { categoryVatRates: { ...currentConfig.categoryVatRates } }
      : {}),
    overrides,
  };
}

// ---------------------------------------------------------------------------
// Italian Excel CSV Export & Robust Import
// ---------------------------------------------------------------------------

function formatItDecimal(value: number, decimals = 2): string {
  return value.toFixed(decimals).replace('.', ',');
}

function escapeCsvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/**
 * Exports price list entries to Italian Excel CSV (`\uFEFF` BOM, `;`, decimal comma).
 * Columns: Codice;Categoria;Descrizione;UM;CostoMateriale;CostoManodopera;RicaricoPct;PrezzoVendita;IVA
 */
export function exportPriceListCsv(entries: ResolvedPriceEntry[]): string {
  const lines: string[] = [
    [
      'Codice',
      'Categoria',
      'Descrizione',
      'UM',
      'CostoMateriale',
      'CostoManodopera',
      'RicaricoPct',
      'PrezzoVendita',
      'IVA',
    ].join(';'),
  ];

  for (const e of entries) {
    lines.push(
      [
        escapeCsvCell(e.code),
        escapeCsvCell(e.categoryLabel),
        escapeCsvCell(e.description),
        escapeCsvCell(e.unit),
        formatItDecimal(e.materialCost, 2),
        formatItDecimal(e.laborCost, 2),
        formatItDecimal(e.markupPct, 2),
        formatItDecimal(e.unitSalePrice, 2),
        String(e.vatRate),
      ].join(';'),
    );
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

function parseCsvRows(text: string, delimiter: ';' | ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function detectCsvDelimiter(firstLine: string): ';' | ',' {
  let semicolons = 0;
  let commas = 0;
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ';') semicolons += 1;
      else if (ch === ',') commas += 1;
    }
  }
  return semicolons >= commas ? ';' : ',';
}

function normalizeHeaderName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function parseLocaleNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const cleaned = raw
    .trim()
    .replace(/[€%\s]/g, '');
  if (!cleaned) return null;
  // Handle thousands dot + decimal comma (e.g. "1.234,50") vs plain decimal comma ("12,50") vs dot ("12.50")
  let normalized = cleaned;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',')) {
    normalized = cleaned.replace(',', '.');
  }
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

/**
 * Robust CSV parser for price list import.
 * Auto-detects `;` or `,`, removes UTF-8 BOM, supports quoted cells & Italian decimal commas,
 * validates VAT in `{4, 10, 22}` and non-negative finite numbers.
 */
export function parsePriceListCsv(
  csvText: string,
  knownCodes?: Iterable<string>,
): PriceListCsvImportResult {
  const cleanText = csvText.replace(/^\uFEFF/, '').trim();
  if (!cleanText) {
    return {
      entries: [],
      matchedCount: 0,
      unknownCodes: [],
      errors: ['Il file CSV è vuoto.'],
    };
  }

  const firstNewline = cleanText.search(/\r?\n/);
  const firstLine = firstNewline >= 0 ? cleanText.slice(0, firstNewline) : cleanText;
  const delimiter = detectCsvDelimiter(firstLine);
  const rows = parseCsvRows(cleanText, delimiter);

  if (rows.length < 2) {
    return {
      entries: [],
      matchedCount: 0,
      unknownCodes: [],
      errors: ['Il file CSV deve contenere almeno una riga di intestazione e una riga dati.'],
    };
  }

  const headers = rows[0]!.map(normalizeHeaderName);
  const colIndex = (aliases: string[]): number =>
    headers.findIndex((h) => aliases.includes(h));

  const idxCode = colIndex(['codice', 'code', 'key', 'chiave', 'tariffa']);
  const idxDesc = colIndex(['descrizione', 'description', 'voce', 'label']);
  const idxUnit = colIndex(['um', 'unit', 'unitamisura', 'unitadimisura']);
  const idxMat = colIndex(['costomateriale', 'materialcost', 'materiale', 'materiali', 'umat']);
  const idxLab = colIndex(['costomanodopera', 'laborcost', 'manodopera', 'umanod']);
  const idxMarkup = colIndex(['ricaricopct', 'ricarico', 'markuppct', 'markup']);
  const idxSale = colIndex(['prezzovendita', 'unitsaleprice', 'vendita', 'prezzo']);
  const idxVat = colIndex(['iva', 'vat', 'vatrate', 'aliquotaiva']);

  if (idxCode < 0) {
    return {
      entries: [],
      matchedCount: 0,
      unknownCodes: [],
      errors: ['Colonna obbligatoria "Codice" non trovata nell\'intestazione CSV.'],
    };
  }

  const knownSet = knownCodes
    ? new Set(knownCodes)
    : new Set(createDefaultPriceList().map((p) => p.key));

  const entries: PriceListEntry[] = [];
  const unknownCodes: string[] = [];
  const errors: string[] = [];
  let matchedCount = 0;

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r]!;
    const lineNum = r + 1;
    const code = (row[idxCode] ?? '').trim();
    if (!code) {
      errors.push(`Riga ${lineNum}: codice mancante.`);
      continue;
    }

    const matRaw = idxMat >= 0 ? row[idxMat] : undefined;
    const labRaw = idxLab >= 0 ? row[idxLab] : undefined;
    const markupRaw = idxMarkup >= 0 ? row[idxMarkup] : undefined;
    const saleRaw = idxSale >= 0 ? row[idxSale] : undefined;
    const vatRaw = idxVat >= 0 ? row[idxVat] : undefined;

    const materialCost = matRaw !== undefined && matRaw !== '' ? parseLocaleNumber(matRaw) : 0;
    const laborCost = labRaw !== undefined && labRaw !== '' ? parseLocaleNumber(labRaw) : 0;

    if (materialCost === null || materialCost < 0) {
      errors.push(`Riga ${lineNum} (${code}): CostoMateriale non valido ("${matRaw ?? ''}").`);
      continue;
    }
    if (laborCost === null || laborCost < 0) {
      errors.push(`Riga ${lineNum} (${code}): CostoManodopera non valido ("${labRaw ?? ''}").`);
      continue;
    }

    const unitCost = computeUnitCost(materialCost, laborCost);
    let markupPct = 0;

    if (markupRaw !== undefined && markupRaw !== '') {
      const parsedMarkup = parseLocaleNumber(markupRaw);
      if (parsedMarkup === null || parsedMarkup < 0) {
        errors.push(`Riga ${lineNum} (${code}): RicaricoPct non valido ("${markupRaw}").`);
        continue;
      }
      markupPct = round2(parsedMarkup);
    } else if (saleRaw !== undefined && saleRaw !== '') {
      const parsedSale = parseLocaleNumber(saleRaw);
      if (parsedSale === null || parsedSale < 0) {
        errors.push(`Riga ${lineNum} (${code}): PrezzoVendita non valido ("${saleRaw}").`);
        continue;
      }
      markupPct = Math.max(0, computeMarkupFromSalePrice(unitCost, parsedSale));
    }

    let vatRate: VatRate = DEFAULT_VAT_RATE;
    if (vatRaw !== undefined && vatRaw !== '') {
      const parsedVat = parseLocaleNumber(vatRaw);
      if (parsedVat === null || !isValidVatRate(parsedVat)) {
        errors.push(
          `Riga ${lineNum} (${code}): aliquota IVA "${vatRaw}" non valida (ammessi solo 4, 10, 22).`,
        );
        continue;
      }
      vatRate = parsedVat;
    }

    const description = idxDesc >= 0 ? (row[idxDesc] ?? '').trim() || undefined : undefined;
    const unit = idxUnit >= 0 ? (row[idxUnit] ?? '').trim() || undefined : undefined;

    entries.push({
      code,
      materialCost: round2(materialCost),
      laborCost: round2(laborCost),
      markupPct,
      vatRate,
      ...(description ? { description } : {}),
      ...(unit ? { unit } : {}),
    });

    if (knownSet.has(code)) {
      matchedCount += 1;
    } else {
      unknownCodes.push(code);
    }
  }

  return {
    entries,
    matchedCount,
    unknownCodes,
    errors,
  };
}
