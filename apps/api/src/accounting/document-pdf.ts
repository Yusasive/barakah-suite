import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { canEncode128, code128Bars } from '@barakah/contracts';
import { collect, registerFonts, stampFooters } from '../reports/export.service.js';
import { formatKobo } from '../reports/table-doc.js';

export interface DocColumn {
  label: string;
  align?: 'left' | 'right';
  weight: number;
}
export type DocTemplate = 'classic' | 'modern' | 'minimal';
export interface DocLayout {
  company: { name: string; lines: string[]; logo?: Buffer };
  kind: string; // INVOICE, RECEIPT, CREDIT NOTE, WAYBILL
  number: string | null;
  status?: string;

  watermark?: string;
  meta: Array<[string, string]>;
  party: { label: string; lines: string[] };
  columns: DocColumn[];
  rows: string[][];
  totals: Array<{ label: string; value: bigint; strong?: boolean }>;
  payment?: { title: string; lines: string[] };
  notes?: string | null;

  terms?: string | null;

  signatures?: string[];
  /**
   * When set, each signature is a box headed by who signs, with a line for each of these (Name, Signature, Date),
   * rather than a single line: for a waybill, where a driver or customer signs without a printed name.
   */
  signatureFields?: string[];

  template?: DocTemplate;

  branding?: boolean;

  qr?: string | null;
  /** The words under the QR code. */
  qrCaption?: string;
  /** a Code 128 barcode of this value under the document number (a waybill's number, for scanners) */
  barcode?: string | null;
}

const INK = '#0f1d15';
const MUTED = '#55655c';
const BRAND = '#1f6b45';
const BRAND_SOFT = '#e7f3ec';
const RULE = '#dfe5e0';

const FOOT = 64;

export const naira = (kobo: bigint) => `NGN ${formatKobo(kobo)}`;

export const qty = (milli: string | bigint) => {
  const m = BigInt(milli);
  const whole = m / 1000n;
  const frac = (m % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
};

async function qrPng(text: string): Promise<Buffer | null> {
  try {
    return await QRCode.toBuffer(text, {
      type: 'png',
      margin: 1,
      width: 240,
      errorCorrectionLevel: 'M',
    });
  } catch {
    return null; // a QR code that cannot be made must never stop a document being produced
  }
}

export async function renderDocument(d: DocLayout, generatedAt: Date): Promise<Buffer> {
  const template: DocTemplate = d.template ?? 'classic';
  const qr = d.qr ? await qrPng(d.qr) : null;
  const doc = new PDFDocument({
    size: 'A4',
    margin: 40,
    bufferPages: true,
    info: {
      Title: `${d.kind} ${d.number ?? ''}`.trim(),
      Author: d.company.name,
      Creator: 'Barakah Suite',
    },
  });
  registerFonts(doc);
  const done = collect(doc);
  const L = 40;
  const W = doc.page.width - 80;
  const limit = () => doc.page.height - FOOT;

  const room = (y: number, h: number) => {
    if (y + h <= limit()) return y;
    doc.addPage();
    return 50;
  };

  // ------------------------------------------------------------------ header
  const modern = template === 'modern';
  const minimal = template === 'minimal';
  if (modern) doc.rect(0, 0, doc.page.width, 112).fill(BRAND);
  const nameColour = modern ? '#ffffff' : minimal ? INK : BRAND;
  const subColour = modern ? BRAND_SOFT : MUTED;
  const top = modern ? 32 : 40;
  // the logo (if any) sits to the left, and the name and address move across to make room
  let textX = L;
  if (d.company.logo) {
    try {
      doc.image(d.company.logo, L, top, { fit: [64, 48] });
      textX = L + 76;
    } catch {}
  }
  const nameW = W * 0.6 - (textX - L);
  doc
    .font('b')
    .fontSize(15)
    .fillColor(nameColour)
    .text(d.company.name, textX, top, { width: nameW, lineBreak: false, ellipsis: true });
  doc.font('r').fontSize(8.5).fillColor(subColour);
  let y = top + 20;
  // a long address wraps onto a second line: each line is measured, so the next never prints on top of it
  for (const l of d.company.lines) {
    const two = doc.currentLineHeight(true) * 2 + 2; // at most two lines, then "…"
    const h = Math.min(doc.heightOfString(l, { width: nameW }), two);
    doc.text(l, textX, y, { width: nameW, height: two, ellipsis: true });
    y += Math.max(11, h + 1);
  }
  doc
    .font('b')
    .fontSize(20)
    .fillColor(modern ? '#ffffff' : INK)
    .text(d.kind, L + W * 0.55, top, { width: W * 0.45, align: 'right', lineBreak: false });
  doc
    .font('s')
    .fontSize(11)
    .fillColor(subColour)
    .text(d.number ?? 'DRAFT', L + W * 0.55, top + 26, {
      width: W * 0.45,
      align: 'right',
      lineBreak: false,
    });
  if (d.status)
    doc
      .font('s')
      .fontSize(8.5)
      .fillColor(modern ? '#ffffff' : BRAND)
      .text(d.status.toUpperCase().replace(/_/g, ' '), L + W * 0.55, top + 42, {
        width: W * 0.45,
        align: 'right',
        lineBreak: false,
      });

  // a barcode of the number, right-aligned under the status, for scanners in the warehouse and on delivery
  let headEnd = y;
  if (d.barcode && canEncode128(d.barcode)) {
    const { bars, width } = code128Bars(d.barcode);
    const by = top + 58;
    const bh = 26;
    const m = Math.min(1.1, (W * 0.34) / width);
    const bx = L + W - width * m;
    if (modern) doc.rect(bx, by - 3, width * m, bh + 6).fill('#ffffff');
    for (const b of bars) doc.rect(bx + b.x * m, by, b.w * m, bh).fill(INK);
    headEnd = Math.max(headEnd, by + bh + 4);
  }

  // ---------------------------------------------------------- party and meta
  y = modern ? Math.max(124, headEnd + 14) : Math.max(headEnd, 100) + 14;
  if (!modern)
    doc
      .moveTo(L, y)
      .lineTo(L + W, y)
      .lineWidth(0.6)
      .strokeColor(RULE)
      .stroke();
  y += 10;
  doc
    .font('s')
    .fontSize(8)
    .fillColor(MUTED)
    .text(d.party.label.toUpperCase(), L, y, { width: W * 0.5, lineBreak: false });
  let py = y + 13;
  d.party.lines.forEach((l, i) => {
    doc
      .font(i === 0 ? 's' : 'r')
      .fontSize(i === 0 ? 10.5 : 9)
      .fillColor(i === 0 ? INK : MUTED)
      .text(l, L, py, { width: W * 0.5, lineBreak: false, ellipsis: true });
    py += i === 0 ? 14 : 11;
  });
  let my = y;
  for (const [k, v] of d.meta) {
    doc
      .font('r')
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(k, L + W * 0.55, my, { width: W * 0.2, lineBreak: false });
    doc
      .font('s')
      .fontSize(9)
      .fillColor(INK)
      .text(v, L + W * 0.75, my, {
        width: W * 0.25,
        align: 'right',
        lineBreak: false,
        ellipsis: true,
      });
    my += 13;
  }
  y = Math.max(py, my) + 14;

  // ------------------------------------------------------------------- lines
  const total = d.columns.reduce((s, c) => s + c.weight, 0);
  const xs: number[] = [];
  const ws: number[] = [];
  let x = L;
  for (const c of d.columns) {
    const w = (W * c.weight) / total;
    xs.push(x);
    ws.push(w);
    x += w;
  }
  const head = (yy: number) => {
    if (minimal) {
      doc.font('s').fontSize(8.5).fillColor(INK);
    } else {
      doc.rect(L, yy, W, 20).fill(BRAND);
      doc.font('s').fontSize(8.5).fillColor('#ffffff');
    }
    d.columns.forEach((c, i) =>
      doc.text(c.label, xs[i]! + 5, yy + 6, {
        width: ws[i]! - 10,
        align: c.align ?? 'left',
        lineBreak: false,
      }),
    );
    if (minimal)
      doc
        .moveTo(L, yy + 19)
        .lineTo(L + W, yy + 19)
        .lineWidth(0.8)
        .strokeColor(INK)
        .stroke();
    return yy + 24;
  };
  if (d.columns.length) {
    y = head(y);
    for (const r of d.rows) {
      doc.font('r').fontSize(9);
      const h = Math.max(...r.map((c, i) => doc.heightOfString(c, { width: ws[i]! - 10 })), 11);
      if (y + h + 6 > limit()) {
        doc.addPage();
        y = head(50);
      }
      doc.font('r').fontSize(9).fillColor(INK);
      r.forEach((c, i) =>
        doc.text(c, xs[i]! + 5, y, {
          width: ws[i]! - 10,
          height: h + 2,
          align: d.columns[i]!.align ?? 'left',
        }),
      );
      y += h + 6;
      doc
        .moveTo(L, y - 3)
        .lineTo(L + W, y - 3)
        .lineWidth(0.4)
        .strokeColor(RULE)
        .stroke();
    }
  }

  // ------------------------------------------------------------------ totals
  if (d.totals.length) {
    const h = d.totals.reduce((s, t) => s + (t.strong ? 20 : 15), 6);
    y = room(y, h) + 6;
    for (const t of d.totals) {
      doc
        .font(t.strong ? 'b' : 'r')
        .fontSize(t.strong ? 11 : 9.5)
        .fillColor(INK);
      doc.text(t.label, L + W * 0.5, y, { width: W * 0.25, align: 'right', lineBreak: false });
      doc.text(naira(t.value), L + W * 0.75, y, {
        width: W * 0.25,
        align: 'right',
        lineBreak: false,
      });
      y += t.strong ? 20 : 15;
      if (t.strong)
        doc
          .moveTo(L + W * 0.5, y - 5)
          .lineTo(L + W, y - 5)
          .lineWidth(0.6)
          .strokeColor(INK)
          .stroke();
    }
  }

  // ------------------------------------------------- payment details and QR
  y += 8;
  const QR = 78;
  const payLines = d.payment?.lines ?? [];
  if (d.payment || qr) {
    doc.font('r').fontSize(9);
    const payW = qr ? W - QR - 16 : W * 0.7;
    const payH = payLines.reduce((s, l) => s + doc.heightOfString(l, { width: payW }) + 2, 12);
    y = room(y, Math.max(payH, qr ? QR + 12 : 0));
    const startY = y;
    if (d.payment) {
      doc
        .font('s')
        .fontSize(8)
        .fillColor(MUTED)
        .text(d.payment.title.toUpperCase(), L, y, { width: payW, lineBreak: false });
      y += 12;
      doc.font('r').fontSize(9).fillColor(INK);
      for (const l of payLines) {
        const lh = doc.heightOfString(l, { width: payW });
        doc.text(l, L, y, { width: payW, height: lh + 1 });
        y += lh + 2;
      }
    }
    if (qr) {
      try {
        doc.image(qr, L + W - QR, startY, { fit: [QR, QR] });
        doc
          .font('r')
          .fontSize(6.5)
          .fillColor(MUTED)
          .text(d.qrCaption ?? 'Scan to check', L + W - QR, startY + QR + 1, {
            width: QR,
            align: 'center',
            lineBreak: false,
          });
      } catch {}
      y = Math.max(y, startY + QR + 12);
    }
    y += 6;
  }

  // ------------------------------------------------------- notes and terms
  const block = (title: string, body: string) => {
    doc.font('r').fontSize(9);
    // a long block is written a paragraph at a time, so each piece is placed by us and never spills past the footer
    const parts = body.split(/\n+/).filter((p) => p.trim());
    y = room(y, 12 + doc.heightOfString(parts[0] ?? '', { width: W }));
    doc.font('s').fontSize(8).fillColor(MUTED).text(title, L, y, { lineBreak: false });
    y += 12;
    for (const p of parts) {
      doc.font('r').fontSize(9).fillColor(INK);
      const ph = doc.heightOfString(p, { width: W });
      if (ph > limit() - 50) {
        // one huge paragraph: let it run, then carry on below wherever it ended
        y = room(y, 40);
        doc.text(p, L, y, { width: W });
        y = doc.y + 4;
        continue;
      }
      y = room(y, ph);
      doc.text(p, L, y, { width: W, height: ph + 1 });
      y += ph + 3;
    }
    y += 6;
  };
  if (d.notes) block('NOTES', d.notes);
  if (d.terms) block('TERMS AND CONDITIONS', d.terms);

  // -------------------------------------------------------------- signatures
  if (d.signatures?.length && d.signatureFields?.length) {
    const n = d.signatures.length;
    const fields = d.signatureFields;
    const gap = 14;
    const bw = (W - gap * (n - 1)) / n;
    const bh = 24 + fields.length * 24;
    // near the foot of the last page when there is room, so the boxes sit where people expect to sign
    y = room(y + 24, bh);
    const by = Math.max(y, limit() - bh - 6);
    d.signatures.forEach((who, i) => {
      const bx = L + (bw + gap) * i;
      doc.roundedRect(bx, by, bw, bh, 4).lineWidth(0.6).strokeColor(RULE).stroke();
      doc
        .font('b')
        .fontSize(8.5)
        .fillColor(BRAND)
        .text(who.toUpperCase(), bx + 10, by + 9, {
          width: bw - 20,
          lineBreak: false,
          ellipsis: true,
        });
      fields.forEach((f, j) => {
        const fy = by + 24 + j * 24 + 12;
        doc
          .font('r')
          .fontSize(8)
          .fillColor(MUTED)
          .text(f, bx + 10, fy - 9, { width: 50, lineBreak: false });
        doc
          .moveTo(bx + 62, fy)
          .lineTo(bx + bw - 10, fy)
          .lineWidth(0.5)
          .strokeColor(INK)
          .stroke();
      });
    });
  } else if (d.signatures?.length) {
    const n = d.signatures.length;
    // near the foot of the last page when there is room, so the lines sit where people expect to sign
    y = room(y + 30, 40);
    const sy = Math.max(y, limit() - 50);
    d.signatures.forEach((s, i) => {
      const sx = L + (W / n) * i;
      const sw = W / n - 24;
      doc
        .moveTo(sx, sy)
        .lineTo(sx + sw, sy)
        .lineWidth(0.6)
        .strokeColor(INK)
        .stroke();
      doc
        .font('r')
        .fontSize(8)
        .fillColor(MUTED)
        .text(s, sx, sy + 4, { width: sw, lineBreak: false, ellipsis: true });
    });
  }

  // watermark on every page
  if (d.watermark) {
    const r = doc.bufferedPageRange();
    for (let i = 0; i < r.count; i++) {
      doc.switchToPage(r.start + i);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.save();
      doc.rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] });
      doc
        .font('b')
        .fontSize(90)
        .fillColor('#000000')
        .fillOpacity(0.06)
        .text(d.watermark, 0, doc.page.height / 2 - 45, {
          width: doc.page.width,
          align: 'center',
          lineBreak: false,
        });
      doc.restore();
      doc.page.margins.bottom = bottom;
    }
  }
  stampFooters(
    doc,
    `${d.kind} ${d.number ?? ''} · generated ${generatedAt.toISOString().slice(0, 10)}`,
    { branding: d.branding !== false },
  );
  doc.end();
  return done;
}
