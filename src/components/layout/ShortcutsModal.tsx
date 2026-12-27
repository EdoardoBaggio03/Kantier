import { Keyboard, X } from 'lucide-react';
import { useUiStore } from '@/store/useUiStore';

const SHORTCUT_GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: 'Strumenti Disegno e Impianti',
    rows: [
      ['V', 'Seleziona / Sposta elementi'],
      ['K', 'Calibra scala planimetria (2 punti)'],
      ['W', 'Disegna Muro (digita lunghezza + Invio)'],
      ['D', 'Inserisci Porta su muro'],
      ['F', 'Inserisci Finestra su muro'],
      ['R', 'Disegna Stanza · oppure Ruota +90° su arredo selezionato'],
      ['N', 'Posiziona Nodo Impianto (snap a filo muro)'],
      ['P', 'Traccia Tubo / Corrugato 3D ortogonale'],
      ['A', 'Posiziona Arredo / Ingombro parametrico'],
      ['M', 'Misura righello'],
    ],
  },
  {
    title: 'Navigazione e Modifica',
    rows: [
      ['Rotella', 'Zoom centrato sul cursore (2D e 3D)'],
      ['Tasto centrale / Spazio + SX', 'Pan fluido sul tavolo da disegno 2D'],
      ['Ctrl + Z / Ctrl + Y', 'Annulla / Ripeti (Undo / Redo)'],
      ['Ctrl + D', 'Duplica arredo selezionato'],
      ['Canc', 'Elimina elemento selezionato'],
      ['E (in Cammina 3D)', 'Apri / chiudi porta evidenziata'],
      ['P (in Cammina 3D)', 'Scatta foto PNG HD in prima persona'],
      ['Esc / Tasto DX', 'Annulla comando o chiude catena muro'],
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
        className="w-full max-w-lg border border-canvas-borderStrong bg-canvas-surface shadow-lg"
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
