import type { KantierProject } from '@/types/project';
import type { BomReport } from '@/engine/bom';
import type { CompanyProfile } from '@/services/companyProfileStore';
import { sanitizeFileName, saveTextFile } from '@/services/fileIO';

/**
 * Escapes XML 1.0 special characters and removes disallowed XML control characters.
 */
export function escapeXml(raw: string): string {
  // Remove XML 1.0 illegal control characters (keeping \t \n \r)
  const sanitized = raw.replace(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,
    '',
  );
  return sanitized
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatXmlNumber(value: number, maxDecimals: number, fixed = false): string {
  if (!Number.isFinite(value)) return fixed ? (0).toFixed(maxDecimals) : '0';
  if (fixed) return value.toFixed(maxDecimals);
  return Number(value.toFixed(maxDecimals)).toString();
}

function formatItalianDateIso(isoDate?: string): string {
  if (isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    const [y, m, d] = isoDate.split('-');
    return `${d}/${m}/${y}`;
  }
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${now.getFullYear()}`;
}

/**
 * Builds an ACCA PriMus-compatible `.xpwe` XML document (UTF-8).
 * SECURITY / PRIVACY INVARIANT: Exports ONLY `unitSalePrice` in `<Prezzo1>`.
 * Internal costs (`materialCost`, `laborCost`, `unitCost`), `markupPct`, and margins
 * are NEVER included in the generated XML.
 */
export function buildXpweXml(
  project: KantierProject,
  report: BomReport,
  company?: Partial<CompanyProfile>,
): string {
  const quoteMeta = project.quoteMeta ?? {};
  const oggetto = project.meta.name || 'Computo Metrico';
  const comune = quoteMeta.siteAddress?.trim() || company?.city?.trim() || '';
  const committente = quoteMeta.clientName?.trim() || '';
  const impresa = company?.name?.trim() || '';
  const dataStr = formatItalianDateIso(quoteMeta.issueDate);
  const parteOpera = report.scopeLabel;

  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="utf-8"?>');
  lines.push('<PweDocumento>');
  lines.push('  <PweDatiGenerali>');
  lines.push('    <PweDGProgetto>');
  lines.push('      <DatiGenerali>');
  lines.push(`        <Oggetto>${escapeXml(oggetto)}</Oggetto>`);
  lines.push(`        <Comune>${escapeXml(comune)}</Comune>`);
  lines.push(`        <Committente>${escapeXml(committente)}</Committente>`);
  lines.push(`        <Impresa>${escapeXml(impresa)}</Impresa>`);
  lines.push(`        <Data>${escapeXml(dataStr)}</Data>`);
  lines.push(`        <ParteOpera>${escapeXml(parteOpera)}</ParteOpera>`);
  lines.push('      </DatiGenerali>');
  lines.push('    </PweDGProgetto>');

  lines.push('    <PweDGConfigurazione>');
  lines.push('      <PweDGCFNumeri>');
  lines.push('        <Valuta>EUR</Valuta>');
  lines.push('        <Divisa>€</Divisa>');
  lines.push('        <DecimaliPrezzi>2</DecimaliPrezzi>');
  lines.push('        <DecimaliImporti>2</DecimaliImporti>');
  lines.push('        <DecimaliQuantita>3</DecimaliQuantita>');
  lines.push('      </PweDGCFNumeri>');
  lines.push('    </PweDGConfigurazione>');

  // Chapters mapped to active BOM categories
  const categoryIdMap = new Map<string, number>();
  lines.push('    <PweDGCapitoliCategorie>');
  lines.push('      <PweDGSuperCapitoli>');
  lines.push('        <DGSuperCapitolo ID="1">');
  lines.push('          <DesSintetica>OPERE GENERALI</DesSintetica>');
  lines.push('          <Codice>SC01</Codice>');
  lines.push('        </DGSuperCapitolo>');
  lines.push('      </PweDGSuperCapitoli>');
  lines.push('      <PweDGCapitoli>');
  report.categories.forEach((cat, idx) => {
    const capId = idx + 1;
    categoryIdMap.set(cat.category, capId);
    lines.push(`        <DGCapitolo ID="${capId}">`);
    lines.push(`          <DesSintetica>${escapeXml(cat.label)}</DesSintetica>`);
    lines.push(`          <Codice>CAP${String(capId).padStart(2, '0')}</Codice>`);
    lines.push('          <IDSpCap>1</IDSpCap>');
    lines.push('        </DGCapitolo>');
  });
  lines.push('      </PweDGCapitoli>');
  lines.push('    </PweDGCapitoliCategorie>');
  lines.push('  </PweDatiGenerali>');

  // Deduplicated Elenco Prezzi + Voci Computo
  interface EpEntry {
    id: number;
    tariffa: string;
    label: string;
    unit: string;
    salePrice: number;
    capId: number;
  }
  const epBySignature = new Map<string, EpEntry>();
  const epList: EpEntry[] = [];

  interface VcEntry {
    id: number;
    epId: number;
    capId: number;
    qty: number;
    description: string;
  }
  const vcList: VcEntry[] = [];

  for (const cat of report.categories) {
    const capId = categoryIdMap.get(cat.category) ?? 1;
    for (const item of cat.items) {
      const sig = `${item.code}|${item.label}|${item.unit}|${item.unitSalePrice.toFixed(2)}|${capId}`;
      let ep = epBySignature.get(sig);
      if (!ep) {
        ep = {
          id: epList.length + 1,
          tariffa: item.code,
          label: item.label,
          unit: item.unit,
          salePrice: item.unitSalePrice,
          capId,
        };
        epBySignature.set(sig, ep);
        epList.push(ep);
      }

      const rowDesc = item.notes
        ? `${item.label} — ${item.notes}`
        : `${item.label} (${report.scopeLabel})`;

      vcList.push({
        id: vcList.length + 1,
        epId: ep.id,
        capId,
        qty: item.qtyGross,
        description: rowDesc,
      });
    }
  }

  lines.push('  <PweMisurazioni>');
  lines.push('    <PweElencoPrezzi>');
  for (const ep of epList) {
    const shortDesc = ep.label.length > 80 ? `${ep.label.slice(0, 77)}...` : ep.label;
    lines.push(`      <EPItem ID="${ep.id}">`);
    lines.push(`        <Tariffa>${escapeXml(ep.tariffa)}</Tariffa>`);
    lines.push(`        <DesRidotta>${escapeXml(shortDesc)}</DesRidotta>`);
    lines.push(`        <DesEstesa>${escapeXml(ep.label)}</DesEstesa>`);
    lines.push(`        <DesBreve>${escapeXml(shortDesc)}</DesBreve>`);
    lines.push(`        <UnMisura>${escapeXml(ep.unit)}</UnMisura>`);
    lines.push(`        <Prezzo1>${formatXmlNumber(ep.salePrice, 2, true)}</Prezzo1>`);
    lines.push(`        <IDCap>${ep.capId}</IDCap>`);
    lines.push('      </EPItem>');
  }
  lines.push('    </PweElencoPrezzi>');

  lines.push('    <PweVociComputo>');
  for (const vc of vcList) {
    const qtyStr = formatXmlNumber(vc.qty, 3, false);
    lines.push(`      <VCItem ID="${vc.id}">`);
    lines.push(`        <IDEP>${vc.epId}</IDEP>`);
    lines.push(`        <IDCap>${vc.capId}</IDCap>`);
    lines.push(`        <Quantita>${qtyStr}</Quantita>`);
    lines.push('        <PweVCRighe>');
    lines.push('          <RGItem ID="1">');
    lines.push(`            <Descrizione>${escapeXml(vc.description)}</Descrizione>`);
    lines.push(`            <Quantita>${qtyStr}</Quantita>`);
    lines.push('          </RGItem>');
    lines.push('        </PweVCRighe>');
    lines.push('      </VCItem>');
  }
  lines.push('    </PweVociComputo>');
  lines.push('  </PweMisurazioni>');
  lines.push('</PweDocumento>');

  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Generates and downloads/saves the `.xpwe` XML file via unified `fileIO`.
 */
export async function exportXpweFile(
  project: KantierProject,
  report: BomReport,
  company?: Partial<CompanyProfile>,
): Promise<boolean> {
  const xml = buildXpweXml(project, report, company);
  const fileName = `${sanitizeFileName(project.meta.name)}_computo.xpwe`;
  return saveTextFile(
    xml,
    fileName,
    'Computo ACCA PriMus (.xpwe)',
    ['xpwe', 'xml'],
    'application/xml;charset=utf-8',
  );
}
