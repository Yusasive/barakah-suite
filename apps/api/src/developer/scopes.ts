/** What an API key may be allowed to do (FEAT-05). Each scope also needs the creator's own permission. */
export const API_SCOPES = {
  'invoices:read': { label: 'Read invoices', permission: 'accounting:invoice:read' },
  'invoices:write': { label: 'Create and issue invoices', permission: 'accounting:invoice:create' },
  'contacts:read': { label: 'Read customers and suppliers', permission: 'accounting:contact:read' },
  'contacts:write': {
    label: 'Create customers and suppliers',
    permission: 'accounting:contact:create',
  },
  'payments:read': { label: 'Read payments received', permission: 'accounting:payment:read' },
} as const;
export type ApiScope = keyof typeof API_SCOPES;
export const SCOPE_KEYS = Object.keys(API_SCOPES) as [ApiScope, ...ApiScope[]];

/** The events a business can be told about. */
export const WEBHOOK_EVENTS = {
  'invoice.issued': 'An invoice is issued',
  'invoice.paid': 'An invoice is paid in full',
  'payment.received': 'A payment is received from a customer',
} as const;
export type WebhookEvent = keyof typeof WEBHOOK_EVENTS;
export const EVENT_KEYS = Object.keys(WEBHOOK_EVENTS) as [WebhookEvent, ...WebhookEvent[]];
