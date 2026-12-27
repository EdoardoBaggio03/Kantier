import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, ShieldCheck, Wand2, X } from 'lucide-react';
import { getActiveFloor } from '@/data/defaults';
import {
  planAutoMep,
  type AutoMepCategory,
  type AutoMepMode,
  type AutoMepScope,
} from '@/engine/autoMep';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';

const CATEGORY_OPTIONS: { id: AutoMepCategory; label: string; hint: string }[] = [
  {
    id: 'electrical',
    label: 'Elettrico',
    hint: 'Prese 503, comandi letto, luce specchio, elettrodomestici, induzione, EV',
  },
  {
    id: 'plumbing',
    label: 'Idrico & Scarichi',
    hint: 'Acqua calda/fredda e scarichi per cucina, bagno e lavanderia',
  },
  {
    id: 'tv_data',
    label: 'TV & Dati',
    hint: 'Prese TV coassiali e LAN RJ45 su mobile TV e scrivanie',
  },
];

export function AutoMepModal() {
  const open = useUiStore((s) => s.autoMepModalOpen);
  const setOpen = useUiStore((s) => s.setAutoMepModalOpen);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const selection = useUiStore((s) => s.selection);
  const notify = useUiStore((s) => s.notify);
  const triggerInvalidate3D = useUiStore((s) => s.triggerInvalidate3D);

  const project = useProjectStore((s) => s.project);
  const applyAutoMepPlan = useProjectStore((s) => s.applyAutoMepPlan);

  const activeFloor = getActiveFloor(project, activeFloorId);
  const selectedRoom =
    selection?.kind === 'room'
      ? activeFloor.rooms.find((r) => r.id === selection.id) ?? null
      : null;

  const [scope, setScope] = useState<AutoMepScope>('floor');
  const [categories, setCategories] = useState<Record<AutoMepCategory, boolean>>({
    electrical: true,
    plumbing: true,
    tv_data: true,
  });
  const [mode, setMode] = useState<AutoMepMode>('update_auto');
  const [warningsExpanded, setWarningsExpanded] = useState(false);

  // Reset scope fallback when modal opens if no room is currently selected
  useEffect(() => {
    if (!open) return;
    if (scope === 'room' && !selectedRoom) {
      setScope('floor');
    }
    setWarningsExpanded(false);
  }, [open, selectedRoom, scope]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  const effectiveScope: AutoMepScope =
    scope === 'room' && !selectedRoom ? 'floor' : scope;

  const anyCategorySelected =
    categories.electrical || categories.plumbing || categories.tv_data;

  const plan = useMemo(() => {
    if (!open) return null;
    return planAutoMep(project, {
      scope: effectiveScope,
      activeFloorId: activeFloor.id,
      selectedRoomId: selectedRoom?.id,
      categories,
      mode,
    });
  }, [open, project, effectiveScope, activeFloor.id, selectedRoom?.id, categories, mode]);

  if (!open || !plan) return null;

  const toggleCategory = (cat: AutoMepCategory) => {
    setCategories((prev) => ({ ...prev, [cat]: !prev[cat] }));
  };

  const handleApply = () => {
    if (!anyCategorySelected) return;
    if (plan.floorChanges.length === 0) {
      notify('Nessuna modifica da applicare con le opzioni selezionate.', 'info');
      setOpen(false);
      return;
    }

    applyAutoMepPlan(plan.floorChanges);
    triggerInvalidate3D();
    setOpen(false);

    const parts: string[] = [];
    if (plan.stats.addedCount > 0) parts.push(`+${plan.stats.addedCount} nodi`);
    if (plan.stats.removedCount > 0) parts.push(`-${plan.stats.removedCount} rimossi`);
    const summary = parts.join(', ');
    notify(
      `Auto-impianti applicato (${summary}${plan.stats.warningCount > 0 ? `, ${plan.stats.warningCount} avvisi` : ''}) · Ctrl+Z per annullare.`,
      plan.stats.warningCount > 0 ? 'warn' : 'info',
    );
  };

  const canApply = anyCategorySelected && plan.floorChanges.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/35 backdrop-blur-[1px] p-4"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auto-mep-modal-title"
        className="w-full max-w-lg border border-canvas-borderStrong bg-canvas-surface shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Wand2 className="h-4 w-4 text-ink-primary" />
            <h3
              id="auto-mep-modal-title"
              className="font-mono text-xs font-bold uppercase tracking-wider text-ink-primary"
            >
              Auto-impianti da Arredi
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-ink-secondary hover:text-ink-primary"
            aria-label="Chiudi finestra Auto-impianti"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 p-4 max-h-[76vh] overflow-y-auto">
          {/* Scope */}
          <div className="space-y-1.5">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">
              Ambito
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => setScope('floor')}
                className={`rounded-sm border px-2 py-1.5 text-xs font-medium transition-colors ${
                  effectiveScope === 'floor'
                    ? 'border-ink-primary bg-ink-primary text-white'
                    : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary'
                }`}
              >
                Piano corrente
              </button>
              <button
                type="button"
                disabled={!selectedRoom}
                onClick={() => setScope('room')}
                title={
                  selectedRoom
                    ? `Stanza: ${selectedRoom.name}`
                    : 'Seleziona prima una stanza in 2D per attivare questo ambito'
                }
                className={`rounded-sm border px-2 py-1.5 text-xs font-medium transition-colors truncate disabled:opacity-40 disabled:cursor-not-allowed ${
                  effectiveScope === 'room'
                    ? 'border-ink-primary bg-ink-primary text-white'
                    : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary'
                }`}
              >
                {selectedRoom ? `Stanza: ${selectedRoom.name}` : 'Stanza selezionata'}
              </button>
              <button
                type="button"
                onClick={() => setScope('project')}
                className={`rounded-sm border px-2 py-1.5 text-xs font-medium transition-colors ${
                  effectiveScope === 'project'
                    ? 'border-ink-primary bg-ink-primary text-white'
                    : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary'
                }`}
              >
                Intero progetto
              </button>
            </div>
          </div>

          {/* Categories */}
          <div className="space-y-1.5">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">
              Categorie da generare
            </span>
            <div className="divide-y divide-canvas-border border border-canvas-border bg-canvas-bg">
              {CATEGORY_OPTIONS.map((cat) => (
                <label
                  key={cat.id}
                  className="flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-canvas-panel/60 transition-colors"
                >
                  <input
                    type="checkbox"
                    checked={categories[cat.id]}
                    onChange={() => toggleCategory(cat.id)}
                    className="mt-0.5 accent-ink-primary"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-ink-primary">
                        {cat.label}
                      </span>
                      <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                        +{plan.stats.byCategory[cat.id]}
                      </span>
                    </div>
                    <p className="text-[11px] text-ink-muted leading-snug">{cat.hint}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Mode */}
          <div className="space-y-1.5">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">
              Modalità
            </span>
            <div className="space-y-1.5">
              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-sm border px-3 py-2 transition-colors ${
                  mode === 'update_auto'
                    ? 'border-ink-primary bg-canvas-panel/70'
                    : 'border-canvas-border bg-canvas-bg hover:bg-canvas-panel/40'
                }`}
              >
                <input
                  type="radio"
                  name="auto-mep-mode"
                  checked={mode === 'update_auto'}
                  onChange={() => setMode('update_auto')}
                  className="mt-0.5 accent-ink-primary"
                />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-ink-primary">
                    Aggiorna automatici (mantieni nodi manuali)
                  </div>
                  <p className="text-[11px] text-ink-secondary leading-snug">
                    Rimuove solo i vecchi nodi automatici nell&apos;ambito e rigenera senza duplicare quelli manuali.
                  </p>
                </div>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-sm border px-3 py-2 transition-colors ${
                  mode === 'regenerate_all'
                    ? 'border-ink-primary bg-canvas-panel/70'
                    : 'border-canvas-border bg-canvas-bg hover:bg-canvas-panel/40'
                }`}
              >
                <input
                  type="radio"
                  name="auto-mep-mode"
                  checked={mode === 'regenerate_all'}
                  onChange={() => setMode('regenerate_all')}
                  className="mt-0.5 accent-ink-primary"
                />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-ink-primary">
                    Rigenera tutto nell&apos;ambito (sostituisce anche i nodi manuali)
                  </div>
                  <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-muted leading-snug">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-ink-secondary" />
                    <span>
                      Quadro Generale, Pompa di Calore, colonne di scarico e AP Wi-Fi a soffitto restano sempre protetti.
                    </span>
                  </p>
                </div>
              </label>
            </div>
          </div>

          {/* Live dry-run preview */}
          <div className="border border-canvas-borderStrong bg-canvas-bg">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-canvas-panel px-3 py-2">
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                Anteprima
              </span>
              <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-ink-primary">
                <span>
                  Da aggiungere: <strong>{plan.stats.addedCount}</strong>
                </span>
                <span className="text-ink-muted">·</span>
                <span>
                  Da rimuovere: <strong>{plan.stats.removedCount}</strong>
                </span>
                <span className="text-ink-muted">·</span>
                <span>
                  Saltati: <strong>{plan.stats.skippedCount}</strong>
                </span>
              </div>
            </div>

            {plan.warnings.length > 0 ? (
              <div>
                <button
                  type="button"
                  onClick={() => setWarningsExpanded((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-xs text-amber-800 hover:bg-canvas-panel/50 transition-colors"
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {plan.warnings.length}{' '}
                      {plan.warnings.length === 1
                        ? 'arredo/punto saltato per vincoli geometrici o CEI 64-8'
                        : 'arredi/punti saltati per vincoli geometrici o CEI 64-8'}
                    </span>
                  </span>
                  {warningsExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                  )}
                </button>
                {warningsExpanded && (
                  <ul className="max-h-36 overflow-y-auto divide-y divide-canvas-border border-t border-canvas-border px-3 py-1 text-[11px] text-ink-secondary">
                    {plan.warnings.map((w, idx) => (
                      <li key={`${w.furnitureId}_${w.code}_${idx}`} className="py-1.5 leading-snug">
                        {effectiveScope === 'project' && (
                          <span className="mr-1 font-mono text-[10px] font-semibold text-ink-muted">
                            [{w.floorName}]
                          </span>
                        )}
                        {w.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <div className="px-3 py-2 text-[11px] text-ink-muted">
                {anyCategorySelected
                  ? 'Nessun conflitto rilevato con aperture, sovrapposizioni o zone bagno CEI 64-8.'
                  : 'Seleziona almeno una categoria di impianti da generare.'}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-canvas-border bg-canvas-panel px-4 py-2.5">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-sm border border-canvas-border bg-canvas-surface px-3 py-1.5 text-xs font-medium text-ink-secondary hover:bg-canvas-bg hover:text-ink-primary transition-colors"
          >
            Annulla
          </button>
          <button
            type="button"
            disabled={!canApply}
            onClick={handleApply}
            className="flex items-center gap-1.5 rounded-sm border border-ink-primary bg-ink-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-layer-structure disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span>Applica impianti</span>
          </button>
        </div>
      </div>
    </div>
  );
}
