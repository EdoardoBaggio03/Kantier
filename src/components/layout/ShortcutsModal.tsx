import { Keyboard, X } from 'lucide-react';
import { useUiStore } from '@/store/useUiStore';

const SHORTCUT_GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: 'Navigazione',
    rows: [
      ['Rotella', 'Zoom centrato sul cursore (2D e 3D)'],
      ['Trascina SX (sfondo / stanza)', 'Pan fluido in vista 2D (strumento Seleziona)'],
      ['Spazio + Trascina SX / Rotella', 'Pan fluido 2D con qualsiasi strumento attivo'],
      ['F', 'Adatta / centra la vista sul modello'],
      ['Tasto DX', 'Menu contestuale (2D e 3D Orbita) · chiude catena attiva'],
      ['?', 'Apri / chiudi questa legenda scorciatoie'],
    ],
  },
  {
    title: 'Selezione & Modifica',
    rows: [
      ['Ctrl + C / Ctrl + X / Ctrl + V', 'Copia / Taglia / Incolla (anche tra piani)'],
      ['Ctrl + D', 'Duplica elemento selezionato (+25 cm)'],
      ['Ctrl + Z / Ctrl + Y (o Ctrl+Shift+Z)', 'Annulla / Ripeti (Undo / Redo)'],
      ['Canc / Backspace', 'Elimina elemento selezionato'],
      ['R / Shift + R / Alt + R', 'Ruota arredo +90° / −90° / +15° (anche durante il drag)'],
      ['Frecce / Shift + Frecce', 'Spostamento fine di 5 cm / 1 cm'],
      ['Esc', 'Chiude menu → annulla strumento → deseleziona'],
    ],
  },
  {
    title: 'Piazzamento & Strumenti',
    rows: [
      ['V', 'Seleziona / Sposta elementi'],
      ['W', 'Disegna Muro in catena (digita lunghezza + Invio)'],
      ['Tab (con Muro attivo)', 'Cambia filo muro: Filo SX → Centro → Filo DX'],
      ['Shift / Alt (con Muro)', 'Shift libera angolo · Alt disattiva snap temporaneamente'],
      ['Esc / Doppio clic / Tasto DX', 'Termina catena muri attiva'],
      ['D / I', 'Inserisci Porta / Finestra su muro (2 punti o Misura fissa)'],
      ['Clic 1 → Clic 2 (Aperture)', 'Traccia apertura da stipite a stipite · R verso porta · Alt no snap'],
      ['R (senza arredo selezionato)', 'Disegna Stanza (poligono)'],
      ['A', 'Posiziona Arredo (R / Shift+R ruota il ghost prima del click)'],
      ['N / P', 'Posiziona Nodo Impianto / Traccia Tubo 3D'],
      ['K / M / C', 'Calibra sottofondo / Misura libera (Shift = 45°) / Spilla nota cantiere'],
    ],
  },
  {
    title: 'Vista 3D',
    rows: [
      ['Tasto SX / DX / Rotella', 'Orbita / Pan / Zoom in modalità Orbita'],
      ['Tasto DX rapido (≤ 4 px)', 'Menu contestuale su arredi, nodi, muri e stanze'],
      ['WASD / Frecce (in Cammina)', 'Muoviti in prima persona dentro la casa'],
      ['E (in Cammina)', 'Apri / chiudi la porta evidenziata'],
      ['P (in Cammina)', 'Scatta foto PNG HD dalla vista attuale'],
    ],
  },
];

export function ShortcutsModal() {
  const open = useUiStore((s) => s.shortcutsModalOpen);
  const setOpen = useUiStore((s) => s.setShortcutsModalOpen);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/35 backdrop-blur-[1px]"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl border border-canvas-borderStrong bg-canvas-surface shadow-lg rounded-md overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-ink-primary" />
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-ink-primary">
              Legenda Scorciatoie da Tastiera
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-ink-secondary hover:text-ink-primary"
            aria-label="Chiudi legenda scorciatoie"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1.5">
              <h4 className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                {group.title}
              </h4>
              <div className="divide-y divide-canvas-border border border-canvas-border bg-canvas-bg">
                {group.rows.map(([keys, desc]) => (
                  <div
                    key={keys}
                    className="flex items-center justify-between gap-4 px-3 py-1.5 text-xs"
                  >
                    <span className="text-ink-secondary">{desc}</span>
                    <kbd className="shrink-0 rounded-sm border border-canvas-borderStrong bg-canvas-surface px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink-primary">
                      {keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
