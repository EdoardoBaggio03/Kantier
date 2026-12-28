import {
  MousePointer2,
  Scaling,
  Minus,
  DoorOpen,
  AppWindow,
  Pentagon,
  PlugZap,
  Spline,
  Armchair,
  Ruler,
  MapPin,
  Crosshair,
} from 'lucide-react';
import { useUiStore } from '@/store/useUiStore';
import { useProjectStore } from '@/store/useProjectStore';
import { getActiveFloor } from '@/data/defaults';
import type { EditorTool } from '@/types/tools';

interface ToolItem {
  id: EditorTool;
  label: string;
  shortcut: string;
  icon: typeof MousePointer2;
  group: 'nav' | 'arch' | 'mep' | 'util';
  phaseHint?: string;
}

const TOOLS: ToolItem[] = [
  { id: 'select', label: 'Seleziona', shortcut: 'V', icon: MousePointer2, group: 'nav' },
  { id: 'calibrate', label: 'Calibra Scala', shortcut: 'K', icon: Scaling, group: 'nav' },
  { id: 'wall', label: 'Muro', shortcut: 'W', icon: Minus, group: 'arch' },
  { id: 'door', label: 'Porta', shortcut: 'D', icon: DoorOpen, group: 'arch' },
  { id: 'window', label: 'Finestra', shortcut: 'I', icon: AppWindow, group: 'arch' },
  { id: 'room', label: 'Stanza', shortcut: 'R', icon: Pentagon, group: 'arch' },
  {
    id: 'mep_node',
    label: 'Nodo Impianto',
    shortcut: 'N',
    icon: PlugZap,
    group: 'mep',
  },
  {
    id: 'mep_route',
    label: 'Traccia Tubo / Corrugato',
    shortcut: 'P',
    icon: Spline,
    group: 'mep',
  },
  {
    id: 'furniture',
    label: 'Arredo / Ingombro',
    shortcut: 'A',
    icon: Armchair,
    group: 'mep',
  },
  { id: 'measure', label: 'Misura Righello', shortcut: 'M', icon: Ruler, group: 'util' },
  { id: 'site_note', label: 'Nota Cantiere (Spilla)', shortcut: 'C', icon: MapPin, group: 'util' },
];

export function LeftToolbar() {
  const activeTool = useUiStore((s) => s.activeTool);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const triggerResetView = useUiStore((s) => s.triggerResetView);
  const notify = useUiStore((s) => s.notify);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const project = useProjectStore((s) => s.project);
  const unit = project.meta.unit;
  const setUnit = useProjectStore((s) => s.setUnit);
  const activeFloor = getActiveFloor(project, activeFloorId);
  const hasCalibratableBg =
    Boolean(activeFloor.underlay) || activeFloor.floorplan.dataUrl !== null;

  const handleSelectTool = (tool: ToolItem) => {
    if (tool.phaseHint) {
      notify(`Strumento "${tool.label}" sarà attivato nella ${tool.phaseHint}.`, 'info');
    } else if (tool.id === 'calibrate' && !hasCalibratableBg) {
      notify('Importa prima un sottofondo (PDF o Immagine) dal pulsante "Sottofondo" in alto.', 'warn');
    }
    setActiveTool(tool.id);
  };

  let lastGroup: ToolItem['group'] | null = null;

  return (
    <aside
      aria-label="Strumenti di disegno"
      className="flex w-14 shrink-0 flex-col items-center justify-between border-r border-canvas-border bg-canvas-surface py-2 select-none"
    >
      <div className="flex flex-col items-center gap-1 w-full px-1.5">
        {TOOLS.map((tool) => {
          const Icon = tool.icon;
          const active = activeTool === tool.id;
          const showDivider = lastGroup !== null && lastGroup !== tool.group;
          lastGroup = tool.group;

          return (
            <div key={tool.id} className="w-full flex flex-col items-center">
              {showDivider && <div className="my-1.5 h-px w-8 bg-canvas-border" />}
              <button
                type="button"
                onClick={() => handleSelectTool(tool)}
                title={`${tool.label} (${tool.shortcut})${tool.phaseHint ? ` — ${tool.phaseHint}` : ''}`}
                className={`group relative flex h-10 w-10 flex-col items-center justify-center rounded-sm border transition-colors ${
                  active
                    ? 'border-ink-primary bg-ink-primary text-white'
                    : 'border-transparent text-ink-secondary hover:border-canvas-border hover:bg-canvas-panel hover:text-ink-primary'
                } ${tool.phaseHint ? 'opacity-65' : ''}`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.8} />
                <span
                  className={`mt-0.5 font-mono text-[9px] leading-none ${
                    active ? 'text-canvas-panel' : 'text-ink-muted'
                  }`}
                >
                  {tool.shortcut}
                </span>
              </button>
            </div>
          );
        })}
      </div>

      {/* Bottom utility controls */}
      <div className="flex flex-col items-center gap-1.5 w-full px-1.5 pt-2 border-t border-canvas-border">
        <button
          type="button"
          onClick={triggerResetView}
          title="Adatta vista al modello (F)"
          className="flex h-8 w-10 items-center justify-center rounded-sm text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary transition-colors"
        >
          <Crosshair className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => setUnit(unit === 'cm' ? 'm' : 'cm')}
          title="Cambia unità di visualizzazione (cm / m)"
          className="flex h-7 w-10 items-center justify-center rounded-sm border border-canvas-border bg-canvas-bg font-mono text-[10px] font-semibold uppercase text-ink-primary hover:bg-canvas-panel transition-colors"
        >
          {unit}
        </button>
      </div>
    </aside>
  );
}
