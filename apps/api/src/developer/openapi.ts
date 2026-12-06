import { contactSchema, invoiceSchema } from '@barakah/contracts';
import { z } from 'zod';
import { API_SCOPES, WEBHOOK_EVENTS } from './scopes.js';

/**
 * The public API described as OpenAPI 3.1 (FEAT-05 follow-up). Request bodies come from the same zod schemas the API
 * validates with, so the description cannot drift from what the API accepts.
 */
const input = (s: z.ZodType) =>
  z.toJSONSchema(s, { io: 'input', unrepresentable: 'any', target: 'draft-2020-12' });

const kobo = {
  type: 'string',
  pattern: '^-?\\d+$',
  description: 'An amount in kobo (1/100 naira)',
};
const uuid = { type: 'string', format: 'uuid' };
const date = { type: 'string', format: 'date' };
const page = [
  {
    name: 'limit',
    in: 'query',
    schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
  },
  { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } },
];
const idParam = { name: 'id', in: 'path', required: true, schema: uuid };
const errors = {
  '401': { $ref: '#/components/responses/Unauthorized' },
  '402': { $ref: '#/components/responses/PlanRequired' },
  '403': { $ref: '#/components/responses/Forbidden' },
  '422': { $ref: '#/components/responses/Invalid' },
};
const ok = (ref: string, description: string, code = '200') => ({
  [code]: {
    description,
    content: { 'application/json': { schema: { $ref: `#/components/schemas/${ref}` } } },
  },
});
const scoped = (scope: keyof typeof API_SCOPES) => ({
  security: [{ apiKey: [] }],
  'x-required-scope': scope,
});

export function openApiDocument(serverUrl: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Barakah Suite API',
      version: '1.0.0',
      description: [
        'Read and create invoices, customers and suppliers, and read payments received, for your own company.',
        '',
        'Authenticate with an API key from Settings, API and webhooks: `Authorization: Bearer bk_…`. A key acts for',
        'the person who made it, only within its scopes, and never beyond that person’s permissions. API access is',
        'included in the Growth Standard, Growth Premium, Enterprise Standard and Enterprise Premium plans.',
        '',
        'Amounts are strings in kobo. Errors are `application/problem+json` with a stable `code`.',
        'Requests are limited per key; a 429 answer carries `Retry-After`.',
      ].join('\n'),
    },
    servers: [{ url: `${serverUrl}/v1` }],
    security: [{ apiKey: [] }],
    tags: [
      { name: 'Invoices' },
      { name: 'Contacts', description: 'Customers and suppliers' },
      { name: 'Payments', description: 'Payments received from customers' },
    ],
    paths: {
      '/invoices': {
        get: {
          tags: ['Invoices'],
          summary: 'List invoices',
          ...scoped('invoices:read'),
          parameters: [
            {
              name: 'status',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['draft', 'submitted', 'partially_paid', 'paid', 'overdue', 'cancelled'],
              },
            },
            { name: 'contactId', in: 'query', schema: uuid },
            { name: 'from', in: 'query', schema: date, description: 'Issued on or after' },
            { name: 'to', in: 'query', schema: date, description: 'Issued on or before' },
            ...page,
          ],
          responses: { ...ok('InvoiceList', 'A page of invoices, newest first'), ...errors },
        },
        post: {
          tags: ['Invoices'],
          summary: 'Create a draft invoice',
          description:
            'Creates a draft. Issue it with POST /invoices/{id}/issue, which numbers it, posts it to the books and follows the company’s approval rules.',
          ...scoped('invoices:write'),
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/NewInvoice' } },
            },
          },
          responses: { ...ok('Invoice', 'The draft', '201'), ...errors },
        },
      },
      '/invoices/{id}': {
        get: {
          tags: ['Invoices'],
          summary: 'Get an invoice',
          ...scoped('invoices:read'),
          parameters: [idParam],
          responses: { ...ok('Invoice', 'The invoice with its lines and totals'), ...errors },
        },
      },
      '/invoices/{id}/issue': {
        post: {
          tags: ['Invoices'],
          summary: 'Issue a draft invoice',
          ...scoped('invoices:write'),
          parameters: [idParam],
          responses: { ...ok('Invoice', 'The issued invoice'), ...errors },
        },
      },
      '/contacts': {
        get: {
          tags: ['Contacts'],
          summary: 'List customers and suppliers',
          ...scoped('contacts:read'),
          parameters: [
            { name: 'search', in: 'query', schema: { type: 'string', maxLength: 100 } },
            {
              name: 'kind',
              in: 'query',
              schema: { type: 'string', enum: ['customer', 'supplier'] },
            },
            ...page,
          ],
          responses: { ...ok('ContactList', 'A page of contacts'), ...errors },
        },
        post: {
          tags: ['Contacts'],
          summary: 'Create a customer or supplier',
          description:
            'A name close to an existing contact is refused with code DUPLICATE_CONTACT; send "force": true to create it anyway.',
          ...scoped('contacts:write'),
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/NewContact' } },
            },
          },
          responses: { ...ok('Contact', 'The new contact', '201'), ...errors },
        },
      },
      '/contacts/{id}': {
        get: {
          tags: ['Contacts'],
          summary: 'Get a customer or supplier',
          ...scoped('contacts:read'),
          parameters: [idParam],
          responses: { ...ok('Contact', 'The contact'), ...errors },
        },
      },
      '/payments': {
        get: {
          tags: ['Payments'],
          summary: 'List payments received',
          ...scoped('payments:read'),
          parameters: [{ name: 'contactId', in: 'query', schema: uuid }, ...page],
          responses: { ...ok('PaymentList', 'A page of payments, newest first'), ...errors },
        },
      },
      '/payments/{id}': {
        get: {
          tags: ['Payments'],
          summary: 'Get a payment',
          ...scoped('payments:read'),
          parameters: [idParam],
          responses: { ...ok('Payment', 'The payment and the invoices it settled'), ...errors },
        },
      },
    },
    webhooks: Object.fromEntries(
      [
        ...Object.entries(WEBHOOK_EVENTS),
        ['ping', 'A test event you send from the settings page'],
      ].map(([event, description]) => [
        event,
        {
          post: {
            summary: description,
            description:
              'Sent as a POST to your endpoint. Answer with any 2xx within 10 seconds; otherwise it is sent again after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours. After 5 events in a row fail every try, the endpoint is paused. Check the signature before trusting the body.',
            parameters: [
              {
                name: 'Barakah-Signature',
                in: 'header',
                required: true,
                schema: { type: 'string' },
                description:
                  't=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with the endpoint’s signing secret>',
              },
              { name: 'Barakah-Event', in: 'header', required: true, schema: { type: 'string' } },
              {
                name: 'Barakah-Delivery',
                in: 'header',
                required: true,
                schema: uuid,
                description: 'The same for every retry of one delivery: use it to ignore repeats',
              },
            ],
            requestBody: {
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/WebhookEvent' } },
              },
            },
            responses: { '2XX': { description: 'Received' } },
          },
        },
      ]),
    ),
    components: {
      securitySchemes: {
        apiKey: {
          type: 'http',
          scheme: 'bearer',
          description: `An API key. Scopes: ${Object.entries(API_SCOPES)
            .map(([k, v]) => `${k} (${v.label.toLowerCase()})`)
            .join(', ')}.`,
        },
      },
      responses: {
        Unauthorized: {
          description: 'No key, or a key that is wrong or revoked',
          content: problem,
        },
        PlanRequired: {
          description: 'The company’s plan does not include API access',
          content: problem,
        },
        Forbidden: {
          description: 'The key lacks the scope, or its creator lacks the permission',
          content: problem,
        },
        Invalid: { description: 'The request has invalid fields', content: problem },
      },
      schemas: {
        Problem: {
          type: 'object',
          required: ['status', 'code', 'title'],
          properties: {
            type: { type: 'string' },
            title: { type: 'string' },
            status: { type: 'integer' },
            code: { type: 'string', examples: ['API_KEY_SCOPE_MISSING'] },
            detail: { type: 'string' },
            requestId: { type: 'string' },
            errors: {
              type: 'array',
              items: {
                type: 'object',
                properties: { path: { type: 'string' }, message: { type: 'string' } },
              },
            },
          },
        },
        NewInvoice: input(invoiceSchema),
        NewContact: input(contactSchema),
        InvoiceSummary: {
          type: 'object',
          properties: {
            id: uuid,
            number: { type: ['string', 'null'] },
            status: { type: 'string' },
            contact: { type: 'object', properties: { id: uuid, name: { type: 'string' } } },
            issueDate: date,
            dueDate: date,
            total: kobo,
            outstanding: kobo,
          },
        },
        InvoiceList: {
          type: 'object',
          properties: {
            invoices: { type: 'array', items: { $ref: '#/components/schemas/InvoiceSummary' } },
          },
        },
        Invoice: {
          type: 'object',
          description: 'An invoice with its lines, totals and payments',
          properties: {
            id: uuid,
            number: { type: ['string', 'null'] },
            status: { type: 'string' },
            issueDate: date,
            dueDate: date,
            totals: {
              type: 'object',
              properties: { gross: kobo, discount: kobo, net: kobo, vat: kobo, total: kobo },
            },
            outstanding: kobo,
            lines: { type: 'array', items: { type: 'object' } },
          },
          additionalProperties: true,
        },
        Contact: {
          type: 'object',
          properties: {
            id: uuid,
            name: { type: 'string' },
            email: { type: ['string', 'null'] },
            phone: { type: ['string', 'null'] },
            isCustomer: { type: 'boolean' },
            isSupplier: { type: 'boolean' },
          },
          additionalProperties: true,
        },
        ContactList: {
          type: 'object',
          properties: {
            contacts: { type: 'array', items: { $ref: '#/components/schemas/Contact' } },
          },
          additionalProperties: true,
        },
        Payment: {
          type: 'object',
          properties: {
            id: uuid,
            number: { type: 'string' },
            date,
            method: { type: 'string' },
            amount: kobo,
            unallocated: kobo,
            contact: { type: 'object', properties: { id: uuid, name: { type: 'string' } } },
            allocations: {
              type: 'array',
              items: {
                type: 'object',
                properties: { invoiceId: uuid, invoice: { type: 'string' }, amount: kobo },
              },
            },
          },
          additionalProperties: true,
        },
        PaymentList: {
          type: 'object',
          properties: {
            receipts: { type: 'array', items: { $ref: '#/components/schemas/Payment' } },
          },
        },
        WebhookEvent: {
          type: 'object',
          required: ['id', 'type', 'createdAt', 'companyId', 'data'],
          properties: {
            id: {
              ...uuid,
              description: 'The delivery id; the same as the Barakah-Delivery header',
            },
            type: { type: 'string', enum: [...Object.keys(WEBHOOK_EVENTS), 'ping'] },
            createdAt: { type: 'string', format: 'date-time' },
            companyId: uuid,
            data: {
              type: 'object',
              description:
                'invoice.issued and invoice.paid carry { invoice: Invoice }; payment.received carries { payment: Payment }',
            },
          },
        },
      },
    },
  };
}

const problem = {
  'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
};
