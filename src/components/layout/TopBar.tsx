import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import {
  FilePlus2,
  FolderOpen,
  Save,
  Undo2,
  Redo2,
  Square,
  Box,
  Columns2,
  ScanEye,
  Wand2,
  HelpCircle,
  ChevronDown,
  Layers,
  Copy,
  Pencil,
  Trash2,
  Plus,
  Lock,
  Check,
  Presentation,
  GitCompareArrows,
  FileOutput,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { PHASE_VIEW_OPTIONS } from '@/engine/constructionPhase';
import {
  BUILTIN_DEMO_CONFIG_ID,
  deleteConfiguration,
  duplicateConfiguration,
  getConfigurationById,
  listConfigurations,
  renameConfiguration,
  saveNewConfiguration,
  setSavedActiveConfigId,
  updateConfigurationData,
} from '@/services/configStore';
import {
  openProjectFromFile,
  saveProjectToFile,
} from '@/services/fileIO';
import { UnderlayPopover } from '@/components/layout/UnderlayPopover';
import { SiteNotesPopover } from '@/components/layout/SiteNotesPopover';
import type { AppModuleTab, ViewMode } from '@/types/tools';

const MODULE_TABS: { id: AppModuleTab; label: string; shortLabel?: string }[] = [
  { id: 'project', label: 'Progetto' },
  { id: 'bom', label: 'Computo Metrico', shortLabel: 'Computo' },
  { id: 'compliance', label: 'Normative' },
  { id: 'pricelist', label: 'Listino' },
];

const VIEW_MODES: { id: ViewMode; label: string; icon: typeof Square }[] = [
  { id: '2d', label: '2D', icon: Square },
  { id: '3d', label: '3D', icon: Box },
  { id: 'split', label: 'Split', icon: Columns2 },
];

export function TopBar() {
  const projectName = useProjectStore((s) => s.project.meta.name);
  const projectUpdatedAt = useProjectStore((s) => s.project.meta.updatedAt);
  const floors = useProjectStore((s) => s.project.floors);
  const setProjectName = useProjectStore((s) => s.setProjectName);
  const newProject = useProjectStore((s) => s.newProject);
  const loadProject = useProjectStore((s) => s.loadProject);

  const pastCount = useStore(useProjectStore.temporal, (s) => s.pastStates.length);
  const futureCount = useStore(useProjectStore.temporal, (s) => s.futureStates.length);

  const viewMode = useUiStore((s) => s.viewMode);
  const setViewMode = useUiStore((s) => s.setViewMode);
  const activeTab = useUiStore((s) => s.activeTab);
  const setActiveTab = useUiStore((s) => s.setActiveTab);
  const activeFloorId = useUiStore((s) => s.activeFloorId);
  const setActiveFloorId = useUiStore((s) => s.setActiveFloorId);
  const setSelection = useUiStore((s) => s.setSelection);
  const triggerResetView = useUiStore((s) => s.triggerResetView);
  const triggerResetCamera3D = useUiStore((s) => s.triggerResetCamera3D);
  const notify = useUiStore((s) => s.notify);
  const xrayEnabled = useUiStore((s) => s.xrayEnabled);
  const setXrayEnabled = useUiStore((s) => s.setXrayEnabled);
  const setShortcutsModalOpen = useUiStore((s) => s.setShortcutsModalOpen);
  const setAutoMepModalOpen = useUiStore((s) => s.setAutoMepModalOpen);
  const setVariantCompareOpen = useUiStore((s) => s.setVariantCompareOpen);
  const setExportDrawingsModalOpen = useUiStore((s) => s.setExportDrawingsModalOpen);
  const phaseView = useUiStore((s) => s.phaseView);
  const setPhaseView = useUiStore((s) => s.setPhaseView);
  const enterPresentationMode = useUiStore((s) => s.enterPresentationMode);
  const configurations = useUiStore((s) => s.configurations);
  const setConfigurations = useUiStore((s) => s.setConfigurations);
  const activeConfigId = useUiStore((s) => s.activeConfigId);
  const setActiveConfigId = useUiStore((s) => s.setActiveConfigId);
  const lastSavedProjectUpdatedAt = useUiStore((s) => s.lastSavedProjectUpdatedAt);
  const setLastSavedProjectUpdatedAt = useUiStore((s) => s.setLastSavedProjectUpdatedAt);

  const [configMenuOpen, setConfigMenuOpen] = useState(false);
  const configMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!configMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (configMenuRef.current && !configMenuRef.current.contains(e.target as Node)) {
        setConfigMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDocClick);
    return () => window.removeEventListener('mousedown', onDocClick);
  }, [configMenuOpen]);

  const activeConfig =
    configurations.find((c) => c.id === activeConfigId) ?? configurations[0] ?? null;
  const hasUnsavedChanges =
    lastSavedProjectUpdatedAt !== null &&
    projectUpdatedAt !== lastSavedProjectUpdatedAt;

  const applyLoadedConfig = (id: string, name: string, data: unknown) => {
    const migrated = loadProject(data);
    useProjectStore.temporal.getState().clear();
    setActiveConfigId(id);
    setSavedActiveConfigId(id);
    setLastSavedProjectUpdatedAt(migrated.meta.updatedAt);
    setSelection(null);
    triggerResetView();
    triggerResetCamera3D();
    setConfigMenuOpen(false);
    notify(`Configurazione "${name}" caricata.`);
  };

  const handleSelectConfig = async (targetId: string) => {
    if (targetId === activeConfigId) {
      setConfigMenuOpen(false);
      return;
    }

    if (hasUnsavedChanges) {
      if (activeConfig && !activeConfig.isBuiltIn) {
        const shouldSave = window.confirm(
          `Ci sono modifiche non salvate su "${activeConfig.name}". Vuoi salvarle prima di cambiare configurazione?\n\nOK = Salva e cambia · Annulla = Scarta modifiche`,
        );
        if (shouldSave) {
          try {
            await updateConfigurationData(activeConfig.id, useProjectStore.getState().project);
            setConfigurations(await listConfigurations());
          } catch (err) {
            notify(err instanceof Error ? err.message : 'Errore salvataggio.', 'error');
            return;
          }
        }
      } else {
        const discard = window.confirm(
          'Hai apportato modifiche sulla Base Grezzo (protetta) senza salvarle come nuova configurazione.\nVuoi cambiare configurazione scartando le modifiche?',
        );
        if (!discard) return;
      }
    }

    const record = await getConfigurationById(targetId);
    if (!record) {
      notify('Configurazione non trovata in IndexedDB.', 'error');
      return;
    }
    applyLoadedConfig(record.id, record.name, record.projectData);
  };

  const handleSaveAsNewConfig = async () => {
    const suggested = activeConfig?.isBuiltIn
      ? 'Mia Variante 1'
      : `${activeConfig?.name ?? projectName} (v2)`;
    const name = window.prompt('Nome della nuova configurazione:', suggested);
    if (!name || !name.trim()) return;
    try {
      const created = await saveNewConfiguration(name.trim(), useProjectStore.getState().project);
      setConfigurations(await listConfigurations());
      setActiveConfigId(created.id);
      setSavedActiveConfigId(created.id);
      setProjectName(created.name);
      setLastSavedProjectUpdatedAt(useProjectStore.getState().project.meta.updatedAt);
      setConfigMenuOpen(false);
      notify(`Nuova configurazione "${created.name}" salvata in IndexedDB.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore salvataggio configurazione.', 'error');
    }
  };

  const handleSaveCurrentConfig = async () => {
    if (!activeConfig || activeConfig.isBuiltIn) {
      await handleSaveAsNewConfig();
      return;
    }
    try {
      const currentProj = useProjectStore.getState().project;
      await updateConfigurationData(activeConfig.id, currentProj);
      setConfigurations(await listConfigurations());
      setLastSavedProjectUpdatedAt(currentProj.meta.updatedAt);
      setConfigMenuOpen(false);
      notify(`Modifiche salvate su "${activeConfig.name}".`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore salvataggio configurazione.', 'error');
    }
  };

  const handleDuplicateConfig = async (id: string) => {
    const source = configurations.find((c) => c.id === id);
    if (!source) return;
    const name = window.prompt('Nome per la copia:', `${source.name} (Copia)`);
    if (!name || !name.trim()) return;
    const copy = await duplicateConfiguration(id, name.trim());
    if (!copy) return;
    setConfigurations(await listConfigurations());
    applyLoadedConfig(copy.id, copy.name, copy.projectData);
  };

  const handleRenameConfig = async (id: string) => {
    const target = configurations.find((c) => c.id === id);
    if (!target || target.isBuiltIn) return;
    const next = window.prompt('Nuovo nome configurazione:', target.name);
    if (!next || !next.trim()) return;
    const updated = await renameConfiguration(id, next.trim());
    if (!updated) return;
    setConfigurations(await listConfigurations());
    if (id === activeConfigId) {
      setProjectName(updated.name);
      setLastSavedProjectUpdatedAt(useProjectStore.getState().project.meta.updatedAt);
    }
    notify(`Configurazione rinominata in "${updated.name}".`);
  };

  const handleDeleteConfig = async (id: string) => {
    const target = configurations.find((c) => c.id === id);
    if (!target || target.isBuiltIn) return;
    if (!window.confirm(`Eliminare definitivamente la configurazione "${target.name}"?`)) {
      return;
    }
    const ok = await deleteConfiguration(id);
    if (!ok) return;
    const nextList = await listConfigurations();
    setConfigurations(nextList);
    if (id === activeConfigId) {
      const fallbackId = nextList[0]?.id ?? BUILTIN_DEMO_CONFIG_ID;
      const fallback = await getConfigurationById(fallbackId);
      if (fallback) {
        applyLoadedConfig(fallback.id, fallback.name, fallback.projectData);
      }
    }
    notify(`Configurazione "${target.name}" eliminata.`);
  };

  const handleNew = () => {
    const hasData = floors.some(
      (f) => f.walls.length > 0 || f.rooms.length > 0 || f.floorplan.dataUrl !== null,
    );
    if (
      hasData &&
      !window.confirm(
        'Creare un nuovo progetto vuoto? Eventuali modifiche non salvate su file andranno perse.',
      )
    ) {
      return;
    }
    newProject();
    useProjectStore.temporal.getState().clear();
    setSelection(null);
    notify('Nuovo progetto creato.');
  };

  const handleOpen = async () => {
    try {
      const loaded = await openProjectFromFile();
      if (!loaded) return;
      const migrated = loadProject(loaded);
      useProjectStore.temporal.getState().clear();
      setSelection(null);
      triggerResetView();
      triggerResetCamera3D();
      notify(
        `Progetto "${migrated.meta.name}" caricato (${migrated.floors.length} ${migrated.floors.length === 1 ? 'piano' : 'piani'}).`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore apertura progetto.', 'error');
    }
  };

  const handleSave = async () => {
    try {
      const currentProj = useProjectStore.getState().project;
      const saved = await saveProjectToFile(currentProj);
      if (saved) {
        notify(`Progetto salvato (${currentProj.meta.name}.kantier.json).`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore salvataggio progetto.', 'error');
    }
  };

  return (
    <header className="relative z-40 flex h-11 w-full min-w-0 shrink-0 flex-nowrap items-center justify-between gap-1.5 border-b border-canvas-border bg-canvas-surface px-2 select-none">
      {/* Left: Brand + Project Name + File Actions */}
      <div className="flex min-w-0 items-center gap-1">
        <div className="flex items-center gap-1.5 pr-1.5 border-r border-canvas-border shrink-0">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 1024 1024"
            aria-hidden="true"
            className="h-[22px] w-[22px] shrink-0"
          >
            <rect x="24" y="24" width="976" height="976" rx="204" fill="#1E1F1D" />
            <rect x="236" y="204" width="148" height="616" fill="#F4F3EF" />
            <polygon points="384,448 628,204 812,204 384,632" fill="#F4F3EF" />
            <polygon points="530,538 812,820 628,820 438,630" fill="#F4F3EF" />
            <rect x="704" y="458" width="108" height="108" fill="#EA580C" />
          </svg>
          <span className="hidden 2xl:inline font-mono text-xs font-bold tracking-[0.16em] text-ink-primary">
            KANTIER
          </span>
        </div>

        {/* Configuration / Variant Selector Dropdown */}
        <div ref={configMenuRef} className="relative min-w-0 shrink">
          <button
            type="button"
            onClick={() => setConfigMenuOpen(!configMenuOpen)}
            title="Gestisci configurazioni e varianti di progetto (salvate in IndexedDB)"
            className="flex w-full min-w-[64px] max-w-[108px] xl:max-w-[128px] 2xl:max-w-[145px] min-[1860px]:max-w-[175px] items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors"
          >
            <Layers className="h-3.5 w-3.5 shrink-0 text-ink-secondary" />
            <span className="truncate">
              {activeConfig?.name ?? projectName}
            </span>
            {hasUnsavedChanges && (
              <span
                title="Modifiche non salvate nella configurazione"
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-orange-500"
              />
            )}
            <ChevronDown className="h-3 w-3 shrink-0 text-ink-muted" />
          </button>

          {configMenuOpen && (
            <div className="absolute left-0 top-full z-50 mt-1 w-80 rounded-sm border border-canvas-borderStrong bg-canvas-surface shadow-lg">
              <div className="border-b border-canvas-border bg-canvas-panel px-3 py-2 flex items-center justify-between">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-primary">
                  Configurazioni / Varianti
                </span>
                <span className="font-mono text-[10px] text-ink-muted">
                  {configurations.length} salvate
                </span>
              </div>

              {/* Saved Config List */}
              <div className="max-h-60 overflow-y-auto divide-y divide-canvas-border">
                {configurations.map((cfg) => {
                  const isActive = cfg.id === activeConfigId;
                  return (
                    <div
                      key={cfg.id}
                      className={`flex items-center justify-between gap-1 px-2.5 py-2 ${
                        isActive ? 'bg-canvas-bg' : 'hover:bg-canvas-bg/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectConfig(cfg.id)}
                        className="flex flex-1 items-center gap-2 text-left min-w-0"
                      >
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                          {isActive ? (
                            <Check className="h-3.5 w-3.5 text-ink-primary" />
                          ) : cfg.isBuiltIn ? (
                            <Lock className="h-3 w-3 text-ink-muted" />
                          ) : null}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`truncate text-xs ${
                                isActive ? 'font-semibold text-ink-primary' : 'text-ink-secondary'
                              }`}
                            >
                              {cfg.name}
                            </span>
                            {cfg.isBuiltIn && (
                              <span className="rounded-[2px] border border-canvas-border bg-canvas-panel px-1 py-0.5 font-mono text-[9px] text-ink-muted">
                                BASE
                              </span>
                            )}
                          </div>
                          {cfg.description && (
                            <div className="truncate text-[10px] text-ink-muted">
                              {cfg.description}
                            </div>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleDuplicateConfig(cfg.id)}
                          title="Duplica configurazione"
                          className="rounded-sm p-1 text-ink-muted hover:bg-canvas-panel hover:text-ink-primary"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        {!cfg.isBuiltIn && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleRenameConfig(cfg.id)}
                              title="Rinomina configurazione"
                              className="rounded-sm p-1 text-ink-muted hover:bg-canvas-panel hover:text-ink-primary"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteConfig(cfg.id)}
                              title="Elimina configurazione"
                              className="rounded-sm p-1 text-ink-muted hover:bg-red-50 hover:text-status-error"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Quick Save / Save As Actions */}
              <div className="border-t border-canvas-border bg-canvas-bg p-2 space-y-1.5">
                <button
                  type="button"
                  onClick={handleSaveCurrentConfig}
                  className="flex w-full items-center justify-center gap-1.5 rounded-sm bg-ink-primary px-2.5 py-1.5 text-xs font-medium text-white hover:bg-layer-structure transition-colors"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>
                    {activeConfig?.isBuiltIn
                      ? 'Salva come nuova configurazione...'
                      : `Salva modifiche su "${activeConfig?.name ?? 'corrente'}"`}
                  </span>
                </button>
                {!activeConfig?.isBuiltIn && (
                  <button
                    type="button"
                    onClick={handleSaveAsNewConfig}
                    className="flex w-full items-center justify-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Salva come nuova configurazione...</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setConfigMenuOpen(false);
                    setVariantCompareOpen(true);
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors"
                >
                  <GitCompareArrows className="h-3.5 w-3.5" />
                  <span>Confronta A/B…</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <input
          type="text"
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          aria-label="Nome progetto"
          className="hidden min-[2150px]:block w-36 shrink-0 truncate rounded-sm border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-medium text-ink-primary hover:border-canvas-border focus:border-ink-primary focus:bg-canvas-bg focus:outline-none"
        />

        <div className="h-4 w-px bg-canvas-border mx-0.5 shrink-0" />

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={handleNew}
            title="Nuovo progetto vuoto"
            className="flex items-center gap-1 rounded-sm px-1.5 py-1 text-xs text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary transition-colors"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            <span className="hidden min-[2150px]:inline">Nuovo</span>
          </button>
          <button
            type="button"
            onClick={handleOpen}
            title="Apri file (.kantier.json)"
            className="flex items-center gap-1 rounded-sm px-1.5 py-1 text-xs text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary transition-colors"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span className="hidden min-[2150px]:inline">Apri</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            title="Esporta file (.kantier.json)"
            className="flex items-center gap-1 rounded-sm px-1.5 py-1 text-xs text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary transition-colors"
          >
            <Save className="h-3.5 w-3.5" />
            <span className="hidden min-[2150px]:inline">Esporta</span>
          </button>
          {activeTab === 'project' && viewMode !== '3d' && (
            <div className="ml-0.5">
              <UnderlayPopover />
            </div>
          )}
        </div>

        <div className="h-4 w-px bg-canvas-border shrink-0" />

        {/* Undo / Redo */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => useProjectStore.temporal.getState().undo()}
            disabled={pastCount === 0}
            title="Annulla (Ctrl+Z)"
            className="rounded-sm p-1.5 text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => useProjectStore.temporal.getState().redo()}
            disabled={futureCount === 0}
            title="Ripeti (Ctrl+Y)"
            className="rounded-sm p-1.5 text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Center: Module Tabs */}
      <nav aria-label="Moduli applicazione" className="flex items-center shrink-0 bg-canvas-panel p-0.5 rounded-sm border border-canvas-border">
        {MODULE_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-1.5 xl:px-2 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap ${
                active
                  ? 'bg-canvas-surface text-ink-primary shadow-sm'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              {tab.shortLabel ? (
                <>
                  <span className="min-[1860px]:hidden">{tab.shortLabel}</span>
                  <span className="hidden min-[1860px]:inline">{tab.label}</span>
                </>
              ) : (
                tab.label
              )}
            </button>
          );
        })}
      </nav>

      {/* Right: Floor Selector + Quick X-Ray Toggle + View Mode Switcher */}
      <div className="flex items-center gap-1 min-[1440px]:gap-1.5 shrink-0">
        {floors.length > 1 && (
          <div
            aria-label="Selezione piano attivo"
            className="flex shrink-0 items-center bg-canvas-panel p-0.5 rounded-sm border border-canvas-border"
          >
            {floors.map((fl) => {
              const active = fl.id === activeFloorId;
              return (
                <button
                  key={fl.id}
                  type="button"
                  onClick={() => setActiveFloorId(fl.id)}
                  title={`${fl.name} (quota +${(fl.elevationCm / 100).toFixed(2)} m)`}
                  className={`max-w-[78px] xl:max-w-[96px] truncate px-1.5 py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-canvas-surface text-ink-primary shadow-sm font-semibold'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {fl.name}
                </button>
              );
            })}
          </div>
        )}

        {activeTab === 'project' && (
          <div
            role="group"
            aria-label="Vista fase lavori (Gialli e Rossi)"
            className="flex shrink-0 items-center bg-canvas-panel p-0.5 rounded-sm border border-canvas-border"
          >
            {PHASE_VIEW_OPTIONS.map((opt) => {
              const active = phaseView === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPhaseView(opt.id)}
                  title={`${opt.fullLabel} — ${opt.description}`}
                  className={`flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap ${
                    active
                      ? opt.id === 'comparative'
                        ? 'bg-amber-100 text-amber-950 font-semibold shadow-sm'
                        : 'bg-canvas-surface text-ink-primary shadow-sm font-semibold'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {opt.id === 'comparative' && (
                    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                      <span className="h-1.5 w-1.5 rounded-full bg-yellow-400 ring-1 ring-amber-700/40" />
                      <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                    </span>
                  )}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {activeTab === 'project' && (
          <button
            type="button"
            onClick={() => setExportDrawingsModalOpen(true)}
            title="Esporta tavole ufficiali: PDF in scala reale, Fascicolo per mestiere (5 tavole) e DXF AutoCAD"
            className="flex shrink-0 items-center gap-1 rounded-sm border border-canvas-borderStrong bg-canvas-bg px-2 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors whitespace-nowrap"
          >
            <FileOutput className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Tavole</span>
          </button>
        )}

        {activeTab === 'project' && <SiteNotesPopover />}

        {activeTab === 'project' && (
          <button
            type="button"
            onClick={enterPresentationMode}
            title="Modalità Presentazione Cliente a tutto schermo (sola lettura)"
            className="flex shrink-0 items-center gap-1 rounded-sm border border-ink-primary bg-ink-primary px-2 py-1 text-xs font-medium text-white hover:bg-layer-structure transition-colors whitespace-nowrap"
          >
            <Presentation className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Presenta</span>
          </button>
        )}

        {activeTab === 'project' && (
          <button
            type="button"
            onClick={() => setAutoMepModalOpen(true)}
            title="Posiziona automaticamente impianti MEP in base agli arredi"
            className="flex shrink-0 items-center gap-1 rounded-sm border border-canvas-border bg-canvas-bg px-2 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-panel transition-colors whitespace-nowrap"
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span className="hidden min-[1860px]:inline">Auto-impianti</span>
          </button>
        )}

        {activeTab === 'project' && viewMode !== '2d' && (
          <button
            type="button"
            onClick={() => setXrayEnabled(!xrayEnabled)}
            title="Attiva/Disattiva vista Raggi X 3D"
            className={`flex shrink-0 items-center gap-1 rounded-sm border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              xrayEnabled
                ? 'border-ink-primary bg-ink-primary text-white'
                : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary'
            }`}
          >
            <ScanEye className="h-3.5 w-3.5" />
            <span className="hidden min-[1860px]:inline">Raggi X</span>
          </button>
        )}

        <div
          role="group"
          aria-label="Modalità vista 2D e 3D"
          className="flex shrink-0 items-center bg-canvas-panel p-0.5 rounded-sm border border-canvas-border"
        >
          {VIEW_MODES.map((vm) => {
            const Icon = vm.icon;
            const active = viewMode === vm.id;
            return (
              <button
                key={vm.id}
                type="button"
                onClick={() => {
                  setViewMode(vm.id);
                  if (activeTab !== 'project') setActiveTab('project');
                }}
                title={`Vista ${vm.label}`}
                className={`flex shrink-0 items-center gap-1 px-2 py-1 text-xs font-mono font-medium rounded-sm transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-ink-primary text-white'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" />
                <span>{vm.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setShortcutsModalOpen(true)}
          title="Scorciatoie da tastiera (?)"
          className="shrink-0 rounded-sm border border-canvas-border bg-canvas-bg p-1.5 text-ink-secondary hover:bg-canvas-panel hover:text-ink-primary transition-colors"
        >
          <HelpCircle className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
