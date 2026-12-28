import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Scale,
  ArrowUpRight,
  Info,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import {
  evaluateCompliance,
  getIssueCategory,
  summarizeCompliance,
} from '@/engine/compliance';
import type {
  ComplianceCategory,
  ComplianceIssue,
  ComplianceSeverity,
  ComplianceStandard,
} from '@/types/compliance';

const STANDARD_LABELS: Record<ComplianceStandard, string> = {
  'CEI 64-8': 'CEI 64-8 (Elettrico)',
  'UNI 7129': 'UNI 7129 (Gas)',
  'DM 05/07/1975': 'DM 05/07/1975 (Igienico-Sanitario)',
  ERGONOMIA: 'Ergonomia & Ingombri',
  CLASH: 'Clash Impianti / Struttura',
};

const CATEGORY_LABELS: Record<ComplianceCategory, string> = {
  normative: 'Normativa',
  ergonomics: 'Ergonomia',
  clash: 'Clash',
};

const SEVERITY_SORT: Record<ComplianceSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
  ok: 3,
};

export function CompliancePanel() {
  const project = useProjectStore((s) => s.project);
  const setSelection = useUiStore((s) => s.setSelection);
  const setActiveTab = useUiStore((s) => s.setActiveTab);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const setActiveFloorId = useUiStore((s) => s.setActiveFloorId);
  const requestFocusTarget = useUiStore((s) => s.requestFocusTarget);
  const checkFurnitureClashes = useUiStore((s) => s.checkFurnitureClashes);
  const setCheckFurnitureClashes = useUiStore((s) => s.setCheckFurnitureClashes);

  const [categoryFilter, setCategoryFilter] = useState<'all' | ComplianceCategory>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | ComplianceSeverity>('all');
  const [standardFilter, setStandardFilter] = useState<'all' | ComplianceStandard>('all');

  const issues = useMemo(
    () => evaluateCompliance(project, { includeFurnitureClashes: checkFurnitureClashes }),
    [project, checkFurnitureClashes],
  );
  const summary = useMemo(() => summarizeCompliance(issues), [issues]);

  const categoryCounts = useMemo(() => {
    let normative = 0;
    let ergonomics = 0;
    let clash = 0;
    for (const issue of issues) {
      const cat = getIssueCategory(issue);
      if (cat === 'ergonomics') ergonomics += 1;
      else if (cat === 'clash') clash += 1;
      else normative += 1;
    }
    return { all: issues.length, normative, ergonomics, clash };
  }, [issues]);

  const filteredIssues = useMemo(() => {
    return issues
      .filter((issue) => {
        if (categoryFilter !== 'all' && getIssueCategory(issue) !== categoryFilter) return false;
        if (severityFilter !== 'all' && issue.severity !== severityFilter) return false;
        if (standardFilter !== 'all' && issue.standard !== standardFilter) return false;
        return true;
      })
      .sort((a, b) => SEVERITY_SORT[a.severity] - SEVERITY_SORT[b.severity]);
  }, [issues, categoryFilter, severityFilter, standardFilter]);

  const handleInspectIssue = (issue: ComplianceIssue) => {
    if (!issue.target) return;
    if (issue.floorId) {
      setActiveFloorId(issue.floorId);
    }
    setActiveTool('select');
    setSelection(issue.target);
    requestFocusTarget(issue.target, issue.floorId);
    setActiveTab('project');
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-canvas-bg">
      {/* Header & Mandatory Legal Disclaimer */}
      <div className="shrink-0 border-b border-canvas-border bg-canvas-surface px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Scale className="h-4 w-4 text-ink-primary" />
            <div>
              <h1 className="font-mono text-xs font-bold uppercase tracking-widest text-ink-primary">
                Verifica Normative Italiane in Tempo Reale
              </h1>
              <p className="text-xs text-ink-secondary">
                Analisi parametrica su CEI 64-8 (Cap. 37), UNI 7129 (Impianto Gas), DM 05/07/1975 e interferenze geometriche 3D.
              </p>
            </div>
          </div>

          {/* Summary KPI strip */}
          <div className="flex items-center gap-2 font-mono text-xs">
            <div className="flex items-center gap-1.5 rounded-sm border border-red-200 bg-red-50 px-2.5 py-1 text-status-error">
              <AlertCircle className="h-3.5 w-3.5" />
              <span className="font-semibold tabular-nums">{summary.errors}</span>
              <span>Errori</span>
            </div>
            <div className="flex items-center gap-1.5 rounded-sm border border-amber-200 bg-amber-50 px-2.5 py-1 text-status-warn">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span className="font-semibold tabular-nums">{summary.warnings}</span>
              <span>Avvisi</span>
            </div>
            <div className="flex items-center gap-1.5 rounded-sm border border-sky-200 bg-sky-50 px-2.5 py-1 text-sky-700">
              <Info className="h-3.5 w-3.5" />
              <span className="font-semibold tabular-nums">{summary.info}</span>
              <span>Info</span>
            </div>
            <div className="flex items-center gap-1.5 rounded-sm border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-status-ok">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span className="font-semibold tabular-nums">{summary.ok}</span>
              <span>Conformi</span>
            </div>
          </div>
        </div>

        {/* Mandatory Sober Legal Disclaimer */}
        <div className="flex items-start gap-2.5 rounded-sm border border-canvas-borderStrong bg-canvas-panel px-3.5 py-2.5 text-[11px] leading-relaxed text-ink-secondary">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-primary" />
          <p>
            <strong className="font-semibold text-ink-primary">Avvertenza tecnica:</strong>{' '}
            queste verifiche costituiscono esclusivamente un supporto preliminare alla pianificazione degli spazi e degli impianti.{' '}
            <strong className="font-semibold text-ink-primary">Non sostituiscono</strong>{' '}
            i calcoli, il progetto esecutivo né le certificazioni obbligatorie di legge redatti da professionisti e installatori abilitati (Dichiarazione di Conformità — DiCo DM 37/08, relazione Legge 10, pratiche edilizie comunali).
          </p>
        </div>

        {/* Category Filter Chips: Tutti | Normativa | Ergonomia | Clash */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'all', label: 'Tutti', count: categoryCounts.all },
                { id: 'normative', label: 'Normativa', count: categoryCounts.normative },
                { id: 'ergonomics', label: 'Ergonomia', count: categoryCounts.ergonomics },
                { id: 'clash', label: 'Clash', count: categoryCounts.clash },
              ] as const
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={`flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors ${
                  categoryFilter === cat.id
                    ? 'border-ink-primary bg-ink-primary text-white'
                    : 'border-canvas-border bg-canvas-bg text-ink-secondary hover:border-canvas-borderStrong hover:text-ink-primary'
                }`}
              >
                <span>{cat.label}</span>
                <span
                  className={`rounded-[2px] px-1 py-0.5 font-mono text-[10px] tabular-nums leading-none ${
                    categoryFilter === cat.id
                      ? 'bg-white/20 text-white'
                      : 'bg-canvas-panel text-ink-muted'
                  }`}
                >
                  {cat.count}
                </span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            {(
              [
                { id: 'all', label: `Tutte (${issues.length})` },
                { id: 'error', label: `Errori (${summary.errors})` },
                { id: 'warning', label: `Avvisi (${summary.warnings})` },
                { id: 'info', label: `Info (${summary.info})` },
                { id: 'ok', label: `Conformi (${summary.ok})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setSeverityFilter(f.id)}
                className={`rounded-sm border px-2 py-1 text-[11px] transition-colors ${
                  severityFilter === f.id
                    ? 'border-ink-primary bg-canvas-panel font-semibold text-ink-primary'
                    : 'border-canvas-border bg-canvas-surface text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Standard Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {(
              ['all', 'CEI 64-8', 'UNI 7129', 'DM 05/07/1975', 'ERGONOMIA', 'CLASH'] as const
            ).map((std) => (
              <button
                key={std}
                type="button"
                onClick={() => setStandardFilter(std)}
                className={`rounded-sm border px-2 py-1 font-mono text-[11px] transition-colors ${
                  standardFilter === std
                    ? 'border-ink-primary bg-canvas-panel font-semibold text-ink-primary'
                    : 'border-canvas-border bg-canvas-surface text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {std === 'all' ? 'Tutte le norme' : STANDARD_LABELS[std]}
              </button>
            ))}

            <label className="ml-2 flex items-center gap-1.5 rounded-sm border border-canvas-border bg-canvas-bg px-2 py-1 text-[11px] text-ink-secondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={checkFurnitureClashes}
                onChange={(e) => setCheckFurnitureClashes(e.target.checked)}
                className="accent-ink-primary"
              />
              <span>Clash Arredi ↔ Impianti/Porte</span>
            </label>
          </div>
        </div>
      </div>

      {/* Results List */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {issues.length === 0 ? (
          <div className="mx-auto mt-10 max-w-md border border-canvas-border bg-canvas-surface p-6 text-center">
            <p className="text-xs font-semibold text-ink-primary">
              Nessun elemento ancora analizzabile
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              Disegna muri, stanze, aperture e nodi/tracce impiantistiche nella scheda{' '}
              <span className="font-mono font-semibold text-ink-primary">Progetto</span> per attivare i controlli normativi in tempo reale.
            </p>
          </div>
        ) : filteredIssues.length === 0 ? (
          <div className="mx-auto mt-10 max-w-md border border-canvas-border bg-canvas-surface p-5 text-center text-xs text-ink-secondary">
            Nessuna segnalazione corrisponde ai filtri selezionati.
          </div>
        ) : (
          <div className="mx-auto max-w-5xl space-y-2">
            {filteredIssues.map((issue) => {
              const clickable = Boolean(issue.target);
              const badgeClass =
                issue.severity === 'error'
                  ? 'border-red-300 bg-red-50 text-status-error'
                  : issue.severity === 'warning'
                    ? 'border-amber-300 bg-amber-50 text-status-warn'
                    : issue.severity === 'info'
                      ? 'border-sky-300 bg-sky-50 text-sky-700'
                      : 'border-emerald-300 bg-emerald-50 text-status-ok';

              const leftBorder =
                issue.severity === 'error'
                  ? 'border-l-status-error'
                  : issue.severity === 'warning'
                    ? 'border-l-status-warn'
                    : issue.severity === 'info'
                      ? 'border-l-sky-500'
                      : 'border-l-status-ok';

              return (
                <div
                  key={issue.id}
                  onClick={() => clickable && handleInspectIssue(issue)}
                  role={clickable ? 'button' : undefined}
                  tabIndex={clickable ? 0 : undefined}
                  onKeyDown={(e) => {
                    if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      handleInspectIssue(issue);
                    }
                  }}
                  className={`flex items-start justify-between gap-4 border border-canvas-border border-l-4 ${leftBorder} bg-canvas-surface px-4 py-3 transition-colors ${
                    clickable ? 'cursor-pointer hover:bg-canvas-bg' : ''
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="mt-0.5 shrink-0">
                      {issue.severity === 'error' && (
                        <AlertCircle className="h-4 w-4 text-status-error" />
                      )}
                      {issue.severity === 'warning' && (
                        <AlertTriangle className="h-4 w-4 text-status-warn" />
                      )}
                      {issue.severity === 'info' && (
                        <Info className="h-4 w-4 text-sky-600" />
                      )}
                      {issue.severity === 'ok' && (
                        <CheckCircle2 className="h-4 w-4 text-status-ok" />
                      )}
                    </div>

                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-sm border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${badgeClass}`}
                        >
                          {issue.standard}
                        </span>
                        <span className="rounded-sm border border-canvas-border bg-canvas-panel px-1.5 py-0.5 font-mono text-[9px] uppercase text-ink-muted">
                          {CATEGORY_LABELS[getIssueCategory(issue)]}
                        </span>
                        <h3 className="text-xs font-semibold text-ink-primary">
                          {issue.title}
                        </h3>
                      </div>
                      <p className="text-xs leading-relaxed text-ink-secondary">
                        {issue.description}
                      </p>
                    </div>
                  </div>

                  {clickable && (
                    <span className="flex shrink-0 items-center gap-1 rounded-sm border border-canvas-border bg-canvas-bg px-2 py-1 font-mono text-[10px] font-medium text-ink-primary">
                      Evidenzia
                      <ArrowUpRight className="h-3 w-3" />
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
