import type { KantierProject } from '@/types/project';
import type { BomReport } from '@/engine/bom';
import type { CompanyLogoDataUrl, CompanyProfile } from '@/services/companyProfileStore';
import { sanitizeFileName, saveBinaryFile } from '@/services/fileIO';

export interface QuotePdfInput {
  project: KantierProject;
  report: BomReport;
  company: CompanyProfile;
  logo?: CompanyLogoDataUrl | null;
}

const COLOR_ANTHRACITE: [number, number, number] = [30, 31, 29]; // #1E1F1D
const COLOR_SLATE: [number, number, number] = [100, 116, 139]; // #64748B
const COLOR_ACCENT: [number, number, number] = [234, 88, 12]; // #EA580C
const COLOR_BORDER: [number, number, number] = [218, 216, 208];
const COLOR_BG_SUBTLE: [number, number, number] = [247, 246, 242];
const COLOR_BG_CAT: [number, number, number] = [238, 236, 229];

function formatEur(val: number): string {
  return `${val.toLocaleString('it-IT', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;
}

function formatQty(val: number, unit: string): string {
  const dec = unit === 'pz' && Math.abs(val - Math.round(val)) < 1e-4 ? 0 : 2;
  return val.toLocaleString('it-IT', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}

function formatItalianDate(isoDate?: string): { formatted: string; dateObj: Date } {
  if (isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(y!, (m ?? 1) - 1, d ?? 1);
    if (!Number.isNaN(dt.getTime())) {
      return {
        formatted: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`,
        dateObj: dt,
      };
    }
  }
  const now = new Date();
  return {
    formatted: `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`,
    dateObj: now,
  };
}

function addDaysFormatted(baseDate: Date, days: number): string {
  const dt = new Date(baseDate.getTime());
  dt.setDate(dt.getDate() + Math.max(0, Math.round(days)));
  return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
}

/**
 * Generates a multi-page A4 client quote PDF (100% offline, lazy-loaded jsPDF + jspdf-autotable).
 * SECURITY / PRIVACY INVARIANT: Strictly uses ONLY client sale prices (`unitSalePrice`, `lineSaleNet`,
 * `vatBreakdown`, `totalSaleNet`, `totalVat`, `totalGross`). Internal costs, markups, and margins
 * are NEVER read or printed.
 */
export async function buildQuotePdfBytes({
  project,
  report,
  company,
  logo,
}: QuotePdfInput): Promise<Uint8Array> {
  const [{ jsPDF }, autoTableModule] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const autoTable = autoTableModule.default;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;

  const meta = project.quoteMeta ?? {};
  const validDays =
    typeof meta.validDays === 'number' && meta.validDays > 0
      ? Math.round(meta.validDays)
      : company.defaultValidDays > 0
        ? company.defaultValidDays
        : 30;
  const { formatted: issueDateStr, dateObj: issueDateObj } = formatItalianDate(meta.issueDate);
  const expiryDateStr = addDaysFormatted(issueDateObj, validDays);
  const quoteNumber = meta.quoteNumber?.trim() || 'BOZZA';

  // Top drafting accent bar
  doc.setFillColor(...COLOR_ACCENT);
  doc.rect(0, 0, pageWidth, 2.2, 'F');

  // Header Left: Optional logo + Company details
  let leftY = 12;
  if (logo?.dataUrl && logo.widthPx > 0 && logo.heightPx > 0) {
    const maxLogoW = 42;
    const maxLogoH = 17;
    const ratio = Math.min(maxLogoW / logo.widthPx, maxLogoH / logo.heightPx);
    const drawW = Math.max(4, logo.widthPx * ratio);
    const drawH = Math.max(4, logo.heightPx * ratio);
    try {
      doc.addImage(logo.dataUrl, logo.format, marginX, leftY, drawW, drawH);
      leftY += drawH + 3.5;
    } catch {
      // Ignore malformed logo image without failing PDF export
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...COLOR_ANTHRACITE);
  const companyTitle = company.name.trim() || project.meta.name || 'Impresa Edile';
  doc.text(companyTitle, marginX, leftY + 2);
  leftY += 6;

  if (company.tagline.trim()) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLOR_SLATE);
    doc.text(company.tagline.trim(), marginX, leftY);
    leftY += 4.2;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...COLOR_SLATE);
  const companyLines: string[] = [];
  const addrParts = [company.address.trim(), company.city.trim()].filter(Boolean);
  if (addrParts.length > 0) companyLines.push(addrParts.join(' — '));
  const taxParts = [
    company.vatNumber.trim() ? `P.IVA ${company.vatNumber.trim()}` : '',
    company.fiscalCode.trim() ? `C.F. ${company.fiscalCode.trim()}` : '',
  ].filter(Boolean);
  if (taxParts.length > 0) companyLines.push(taxParts.join(' · '));
  const contactParts = [
    company.phone.trim() ? `Tel. ${company.phone.trim()}` : '',
    company.email.trim(),
    company.website.trim(),
  ].filter(Boolean);
  if (contactParts.length > 0) companyLines.push(contactParts.join(' · '));

  for (const line of companyLines) {
    const wrapped = doc.splitTextToSize(line, 108) as string[];
    doc.text(wrapped, marginX, leftY);
    leftY += wrapped.length * 3.8;
  }

  // Header Right: PREVENTIVO box
  const boxW = 64;
  const boxX = pageWidth - marginX - boxW;
  const boxY = 11;
  const boxH = 29;
  doc.setFillColor(...COLOR_BG_SUBTLE);
  doc.setDrawColor(...COLOR_BORDER);
  doc.setLineWidth(0.3);
  doc.rect(boxX, boxY, boxW, boxH, 'FD');

  doc.setFillColor(...COLOR_ANTHRACITE);
  doc.rect(boxX, boxY, boxW, 7.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text('PREVENTIVO', boxX + 3.5, boxY + 5.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const metaRows: [string, string][] = [
    ['Numero:', quoteNumber],
    ['Data:', issueDateStr],
    ['Validità:', `${validDays} giorni`],
    ['Scadenza:', expiryDateStr],
  ];
  let metaY = boxY + 12.2;
  for (const [k, v] of metaRows) {
    doc.setTextColor(...COLOR_SLATE);
    doc.text(k, boxX + 3.5, metaY);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLOR_ANTHRACITE);
    doc.text(v, boxX + boxW - 3.5, metaY, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    metaY += 4.3;
  }

  let cursorY = Math.max(leftY, boxY + boxH) + 5;

  // Divider line
  doc.setDrawColor(...COLOR_BORDER);
  doc.setLineWidth(0.3);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 5;

  // Project Title & Scope
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...COLOR_ANTHRACITE);
  doc.text(`Oggetto: ${project.meta.name}`, marginX, cursorY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...COLOR_SLATE);
  doc.text(`Ambito: ${report.scopeLabel}`, pageWidth - marginX, cursorY, { align: 'right' });
  cursorY += 5;

  // Client & Site Info Box (only if at least one field is populated)
  const clientFields: string[] = [];
  if (meta.clientName?.trim()) clientFields.push(`Committente: ${meta.clientName.trim()}`);
  if (meta.clientAddress?.trim()) clientFields.push(`Indirizzo: ${meta.clientAddress.trim()}`);
  if (meta.clientTaxId?.trim()) clientFields.push(`C.F. / P.IVA: ${meta.clientTaxId.trim()}`);
  if (meta.clientContact?.trim()) clientFields.push(`Contatti: ${meta.clientContact.trim()}`);
  const siteAddress = meta.siteAddress?.trim() || '';

  if (clientFields.length > 0 || siteAddress) {
    const halfW = (contentWidth - 4) / 2;
    const leftLines: string[] = [];
    for (const f of clientFields) {
      leftLines.push(...(doc.splitTextToSize(f, halfW - 6) as string[]));
    }
    const rightLines: string[] = siteAddress
      ? (doc.splitTextToSize(`Indirizzo cantiere: ${siteAddress}`, halfW - 6) as string[])
      : [];
    const maxLines = Math.max(leftLines.length, rightLines.length, 1);
    const infoBoxH = 7 + maxLines * 4 + 3;

    doc.setFillColor(...COLOR_BG_SUBTLE);
    doc.setDrawColor(...COLOR_BORDER);
    doc.rect(marginX, cursorY, contentWidth, infoBoxH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLOR_ACCENT);
    doc.text('DATI COMMITTENTE / CANTIERE', marginX + 3, cursorY + 4.8);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(...COLOR_ANTHRACITE);
    if (leftLines.length > 0) {
      doc.text(leftLines, marginX + 3, cursorY + 9.2);
    }
    if (rightLines.length > 0) {
      doc.text(rightLines, marginX + halfW + 5, cursorY + 9.2);
    }
    cursorY += infoBoxH + 5;
  }

  // Grouped Work Table (CLIENT SALE PRICES ONLY)
  type TableRow =
    | [
        {
          content: string;
          colSpan: number;
          styles: Record<string, unknown>;
        },
        {
          content: string;
          colSpan?: number;
          styles: Record<string, unknown>;
        },
      ]
    | [string, string, string, string, string, string, string];

  const tableBody: TableRow[] = [];
  for (const cat of report.categories) {
    tableBody.push([
      {
        content: cat.label.toUpperCase(),
        colSpan: 5,
        styles: {
          fillColor: COLOR_BG_CAT,
          textColor: COLOR_ANTHRACITE,
          fontStyle: 'bold',
          fontSize: 8,
          cellPadding: { top: 2.4, bottom: 2.4, left: 2.5, right: 2 },
        },
      },
      {
        content: `Subtotale: ${formatEur(cat.totalSaleNet)}`,
        colSpan: 2,
        styles: {
          fillColor: COLOR_BG_CAT,
          textColor: COLOR_ANTHRACITE,
          fontStyle: 'bold',
          fontSize: 8,
          halign: 'right',
          cellPadding: { top: 2.4, bottom: 2.4, left: 2, right: 2.5 },
        },
      },
    ]);

    for (const item of cat.items) {
      const desc = item.notes ? `${item.label}\n(${item.notes})` : item.label;
      tableBody.push([
        item.code,
        desc,
        item.unit,
        formatQty(item.qtyGross, item.unit),
        formatEur(item.unitSalePrice),
        `${item.vatRate}%`,
        formatEur(item.lineSaleNet),
      ]);
    }
  }

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 20 },
    head: [['Codice', 'Descrizione', 'U.M.', 'Quantità', 'Prezzo unit.', 'IVA %', 'Importo netto']],
    body: tableBody as unknown as string[][],
    theme: 'grid',
    showHead: 'everyPage',
    styles: {
      font: 'helvetica',
      fontSize: 7.8,
      textColor: COLOR_ANTHRACITE,
      lineColor: COLOR_BORDER,
      lineWidth: 0.2,
      cellPadding: { top: 2.1, bottom: 2.1, left: 2.2, right: 2.2 },
      valign: 'middle',
    },
    headStyles: {
      fillColor: COLOR_ANTHRACITE,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.8,
    },
    columnStyles: {
      0: { cellWidth: 26, fontSize: 6.8, textColor: COLOR_SLATE },
      1: { cellWidth: 'auto' },
      2: { cellWidth: 12, halign: 'center' },
      3: { cellWidth: 18, halign: 'right' },
      4: { cellWidth: 24, halign: 'right' },
      5: { cellWidth: 14, halign: 'center' },
      6: { cellWidth: 26, halign: 'right', fontStyle: 'bold' },
    },
  });

  const lastTable = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
  cursorY = (lastTable?.finalY ?? cursorY + 20) + 6;

  // Castelletto IVA & Totals Box
  const vatRowsCount = report.vatBreakdown.length;
  const summaryBlockH = 26 + vatRowsCount * 5.2;
  if (cursorY + summaryBlockH > pageHeight - 28) {
    doc.addPage();
    cursorY = 16;
  }

  const sumBoxW = 88;
  const sumBoxX = pageWidth - marginX - sumBoxW;
  let sumY = cursorY;

  doc.setFillColor(...COLOR_BG_SUBTLE);
  doc.setDrawColor(...COLOR_BORDER);
  doc.rect(sumBoxX, sumY, sumBoxW, summaryBlockH, 'FD');

  sumY += 5.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...COLOR_SLATE);
  doc.text('Imponibile netto lavori', sumBoxX + 3.5, sumY);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLOR_ANTHRACITE);
  doc.text(formatEur(report.totalSaleNet), sumBoxX + sumBoxW - 3.5, sumY, { align: 'right' });
  sumY += 5.2;

  for (const row of report.vatBreakdown) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLOR_SLATE);
    doc.text(`IVA ${row.rate}% (su ${formatEur(row.taxable)})`, sumBoxX + 3.5, sumY);
    doc.setTextColor(...COLOR_ANTHRACITE);
    doc.text(formatEur(row.vat), sumBoxX + sumBoxW - 3.5, sumY, { align: 'right' });
    sumY += 5.2;
  }

  doc.setDrawColor(...COLOR_BORDER);
  doc.line(sumBoxX + 3, sumY - 2, sumBoxX + sumBoxW - 3, sumY - 2);
  sumY += 2.2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);
  doc.setTextColor(...COLOR_SLATE);
  doc.text('Totale IVA', sumBoxX + 3.5, sumY);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLOR_ANTHRACITE);
  doc.text(formatEur(report.totalVat), sumBoxX + sumBoxW - 3.5, sumY, { align: 'right' });
  sumY += 4.5;

  // Highlighted Grand Total bar
  const grandBarY = cursorY + summaryBlockH - 9;
  doc.setFillColor(...COLOR_ANTHRACITE);
  doc.rect(sumBoxX, grandBarY, sumBoxW, 9, 'F');
  doc.setFillColor(...COLOR_ACCENT);
  doc.rect(sumBoxX, grandBarY, 2.2, 9, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(255, 255, 255);
  doc.text('TOTALE COMPLESSIVO', sumBoxX + 5, grandBarY + 6);
  doc.text(formatEur(report.totalGross), sumBoxX + sumBoxW - 3.5, grandBarY + 6, {
    align: 'right',
  });

  // Left side alongside totals: Conditions & IBAN
  const condW = contentWidth - sumBoxW - 6;
  let condY = cursorY + 3;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...COLOR_ANTHRACITE);
  doc.text('CONDIZIONI DI OFFERTA', marginX, condY);
  condY += 4.2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(...COLOR_SLATE);
  const condLines: string[] = [];
  condLines.push(`Validità offerta: ${validDays} giorni (fino al ${expiryDateStr}).`);
  if (company.paymentTerms.trim()) {
    condLines.push(`Pagamento: ${company.paymentTerms.trim()}`);
  }
  if (company.iban.trim()) {
    condLines.push(`IBAN: ${company.iban.trim()}`);
  }
  if (meta.notes?.trim()) {
    condLines.push(`Note: ${meta.notes.trim()}`);
  }
  if (company.footerNotes.trim()) {
    condLines.push(company.footerNotes.trim());
  }

  for (const cl of condLines) {
    const wrapped = doc.splitTextToSize(cl, condW) as string[];
    if (condY + wrapped.length * 3.6 > pageHeight - 24) {
      doc.addPage();
      condY = 18;
    }
    doc.text(wrapped, marginX, condY);
    condY += wrapped.length * 3.6 + 1.2;
  }

  cursorY = Math.max(cursorY + summaryBlockH, condY) + 10;

  // Dual Signature Block
  if (cursorY + 24 > pageHeight - 16) {
    doc.addPage();
    cursorY = 22;
  }

  const sigW = (contentWidth - 16) / 2;
  doc.setDrawColor(...COLOR_BORDER);
  doc.setLineWidth(0.3);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...COLOR_ANTHRACITE);
  doc.text('Timbro e firma impresa', marginX, cursorY);
  doc.text('Per accettazione il committente', marginX + sigW + 16, cursorY);

  doc.line(marginX, cursorY + 14, marginX + sigW, cursorY + 14);
  doc.line(marginX + sigW + 16, cursorY + 14, marginX + sigW * 2 + 16, cursorY + 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...COLOR_SLATE);
  doc.text(`Data: ${issueDateStr}`, marginX, cursorY + 18);
  doc.text('Luogo e data: __________________________', marginX + sigW + 16, cursorY + 18);

  // Page numbers & footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLOR_SLATE);
    doc.text(
      `${companyTitle} · Preventivo ${quoteNumber}`,
      marginX,
      pageHeight - 7.5,
    );
    doc.text(`Pagina ${p} di ${totalPages}`, pageWidth - marginX, pageHeight - 7.5, {
      align: 'right',
    });
  }

  const arrayBuffer = doc.output('arraybuffer');
  return new Uint8Array(arrayBuffer);
}

/**
 * Generates and downloads/saves the multi-page A4 client quote PDF via unified `fileIO`.
 */
export async function exportQuotePdf(input: QuotePdfInput): Promise<boolean> {
  const bytes = await buildQuotePdfBytes(input);
  const slug = sanitizeFileName(input.project.meta.name);
  const numSlug = input.project.quoteMeta?.quoteNumber?.trim()
    ? `_${sanitizeFileName(input.project.quoteMeta.quoteNumber)}`
    : '';
  const fileName = `${slug}_preventivo${numSlug}.pdf`;
  return saveBinaryFile(bytes, fileName, 'Preventivo PDF', ['pdf'], 'application/pdf');
}
