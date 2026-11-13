import type { EmailMessage } from './email-sender.js';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Kind = EmailMessage['kind'];

/** Per kind: the glyph in the badge, the button, and whether the "not you? ignore this" line applies. */
const LOOK: Record<Kind, { button: string; headline: string; security: boolean }> = {
  verify_email: {
    button: 'Confirm my e-mail',
    headline: 'Confirm your e-mail',
    security: true,
  },
  reset_password: {
    button: 'Choose a new password',
    headline: 'Reset your password',
    security: true,
  },
  invitation: {
    button: 'Accept the invitation',
    headline: 'You are invited',
    security: true,
  },
  document_share: {
    button: 'View the invoice',
    headline: 'Your invoice is ready',
    security: false,
  },
  notification: { button: 'Open it', headline: '', security: false },
};

const URL_ONLY = /^(https?:\/\/\S+)$/;
const LABEL_URL = /^(.*?):?\s*(https?:\/\/\S+)$/;

const GREEN = '#1f6b45';
const GREEN_SOFT = '#eaf4ee';
const INK = '#1b2b24';
const MUTED = '#5d6b64';
const LINE = '#e1e8e4';
const FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const p = (lines: string[]) =>
  `<p style="margin:0 0 16px;font:400 16px/1.65 ${FONT};color:${INK}">${lines.map(esc).join('<br>')}</p>`;

const note = (lines: string[]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0 0"><tr><td style="background:${GREEN_SOFT};border-radius:12px;padding:14px 16px;font:400 14px/1.55 ${FONT};color:${MUTED}">${lines.map(esc).join('<br>')}</td></tr></table>`;

function button(href: string, label: string): string {
  const h = esc(href);
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 14px"><tr><td align="center" bgcolor="${GREEN}" style="border-radius:12px"><a href="${h}" style="display:inline-block;padding:15px 34px;font:600 16px/1 ${FONT};color:#ffffff;text-decoration:none;border-radius:12px">${esc(label)}</a></td></tr></table><p style="margin:0;font:400 12px/1.6 ${FONT};color:${MUTED}">Button not working? Paste this link into your browser:<br><a href="${h}" style="color:${GREEN};word-break:break-all">${h}</a></p>`;
}

function header(logoUrl: string | undefined): string {
  const mark = logoUrl
    ? `<img src="${esc(logoUrl)}" alt="Barakah Suite" width="44" height="44" style="display:block;width:44px;height:44px;border:0;outline:none;border-radius:12px">`
    : `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" width="44" height="44" bgcolor="${GREEN}" style="width:44px;height:44px;border-radius:12px;font:700 20px/44px ${FONT};color:#ffffff">B</td></tr></table>`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr><td style="vertical-align:middle">${mark}</td><td style="vertical-align:middle;padding-left:12px;font:700 19px/1.2 ${FONT};color:${INK}">Barakah <span style="font-weight:400;color:${MUTED}">Suite</span></td></tr></table>`;
}

/**
 * The branded HTML version of a message. Every message is written as plain text (paragraphs split by blank lines, a link on its own
 * line or after a label), so this turns that text into a card: the company's logo and name on top, a clear headline, the message,
 * one big button, and what comes after the link as a quiet note. Inline styles and tables only, because mail apps drop the rest.
 * The plain text is still sent alongside it, for apps that cannot show HTML.
 */
export function renderEmailHtml(
  msg: Pick<EmailMessage, 'kind' | 'subject' | 'text' | 'brand'>,
  appUrl?: string,
): string {
  const base = appUrl?.replace(/\/$/, '');
  const logoUrl = base ? `${base}/icon-192.png` : undefined;
  const look = LOOK[msg.kind];
  const before: string[] = [];
  const after: string[] = [];
  let link: string | null = null;
  for (const para of msg.text.split(/\n{2,}/)) {
    const lines = para
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    let run: string[] = [];
    const flush = () => {
      if (run.length) (link === null ? before : after).push(link === null ? p(run) : note(run));
      run = [];
    };
    for (const [i, line] of lines.entries()) {
      const next = lines[i + 1];
      const only: RegExpExecArray | null = link === null ? URL_ONLY.exec(line) : null;
      const labelled: RegExpExecArray | null = link === null ? LABEL_URL.exec(line) : null;
      if (only) {
        flush();
        link = only[1]!;
      } else if (labelled?.[1]) {
        // "Open it: https://..." keeps its words only if they say more than a lead-in to the button
        flush();
        link = labelled[2]!;
      } else if (next && URL_ONLY.test(next) && link === null && /:$/.test(line)) {
        // "Accept here:" above a link is only a lead-in to the button
      } else run.push(line);
    }
    flush();
  }
  const headline =
    msg.kind === 'document_share' && /^reminder/i.test(msg.subject)
      ? 'A friendly reminder'
      : look.headline || msg.subject;
  const who = msg.brand?.name ?? '';
  const preheader = msg.text.split('\n').find((l) => l.trim() && !/^hello/i.test(l)) ?? msg.subject;
  const footer = [
    look.security ? 'If you did not expect this e-mail, you can safely ignore it.' : '',
    msg.brand ? `Sent on behalf of ${esc(who)}.` : '',
  ]
    .filter(Boolean)
    .join('<br>');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(msg.subject)}</title></head><body style="margin:0;padding:0;background:#f1f4f2"><div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(preheader)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f4f2"><tr><td align="center" style="padding:32px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="padding:0 4px">${header(logoUrl)}</td></tr><tr><td style="background:#ffffff;border:1px solid ${LINE};border-top:4px solid ${GREEN};border-radius:16px;padding:36px 32px">${base ? `<img src="${esc(base)}/email/${msg.kind}.png" alt="" width="52" height="52" style="display:block;width:52px;height:52px;border:0;margin:0 0 20px">` : ''}<h1 style="margin:0 0 18px;font:700 24px/1.3 ${FONT};color:${INK}">${esc(headline)}</h1>${before.join('')}${link ? button(link, look.button) : ''}${after.join('')}</td></tr><tr><td style="padding:20px 8px 0;font:400 12px/1.7 ${FONT};color:${MUTED};text-align:center">${footer}</td></tr></table></td></tr></table></body></html>`;
}
