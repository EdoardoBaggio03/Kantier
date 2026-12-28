import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  CircleDot,
  MapPin,
  Plus,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import type { SiteNote, SiteNoteCategory } from '@/types/project';

export const SITE_NOTE_CATEGORY_LABELS: Record<SiteNoteCategory, string> = {
  general: 'Generale',
  mep: 'Impianti',
  structure: 'Struttura',
  finish: 'Finiture',
  client: 'Cliente',
};

export function SiteNotesPopover() {
  const siteNotes = useProjectStore((s) => s.project.siteNotes);
  const floors = useProjectStore((s) => s.project.floors);

  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const setActiveFloorId = useUiStore((s) => s.setActiveFloorId);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const setSelection = useUiStore((s) => s.setSelection);
  const setShowSiteNotes = useUiStore((s) => s.setShowSiteNotes);
  const requestFocusTarget = useUiStore((s) => s.requestFocusTarget);
  const viewMode = useUiStore((s) => s.viewMode);
  const setViewMode = useUiStore((s) => s.setViewMode);

  const [open, setOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [floorScope, setFloorScope] = useState<'current' | 'all'>('current');
  const containerRef = useRef<HTMLDivElement | null>(null);

  const allNotes = useMemo(() => siteNotes ?? [], [siteNotes]);
  const openCount = useMemo(
    () => allNotes.filter((n) => n.status === 'open').length,
    [allNotes],
  );

  const floorNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of floors) map.set(f.id, f.name);
    return map;
  }, [floors]);

  const filteredNotes = useMemo(() => {
    return allNotes
      .filter((n) => {
        if (floorScope === 'current' && n.floorId !== activeFloorId) return false;
        if (statusFilter !== 'all' && n.status !== statusFilter) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [allNotes, floorScope, activeFloorId, statusFilter]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const handleFocusNote = (note: SiteNote) => {
    setShowSiteNotes(true);
    if (viewMode === '3d') setViewMode('split');
    if (note.floorId !== activeFloorId) {
      setActiveFloorId(note.floorId);
    }
    setActiveTool('select');
    setSelection({ kind: 'site_note', id: note.id });
    requestFocusTarget({ kind: 'site_note', id: note.id }, note.floorId);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Elenco note e spille di cantiere"
        className={`flex items-center gap-1 rounded-sm border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
          open
            ? 'border-ink-primary bg-ink-primary text-white'
            : openCount > 0
              ? 'border-orange-300 bg-orange-50/70 text-ink-primary hover:bg-orange-100/70'
              : 'border-canvas-border bg-canvas-bg text-ink-primary hover:bg-canvas-panel'
        }`}
      >
        <MapPin className="h-3.5 w-3.5" />
        <span className="hidden 2xl:inline">Note</span>
        {openCount > 0 && (
          <span
            className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none tabular-nums ${
              open ? 'bg-white/20 text-white' : 'bg-orange-600 text-white'
            }`}
          >
            {openCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-80 rounded-sm border border-canvas-borderStrong bg-canvas-surface shadow-lg">
          <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-3 py-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-primary">
              Note di Cantiere ({allNotes.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                if (viewMode === '3d') setViewMode('split');
                setShowSiteNotes(true);
                setActiveTool('site_note');
              }}
              className="flex items-center gap-1 rounded-sm bg-ink-primary px-2 py-0.5 text-[10px] font-medium text-white hover:bg-layer-structure"
            >
              <Plus className="h-3 w-3" />
              <span>Nuova spilla</span>
            </button>
          </div>

          {/* Filter controls */}
          <div className="flex items-center justify-between gap-1.5 border-b border-canvas-border bg-canvas-bg px-2.5 py-1.5">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'all', label: 'Tutte' },
                  { id: 'open', label: 'Aperte' },
                  { id: 'resolved', label: 'Risolte' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`rounded-sm border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                    statusFilter === f.id
                      ? 'border-ink-primary bg-ink-primary text-white'
                      : 'border-canvas-border bg-canvas-surface text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {floors.length > 1 && (
              <div className="flex items-center gap-0.5 rounded-sm border border-canvas-border bg-canvas-surface p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setFloorScope('current')}
                  className={`rounded-sm px-1.5 py-0.5 ${
                    floorScope === 'current'
                      ? 'bg-canvas-panel font-semibold text-ink-primary'
                      : 'text-ink-muted hover:text-ink-primary'
                  }`}
                >
                  Piano
                </button>
                <button
                  type="button"
                  onClick={() => setFloorScope('all')}
                  className={`rounded-sm px-1.5 py-0.5 ${
                    floorScope === 'all'
                      ? 'bg-canvas-panel font-semibold text-ink-primary'
                      : 'text-ink-muted hover:text-ink-primary'
                  }`}
                >
                  Tutti
                </button>
              </div>
            )}
          </div>

          {/* Notes list */}
          <div className="max-h-72 overflow-y-auto divide-y divide-canvas-border">
            {filteredNotes.length === 0 ? (
              <div className="p-4 text-center text-xs text-ink-muted">
                {allNotes.length === 0
                  ? 'Nessuna nota di cantiere. Usa lo strumento Spilla (C) o tasto destro in pianta.'
                  : 'Nessuna nota corrisponde ai filtri attivi.'}
              </div>
            ) : (
              filteredNotes.map((note) => {
                const photoCount = note.photos?.length ?? 0;
                const floorLabel = floorNameById.get(note.floorId) ?? note.floorId;
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => handleFocusNote(note)}
                    className="flex w-full items-start gap-2.5 px-3 py-2 text-left hover:bg-canvas-bg transition-colors"
                  >
                    <span className="mt-0.5 shrink-0">
                      {note.status === 'open' ? (
                        <CircleDot className="h-3.5 w-3.5 text-orange-600" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate text-xs font-semibold ${
                            note.status === 'resolved'
                              ? 'text-ink-muted line-through'
                              : 'text-ink-primary'
                          }`}
                        >
                          {note.title || 'Nota cantiere'}
                        </span>
                        {photoCount > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded-sm border border-canvas-border bg-canvas-panel px-1 py-0.5 font-mono text-[9px] text-ink-secondary shrink-0">
                            <Camera className="h-2.5 w-2.5" />
                            {photoCount}
                          </span>
                        )}
                      </div>
                      {note.description && (
                        <p className="truncate text-[11px] text-ink-secondary">
                          {note.description}
                        </p>
                      )}
                      <div className="flex items-center gap-1.5 font-mono text-[9px] text-ink-muted">
                        <span className="rounded-[2px] border border-canvas-border bg-canvas-panel px-1 py-0.5 uppercase">
                          {SITE_NOTE_CATEGORY_LABELS[note.category]}
                        </span>
                        <span>{floorLabel}</span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
