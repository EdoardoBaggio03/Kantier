import { useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, ShoppingBag } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { NumericInput } from '@/components/ui/NumericInput';
import { openExternalUrl } from '@/services/fileIO';
import {
  hasPopulatedShoppingInfo,
  sanitizeExternalUrl,
  SHOPPING_STATUS_LABELS,
} from '@/engine/shoppingList';
import type {
  FurnitureItem,
  FurnitureShoppingInfo,
  ShoppingStatus,
} from '@/types/project';

const STATUSES: ShoppingStatus[] = ['proposed', 'approved', 'ordered', 'delivered'];

export function FurnitureShoppingInspector({
  item,
  floorId,
}: {
  item: FurnitureItem;
  floorId: string;
}) {
  const updateFurniture = useProjectStore((s) => s.updateFurniture);
  const [expanded, setExpanded] = useState(() => hasPopulatedShoppingInfo(item.shopping));

  const s = item.shopping;
  const safeUrl = sanitizeExternalUrl(s?.url);
  const hasInvalidUrl = Boolean(s?.url?.trim() && !safeUrl);

  const patchShopping = (patch: Partial<FurnitureShoppingInfo>) => {
    const next: FurnitureShoppingInfo = {
      ...(s ?? {}),
      ...patch,
    };
    const isEmpty = !hasPopulatedShoppingInfo(next);
    updateFurniture(item.id, { shopping: isEmpty ? undefined : next }, floorId);
  };

  return (
    <div className="border-t border-canvas-border pt-2.5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-primary">
          <ShoppingBag className="h-3.5 w-3.5 text-ink-secondary" />
          <span>Scheda acquisto</span>
          {typeof s?.unitPrice === 'number' && s.unitPrice > 0 && (
            <span className="rounded-sm border border-canvas-border bg-canvas-bg px-1.5 py-0.5 font-mono text-[9px] font-bold text-ink-primary tabular-nums">
              {s.unitPrice.toLocaleString('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €
            </span>
          )}
        </span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 text-ink-muted" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-ink-muted" />
        )}
      </button>

      {expanded && (
        <div className="mt-2 space-y-2 rounded-sm border border-canvas-border bg-canvas-bg p-2">
          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex flex-col gap-0.5">
              <span className="text-[10px] font-medium text-ink-secondary">Marca</span>
              <input
                type="text"
                value={s?.brand ?? ''}
                onChange={(e) => patchShopping({ brand: e.target.value })}
                placeholder="es. Poliform"
                className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-[10px] font-medium text-ink-secondary">Modello / Cod.</span>
              <input
                type="text"
                value={s?.model ?? ''}
                onChange={(e) => patchShopping({ model: e.target.value })}
                placeholder="es. Brera 240"
                className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
              />
            </label>
          </div>

          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] font-medium text-ink-secondary">Fornitore / Showroom</span>
            <input
              type="text"
              value={s?.supplier ?? ''}
              onChange={(e) => patchShopping({ supplier: e.target.value })}
              placeholder="es. Arredamenti Rossi"
              className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex flex-col gap-0.5">
              <span className="text-[10px] font-medium text-ink-secondary">Prezzo (€)</span>
              <NumericInput
                value={s?.unitPrice ?? 0}
                min={0}
                max={500000}
                step={10}
                precision={2}
                unit="€"
                onChange={(val) =>
                  patchShopping({ unitPrice: val > 0 ? val : undefined })
                }
              />
            </label>

            <label className="flex flex-col gap-0.5">
              <span className="text-[10px] font-medium text-ink-secondary">Stato</span>
              <select
                value={s?.status ?? 'proposed'}
                onChange={(e) =>
                  patchShopping({ status: e.target.value as ShoppingStatus })
                }
                className="rounded-sm border border-canvas-border bg-canvas-surface px-1.5 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
              >
                {STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {SHOPPING_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-0.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-medium text-ink-secondary">Link prodotto</span>
              {safeUrl && (
                <a
                  href={safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(ev) => {
                    ev.preventDefault();
                    openExternalUrl(safeUrl);
                  }}
                  className="inline-flex items-center gap-0.5 text-[10px] font-medium text-sky-700 hover:underline"
                >
                  <span>Apri</span>
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              )}
            </div>
            <input
              type="url"
              value={s?.url ?? ''}
              onChange={(e) => patchShopping({ url: e.target.value })}
              placeholder="https://..."
              className={`rounded-sm border bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:outline-none ${
                hasInvalidUrl
                  ? 'border-status-warn focus:border-status-warn'
                  : 'border-canvas-border focus:border-ink-primary'
              }`}
            />
            {hasInvalidUrl && (
              <span className="text-[9px] text-status-warn">
                Usa un URL valido con prefisso http:// o https://
              </span>
            )}
          </label>

          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] font-medium text-ink-secondary">Note finitura / consegna</span>
            <textarea
              rows={2}
              value={s?.notes ?? ''}
              onChange={(e) => patchShopping({ notes: e.target.value })}
              placeholder="Tessuto, tempi consegna, codice colore..."
              className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none resize-y"
            />
          </label>
        </div>
      )}
    </div>
  );
}
