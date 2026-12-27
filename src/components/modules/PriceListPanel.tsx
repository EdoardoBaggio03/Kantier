import { useMemo, useState } from 'react';
import { ListOrdered, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { LAYER_META, LAYER_ORDER } from '@/data/defaults';
import type { LayerId, PriceUnit } from '@/types/project';

export function PriceListPanel() {
  const priceList = useProjectStore((s) => s.project.priceList);
  const hasGas = useProjectStore((s) => s.project.meta.hasGas === true);
  const setHasGas = useProjectStore((s) => s.setHasGas);
  const updatePriceListItem = useProjectStore((s) => s.updatePriceListItem);
  const addPriceListItem = useProjectStore((s) => s.addPriceListItem);
  const deletePriceListItem = useProjectStore((s) => s.deletePriceListItem);
  const resetPriceList = useProjectStore((s) => s.resetPriceList);
  const notify = useUiStore((s) => s.notify);

  const [query, setQuery] = useState('');
  const [layerFilter, setLayerFilter] = useState<'all' | LayerId>('all');

  // New custom price item state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newKey, setNewKey] = useState('');
  const [newLayer, setNewLayer] = useState<LayerId>('electrical');
  const [newUnit, setNewUnit] = useState<PriceUnit>('pz');
  const [newMatCost, setNewMatCost] = useState(15);
  const [newLaborCost, setNewLaborCost] = useState(20);
  const [newWaste, setNewWaste] = useState(0);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return priceList
      .filter((item) => {
        if (layerFilter !== 'all' && item.layer !== layerFilter) return false;
        if (!q) return true;
        return (
          item.label.toLowerCase().includes(q) ||
          item.key.toLowerCase().includes(q) ||
          LAYER_META[item.layer].label.toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) =>
          LAYER_ORDER.indexOf(a.layer) - LAYER_ORDER.indexOf(b.layer) ||
          a.label.localeCompare(b.label, 'it'),
      );
  }, [priceList, query, layerFilter]);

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

  const handleReset = () => {
    if (
      !window.confirm(
        'Ripristinare tutti i prezzi e gli sfridi ai valori predefiniti? Le modifiche personalizzate al listino andranno perse.',
      )
    ) {
      return;
    }
    resetPriceList();
    notify('Listino ripristinato ai valori predefiniti.');
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-canvas-bg">
      {/* Header & Search */}
      <div className="shrink-0 border-b border-canvas-border bg-canvas-surface px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <ListOrdered className="h-4 w-4 text-ink-primary" />
            <div>
              <h1 className="font-mono text-xs font-bold uppercase tracking-widest text-ink-primary">
                Listino Prezzi Unitari e Sfridi
              </h1>
              <p className="text-xs text-ink-secondary">
                Ogni modifica aggiorna istantaneamente i totali del Computo Metrico e viene salvata nel progetto `.kantier.json`.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              title="Attiva o disattiva il layer Gas e i controlli normativi UNI 7129"
              className="flex items-center gap-2 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary cursor-pointer"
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
            <button
              type="button"
              onClick={() => setShowAddForm(!showAddForm)}
              className="flex items-center gap-1.5 rounded-sm border border-ink-primary bg-ink-primary px-2.5 py-1.5 text-xs font-medium text-white hover:bg-layer-structure transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Nuova voce</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Ripristina predefiniti</span>
            </button>
          </div>
        </div>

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
                placeholder="es. Presa TV coassiale completa"
                className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-ink-secondary">
                Categoria
              </span>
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
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-ink-secondary">€/u Mat.</span>
              <input
                type="number"
                step={0.5}
                min={0}
                value={newMatCost}
                onChange={(e) => setNewMatCost(Number(e.target.value))}
                className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 font-mono text-xs text-ink-primary"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-ink-secondary">€/u Manod.</span>
              <input
                type="number"
                step={0.5}
                min={0}
                value={newLaborCost}
                onChange={(e) => setNewLaborCost(Number(e.target.value))}
                className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 font-mono text-xs text-ink-primary"
              />
            </label>

            <div className="flex items-end gap-1.5">
              <label className="flex-1 flex flex-col gap-1">
                <span className="text-[10px] font-mono uppercase text-ink-secondary">Sfrido %</span>
                <input
                  type="number"
                  step={1}
                  min={0}
                  max={100}
                  value={newWaste}
                  onChange={(e) => setNewWaste(Number(e.target.value))}
                  className="w-full rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 font-mono text-xs text-ink-primary"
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
              Tutte ({priceList.length})
            </button>
            {(
              (hasGas
                ? ['structure', 'electrical', 'plumbing', 'heating', 'gas']
                : ['structure', 'electrical', 'plumbing', 'heating']) as LayerId[]
            ).map(
              (lid) => (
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
              ),
            )}
          </div>
        </div>
      </div>

      {/* Editable Price Table */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div className="mx-auto max-w-6xl border border-canvas-border bg-canvas-surface overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-canvas-border bg-canvas-panel font-mono text-[10px] uppercase text-ink-secondary">
                <th className="px-3 py-2 font-semibold">Cat.</th>
                <th className="px-3 py-2 font-semibold">Descrizione voce</th>
                <th className="px-2 py-2 font-semibold">Codice</th>
                <th className="px-2 py-2 text-center font-semibold">U.M.</th>
                <th className="px-2 py-2 text-right font-semibold">€/u Materiali</th>
                <th className="px-2 py-2 text-right font-semibold">€/u Manodopera</th>
                <th className="px-2 py-2 text-right font-semibold">Sfrido %</th>
                <th className="px-2 py-2 text-right font-semibold">Tot. Unitario</th>
                <th className="px-2 py-2 text-center font-semibold">Azioni</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-canvas-border">
              {filteredItems.map((item) => {
                const unitTot = item.unitCostMaterial + item.unitCostLabor;
                return (
                  <tr key={item.id} className="hover:bg-canvas-bg/50">
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold text-ink-secondary">
                        <span
                          className="h-2 w-2 rounded-[1px]"
                          style={{ backgroundColor: LAYER_META[item.layer].color }}
                        />
                        {LAYER_META[item.layer].shortCode}
                      </span>
                    </td>
                    <td className="px-3 py-1.5">
                      <input
                        type="text"
                        value={item.label}
                        onChange={(e) =>
                          updatePriceListItem(item.id, { label: e.target.value })
                        }
                        className="w-full min-w-[220px] rounded-sm border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-medium text-ink-primary hover:border-canvas-border focus:border-ink-primary focus:bg-canvas-bg focus:outline-none"
                      />
                    </td>
                    <td className="px-2 py-1.5 font-mono text-[10px] text-ink-muted">
                      {item.key}
                    </td>
                    <td className="px-2 py-1.5 text-center font-mono text-[11px] text-ink-secondary">
                      {item.unit}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <input
                        type="number"
                        min={0}
                        step={0.5}
                        value={item.unitCostMaterial}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isNaN(v)) {
                            updatePriceListItem(item.id, { unitCostMaterial: Math.max(0, v) });
                          }
                        }}
                        className="w-20 rounded-sm border border-canvas-border bg-canvas-bg px-2 py-0.5 text-right font-mono text-xs text-ink-primary focus:border-ink-primary focus:outline-none tabular-nums"
                      />
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <input
                        type="number"
                        min={0}
                        step={0.5}
                        value={item.unitCostLabor}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isNaN(v)) {
                            updatePriceListItem(item.id, { unitCostLabor: Math.max(0, v) });
                          }
                        }}
                        className="w-20 rounded-sm border border-canvas-border bg-canvas-bg px-2 py-0.5 text-right font-mono text-xs text-ink-primary focus:border-ink-primary focus:outline-none tabular-nums"
                      />
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={item.wastePercent}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isNaN(v)) {
                            updatePriceListItem(item.id, {
                              wastePercent: Math.max(0, Math.min(100, v)),
                            });
                          }
                        }}
                        className="w-16 rounded-sm border border-canvas-border bg-canvas-bg px-2 py-0.5 text-right font-mono text-xs text-ink-primary focus:border-ink-primary focus:outline-none tabular-nums"
                      />
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono font-semibold tabular-nums text-ink-primary">
                      {unitTot.toFixed(2).replace('.', ',')} €
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => deletePriceListItem(item.id)}
                        title="Elimina voce dal listino"
                        className="rounded-sm p-1 text-ink-muted hover:bg-red-50 hover:text-status-error transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
