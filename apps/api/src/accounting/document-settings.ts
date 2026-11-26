import type { DocumentTemplate } from '@barakah/contracts';
import type { Tx } from '../db/db.service.js';
import type { EntitlementsService } from '../access/entitlements.service.js';

/** How printed documents look (template, terms, payment details, signature lines, footer, QR code). */
export interface DocumentSettings {
  template: DocumentTemplate;
  terms: string | null;
  paymentDetails: string | null;
  showSignatures: boolean;
  showBranding: boolean;
  showQrCode: boolean;
}

/** What every company prints with until a paying company chooses otherwise. */
export const DEFAULT_DOCUMENT_SETTINGS: DocumentSettings = {
  template: 'classic',
  terms: null,
  paymentDetails: null,
  showSignatures: true,
  showBranding: true,
  showQrCode: true,
};

const TEMPLATES = new Set<string>(['classic', 'modern', 'minimal']);

/** The stored choices, cleaned: anything missing or unrecognised falls back to the default. */
export function storedDocumentSettings(raw: unknown): DocumentSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const flag = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  const d = DEFAULT_DOCUMENT_SETTINGS;
  return {
    template:
      typeof r.template === 'string' && TEMPLATES.has(r.template)
        ? (r.template as DocumentTemplate)
        : d.template,
    terms: text(r.terms),
    paymentDetails: text(r.paymentDetails),
    showSignatures: flag(r.showSignatures, d.showSignatures),
    showBranding: flag(r.showBranding, d.showBranding),
    showQrCode: flag(r.showQrCode, d.showQrCode),
  };
}

/**
 * What documents actually print with. A company on a paid plan gets what it chose; a company that is not paying (on trial, or
 * lapsed) prints with the defaults, whatever was saved while it was paying, so the choices come back when it pays again.
 */
export function effectiveDocumentSettings(raw: unknown, paying: boolean): DocumentSettings {
  return paying ? storedDocumentSettings(raw) : { ...DEFAULT_DOCUMENT_SETTINGS };
}

/** A paid subscription that is current, or in its grace period after a missed renewal. */
export function isPayingState(state: { status: string } | null | undefined): boolean {
  return state?.status === 'active' || state?.status === 'past_due';
}

export async function loadDocumentSettings(
  tx: Tx,
  entitlements: Pick<EntitlementsService, 'snapshotInTx'>,
): Promise<{ settings: DocumentSettings; stored: DocumentSettings; paying: boolean }> {
  const raw = (await tx.query(`SELECT document_settings FROM tenant_settings`)).rows[0]
    ?.document_settings;
  const paying = isPayingState((await entitlements.snapshotInTx(tx)).state);
  return {
    settings: effectiveDocumentSettings(raw, paying),
    stored: storedDocumentSettings(raw),
    paying,
  };
}
