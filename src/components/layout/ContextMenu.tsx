import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  CopyPlus,
  MapPin,
  Maximize2,
  Merge,
  PanelTop,
  Redo2,
  RotateCcw,
  RotateCw,
  Scissors,
  Trash2,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import {
  CONSTRUCTION_PHASE_META,
  CONSTRUCTION_PHASE_ORDER,
  resolveConstructionPhase,
} from '@/engine/constructionPhase';
import type { ConstructionPhase } from '@/types/project';
import {
  copySelection,
  cutSelection,
  deleteSelection,
  duplicateSelection,
  pasteFromClipboard,
  redoProject,
  rotateSelectedFurniture,
  undoProject,
} from '@/services/editorActions';

interface MenuItemDef {
  type: 'item';
  id: string;
  label: string;
  shortcut?: string;
  icon: LucideIcon;
  dotColor?: string;
  checked?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

interface MenuSeparatorDef {
  type: 'separator';
  id: string;
}

type MenuEntry = MenuItemDef | MenuSeparatorDef;

const VIEWPORT_PADDING = 8;

const IS_MAC =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
const MOD_KEY = IS_MAC ? '⌘' : 'Ctrl+';

export function ContextMenu() {
  const contextMenu = useUiStore((s) => s.contextMenu);
  const closeContextMenu = useUiStore((s) => s.closeContextMenu);
  const clipboard = useUiStore((s) => s.clipboard);
  const triggerResetView = useUiStore((s) => s.triggerResetView);
  const triggerResetCamera3D = useUiStore((s) => s.triggerResetCamera3D);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const triggerInspectorFocus = useUiStore((s) => s.triggerInspectorFocus);
  const openWallElevation = useUiStore((s) => s.openWallElevation);
  const setSelection = useUiStore((s) => s.setSelection);
  const setShowSiteNotes = useUiStore((s) => s.setShowSiteNotes);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const notify = useUiStore((s) => s.notify);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<{
    left: number;
    top: number;
    origin: string;
  } | null>(null);

  // Measure and clamp inside viewport bounds before paint
  useLayoutEffect(() => {
    if (!contextMenu) {
      setLayout(null);
      return;
    }
    const el = menuRef.current;
    const width = el ? el.offsetWidth : 220;
    const height = el ? el.offsetHeight : 220;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = contextMenu.x;
    let top = contextMenu.y;
    let flippedX = false;
    let flippedY = false;

    if (left + width > vw - VIEWPORT_PADDING) {
      left = Math.max(VIEWPORT_PADDING, contextMenu.x - width);
      flippedX = true;
    }
    if (left < VIEWPORT_PADDING) {
      left = VIEWPORT_PADDING;
    }

    if (top + height > vh - VIEWPORT_PADDING) {
      top = Math.max(VIEWPORT_PADDING, contextMenu.y - height);
      flippedY = true;
    }
    if (top < VIEWPORT_PADDING) {
      top = VIEWPORT_PADDING;
    }

    setLayout({
      left: Math.round(left),
      top: Math.round(top),
      origin: `${flippedX ? 'right' : 'left'} ${flippedY ? 'bottom' : 'top'}`,
    });
  }, [contextMenu]);

  // Auto-close on outside click, Escape, scroll/wheel, window blur or resize
  useEffect(() => {
    if (!contextMenu) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      closeContextMenu();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeContextMenu();
      }
    };
    const handleDismiss = () => closeContextMenu();

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('wheel', handleDismiss, { passive: true, capture: true });
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('blur', handleDismiss);

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('wheel', handleDismiss, true);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('blur', handleDismiss);
    };
  }, [contextMenu, closeContextMenu]);

  if (!contextMenu) return null;

  const temporal = useProjectStore.temporal.getState();
  const canUndo = temporal.pastStates.length > 0;
  const canRedo = temporal.futureStates.length > 0;

  const target = contextMenu.target;
  const entries: MenuEntry[] = [];

  if (target?.kind === 'furniture') {
    entries.push(
      {
        type: 'item',
        id: 'rotate-cw',
        label: 'Ruota +90°',
        shortcut: 'R',
        icon: RotateCw,
        onSelect: () => rotateSelectedFurniture(90),
      },
      {
        type: 'item',
        id: 'rotate-ccw',
        label: 'Ruota −90°',
        shortcut: 'Shift+R',
        icon: RotateCcw,
        onSelect: () => rotateSelectedFurniture(-90),
      },
      { type: 'separator', id: 'sep-1' },
      {
        type: 'item',
        id: 'cut',
        label: 'Taglia',
        shortcut: `${MOD_KEY}X`,
        icon: Scissors,
        onSelect: () => cutSelection(),
      },
      {
        type: 'item',
        id: 'copy',
        label: 'Copia',
        shortcut: `${MOD_KEY}C`,
        icon: Copy,
        onSelect: () => copySelection(),
      },
      {
        type: 'item',
        id: 'duplicate',
        label: 'Duplica',
        shortcut: `${MOD_KEY}D`,
        icon: CopyPlus,
        onSelect: () => duplicateSelection(),
      },
      { type: 'separator', id: 'sep-2' },
      {
        type: 'item',
        id: 'delete',
        label: 'Elimina',
        shortcut: 'Canc',
        icon: Trash2,
        destructive: true,
        onSelect: () => deleteSelection(),
      },
    );
  } else if (target?.kind === 'mep_node') {
    entries.push(
      {
        type: 'item',
        id: 'cut',
        label: 'Taglia',
        shortcut: `${MOD_KEY}X`,
        icon: Scissors,
        onSelect: () => cutSelection(),
      },
      {
        type: 'item',
        id: 'copy',
        label: 'Copia',
        shortcut: `${MOD_KEY}C`,
        icon: Copy,
        onSelect: () => copySelection(),
      },
      {
        type: 'item',
        id: 'duplicate',
        label: 'Duplica',
        shortcut: `${MOD_KEY}D`,
        icon: CopyPlus,
        onSelect: () => duplicateSelection(),
      },
      { type: 'separator', id: 'sep-1' },
      {
        type: 'item',
        id: 'delete',
        label: 'Elimina',
        shortcut: 'Canc',
        icon: Trash2,
        destructive: true,
        onSelect: () => deleteSelection(),
      },
    );
  } else if (target?.kind === 'room') {
    entries.push(
      {
        type: 'item',
        id: 'edit-merge-room',
        label: 'Modifica / Unisci locale',
        icon: Merge,
        onSelect: () => {
          setActiveTool('select');
          triggerInspectorFocus();
        },
      },
      { type: 'separator', id: 'sep-1' },
      {
        type: 'item',
        id: 'delete',
        label: 'Elimina',
        shortcut: 'Canc',
        icon: Trash2,
        destructive: true,
        onSelect: () => deleteSelection(),
      },
    );
  } else if (target?.kind === 'wall') {
    const activeFl = useProjectStore
      .getState()
      .project.floors.find((f) => f.id === activeFloorId);
    const currentWall = activeFl?.walls.find((w) => w.id === target.id);
    const currentPhase = resolveConstructionPhase(currentWall?.phase);
    const setWallPhase = (phase: ConstructionPhase) => {
      useProjectStore.getState().updateWall(target.id, { phase }, activeFloorId);
      notify(`Muro impostato: ${CONSTRUCTION_PHASE_META[phase].label}.`);
    };

    entries.push(
      {
        type: 'item',
        id: 'wall-elevation',
        label: 'Sviluppo parete quotato',
        icon: PanelTop,
        onSelect: () => openWallElevation(activeFloorId, target.id, 'A'),
      },
      { type: 'separator', id: 'sep-phase' },
      ...CONSTRUCTION_PHASE_ORDER.map<MenuItemDef>((ph) => ({
        type: 'item',
        id: `wall-phase-${ph}`,
        label: `Stato: ${CONSTRUCTION_PHASE_META[ph].label}`,
        icon: Check,
        dotColor: CONSTRUCTION_PHASE_META[ph].dotColor,
        checked: currentPhase === ph,
        onSelect: () => setWallPhase(ph),
      })),
      { type: 'separator', id: 'sep-0' },
      {
        type: 'item',
        id: 'cut',
        label: 'Taglia',
        shortcut: `${MOD_KEY}X`,
        icon: Scissors,
        onSelect: () => cutSelection(),
      },
      {
        type: 'item',
        id: 'copy',
        label: 'Copia',
        shortcut: `${MOD_KEY}C`,
        icon: Copy,
        onSelect: () => copySelection(),
      },
      {
        type: 'item',
        id: 'duplicate',
        label: 'Duplica',
        shortcut: `${MOD_KEY}D`,
        icon: CopyPlus,
        onSelect: () => duplicateSelection(),
      },
      { type: 'separator', id: 'sep-1' },
      {
        type: 'item',
        id: 'delete',
        label: 'Elimina',
        shortcut: 'Canc',
        icon: Trash2,
        destructive: true,
        onSelect: () => deleteSelection(),
      },
    );
  } else if (target?.kind === 'site_note') {
    const note = (useProjectStore.getState().project.siteNotes ?? []).find(
      (n) => n.id === target.id,
    );
    const isResolved = note?.status === 'resolved';
    entries.push(
      {
        type: 'item',
        id: 'toggle-note-status',
        label: isResolved ? 'Riapri nota' : 'Segna come risolta',
        icon: isResolved ? RotateCcw : CheckCircle2,
        onSelect: () => {
          useProjectStore.getState().toggleSiteNoteStatus(target.id);
          notify(isResolved ? 'Nota riaperta.' : 'Nota segnata come risolta.');
        },
      },
      { type: 'separator', id: 'sep-1' },
      {
        type: 'item',
        id: 'delete',
        label: 'Elimina',
        shortcut: 'Canc',
        icon: Trash2,
        destructive: true,
        onSelect: () => deleteSelection(),
      },
    );
  } else if (target?.kind === 'opening') {
    const activeFl = useProjectStore
      .getState()
      .project.floors.find((f) => f.id === activeFloorId);
    const currentOp = activeFl?.openings.find((o) => o.id === target.id);
    const currentPhase = resolveConstructionPhase(currentOp?.phase);
    const setOpPhase = (phase: ConstructionPhase) => {
      useProjectStore.getState().updateOpening(target.id, { phase }, activeFloorId);
      notify(`Apertura impostata: ${CONSTRUCTION_PHASE_META[phase].label}.`);
    };

    entries.push(
      ...CONSTRUCTION_PHASE_ORDER.map<MenuItemDef>((ph) => ({
        type: 'item',
        id: `opening-phase-${ph}`,
        label: `Stato: ${CONSTRUCTION_PHASE_META[ph].label}`,
        icon: Check,
        dotColor: CONSTRUCTION_PHASE_META[ph].dotColor,
        checked: currentPhase === ph,
        onSelect: () => setOpPhase(ph),
      })),
      { type: 'separator', id: 'sep-op-del' },
      {
        type: 'item',
        id: 'delete',
        label: 'Elimina',
        shortcut: 'Canc',
        icon: Trash2,
        destructive: true,
        onSelect: () => deleteSelection(),
      },
    );
  } else if (target?.kind === 'mep_route') {
    entries.push({
      type: 'item',
      id: 'delete',
      label: 'Elimina',
      shortcut: 'Canc',
      icon: Trash2,
      destructive: true,
      onSelect: () => deleteSelection(),
    });
  } else {
    // Empty space context menu
    if (contextMenu.source === '2d' && contextMenu.worldPoint2D) {
      const pt = contextMenu.worldPoint2D;
      entries.push(
        {
          type: 'item',
          id: 'add-site-note-here',
          label: 'Aggiungi nota cantiere qui',
          shortcut: 'C',
          icon: MapPin,
          onSelect: () => {
            const count = (useProjectStore.getState().project.siteNotes ?? []).length;
            const id = useProjectStore.getState().addSiteNote({
              floorId: activeFloorId,
              x: Math.round(pt.x * 10) / 10,
              y: Math.round(pt.y * 10) / 10,
              title: `Nota cantiere #${count + 1}`,
              description: '',
              status: 'open',
              category: 'general',
            });
            setShowSiteNotes(true);
            setActiveTool('select');
            setSelection({ kind: 'site_note', id });
            triggerInspectorFocus();
            notify('Nota cantiere creata.');
          },
        },
        { type: 'separator', id: 'sep-0' },
      );
    }
    entries.push(
      {
        type: 'item',
        id: 'paste',
        label: 'Incolla qui',
        shortcut: `${MOD_KEY}V`,
        icon: ClipboardPaste,
        disabled: clipboard === null,
        onSelect: () => pasteFromClipboard(contextMenu.worldPoint2D ?? null),
      },
      {
        type: 'item',
        id: 'fit-view',
        label: 'Adatta vista al modello',
        shortcut: 'F',
        icon: Maximize2,
        onSelect: () => {
          if (contextMenu.source === '3d') {
            triggerResetCamera3D();
          } else {
            triggerResetView();
          }
        },
      },
      { type: 'separator', id: 'sep-1' },
      {
        type: 'item',
        id: 'undo',
        label: 'Annulla',
        shortcut: `${MOD_KEY}Z`,
        icon: Undo2,
        disabled: !canUndo,
        onSelect: () => undoProject(),
      },
      {
        type: 'item',
        id: 'redo',
        label: 'Ripeti',
        shortcut: `${MOD_KEY}Y`,
        icon: Redo2,
        disabled: !canRedo,
        onSelect: () => redoProject(),
      },
    );
  }

  const posStyle: React.CSSProperties = {
    left: layout ? layout.left : contextMenu.x,
    top: layout ? layout.top : contextMenu.y,
    transformOrigin: layout ? layout.origin : 'left top',
    visibility: layout ? 'visible' : 'hidden',
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Menu contestuale"
      data-testid="kantier-context-menu"
      style={posStyle}
      onContextMenu={(e) => e.preventDefault()}
      className="kantier-context-menu fixed z-[100] min-w-[224px] rounded-xl border border-canvas-borderStrong/85 bg-[#FCFBF8]/95 py-1.5 backdrop-blur-md shadow-[0_14px_34px_-6px_rgba(30,31,29,0.16),0_3px_10px_-2px_rgba(30,31,29,0.08)] select-none"
    >
      {entries.map((entry) => {
        if (entry.type === 'separator') {
          return (
            <div
              key={entry.id}
              role="separator"
              className="my-1 mx-2.5 h-px bg-canvas-border/80"
            />
          );
        }
        const Icon = entry.icon;
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onClick={() => {
              if (entry.disabled) return;
              closeContextMenu();
              entry.onSelect();
            }}
            className={`group mx-1.5 flex w-[calc(100%-0.75rem)] items-center justify-between gap-4 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors ${
              entry.disabled
                ? 'cursor-not-allowed text-ink-muted/55'
                : entry.destructive
                  ? 'text-ink-primary hover:bg-[#FDF2F0] hover:text-[#B91C1C]'
                  : 'text-ink-primary hover:bg-canvas-panel/90'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              {entry.dotColor ? (
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/15"
                  style={{ backgroundColor: entry.dotColor }}
                />
              ) : (
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                    entry.disabled
                      ? 'text-ink-muted/45'
                      : entry.destructive
                        ? 'text-ink-secondary group-hover:text-[#B91C1C]'
                        : 'text-ink-secondary group-hover:text-ink-primary'
                  }`}
                  strokeWidth={1.85}
                />
              )}
              <span className="truncate">{entry.label}</span>
            </span>
            {entry.checked && (
              <Check className="h-3.5 w-3.5 shrink-0 text-ink-primary" strokeWidth={2.2} />
            )}
            {entry.shortcut && (
              <kbd
                className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none tracking-tight ${
                  entry.disabled
                    ? 'border-canvas-border/60 bg-canvas-bg/50 text-ink-muted/50'
                    : entry.destructive
                      ? 'border-canvas-border bg-canvas-bg text-ink-muted group-hover:border-[#E7B5AC] group-hover:bg-white/80 group-hover:text-[#B91C1C]'
                      : 'border-canvas-border bg-canvas-bg text-ink-secondary group-hover:border-canvas-borderStrong'
                }`}
              >
                {entry.shortcut}
              </kbd>
            )}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
