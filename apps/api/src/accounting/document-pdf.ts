import PDFDocument from 'pdfkit';
import { collect, registerFonts, stampFooters } from '../reports/export.service.js';
import { formatKobo } from '../reports/table-doc.js';

/** One layout for every printed business document: company header, document number and dates, the other party, lines, totals, payment details. */
export interface DocColumn {
  label: string;
  align?: 'left' | 'right';
  weight: number;
}
export interface DocLayout {
  /** The logo, PNG or JPEG, drawn at the top left when the business has one. */
  company: { name: string; lines: string[]; logo?: Buffer };
  kind: string; // INVOICE, RECEIPT, CREDIT NOTE, WAYBILL
  number: string | null;
  status?: string;
  /** Large faint word across the page: DRAFT or CANCELLED. */
  watermark?: string;
  meta: Array<[string, string]>;
  party: { label: string; lines: string[] };
  columns: DocColumn[];
  rows: string[][];
  totals: Array<{ label: string; value: bigint; strong?: boolean }>;
  payment?: { title: string; lines: string[] };
  notes?: string | null;
  signatures?: string[];
}

const INK = '#1a1a1a';
const MUTED = '#6b6b6b';
const BRAND = '#0b5d3b';
const RULE = '#d9dedc';

export const naira = (kobo: bigint) => `NGN ${formatKobo(kobo)}`;
/** 1500 thousandths prints as 1.5. */
export const qty = (milli: string | bigint) => {
  const m = BigInt(milli);
  const whole = m / 1000n;
  const frac = (m % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
};

export async function renderDocument(d: DocLayout, generatedAt: Date): Promise<Buffer> {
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

  // header: the logo (if any) sits to the left, and the name and address move across to make room
  let textX = L;
  if (d.company.logo) {
    try {
      doc.image(d.company.logo, L, 40, { fit: [64, 48] });
      textX = L + 76;
    } catch {
      /* a logo that cannot be drawn must never stop an invoice being produced */
    }
  }
  doc
    .font('b')
    .fontSize(15)
    .fillColor(BRAND)
    .text(d.company.name, textX, 40, { width: W * 0.6 - (textX - L), lineBreak: false });
  doc.font('r').fontSize(8.5).fillColor(MUTED);
  let y = 60;
  for (const l of d.company.lines) {
    doc.text(l, textX, y, { width: W * 0.6 - (textX - L), lineBreak: false });
    y += 11;
  }
  doc
    .font('b')
    .fontSize(20)
    .fillColor(INK)
    .text(d.kind, L + W * 0.55, 40, { width: W * 0.45, align: 'right', lineBreak: false });
  doc
    .font('s')
    .fontSize(11)
    .fillColor(MUTED)
    .text(d.number ?? 'DRAFT', L + W * 0.55, 66, {
      width: W * 0.45,
      align: 'right',
      lineBreak: false,
    });
  if (d.status)
    doc
      .font('s')
      .fontSize(8.5)
      .fillColor(BRAND)
      .text(d.status.toUpperCase().replace(/_/g, ' '), L + W * 0.55, 82, {
        width: W * 0.45,
        align: 'right',
        lineBreak: false,
      });

  // party and meta
  y = Math.max(y, 100) + 14;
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
  doc.font('s').fontSize(10).fillColor(INK);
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

  // lines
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
    doc.rect(L, yy, W, 20).fill(BRAND);
    doc.font('s').fontSize(8.5).fillColor('#ffffff');
    d.columns.forEach((c, i) =>
      doc.text(c.label, xs[i]! + 5, yy + 6, {
        width: ws[i]! - 10,
        align: c.align ?? 'left',
        lineBreak: false,
      }),
    );
    return yy + 24;
  };
  y = head(y);
  doc.fillColor(INK);
  for (const r of d.rows) {
    if (y > doc.page.height - 190) {
      doc.addPage();
      y = head(40);
    }
    doc.font('r').fontSize(9).fillColor(INK);
    const h = Math.max(...r.map((c, i) => doc.heightOfString(c, { width: ws[i]! - 10 })), 11);
    r.forEach((c, i) =>
      doc.text(c, xs[i]! + 5, y, { width: ws[i]! - 10, align: d.columns[i]!.align ?? 'left' }),
    );
    y += h + 6;
    doc
      .moveTo(L, y - 3)
      .lineTo(L + W, y - 3)
      .lineWidth(0.4)
      .strokeColor(RULE)
      .stroke();
  }

  // totals
  if (y > doc.page.height - 190) {
    doc.addPage();
    y = 50;
  }
  y += 6;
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

  // payment details, notes, signatures
  y += 8;
  if (d.payment) {
    doc
      .font('s')
      .fontSize(8)
      .fillColor(MUTED)
      .text(d.payment.title.toUpperCase(), L, y, { width: W * 0.5, lineBreak: false });
    y += 12;
    doc.font('r').fontSize(9).fillColor(INK);
    for (const l of d.payment.lines) {
      doc.text(l, L, y, { width: W * 0.6, lineBreak: false });
      y += 12;
    }
    y += 6;
  }
  if (d.notes) {
    doc.font('s').fontSize(8).fillColor(MUTED).text('NOTES', L, y, { lineBreak: false });
    y += 12;
    doc.font('r').fontSize(9).fillColor(INK).text(d.notes, L, y, { width: W });
    y = doc.y + 8;
  }
  if (d.signatures?.length) {
    y = Math.max(y + 20, doc.page.height - 130);
    d.signatures.forEach((s, i) => {
      const sx = L + (W / d.signatures!.length) * i;
      doc
        .moveTo(sx, y)
        .lineTo(sx + W / d.signatures!.length - 20, y)
        .lineWidth(0.6)
        .strokeColor(INK)
        .stroke();
      doc
        .font('r')
        .fontSize(8)
        .fillColor(MUTED)
        .text(s, sx, y + 4, { lineBreak: false });
    });
  }

  // watermark on every page
  if (d.watermark) {
    const r = doc.bufferedPageRange();
    for (let i = 0; i < r.count; i++) {
      doc.switchToPage(r.start + i);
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
    }
  }
  stampFooters(
    doc,
    `${d.kind} ${d.number ?? ''} · generated ${generatedAt.toISOString().slice(0, 10)} · Barakah Suite`,
  );
  doc.end();
  return done;
}
