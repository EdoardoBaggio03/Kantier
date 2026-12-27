import { useMemo, useState } from 'react';
import { Maximize2, PlugZap, Search, Upload, X } from 'lucide-react';
import {
  CATALOG_GROUP_LABELS,
  CATALOG_GROUP_ORDER,
  FURNITURE_CATALOG,
  getFurniturePreset,
  type CatalogGroupId,
  type FurniturePreset,
  type FurnitureSizeVariant,
} from '@/data/furnitureCatalog';
import { FurniturePreviewSvg } from '@/components/ui/FurniturePreviewSvg';
import { useUiStore } from '@/store/useUiStore';

interface FurnitureCatalogBrowserProps {
  expanded?: boolean;
  onToggleExpand?: () => void;
  onImportGlb: () => void;
  onGenerateAllAttachments: () => void;
  hasFloorFurniture: boolean;
}

export function FurnitureCatalogBrowser({
  expanded = false,
  onToggleExpand,
  onImportGlb,
  onGenerateAllAttachments,
  hasFloorFurniture,
}: FurnitureCatalogBrowserProps) {
  const draft = useUiStore((s) => s.draft);
  const updateDraft = useUiStore((s) => s.updateDraft);

  const [activeGroup, setActiveGroup] = useState<'all' | CatalogGroupId>('kitchen');
  const [query, setQuery] = useState('');

  const selectedPreset = getFurniturePreset(draft.furniturePresetKey);

  const filteredPresets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FURNITURE_CATALOG.filter((p) => {
      if (!q && activeGroup !== 'all' && p.group !== activeGroup) return false;
      if (!q) return true;
      const hay = `${p.name} ${p.tags ?? ''} ${CATALOG_GROUP_LABELS[p.group]}`.toLowerCase();
      return hay.includes(q);
    });
  }, [activeGroup, query]);

  const selectPresetAndVariant = (preset: FurniturePreset, variantIdx = 0) => {
    const v: FurnitureSizeVariant | undefined = preset.variants?.[variantIdx];
    const w = v?.w ?? preset.dimensions.w;
    const d = v?.d ?? preset.dimensions.d;
    const h = v?.h ?? preset.dimensions.h;
    const z = v?.z ?? preset.defaultZCm;
    updateDraft({
      furniturePresetKey: preset.key,
      furnitureVariantIndex: variantIdx,
      furnitureWidthCm: w,
      furnitureDepthCm: d,
      furnitureHeightCm: h,
      furnitureZCm: z,
    });
  };

  return (
    <div className={`flex flex-col ${expanded ? 'h-full' : 'space-y-2.5'}`}>
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 pb-1">
        <span className="text-xs font-semibold text-ink-primary">
          {expanded ? 'Super Catalogo Arredi & Elettrodomestici' : 'Super Catalogo Arredi'}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onImportGlb}
            title="Importa modello 3D locale .glb o .gltf (offline in IndexedDB)"
            className="flex items-center gap-1 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2 py-0.5 text-[10px] font-medium text-ink-primary hover:bg-canvas-panel transition-colors"
          >
            <Upload className="h-3 w-3" />
            <span>.GLB</span>
          </button>
          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              title={expanded ? 'Chiudi vista espansa' : 'Espandi catalogo a schermo largo'}
              className="flex items-center gap-1 rounded-sm border border-ink-primary bg-canvas-bg px-2 py-0.5 text-[10px] font-medium text-ink-primary hover:bg-ink-primary hover:text-white transition-colors"
            >
              {expanded ? <X className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
              <span>{expanded ? 'Chiudi' : 'Espandi'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Instant Search */}
      <div className="flex items-center gap-1.5 rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 focus-within:border-ink-primary">
        <Search className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cerca (es. forno, tv, wallbox, doccia)..."
          className="w-full bg-transparent text-[11px] text-ink-primary focus:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="text-ink-muted hover:text-ink-primary"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Category Pills */}
      <div className="flex flex-wrap gap-1 pt-1">
        <button
          type="button"
          onClick={() => setActiveGroup('all')}
          className={`rounded-sm border px-1.5 py-0.5 text-[10px] transition-colors ${
            activeGroup === 'all' && !query
              ? 'border-ink-primary bg-ink-primary text-white font-medium'
              : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:text-ink-primary'
          }`}
        >
          Tutti ({FURNITURE_CATALOG.length})
        </button>
        {CATALOG_GROUP_ORDER.map((gid) => (
          <button
            key={gid}
            type="button"
            onClick={() => {
              setQuery('');
              setActiveGroup(gid);
            }}
            className={`rounded-sm border px-1.5 py-0.5 text-[10px] transition-colors ${
              activeGroup === gid && !query
                ? 'border-ink-primary bg-ink-primary text-white font-medium'
                : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:text-ink-primary'
            }`}
          >
            {CATALOG_GROUP_LABELS[gid]}
          </button>
        ))}
      </div>

      {/* Visual Card Grid (2 cols in Inspector, 4 cols in Expanded Modal) */}
      <div
        className={`overflow-y-auto pr-0.5 mt-2 grid gap-1.5 ${
          expanded
            ? 'flex-1 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 content-start'
            : 'max-h-72 grid-cols-2 content-start'
        }`}
      >
        {filteredPresets.length === 0 ? (
          <div className="col-span-full rounded-sm border border-canvas-border bg-canvas-bg p-3 text-center text-[11px] text-ink-muted">
            Nessun arredo trovato per &ldquo;{query}&rdquo;.
          </div>
        ) : (
          filteredPresets.map((preset) => {
            const isSelected = selectedPreset.key === preset.key;
            const variants = preset.variants ?? [
              {
                label: `${preset.dimensions.w}×${preset.dimensions.d}`,
                w: preset.dimensions.w,
                d: preset.dimensions.d,
                h: preset.dimensions.h,
                z: preset.defaultZCm,
              },
            ];
            return (
              <div
                key={preset.key}
                onClick={() => {
                  if (!isSelected) selectPresetAndVariant(preset, 0);
                }}
                className={`cursor-pointer rounded-sm border p-1.5 transition-colors flex flex-col gap-1 ${
                  isSelected
                    ? 'border-ink-primary bg-canvas-panel ring-1 ring-ink-primary'
                    : 'border-canvas-border bg-canvas-surface hover:border-canvas-borderStrong hover:bg-canvas-bg'
                }`}
              >
                <FurniturePreviewSvg
                  presetKey={preset.key}
                  color={preset.color}
                  className={expanded ? 'h-16 w-full' : 'h-11 w-full'}
                />
                <div
                  className="truncate text-[10.5px] font-semibold leading-tight text-ink-primary"
                  title={preset.name}
                >
                  {preset.name}
                </div>

                {/* Clickable Size Variant Chips */}
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {variants.map((v, vIdx) => {
                    const activeVar = isSelected && draft.furnitureVariantIndex === vIdx;
                    return (
                      <button
                        key={v.label}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          selectPresetAndVariant(preset, vIdx);
                          if (expanded && onToggleExpand) onToggleExpand();
                        }}
                        className={`rounded-[2px] border px-1 py-0.5 font-mono text-[9px] leading-none transition-colors ${
                          activeVar
                            ? 'border-ink-primary bg-ink-primary text-white font-semibold'
                            : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:border-ink-primary hover:text-ink-primary'
                        }`}
                      >
                        {v.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Quick Custom L × P × H (+ Z) Override Before Placement */}
      <div className="mt-2 rounded-sm border border-canvas-border bg-canvas-bg p-2 space-y-1.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-semibold text-ink-primary truncate">
            Pronto: {selectedPreset.name}
          </span>
          <span className="font-mono text-ink-muted shrink-0 ml-1">cm</span>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {(
            [
              { label: 'L', field: 'furnitureWidthCm', val: draft.furnitureWidthCm, min: 10 },
              { label: 'P', field: 'furnitureDepthCm', val: draft.furnitureDepthCm, min: 4 },
              { label: 'H', field: 'furnitureHeightCm', val: draft.furnitureHeightCm, min: 5 },
              { label: 'Z', field: 'furnitureZCm', val: draft.furnitureZCm, min: 0 },
            ] as const
          ).map((dim) => (
            <label key={dim.field} className="flex flex-col gap-0.5">
              <span className="font-mono text-[9px] uppercase text-ink-muted">{dim.label}</span>
              <input
                type="number"
                min={dim.min}
                max={600}
                value={dim.val}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (!Number.isNaN(n)) {
                    updateDraft({ [dim.field]: Math.max(dim.min, n) });
                  }
                }}
                className="w-full rounded-sm border border-canvas-border bg-canvas-surface px-1 py-0.5 font-mono text-[10.5px] text-ink-primary focus:border-ink-primary focus:outline-none tabular-nums"
              />
            </label>
          ))}
        </div>
      </div>

      {/* Auto-generate all floor MEP attachments button */}
      <button
        type="button"
        onClick={onGenerateAllAttachments}
        disabled={!hasFloorFurniture}
        title="Posiziona automaticamente prese, scarichi, carichi acqua, TV/LAN e Wallbox EV dietro tutti gli arredi tecnici del piano attivo"
        className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-sm border border-ink-primary bg-ink-primary px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-layer-structure disabled:opacity-40 transition-colors"
      >
        <PlugZap className="h-3.5 w-3.5" />
        <span>Genera tutti gli attacchi del piano</span>
      </button>

      {!expanded && (
        <p className="text-[10px] leading-relaxed text-ink-muted">
          Clicca una misura e posa l&apos;arredo in 2D. La linea spessa indica il{' '}
          <strong className="text-ink-primary">fronte</strong> (<span className="font-mono">R</span> ruota 90°,{' '}
          <span className="font-mono">Ctrl+D</span> duplica).
        </p>
      )}
    </div>
  );
}
