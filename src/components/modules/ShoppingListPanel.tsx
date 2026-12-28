import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ExternalLink,
  FileSpreadsheet,
  Info,
  Layers,
  Printer,
  Search,
  ShoppingBag,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import {
  buildShoppingList,
  exportShoppingCsv,
  groupShoppingList,
  SHOPPING_STATUS_LABELS,
  type ShoppingListEntry,
} from '@/engine/shoppingList';
import { openExternalUrl, sanitizeFileName, saveCsvFile } from '@/services/fileIO';
import type { ShoppingStatus } from '@/types/project';

const STATUSES: ShoppingStatus[] = ['proposed', 'approved', 'ordered', 'delivered'];

function formatEur(val: number): string {
  return val.toLocaleString('it-IT', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function ShoppingListPanel() {
  const project = useProjectStore((s) => s.project);
  const updateFurniture = useProjectStore((s) => s.updateFurniture);
  const setActiveFloorId = useUiStore((s) => s.setActiveFloorId);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const setSelection = useUiStore((s) => s.setSelection);
  const setActiveTab = useUiStore((s) => s.setActiveTab);
  const requestFocusTarget = useUiStore((s) => s.requestFocusTarget);
  const notify = useUiStore((s) => s.notify);

  const [floorFilter, setFloorFilter] = useState<'all' | string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ShoppingStatus>('all');
  const [searchText, setSearchText] = useState('');
  const [grouped, setGrouped] = useState(false);
  const [includeUnassigned, setIncludeUnassigned] = useState(false);

  const { entries: baseEntries, summary } = useMemo(
    () =>
      buildShoppingList(project, {
        includeUnassigned,
        floorId: floorFilter,
      }),
    [project, includeUnassigned, floorFilter],
  );

  const filteredEntries = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return baseEntries.filter((e) => {
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (
        q &&
        !`${e.name} ${e.brand} ${e.model} ${e.supplier} ${e.roomName} ${e.notes}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [baseEntries, statusFilter, searchText]);

  const groupedEntries = useMemo(
    () => (grouped ? groupShoppingList(filteredEntries) : []),
    [grouped, filteredEntries],
  );

  const handleInspectFurniture = (entry: ShoppingListEntry) => {
    setActiveFloorId(entry.floorId);
    setActiveTool('select');
    setSelection({ kind: 'furniture', id: entry.furnitureId });
    requestFocusTarget({ kind: 'furniture', id: entry.furnitureId }, entry.floorId);
    setActiveTab('project');
  };

  const handleInlineStatusChange = (
    entry: ShoppingListEntry,
    nextStatus: ShoppingStatus,
  ) => {
    const floor = project.floors.find((f) => f.id === entry.floorId);
    const item = floor?.furniture.find((f) => f.id === entry.furnitureId);
    if (!item) return;
    updateFurniture(
      item.id,
      {
        shopping: {
          ...(item.shopping ?? {}),
          status: nextStatus,
        },
      },
      entry.floorId,
    );
  };

  const handleExportCsv = async () => {
    try {
      const csv = exportShoppingCsv(filteredEntries, grouped);
      const suffix = grouped ? 'lista_acquisti_raggruppata' : 'lista_acquisti';
      const fileName = `${sanitizeFileName(project.meta.name)}_${suffix}.csv`;
      const saved = await saveCsvFile(csv, fileName);
      if (saved) notify(`Lista acquisti arredi esportata in CSV (${fileName}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore export CSV lista acquisti.', 'error');
    }
  };

  const handlePrint = () => {
    document.body.classList.add('kantier-printing-sheet');
    const cleanup = () => {
      document.body.classList.remove('kantier-printing-sheet');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 1500);
  };

  return (
    <div className="kantier-print-sheet flex h-full w-full flex-col overflow-hidden bg-canvas-bg">
      {/* Header & KPI Cards */}
      <div className="shrink-0 border-b border-canvas-border bg-canvas-surface px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="h-4 w-4 text-ink-primary" />
            <div>
              <h1 className="font-mono text-xs font-bold uppercase tracking-widest text-ink-primary">
                Lista Acquisti Arredi & Complementi
              </h1>
              <p className="text-xs text-ink-secondary">
                Gestione marche, modelli, fornitori, link prodotto e budget arredi ({summary.pricedCount}/{summary.totalCount} con prezzo).
              </p>
            </div>
          </div>

          <div className="kantier-no-print flex items-center gap-1.5">
            <button
              type="button"
              disabled={filteredEntries.length === 0}
              onClick={() => void handleExportCsv()}
              className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors disabled:opacity-40"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Esporta CSV</span>
            </button>
            <button
              type="button"
              disabled={filteredEntries.length === 0}
              onClick={handlePrint}
              className="flex items-center gap-1.5 rounded-sm bg-ink-primary px-2.5 py-1.5 text-xs font-medium text-white hover:bg-layer-structure transition-colors disabled:opacity-40"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Stampa</span>
            </button>
          </div>
        </div>

        {/* 4 Summary Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <div className="border border-canvas-border bg-canvas-bg px-3 py-2">
            <div className="font-mono text-[10px] uppercase text-ink-muted">Proposto</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-ink-primary tabular-nums">
              {formatEur(summary.totalProposed)}
            </div>
          </div>
          <div className="border border-sky-200 bg-sky-50/60 px-3 py-2">
            <div className="font-mono text-[10px] uppercase text-sky-800">Approvato</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-sky-900 tabular-nums">
              {formatEur(summary.totalApproved)}
            </div>
          </div>
          <div className="border border-emerald-200 bg-emerald-50/60 px-3 py-2">
            <div className="font-mono text-[10px] uppercase text-emerald-800">
              Ordinato / Cons.
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold text-emerald-900 tabular-nums">
              {formatEur(summary.totalOrdered + summary.totalDelivered)}
            </div>
          </div>
          <div className="border border-ink-primary bg-ink-primary px-3 py-2 text-white">
            <div className="font-mono text-[10px] uppercase text-canvas-panel">
              Totale Arredi
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold tabular-nums">
              {formatEur(summary.grandTotal)}
            </div>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="kantier-no-print flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {project.floors.length > 1 && (
              <select
                value={floorFilter}
                onChange={(e) => setFloorFilter(e.target.value)}
                aria-label="Filtra acquisti per piano"
                className="rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2 py-1 text-xs font-medium text-ink-primary focus:border-ink-primary focus:outline-none"
              >
                <option value="all">Tutti i piani</option>
                {project.floors.map((fl) => (
                  <option key={fl.id} value={fl.id}>
                    {fl.name}
                  </option>
                ))}
              </select>
            )}

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | ShoppingStatus)}
              aria-label="Filtra acquisti per stato"
              className="rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2 py-1 text-xs font-medium text-ink-primary focus:border-ink-primary focus:outline-none"
            >
              <option value="all">Tutti gli stati</option>
              {STATUSES.map((st) => (
                <option key={st} value={st}>
                  {SHOPPING_STATUS_LABELS[st]}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2 py-1">
              <Search className="h-3 w-3 text-ink-muted" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Cerca marca, arredo…"
                className="w-36 bg-transparent text-xs text-ink-primary focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2.5 py-1 text-xs font-medium text-ink-primary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={grouped}
                onChange={(e) => setGrouped(e.target.checked)}
                className="accent-ink-primary"
              />
              <Layers className="h-3.5 w-3.5 text-ink-secondary" />
              <span>Raggruppa uguali</span>
            </label>

            <label className="flex items-center gap-1.5 rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1 text-xs text-ink-secondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeUnassigned}
                onChange={(e) => setIncludeUnassigned(e.target.checked)}
                className="accent-ink-primary"
              />
              <span>Mostra senza scheda</span>
            </label>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="kantier-print-scroll flex-1 overflow-y-auto px-6 py-4 space-y-3">
        {filteredEntries.length === 0 ? (
          <div className="mx-auto mt-10 max-w-md border border-canvas-border bg-canvas-surface p-6 text-center text-xs text-ink-secondary">
            {includeUnassigned
              ? 'Nessun arredo corrisponde ai filtri selezionati.'
              : 'Nessun arredo con scheda acquisto compilata. Seleziona un arredo nel progetto e compila la sezione "Scheda acquisto" nell\'Inspector, oppure attiva "Mostra senza scheda".'}
          </div>
        ) : (
          <div className="mx-auto max-w-6xl overflow-hidden border border-canvas-border bg-canvas-surface">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-canvas-borderStrong bg-canvas-panel font-mono text-[10px] uppercase tracking-wider text-ink-secondary">
                  <th className="px-3 py-2">Arredo</th>
                  <th className="px-3 py-2">Marca / Modello</th>
                  <th className="px-3 py-2 w-12 text-center">Link</th>
                  <th className="px-3 py-2 text-center w-14">Qtà</th>
                  <th className="px-3 py-2 text-right">Prezzo unit.</th>
                  <th className="px-3 py-2 text-right">Subtotale</th>
                  <th className="px-3 py-2">Stato</th>
                  {!grouped && <th className="kantier-no-print px-2 py-2 w-8" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-canvas-border">
                {grouped
                  ? groupedEntries.map((g) => (
                      <tr key={g.groupKey} className="hover:bg-canvas-bg/70 transition-colors">
                        <td className="px-3 py-2">
                          <div className="font-semibold text-ink-primary">{g.name}</div>
                          <div className="font-mono text-[10px] text-ink-muted">
                            {g.floorsLabel} · {g.roomsLabel}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-ink-secondary">
                          <div className="font-medium text-ink-primary">
                            {[g.brand, g.model].filter(Boolean).join(' · ') || '—'}
                          </div>
                          {g.supplier && (
                            <div className="text-[10px] text-ink-muted">{g.supplier}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {g.url ? (
                            <a
                              href={g.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(ev) => {
                                ev.preventDefault();
                                ev.stopPropagation();
                                openExternalUrl(g.url);
                              }}
                              title={g.url}
                              className="inline-flex rounded-sm p-1 text-sky-700 hover:bg-sky-50"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          ) : (
                            <span className="text-ink-muted">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-bold text-ink-primary tabular-nums">
                          {g.quantity}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-ink-secondary tabular-nums">
                          {g.unitPrice !== null ? formatEur(g.unitPrice) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-ink-primary tabular-nums">
                          {g.unitPrice !== null ? formatEur(g.subtotal) : '—'}
                        </td>
                        <td className="px-3 py-2">
                          <span className="inline-flex rounded-sm border border-canvas-border bg-canvas-panel px-2 py-0.5 text-[11px] font-medium text-ink-primary">
                            {SHOPPING_STATUS_LABELS[g.status]}
                          </span>
                        </td>
                      </tr>
                    ))
                  : filteredEntries.map((e) => (
                      <tr
                        key={e.furnitureId}
                        onClick={() => handleInspectFurniture(e)}
                        className="cursor-pointer hover:bg-canvas-bg transition-colors"
                      >
                        <td className="px-3 py-2">
                          <div className="font-semibold text-ink-primary">{e.name}</div>
                          <div className="font-mono text-[10px] text-ink-muted">
                            {e.floorName} · {e.roomName}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-ink-secondary">
                          <div className="font-medium text-ink-primary">
                            {[e.brand, e.model].filter(Boolean).join(' · ') || '—'}
                          </div>
                          {e.supplier && (
                            <div className="text-[10px] text-ink-muted">{e.supplier}</div>
                          )}
                        </td>
                        <td
                          className="px-3 py-2 text-center"
                          onClick={(ev) => ev.stopPropagation()}
                        >
                          {e.url ? (
                            <a
                              href={e.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(ev) => {
                                ev.preventDefault();
                                ev.stopPropagation();
                                openExternalUrl(e.url);
                              }}
                              title={e.url}
                              className="inline-flex rounded-sm p-1 text-sky-700 hover:bg-sky-50"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          ) : (
                            <span className="text-ink-muted">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center font-mono text-ink-secondary tabular-nums">
                          1
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-ink-secondary tabular-nums">
                          {e.unitPrice !== null ? formatEur(e.unitPrice) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-ink-primary tabular-nums">
                          {e.unitPrice !== null ? formatEur(e.unitPrice) : '—'}
                        </td>
                        <td
                          className="px-3 py-2"
                          onClick={(ev) => ev.stopPropagation()}
                        >
                          <select
                            value={e.status}
                            aria-label={`Stato acquisto ${e.name}`}
                            onChange={(ev) =>
                              handleInlineStatusChange(e, ev.target.value as ShoppingStatus)
                            }
                            className="rounded-sm border border-canvas-borderStrong bg-canvas-surface px-1.5 py-0.5 text-[11px] font-medium text-ink-primary focus:border-ink-primary focus:outline-none"
                          >
                            {STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {SHOPPING_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="kantier-no-print px-2 py-2 text-right text-ink-muted">
                          <ArrowUpRight className="inline h-3.5 w-3.5" />
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mx-auto max-w-6xl flex items-center gap-2 rounded-sm border border-canvas-border bg-canvas-panel px-3.5 py-2 text-[11px] text-ink-secondary">
          <Info className="h-3.5 w-3.5 shrink-0 text-ink-primary" />
          <span>
            <strong>Totali arredi separati dal Computo Metrico lavori.</strong> I prezzi della Lista Acquisti non alterano il budget edilizio/impiantistico in <span className="font-mono">Computo Metrico</span>.
          </span>
        </div>
      </div>
    </div>
  );
}
