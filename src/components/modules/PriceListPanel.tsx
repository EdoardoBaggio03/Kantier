import { useMemo, useRef, useState } from 'react';
import {
  BookmarkCheck,
  Check,
  FileSpreadsheet,
  ListOrdered,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { LAYER_META, LAYER_ORDER } from '@/data/defaults';
import { NumericInput } from '@/components/ui/NumericInput';
import {
  buildPricingSnapshotFromResolved,
  computeMarkupFromSalePrice,
  DEFAULT_VAT_RATE,
  exportPriceListCsv,
  hasSavedDefaultPricing,
  loadSavedDefaultPricing,
  parsePriceListCsv,
  resolveProjectPriceList,
  saveDefaultPricing,
  VALID_VAT_RATES,
  type PriceListCsvImportResult,
} from '@/engine/pricing';
import { sanitizeFileName, saveCsvFile } from '@/services/fileIO';
import type { LayerId, PriceListEntry, PriceUnit, VatRate } from '@/types/project';

export function PriceListPanel() {
  const project = useProjectStore((s) => s.project);
  const hasGas = useProjectStore((s) => s.project.meta.hasGas === true);
  const setHasGas = useProjectStore((s) => s.setHasGas);
  const addPriceListItem = useProjectStore((s) => s.addPriceListItem);
  const deletePriceListItem = useProjectStore((s) => s.deletePriceListItem);
  const setProjectDefaultVat = useProjectStore((s) => s.setProjectDefaultVat);
  const setProjectDefaultMarkup = useProjectStore((s) => s.setProjectDefaultMarkup);
  const upsertPriceOverride = useProjectStore((s) => s.upsertPriceOverride);
  const resetPriceOverride = useProjectStore((s) => s.resetPriceOverride);
  const applyPriceListOverrides = useProjectStore((s) => s.applyPriceListOverrides);
  const resetProjectPricing = useProjectStore((s) => s.resetProjectPricing);
  const notify = useUiStore((s) => s.notify);

  const [query, setQuery] = useState('');
  const [layerFilter, setLayerFilter] = useState<'all' | LayerId>('all');
  const [globalMarkupDraft, setGlobalMarkupDraft] = useState<number>(
    project.pricing?.defaultMarkupPct ?? 0,
  );
  const [hasSavedDefault, setHasSavedDefault] = useState<boolean>(() =>
    hasSavedDefaultPricing(),
  );
  const [csvPreview, setCsvPreview] = useState<{
    fileName: string;
    result: PriceListCsvImportResult;
  } | null>(null);

  const csvInputRef = useRef<HTMLInputElement | null>(null);

  // New custom price item state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newKey, setNewKey] = useState('');
  const [newLayer, setNewLayer] = useState<LayerId>('electrical');
  const [newUnit, setNewUnit] = useState<PriceUnit>('pz');
  const [newMatCost, setNewMatCost] = useState(15);
  const [newLaborCost, setNewLaborCost] = useState(20);
  const [newWaste, setNewWaste] = useState(0);

  const resolvedEntries = useMemo(
    () => resolveProjectPriceList(project),
    [project],
  );

  const defaultVatRate: VatRate = project.pricing?.defaultVatRate ?? DEFAULT_VAT_RATE;

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return resolvedEntries
      .filter((item) => {
        if (layerFilter !== 'all' && item.layer !== layerFilter) return false;
        if (!q) return true;
        return (
          item.description.toLowerCase().includes(q) ||
          item.code.toLowerCase().includes(q) ||
          item.categoryLabel.toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) =>
          LAYER_ORDER.indexOf(a.layer) - LAYER_ORDER.indexOf(b.layer) ||
          a.description.localeCompare(b.description, 'it'),
      );
  }, [resolvedEntries, query, layerFilter]);

  const modifiedCount = useMemo(
    () => resolvedEntries.filter((e) => e.isModified).length,
    [resolvedEntries],
  );

  const handleApplyGlobalMarkup = () => {
    setProjectDefaultMarkup(Math.max(0, globalMarkupDraft), true);
    notify(`Ricarico ${globalMarkupDraft.toFixed(1).replace('.', ',')}% applicato a tutte le voci.`);
  };

  const handleExportCsv = async () => {
    try {
      const csv = exportPriceListCsv(resolvedEntries);
      const fileName = `${sanitizeFileName(project.meta.name)}_listino.csv`;
      const saved = await saveCsvFile(csv, fileName);
      if (saved) notify(`Listino esportato in CSV (${fileName}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore export CSV listino.', 'error');
    }
  };

  const handleCsvFileSelected = async (file: File) => {
    try {
      const text = await file.text();
      const knownCodes = resolvedEntries.map((e) => e.code);
      const parsed = parsePriceListCsv(text, knownCodes);
      setCsvPreview({ fileName: file.name, result: parsed });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore lettura file CSV.', 'error');
    } finally {
      if (csvInputRef.current) csvInputRef.current.value = '';
    }
  };

  const handleApplyCsvImport = () => {
    if (!csvPreview || csvPreview.result.entries.length === 0) return;
    const overrides: Record<string, Partial<PriceListEntry>> = {};
    for (const entry of csvPreview.result.entries) {
      overrides[entry.code] = {
        code: entry.code,
        materialCost: entry.materialCost,
        laborCost: entry.laborCost,
        markupPct: entry.markupPct,
        vatRate: entry.vatRate,
        ...(entry.description ? { description: entry.description } : {}),
        ...(entry.unit ? { unit: entry.unit } : {}),
      };
    }
    applyPriceListOverrides(overrides);
    notify(
      `Import CSV applicato (${csvPreview.result.entries.length} voci aggiornate, ${csvPreview.result.matchedCount} riconosciute).`,
    );
    setCsvPreview(null);
  };

  const handleSaveAsDefault = () => {
    try {
      const snapshot = buildPricingSnapshotFromResolved(resolvedEntries, project.pricing);
      saveDefaultPricing(snapshot);
      setHasSavedDefault(true);
      notify('Listino salvato su questo PC come predefinito per nuovi progetti.');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Impossibile salvare il listino predefinito.',
        'error',
      );
    }
  };

  const handleLoadSavedDefault = () => {
    const saved = loadSavedDefaultPricing();
    if (!saved) {
      notify('Nessun listino predefinito salvato su questo PC.', 'warn');
      return;
    }
    applyPriceListOverrides(saved.overrides ?? {}, {
      defaultMarkupPct: saved.defaultMarkupPct,
      defaultVatRate: saved.defaultVatRate,
      categoryVatRates: saved.categoryVatRates,
    });
    if (typeof saved.defaultMarkupPct === 'number') {
      setGlobalMarkupDraft(saved.defaultMarkupPct);
    }
    notify('Listino predefinito locale applicato a questo progetto.');
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedLabel = newLabel.trim();
    if (!trimmedLabel) {
      notify('Inserisci una descrizione per la nuova voce di listino.', 'warn');
      return;
    }
    const cleanKey =
      newKey
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_') || `custom_${Date.now().toString(36)}`;
    addPriceListItem({
      key: cleanKey,
      label: trimmedLabel,
      layer: newLayer,
      unit: newUnit,
      unitCostMaterial: Math.max(0, newMatCost),
      unitCostLabor: Math.max(0, newLaborCost),
      wastePercent: Math.max(0, newWaste),
    });
    setNewLabel('');
    setNewKey('');
    setShowAddForm(false);
    notify(`Voce "${trimmedLabel}" aggiunta al listino.`);
  };

  const handleResetAll = () => {
    if (
      !window.confirm(
        'Ripristinare tutti i prezzi, i ricarichi e le aliquote IVA di questo progetto ai valori predefiniti KANTIER?',
      )
    ) {
      return;
    }
    resetProjectPricing();
    setGlobalMarkupDraft(0);
    notify('Listino e ricarichi ripristinati ai valori predefiniti.');
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-canvas-bg">
      {/* Header & Global Controls */}
      <div className="shrink-0 border-b border-canvas-border bg-canvas-surface px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <ListOrdered className="h-4 w-4 text-ink-primary" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-mono text-xs font-bold uppercase tracking-widest text-ink-primary">
                  Listino Prezzi, Ricarichi & IVA (Area Interna)
                </h1>
                {modifiedCount > 0 && (
                  <span className="rounded-sm border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
                    {modifiedCount} mod.
                  </span>
                )}
              </div>
              <p className="text-xs text-ink-secondary">
                Modifica costi interni, ricarico %, prezzo vendita e IVA (4/10/22%). Costi e margini restano visibili solo internamente.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleCsvFileSelected(file);
              }}
            />

            <button
              type="button"
              onClick={() => void handleExportCsv()}
              className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-canvas-panel"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Esporta CSV</span>
            </button>

            <button
              type="button"
              onClick={() => csvInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-canvas-panel"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Importa CSV</span>
            </button>

            <button
              type="button"
              onClick={handleSaveAsDefault}
              title="Salva in locale su questo PC come listino predefinito per i nuovi progetti"
              className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-canvas-panel"
            >
              <BookmarkCheck className="h-3.5 w-3.5" />
              <span>Salva come predefinito</span>
            </button>

            {hasSavedDefault && (
              <button
                type="button"
                onClick={handleLoadSavedDefault}
                title="Applica il listino predefinito salvato su questo PC"
                className="rounded-sm border border-canvas-border bg-canvas-bg px-2 py-1.5 text-xs text-ink-secondary hover:text-ink-primary"
              >
                Carica predefinito
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowAddForm(!showAddForm)}
              className="flex items-center gap-1.5 rounded-sm border border-ink-primary bg-ink-primary px-2.5 py-1.5 text-xs font-medium text-white hover:bg-layer-structure"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Nuova voce</span>
            </button>

            <button
              type="button"
              onClick={handleResetAll}
              className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-canvas-panel"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Ripristina</span>
            </button>
          </div>
        </div>

        {/* Global Markup + Default VAT Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-canvas-border bg-canvas-bg px-3 py-2">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[11px] font-medium text-ink-secondary">
                Ricarico default:
              </span>
              <NumericInput
                value={globalMarkupDraft}
                min={0}
                max={300}
                step={5}
                precision={1}
                unit="%"
                aria-label="Ricarico percentuale default"
                onChange={setGlobalMarkupDraft}
                className="inline-flex w-20 items-center rounded-sm border border-canvas-borderStrong bg-canvas-surface focus-within:border-ink-primary"
                inputClassName="w-full bg-transparent px-2 py-0.5 text-right font-mono text-xs text-ink-primary focus:outline-none tabular-nums"
              />
              <button
                type="button"
                onClick={handleApplyGlobalMarkup}
                className="rounded-sm bg-ink-primary px-2.5 py-1 text-[11px] font-medium text-white hover:bg-layer-structure"
              >
                Applica a tutte le voci
              </button>
            </div>

            <div className="h-4 w-px bg-canvas-border hidden sm:block" />

            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[11px] font-medium text-ink-secondary">
                IVA default:
              </span>
              <div className="flex items-center rounded-sm border border-canvas-border bg-canvas-surface p-0.5">
                {VALID_VAT_RATES.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setProjectDefaultVat(rate)}
                    className={`rounded-sm px-2 py-0.5 font-mono text-[11px] transition-colors ${
                      defaultVatRate === rate
                        ? 'bg-ink-primary text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    {rate}%
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label
            title="Attiva o disattiva il layer Gas e i controlli normativi UNI 7129"
            className="flex items-center gap-2 rounded-sm border border-canvas-border bg-canvas-surface px-2.5 py-1 text-xs text-ink-primary cursor-pointer"
          >
            <input
              type="checkbox"
              checked={hasGas}
              onChange={(e) => {
                const next = e.target.checked;
                setHasGas(next);
                notify(
                  next
                    ? 'Impianto Gas riattivato (layer Gas e verifiche UNI 7129 attivi).'
                    : 'Modalità Tutto Elettrico (No Gas) attiva.',
                );
              }}
              className="accent-ink-primary"
            />
            <span className="font-medium">
              {hasGas ? 'Impianto Gas attivo' : 'Tutto Elettrico (No Gas)'}
            </span>
          </label>
        </div>

        {/* CSV Import Mini-Preview Banner */}
        {csvPreview && (
          <div className="rounded-sm border border-sky-300 bg-sky-50/70 p-3 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-sky-950">
                Anteprima import CSV: <span className="font-mono">{csvPreview.fileName}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCsvPreview(null)}
                  className="rounded-sm border border-canvas-borderStrong bg-white px-2.5 py-1 text-xs text-ink-primary hover:bg-canvas-bg"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  disabled={csvPreview.result.entries.length === 0}
                  onClick={handleApplyCsvImport}
                  className="flex items-center gap-1 rounded-sm bg-ink-primary px-3 py-1 text-xs font-medium text-white hover:bg-layer-structure disabled:opacity-40"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Applica import ({csvPreview.result.entries.length})</span>
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-sky-900">
              <span>Voci valide: <strong>{csvPreview.result.entries.length}</strong></span>
              <span>Codici riconosciuti: <strong>{csvPreview.result.matchedCount}</strong></span>
              {csvPreview.result.unknownCodes.length > 0 && (
                <span>
                  Codici nuovi/non mappati:{' '}
                  <strong>{csvPreview.result.unknownCodes.length}</strong>
                </span>
              )}
              {csvPreview.result.errors.length > 0 && (
                <span className="text-status-error">
                  Righe scartate: <strong>{csvPreview.result.errors.length}</strong>
                </span>
              )}
            </div>
            {csvPreview.result.errors.length > 0 && (
              <ul className="list-disc pl-5 text-[11px] text-status-error space-y-0.5">
                {csvPreview.result.errors.slice(0, 5).map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
                {csvPreview.result.errors.length > 5 && (
                  <li>…e altri {csvPreview.result.errors.length - 5} errori</li>
                )}
              </ul>
            )}
          </div>
        )}

        {/* Add Custom Item Collapsible Form */}
        {showAddForm && (
          <form
            onSubmit={handleAddCustom}
            className="grid grid-cols-1 md:grid-cols-7 gap-2 border border-canvas-borderStrong bg-canvas-bg p-3 rounded-sm items-end"
          >
            <label className="md:col-span-2 flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-ink-secondary">
                Descrizione voce
              </span>
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="es. Rivestimento ceramico bagno"
                className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-ink-secondary">Categoria</span>
              <select
                value={newLayer}
                onChange={(e) => setNewLayer(e.target.value as LayerId)}
                className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-ink-primary"
              >
                {LAYER_ORDER.map((lid) => (
                  <option key={lid} value={lid}>
                    {LAYER_META[lid].shortCode} — {LAYER_META[lid].label.split(' ')[0]}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-ink-secondary">U.M.</span>
              <select
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value as PriceUnit)}
                className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 font-mono text-xs text-ink-primary"
              >
                <option value="pz">pz</option>
                <option value="m">m</option>
                <option value="mq">mq</option>
                <option value="mc">mc</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-ink-secondary">€/u Mat.</span>
              <NumericInput
                step={0.5}
                min={0}
                value={newMatCost}
                aria-label="Costo materiale unitario"
                onChange={setNewMatCost}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-ink-secondary">€/u Manod.</span>
              <NumericInput
                step={0.5}
                min={0}
                value={newLaborCost}
                aria-label="Costo manodopera unitario"
                onChange={setNewLaborCost}
              />
            </label>

            <div className="flex items-end gap-1.5">
              <label className="flex-1 flex flex-col gap-1">
                <span className="text-[10px] font-mono uppercase text-ink-secondary">Sfrido %</span>
                <NumericInput
                  step={1}
                  min={0}
                  max={100}
                  value={newWaste}
                  aria-label="Sfrido percentuale"
                  onChange={setNewWaste}
                />
              </label>
              <button
                type="submit"
                className="rounded-sm bg-ink-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-layer-structure"
              >
                Salva
              </button>
            </div>
          </form>
        )}

        {/* Search & Category Filters */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 border border-canvas-border bg-canvas-bg rounded-sm px-2.5 py-1 w-72 focus-within:border-ink-primary">
            <Search className="h-3.5 w-3.5 text-ink-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cerca voce o codice..."
              className="w-full bg-transparent text-xs text-ink-primary focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setLayerFilter('all')}
              className={`rounded-sm border px-2 py-1 text-xs ${
                layerFilter === 'all'
                  ? 'border-ink-primary bg-ink-primary text-white font-medium'
                  : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:text-ink-primary'
              }`}
            >
              Tutte ({resolvedEntries.length})
            </button>
            {(
              (hasGas
                ? ['structure', 'electrical', 'plumbing', 'heating', 'gas']
                : ['structure', 'electrical', 'plumbing', 'heating']) as LayerId[]
            ).map((lid) => (
              <button
                key={lid}
                type="button"
                onClick={() => setLayerFilter(lid)}
                className={`flex items-center gap-1.5 rounded-sm border px-2 py-1 text-xs ${
                  layerFilter === lid
                    ? 'border-ink-primary bg-canvas-panel font-semibold text-ink-primary'
                    : 'border-canvas-border bg-canvas-surface text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-[1px]"
                  style={{ backgroundColor: LAYER_META[lid].color }}
                />
                <span>{LAYER_META[lid].shortCode}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Editable Price Table */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div className="mx-auto max-w-7xl border border-canvas-border bg-canvas-surface overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-canvas-border bg-canvas-panel font-mono text-[10px] uppercase text-ink-secondary">
                <th className="px-2.5 py-2 font-semibold">Codice</th>
                <th className="px-2.5 py-2 font-semibold">Descrizione</th>
                <th className="px-2 py-2 text-center font-semibold">U.M.</th>
                <th className="px-2 py-2 text-right font-semibold">Costo mat.</th>
                <th className="px-2 py-2 text-right font-semibold">Costo manod.</th>
                <th className="px-2 py-2 text-right font-semibold">Ricarico %</th>
                <th className="px-2 py-2 text-right font-semibold">Prezzo vendita</th>
                <th className="px-2 py-2 text-center font-semibold">IVA</th>
                <th className="px-2 py-2 text-center font-semibold">Azioni</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-canvas-border">
              {filteredItems.map((item) => (
                <tr key={item.id} className="hover:bg-canvas-bg/50">
                  <td className="px-2.5 py-1.5 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 shrink-0 rounded-[1px]"
                        style={{ backgroundColor: LAYER_META[item.layer].color }}
                        title={item.categoryLabel}
                      />
                      <span className="font-mono text-[10px] text-ink-secondary">{item.code}</span>
                      {item.isModified && (
                        <span
                          title="Voce modificata rispetto al listino predefinito"
                          className="rounded-[2px] border border-amber-300 bg-amber-50 px-1 py-0.2 font-mono text-[9px] font-semibold text-amber-800"
                        >
                          Mod
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-2.5 py-1.5">
                    <input
                      type="text"
                      value={item.description}
                      onChange={(e) =>
                        upsertPriceOverride(item.code, { description: e.target.value })
                      }
                      className="w-full min-w-[200px] rounded-sm border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-medium text-ink-primary hover:border-canvas-border focus:border-ink-primary focus:bg-canvas-bg focus:outline-none"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-center font-mono text-[11px] text-ink-secondary">
                    {item.unit}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <NumericInput
                      min={0}
                      step={0.5}
                      precision={2}
                      value={item.materialCost}
                      aria-label={`Costo materiale ${item.code}`}
                      onChange={(v) =>
                        upsertPriceOverride(item.code, { materialCost: Math.max(0, v) })
                      }
                      className="inline-flex w-20 items-center rounded-sm border border-canvas-border bg-canvas-bg focus-within:border-ink-primary"
                      inputClassName="w-full bg-transparent px-2 py-0.5 text-right font-mono text-xs text-ink-primary focus:outline-none tabular-nums"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <NumericInput
                      min={0}
                      step={0.5}
                      precision={2}
                      value={item.laborCost}
                      aria-label={`Costo manodopera ${item.code}`}
                      onChange={(v) =>
                        upsertPriceOverride(item.code, { laborCost: Math.max(0, v) })
                      }
                      className="inline-flex w-20 items-center rounded-sm border border-canvas-border bg-canvas-bg focus-within:border-ink-primary"
                      inputClassName="w-full bg-transparent px-2 py-0.5 text-right font-mono text-xs text-ink-primary focus:outline-none tabular-nums"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <NumericInput
                      min={0}
                      max={500}
                      step={5}
                      precision={1}
                      value={item.markupPct}
                      aria-label={`Ricarico percentuale ${item.code}`}
                      onChange={(v) =>
                        upsertPriceOverride(item.code, { markupPct: Math.max(0, v) })
                      }
                      className="inline-flex w-18 items-center rounded-sm border border-canvas-border bg-canvas-bg focus-within:border-ink-primary"
                      inputClassName="w-full bg-transparent px-2 py-0.5 text-right font-mono text-xs text-ink-primary focus:outline-none tabular-nums"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <NumericInput
                      min={0}
                      step={1}
                      precision={2}
                      value={item.unitSalePrice}
                      aria-label={`Prezzo vendita ${item.code}`}
                      onChange={(sale) => {
                        const nextMarkup = computeMarkupFromSalePrice(item.unitCost, sale);
                        upsertPriceOverride(item.code, { markupPct: nextMarkup });
                      }}
                      className="inline-flex w-22 items-center rounded-sm border border-canvas-borderStrong bg-canvas-surface focus-within:border-ink-primary"
                      inputClassName="w-full bg-transparent px-2 py-0.5 text-right font-mono text-xs font-semibold text-ink-primary focus:outline-none tabular-nums"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <select
                      value={item.vatRate}
                      aria-label={`IVA ${item.code}`}
                      onChange={(e) =>
                        upsertPriceOverride(item.code, {
                          vatRate: Number(e.target.value) as VatRate,
                        })
                      }
                      className="rounded-sm border border-canvas-border bg-canvas-bg px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-primary focus:border-ink-primary focus:outline-none"
                    >
                      {VALID_VAT_RATES.map((rate) => (
                        <option key={rate} value={rate}>
                          {rate}%
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1.5 text-center whitespace-nowrap">
                    <div className="inline-flex items-center gap-0.5">
                      {item.isModified && (
                        <button
                          type="button"
                          onClick={() => resetPriceOverride(item.code)}
                          title="Ripristina riga ai valori predefiniti"
                          className="rounded-sm p-1 text-ink-muted hover:bg-canvas-panel hover:text-ink-primary transition-colors"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {item.id.startsWith('pl_') && (
                        <button
                          type="button"
                          onClick={() => deletePriceListItem(item.id)}
                          title="Elimina voce personalizzata"
                          className="rounded-sm p-1 text-ink-muted hover:bg-red-50 hover:text-status-error transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
