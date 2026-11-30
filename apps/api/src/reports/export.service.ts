import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { EntitlementsService } from '../access/entitlements.service.js';
import { loadDocumentSettings } from '../accounting/document-settings.js';
import { currentContext } from '../common/request-context.js';
import { DbService } from '../db/db.service.js';
import { cellText, type TableColumn, type TableDoc } from './table-doc.js';

const FONT = (name: string) =>
  fileURLToPath(new URL(`../../assets/fonts/Poppins-${name}.ttf`, import.meta.url));
const BRAND_LOGO_PATH = fileURLToPath(new URL('../../assets/brand/logo.png', import.meta.url));
const BRAND_LOGO: Buffer | null = existsSync(BRAND_LOGO_PATH)
  ? readFileSync(BRAND_LOGO_PATH)
  : null;
const BRAND_PREFIX = 'Created with';
const BRAND_SUFFIX = '·  The Ethical Finance Engine for MSMEs';
const INK = '#1a1a1a';
const MUTED = '#6b6b6b';
const BRAND = '#1f6b45';
const STRIPE = '#f4f6f5';

/** Fonts every PDF in the product uses. Poppins is the brand face; it has no naira sign, so amounts are written without a symbol. */
export function registerFonts(doc: PDFKit.PDFDocument) {
  doc.registerFont('r', FONT('Regular'));
  doc.registerFont('s', FONT('SemiBold'));
  doc.registerFont('b', FONT('Bold'));
}

/** Collects a PDF into memory. */
export function collect(doc: PDFKit.PDFDocument): Promise<Buffer> {
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

/** The line every document printed from the product carries, unless a paying company turns it off. */
export const BRAND_LINE = 'Created with Barakah Suite (The Ethical Finance Engine for MSMEs)';

/**
 * "Page 1 of 3" and a footer on every page. Call before end(), with bufferPages on.
 * The footer sits inside the bottom margin, where pdfkit would otherwise start a new (blank) page for each line of it: the
 * margin is lifted while the footer is written, so a one-page document stays one page.
 */
export function stampFooters(
  doc: PDFKit.PDFDocument,
  left: string,
  opts: { branding?: boolean } = {},
) {
  const branding = opts.branding !== false;
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = doc.page.height - (branding ? 40 : 30);
    doc.font('r').fontSize(7.5).fillColor(MUTED);
    doc.text(left, 40, y, { width: doc.page.width - 160, lineBreak: false, ellipsis: true });
    doc.text(`Page ${i + 1} of ${range.count}`, doc.page.width - 120, y, {
      width: 80,
      align: 'right',
      lineBreak: false,
    });
    if (branding) {
      if (BRAND_LOGO) {
        const logoH = 13;
        const logoW = Math.round(logoH * (519 / 128) * 10) / 10;
        const gap = 5;
        doc.font('r').fontSize(7.5).fillColor(MUTED);
        const prefixW = doc.widthOfString(BRAND_PREFIX);
        const suffixW = doc.widthOfString(BRAND_SUFFIX);
        const totalW = prefixW + gap + logoW + gap + suffixW;
        const startX = (doc.page.width - totalW) / 2;
        const textY = y + 12.5;
        doc.text(BRAND_PREFIX, startX, textY, { lineBreak: false });
        doc.image(BRAND_LOGO, startX + prefixW + gap, y + 10.5, { width: logoW, height: logoH });
        doc.text(BRAND_SUFFIX, startX + prefixW + gap + logoW + gap, textY, { lineBreak: false });
      } else {
        doc
          .font('s')
          .fontSize(7.5)
          .fillColor(BRAND)
          .text(BRAND_LINE, 40, y + 12, {
            width: doc.page.width - 80,
            align: 'center',
            lineBreak: false,
          });
      }
    }
    doc.page.margins.bottom = bottom;
  }
}

@Injectable()
export class ExportService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
  ) {}

  /** Whether the company's documents carry the Barakah line: always, unless it pays and turned it off. */
  private async branding(): Promise<boolean> {
    const tenantId = currentContext()?.tenantId;
    if (!tenantId) return true;
    try {
      return await this.db.forTenant(
        tenantId,
        async (tx) => (await loadDocumentSettings(tx, this.entitlements)).settings.showBranding,
      );
    } catch {
      return true;
    }
  }

  async xlsx(d: TableDoc): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Barakah Suite';
    wb.created = new Date();
    const ws = wb.addWorksheet(d.slug.slice(0, 31).replace(/[\\/?*[\]:]/g, '-') || 'Report', {
      views: [{ state: 'frozen', ySplit: 4 }],
    });
    ws.addRow([d.company]).font = { bold: true, size: 12 };
    ws.addRow([d.title]).font = { bold: true, size: 14 };
    ws.addRow([d.subtitle ?? '']).font = { color: { argb: 'FF6B6B6B' } };
    const head = ws.addRow(d.columns.map((c) => c.label));
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B5D3B' } };
    d.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = Math.max(12, Math.min(48, (c.weight ?? 1) * 14));
      if (c.kind === 'money') {
        col.numFmt = '#,##0.00;-#,##0.00';
        head.getCell(i + 1).alignment = { horizontal: 'right' };
      }
    });
    for (const r of d.rows) {
      const row = ws.addRow(
        d.columns.map((c) => {
          const v = r.cells[c.key];
          if (v === null || v === undefined || v === '') return null;
          if (c.kind === 'money') {
            const kobo = typeof v === 'bigint' ? v : BigInt(v);
            return Number.isSafeInteger(Number(kobo)) ? Number(kobo) / 100 : cellText(c, v);
          }
          if (c.kind === 'int') return Number(v);
          return String(v); // always a string cell, never a formula, whatever the text starts with
        }),
      );
      if (r.style === 'heading' || r.style === 'total') row.font = { bold: true };
      if (r.style === 'subtotal') row.font = { bold: true };
      if (r.style === 'muted') row.font = { color: { argb: 'FF6B6B6B' } };
      if (r.style === 'total' || r.style === 'subtotal')
        row.border = {
          top: { style: 'thin' },
          ...(r.style === 'total' ? { bottom: { style: 'double' as const } } : {}),
        };
    }
    if (d.notes?.length) {
      ws.addRow([]);
      for (const n of d.notes) ws.addRow([n]).font = { italic: true, color: { argb: 'FF6B6B6B' } };
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  async pdf(d: TableDoc, generatedAt: Date): Promise<Buffer> {
    const branding = await this.branding();
    const landscape = d.columns.length > 6;
    const doc = new PDFDocument({
      size: 'A4',
      layout: landscape ? 'landscape' : 'portrait',
      margin: 40,
      bufferPages: true,
      info: { Title: d.title, Author: 'Barakah Suite', Creator: 'Barakah Suite' },
    });
    registerFonts(doc);
    const done = collect(doc);
    const left = 40;
    const width = doc.page.width - 80;
    const total = d.columns.reduce((s, c) => s + (c.weight ?? 1), 0);
    const xs: number[] = [];
    const ws: number[] = [];
    let x = left;
    for (const c of d.columns) {
      const w = (width * (c.weight ?? 1)) / total;
      xs.push(x);
      ws.push(w);
      x += w;
    }
    const align = (c: TableColumn) => (c.kind === 'money' || c.kind === 'int' ? 'right' : 'left');
    const bottom = () => doc.page.height - 72;

    const header = () => {
      doc
        .font('s')
        .fontSize(10)
        .fillColor(MUTED)
        .text(d.company, left, 40, { width, lineBreak: false });
      doc
        .font('b')
        .fontSize(17)
        .fillColor(BRAND)
        .text(d.title, left, 56, { width, lineBreak: false });
      if (d.subtitle)
        doc
          .font('r')
          .fontSize(9)
          .fillColor(MUTED)
          .text(d.subtitle, left, 79, { width, lineBreak: false });
      const y = 100;
      doc.rect(left, y, width, 20).fill(BRAND);
      doc.font('s').fontSize(8.5).fillColor('#ffffff');
      d.columns.forEach((c, i) =>
        doc.text(c.label, xs[i]! + 4, y + 6, {
          width: ws[i]! - 8,
          align: align(c),
          lineBreak: false,
          ellipsis: true,
        }),
      );
      doc.fillColor(INK);
      return y + 24;
    };

    let y = header();
    let stripe = false;
    for (const r of d.rows) {
      if (y > bottom()) {
        doc.addPage();
        y = header();
      }
      const strong = r.style === 'heading' || r.style === 'subtotal' || r.style === 'total';
      if (r.style === 'normal' || r.style === undefined) {
        if (stripe) doc.rect(left, y - 2, width, 16).fill(STRIPE);
        stripe = !stripe;
      } else stripe = false;
      doc
        .font(strong ? 's' : 'r')
        .fontSize(8.5)
        .fillColor(r.style === 'muted' ? MUTED : INK);
      d.columns.forEach((c, i) =>
        doc.text(cellText(c, r.cells[c.key]), xs[i]! + 4, y + 2, {
          width: ws[i]! - 8,
          align: align(c),
          lineBreak: false,
          ellipsis: true,
        }),
      );
      if (r.style === 'subtotal' || r.style === 'total') {
        doc
          .moveTo(left, y - 2)
          .lineTo(left + width, y - 2)
          .lineWidth(0.5)
          .strokeColor(INK)
          .stroke();
        if (r.style === 'total')
          doc
            .moveTo(left, y + 14)
            .lineTo(left + width, y + 14)
            .lineWidth(0.5)
            .stroke();
      }
      y += 16;
    }
    if (d.notes?.length) {
      y += 8;
      doc.font('r').fontSize(8).fillColor(MUTED);
      for (const n of d.notes) {
        if (y > bottom()) {
          doc.addPage();
          y = 60;
        }
        doc.text(n, left, y, { width });
        y = doc.y + 4;
      }
    }
    stampFooters(doc, `Generated ${generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`, {
      branding,
    });
    doc.end();
    return done;
  }
}
