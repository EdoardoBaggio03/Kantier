import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CircleDot,
  ImageOff,
  MapPin,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { NumericInput } from '@/components/ui/NumericInput';
import { SITE_NOTE_CATEGORY_LABELS } from '@/components/layout/SiteNotesPopover';
import {
  getSiteNotePhotoUrl,
  saveSiteNotePhoto,
} from '@/services/siteNotePhotoStore';
import type { SiteNote, SiteNoteCategory, SiteNotePhotoRef } from '@/types/project';

const CATEGORIES: SiteNoteCategory[] = ['general', 'mep', 'structure', 'finish', 'client'];

function SiteNotePhotoThumb({
  photo,
  onOpenLightbox,
  onRemove,
}: {
  photo: SiteNotePhotoRef;
  onOpenLightbox: (url: string, name: string) => void;
  onRemove: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    void getSiteNotePhotoUrl(photo.id).then((resolved) => {
      if (!cancelled) {
        setUrl(resolved);
        setLoaded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [photo.id]);

  return (
    <div className="group relative overflow-hidden rounded-sm border border-canvas-border bg-canvas-bg">
      {!loaded ? (
        <div className="flex h-20 items-center justify-center font-mono text-[10px] text-ink-muted">
          Caricamento…
        </div>
      ) : url ? (
        <button
          type="button"
          onClick={() => onOpenLightbox(url, photo.name)}
          title={`Apri foto "${photo.name}"`}
          className="block h-20 w-full overflow-hidden focus:outline-none"
        >
          <img
            src={url}
            alt={photo.name}
            className="h-full w-full object-cover transition-transform group-hover:scale-105"
          />
        </button>
      ) : (
        <div
          title="Foto salvata solo su un altro PC (non presente in IndexedDB locale)"
          className="flex h-20 flex-col items-center justify-center gap-1 px-1.5 text-center text-[10px] text-status-warn bg-amber-50/60"
        >
          <ImageOff className="h-3.5 w-3.5 shrink-0" />
          <span className="leading-tight">Foto locale non presente su questo PC</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-1 border-t border-canvas-border bg-canvas-surface px-1.5 py-0.5">
        <span className="truncate font-mono text-[9px] text-ink-secondary" title={photo.name}>
          {photo.name}
        </span>
        <button
          type="button"
          onClick={onRemove}
          title="Rimuovi foto dalla nota"
          className="shrink-0 rounded-sm p-0.5 text-ink-muted hover:bg-red-50 hover:text-status-error"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

export function SiteNoteInspector({ note }: { note: SiteNote }) {
  const updateSiteNote = useProjectStore((s) => s.updateSiteNote);
  const deleteSiteNote = useProjectStore((s) => s.deleteSiteNote);
  const toggleSiteNoteStatus = useProjectStore((s) => s.toggleSiteNoteStatus);
  const setSelection = useUiStore((s) => s.setSelection);
  const notify = useUiStore((s) => s.notify);

  const [uploading, setUploading] = useState(false);
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLightbox(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lightbox]);

  const handleAddPhotos = async (files: FileList) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploading(true);
    try {
      const added: SiteNotePhotoRef[] = [];
      for (const file of list) {
        const meta = await saveSiteNotePhoto(file);
        added.push({ id: meta.id, name: meta.name });
      }
      const nextPhotos = [...(note.photos ?? []), ...added];
      updateSiteNote(note.id, { photos: nextPhotos });
      notify(
        added.length === 1
          ? `Foto "${added[0]!.name}" allegata in locale (IndexedDB).`
          : `${added.length} foto allegate in locale (IndexedDB).`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore caricamento foto.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleRemovePhoto = (photoId: string) => {
    const nextPhotos = (note.photos ?? []).filter((p) => p.id !== photoId);
    updateSiteNote(note.id, { photos: nextPhotos.length > 0 ? nextPhotos : undefined });
    notify('Foto rimossa dalla nota (Ctrl+Z per ripristinare).');
  };

  const photos = note.photos ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 text-orange-600" />
          <span className="text-xs font-semibold text-ink-primary">Nota di Cantiere</span>
        </div>
        <button
          type="button"
          onClick={() => {
            deleteSiteNote(note.id);
            setSelection(null);
            notify('Nota di cantiere eliminata (Ctrl+Z per annullare).');
          }}
          title="Elimina nota (Canc)"
          className="flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] text-status-error hover:bg-red-50"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Elimina
        </button>
      </div>

      {/* Status Pill Toggle */}
      <div className="grid grid-cols-2 gap-1 rounded-sm border border-canvas-border bg-canvas-bg p-0.5">
        <button
          type="button"
          onClick={() => {
            if (note.status !== 'open') toggleSiteNoteStatus(note.id);
          }}
          className={`flex items-center justify-center gap-1.5 rounded-sm px-2 py-1 text-[11px] font-medium transition-colors ${
            note.status === 'open'
              ? 'bg-orange-600 text-white shadow-sm'
              : 'text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <CircleDot className="h-3 w-3" />
          <span>Aperta</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (note.status !== 'resolved') toggleSiteNoteStatus(note.id);
          }}
          className={`flex items-center justify-center gap-1.5 rounded-sm px-2 py-1 text-[11px] font-medium transition-colors ${
            note.status === 'resolved'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <CheckCircle2 className="h-3 w-3" />
          <span>Risolta</span>
        </button>
      </div>

      {/* Title */}
      <label className="flex flex-col gap-1">
        <span className="text-[11px] font-medium text-ink-secondary">Titolo</span>
        <input
          type="text"
          value={note.title}
          onChange={(e) => updateSiteNote(note.id, { title: e.target.value })}
          placeholder="es. Verificare traccia scarico"
          className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
        />
      </label>

      {/* Category */}
      <label className="flex flex-col gap-1">
        <span className="text-[11px] font-medium text-ink-secondary">Categoria</span>
        <select
          value={note.category}
          onChange={(e) =>
            updateSiteNote(note.id, { category: e.target.value as SiteNoteCategory })
          }
          className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
        >
          {CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {SITE_NOTE_CATEGORY_LABELS[cat]}
            </option>
          ))}
        </select>
      </label>

      {/* Description */}
      <label className="flex flex-col gap-1">
        <span className="text-[11px] font-medium text-ink-secondary">Descrizione / Istruzioni</span>
        <textarea
          rows={3}
          value={note.description}
          onChange={(e) => updateSiteNote(note.id, { description: e.target.value })}
          placeholder="Dettagli per la squadra, misure rilevate, accordi..."
          className="rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none resize-y"
        />
      </label>

      {/* Coordinates */}
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-ink-secondary">Posizione X</span>
          <NumericInput
            value={note.x}
            unit="cm"
            step={5}
            onChange={(x) => updateSiteNote(note.id, { x })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-ink-secondary">Posizione Y</span>
          <NumericInput
            value={note.y}
            unit="cm"
            step={5}
            onChange={(y) => updateSiteNote(note.id, { y })}
          />
        </label>
      </div>

      {/* Photos Gallery */}
      <div className="space-y-2 border-t border-canvas-border pt-2.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1 text-[11px] font-semibold text-ink-primary">
            <Camera className="h-3.5 w-3.5 text-ink-secondary" />
            <span>Foto allegate ({photos.length})</span>
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handleAddPhotos(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1 rounded-sm border border-ink-primary bg-canvas-bg px-2 py-0.5 text-[11px] font-medium text-ink-primary hover:bg-ink-primary hover:text-white transition-colors disabled:opacity-50"
          >
            <Plus className="h-3 w-3" />
            <span>{uploading ? 'Salvo…' : 'Aggiungi foto'}</span>
          </button>
        </div>

        {photos.length === 0 ? (
          <p className="rounded-sm border border-dashed border-canvas-border bg-canvas-bg px-2.5 py-2 text-[10px] text-ink-muted text-center">
            Nessuna foto allegata. Salvate solo in locale (IndexedDB, max 15 MB).
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {photos.map((photo) => (
              <SiteNotePhotoThumb
                key={photo.id}
                photo={photo}
                onOpenLightbox={(url, name) => setLightbox({ url, name })}
                onRemove={() => handleRemovePhoto(photo.id)}
              />
            ))}
          </div>
        )}

        <div className="flex items-start gap-1.5 rounded-sm bg-canvas-bg px-2 py-1.5 text-[10px] text-ink-muted">
          <AlertTriangle className="h-3 w-3 shrink-0 mt-0.5" />
          <span>Le foto restano solo sul tuo PC in locale e non entrano nel file .kantier.json.</span>
        </div>
      </div>

      {/* Lightbox Modal */}
      {lightbox &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Anteprima foto ${lightbox.name}`}
            className="fixed inset-0 z-[120] flex items-center justify-center bg-ink-primary/80 p-6 backdrop-blur-[2px]"
            onClick={() => setLightbox(null)}
          >
            <div
              className="relative flex max-h-[90vh] max-w-[90vw] flex-col overflow-hidden rounded-sm border border-canvas-borderStrong bg-canvas-surface shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-4 border-b border-canvas-border bg-canvas-panel px-3 py-2">
                <span className="truncate font-mono text-xs font-semibold text-ink-primary">
                  {lightbox.name}
                </span>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  aria-label="Chiudi anteprima foto"
                  className="rounded-sm p-1 text-ink-secondary hover:bg-canvas-bg hover:text-ink-primary"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex items-center justify-center bg-black/90 p-2 overflow-auto">
                <img
                  src={lightbox.url}
                  alt={lightbox.name}
                  className="max-h-[80vh] max-w-[85vw] object-contain"
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
