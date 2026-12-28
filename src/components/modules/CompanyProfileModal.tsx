import { useEffect, useRef, useState } from 'react';
import {
  Building2,
  FileText,
  ImagePlus,
  Lock,
  Trash2,
  X,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import { NumericInput } from '@/components/ui/NumericInput';
import {
  deleteCompanyLogo,
  getCompanyLogoUrl,
  loadCompanyProfile,
  saveCompanyLogo,
  saveCompanyProfile,
  type CompanyProfile,
} from '@/services/companyProfileStore';
import type { QuoteMetadata } from '@/types/project';

type ModalTab = 'company' | 'quote';

export function CompanyProfileModal() {
  const open = useUiStore((s) => s.companyProfileModalOpen);
  const setOpen = useUiStore((s) => s.setCompanyProfileModalOpen);
  const notify = useUiStore((s) => s.notify);

  const projectQuoteMeta = useProjectStore((s) => s.project.quoteMeta);
  const updateQuoteMeta = useProjectStore((s) => s.updateQuoteMeta);

  const [activeTab, setActiveTab] = useState<ModalTab>('company');
  const [company, setCompany] = useState<CompanyProfile>(() => loadCompanyProfile());
  const [quote, setQuote] = useState<QuoteMetadata>(() => ({ ...(projectQuoteMeta ?? {}) }));
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setCompany(loadCompanyProfile());
    setQuote({ ...(projectQuoteMeta ?? {}) });
    let cancelled = false;
    void getCompanyLogoUrl().then((url) => {
      if (!cancelled) setLogoUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [open, projectQuoteMeta]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  if (!open) return null;

  const handleUploadLogo = async (file: File) => {
    setLogoBusy(true);
    try {
      const meta = await saveCompanyLogo(file);
      const url = await getCompanyLogoUrl();
      setLogoUrl(url);
      notify(`Logo aziendale salvato in locale (${meta.widthPx}×${meta.heightPx} px).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Errore nel caricamento del logo.', 'error');
    } finally {
      setLogoBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDeleteLogo = async () => {
    setLogoBusy(true);
    try {
      await deleteCompanyLogo();
      setLogoUrl(null);
      notify('Logo aziendale rimosso.');
    } finally {
      setLogoBusy(false);
    }
  };

  const handleSaveAll = () => {
    saveCompanyProfile(company);
    // Only touch project store (1 atomic Undo step) if quote metadata actually changed
    const prevJson = JSON.stringify(projectQuoteMeta ?? {});
    const cleanedQuote: QuoteMetadata = {
      ...(quote.quoteNumber?.trim() ? { quoteNumber: quote.quoteNumber.trim() } : {}),
      ...(quote.issueDate?.trim() ? { issueDate: quote.issueDate.trim() } : {}),
      ...(typeof quote.validDays === 'number' && quote.validDays > 0
        ? { validDays: Math.round(quote.validDays) }
        : {}),
      ...(quote.clientName?.trim() ? { clientName: quote.clientName.trim() } : {}),
      ...(quote.clientAddress?.trim() ? { clientAddress: quote.clientAddress.trim() } : {}),
      ...(quote.clientTaxId?.trim() ? { clientTaxId: quote.clientTaxId.trim() } : {}),
      ...(quote.clientContact?.trim() ? { clientContact: quote.clientContact.trim() } : {}),
      ...(quote.siteAddress?.trim() ? { siteAddress: quote.siteAddress.trim() } : {}),
      ...(quote.notes?.trim() ? { notes: quote.notes.trim() } : {}),
    };
    if (JSON.stringify(cleanedQuote) !== prevJson) {
      updateQuoteMeta(cleanedQuote);
    }
    notify('Dati azienda e intestazione preventivo salvati.');
    setOpen(false);
  };

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-sm border border-canvas-borderStrong bg-canvas-surface shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel px-5 py-3">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-ink-primary" />
            <h2 className="font-mono text-xs font-bold uppercase tracking-widest text-ink-primary">
              Dati Azienda & Intestazione Preventivo
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Chiudi modale dati azienda"
            className="rounded-sm p-1 text-ink-secondary hover:bg-canvas-bg hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 border-b border-canvas-border bg-canvas-bg px-5 py-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('company')}
            className={`flex items-center gap-1.5 rounded-sm px-3 py-1 text-xs font-medium transition-colors ${
              activeTab === 'company'
                ? 'border border-canvas-borderStrong bg-canvas-surface text-ink-primary shadow-sm'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            <span>Dati impresa (salvati su questo PC)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('quote')}
            className={`flex items-center gap-1.5 rounded-sm px-3 py-1 text-xs font-medium transition-colors ${
              activeTab === 'quote'
                ? 'border border-canvas-borderStrong bg-canvas-surface text-ink-primary shadow-sm'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Intestazione preventivo (questo progetto)</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {activeTab === 'company' ? (
            <>
              {/* Logo uploader */}
              <div className="flex flex-wrap items-center gap-4 rounded-sm border border-canvas-border bg-canvas-bg p-3">
                <div className="flex h-16 w-32 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-canvas-border bg-white p-1.5">
                  {logoUrl ? (
                    <img
                      src={logoUrl}
                      alt="Logo aziendale"
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <span className="font-mono text-[10px] text-ink-muted">Nessun logo</span>
                  )}
                </div>

                <div className="flex-1 min-w-[200px] space-y-1.5">
                  <div className="text-xs font-semibold text-ink-primary">
                    Logo aziendale per Preventivo PDF
                  </div>
                  <p className="text-[11px] text-ink-secondary">
                    PNG, JPG o WebP (max 5 MB, ridimensionato automaticamente a max 1024 px).
                  </p>
                  <div className="flex items-center gap-2 pt-0.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadLogo(file);
                      }}
                    />
                    <button
                      type="button"
                      disabled={logoBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="flex items-center gap-1.5 rounded-sm border border-canvas-borderStrong bg-canvas-surface px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-canvas-panel disabled:opacity-40"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>{logoUrl ? 'Cambia logo' : 'Carica logo'}</span>
                    </button>
                    {logoUrl && (
                      <button
                        type="button"
                        disabled={logoBusy}
                        onClick={() => void handleDeleteLogo()}
                        className="flex items-center gap-1 rounded-sm border border-canvas-border bg-canvas-surface px-2 py-1 text-xs text-status-error hover:bg-red-50 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Rimuovi</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Company text fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">
                    Ragione sociale / Nome impresa
                  </span>
                  <input
                    type="text"
                    value={company.name}
                    onChange={(e) => setCompany((c) => ({ ...c, name: e.target.value }))}
                    placeholder="es. Edilizia Moderna S.r.l."
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">
                    Sottotitolo / Specializzazione
                  </span>
                  <input
                    type="text"
                    value={company.tagline}
                    onChange={(e) => setCompany((c) => ({ ...c, tagline: e.target.value }))}
                    placeholder="es. Ristrutturazioni chiavi in mano & Impianti"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">Partita IVA</span>
                  <input
                    type="text"
                    value={company.vatNumber}
                    onChange={(e) => setCompany((c) => ({ ...c, vatNumber: e.target.value }))}
                    placeholder="es. IT01234567890"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 font-mono text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">Codice Fiscale</span>
                  <input
                    type="text"
                    value={company.fiscalCode}
                    onChange={(e) => setCompany((c) => ({ ...c, fiscalCode: e.target.value }))}
                    placeholder="es. 01234567890"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 font-mono text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">Indirizzo sede</span>
                  <input
                    type="text"
                    value={company.address}
                    onChange={(e) => setCompany((c) => ({ ...c, address: e.target.value }))}
                    placeholder="es. Via delle Arti 10"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">CAP / Città</span>
                  <input
                    type="text"
                    value={company.city}
                    onChange={(e) => setCompany((c) => ({ ...c, city: e.target.value }))}
                    placeholder="es. 20100 Milano (MI)"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">Telefono</span>
                  <input
                    type="text"
                    value={company.phone}
                    onChange={(e) => setCompany((c) => ({ ...c, phone: e.target.value }))}
                    placeholder="es. +39 02 1234567"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">Email</span>
                  <input
                    type="email"
                    value={company.email}
                    onChange={(e) => setCompany((c) => ({ ...c, email: e.target.value }))}
                    placeholder="es. info@impresa.it"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">Sito web</span>
                  <input
                    type="text"
                    value={company.website}
                    onChange={(e) => setCompany((c) => ({ ...c, website: e.target.value }))}
                    placeholder="es. www.impresa.it"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">IBAN</span>
                  <input
                    type="text"
                    value={company.iban}
                    onChange={(e) => setCompany((c) => ({ ...c, iban: e.target.value }))}
                    placeholder="es. IT00 X000 0000 0000 0000 0000 000"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 font-mono text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">
                    Validità offerta predefinita (giorni)
                  </span>
                  <NumericInput
                    value={company.defaultValidDays}
                    min={1}
                    max={365}
                    step={5}
                    precision={0}
                    unit="gg"
                    onChange={(v) =>
                      setCompany((c) => ({ ...c, defaultValidDays: Math.max(1, Math.round(v)) }))
                    }
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-ink-secondary">
                  Condizioni di pagamento predefinite
                </span>
                <input
                  type="text"
                  value={company.paymentTerms}
                  onChange={(e) => setCompany((c) => ({ ...c, paymentTerms: e.target.value }))}
                  className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-ink-secondary">
                  Note generali piè di pagina preventivo
                </span>
                <textarea
                  rows={2}
                  value={company.footerNotes}
                  onChange={(e) => setCompany((c) => ({ ...c, footerNotes: e.target.value }))}
                  className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none resize-y"
                />
              </label>
            </>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">
                    Numero preventivo
                  </span>
                  <input
                    type="text"
                    value={quote.quoteNumber ?? ''}
                    onChange={(e) => setQuote((q) => ({ ...q, quoteNumber: e.target.value }))}
                    placeholder="es. PREV-2026-001"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 font-mono text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">
                    Data emissione
                  </span>
                  <input
                    type="date"
                    value={quote.issueDate ?? todayIso}
                    onChange={(e) => setQuote((q) => ({ ...q, issueDate: e.target.value }))}
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 font-mono text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">
                    Validità offerta (giorni)
                  </span>
                  <NumericInput
                    value={quote.validDays ?? company.defaultValidDays}
                    min={1}
                    max={365}
                    step={5}
                    precision={0}
                    unit="gg"
                    onChange={(v) =>
                      setQuote((q) => ({ ...q, validDays: Math.max(1, Math.round(v)) }))
                    }
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">
                    Nome / Ragione sociale committente
                  </span>
                  <input
                    type="text"
                    value={quote.clientName ?? ''}
                    onChange={(e) => setQuote((q) => ({ ...q, clientName: e.target.value }))}
                    placeholder="es. Mario Rossi"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">
                    C.F. / P.IVA committente
                  </span>
                  <input
                    type="text"
                    value={quote.clientTaxId ?? ''}
                    onChange={(e) => setQuote((q) => ({ ...q, clientTaxId: e.target.value }))}
                    placeholder="es. RSSMRA80A01F205X"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 font-mono text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">
                    Indirizzo committente
                  </span>
                  <input
                    type="text"
                    value={quote.clientAddress ?? ''}
                    onChange={(e) => setQuote((q) => ({ ...q, clientAddress: e.target.value }))}
                    placeholder="es. Via Roma 12, Milano"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">
                    Contatti committente (tel / email)
                  </span>
                  <input
                    type="text"
                    value={quote.clientContact ?? ''}
                    onChange={(e) => setQuote((q) => ({ ...q, clientContact: e.target.value }))}
                    placeholder="es. +39 333 0000000"
                    className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-ink-secondary">
                  Indirizzo cantiere / immobile
                </span>
                <input
                  type="text"
                  value={quote.siteAddress ?? ''}
                  onChange={(e) => setQuote((q) => ({ ...q, siteAddress: e.target.value }))}
                  placeholder="es. Via Verdi 5, Int. 3"
                  className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-ink-secondary">
                  Note specifiche dell'offerta
                </span>
                <textarea
                  rows={3}
                  value={quote.notes ?? ''}
                  onChange={(e) => setQuote((q) => ({ ...q, notes: e.target.value }))}
                  placeholder="Tempi indicativi di esecuzione, esclusioni, dettagli accesso cantiere..."
                  className="rounded-sm border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs text-ink-primary focus:border-ink-primary focus:outline-none resize-y"
                />
              </label>
            </div>
          )}

          {/* Privacy disclaimer */}
          <div className="flex items-center gap-2 rounded-sm border border-canvas-border bg-canvas-panel px-3 py-2 text-[11px] text-ink-secondary">
            <Lock className="h-3.5 w-3.5 shrink-0 text-ink-primary" />
            <span>
              I dati azienda e il logo restano salvati solo sul tuo PC e non vengono inclusi nei file{' '}
              <span className="font-mono">.kantier.json</span>.
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-canvas-border bg-canvas-panel px-5 py-3">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-sm border border-canvas-borderStrong bg-canvas-surface px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-canvas-bg"
          >
            Annulla
          </button>
          <button
            type="button"
            onClick={handleSaveAll}
            className="rounded-sm bg-ink-primary px-4 py-1.5 text-xs font-medium text-white hover:bg-layer-structure"
          >
            Salva
          </button>
        </div>
      </div>
    </div>
  );
}
