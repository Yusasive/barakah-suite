import type { DocumentTemplate } from '@barakah/contracts';
import type { Tx } from '../db/db.service.js';
import type { EntitlementsService } from '../access/entitlements.service.js';

export interface DocumentSettings {
  template: DocumentTemplate;
  terms: string | null;
  paymentDetails: string | null;
  showSignatures: boolean;
  showBranding: boolean;
  showQrCode: boolean;
}

export const DEFAULT_DOCUMENT_SETTINGS: DocumentSettings = {
  template: 'classic',
  terms: null,
  paymentDetails: null,
  showSignatures: true,
  showBranding: true,
  showQrCode: true,
};

const TEMPLATES = new Set<string>(['classic', 'modern', 'minimal']);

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

export function effectiveDocumentSettings(raw: unknown, paying: boolean): DocumentSettings {
  return paying ? storedDocumentSettings(raw) : { ...DEFAULT_DOCUMENT_SETTINGS };
}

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
