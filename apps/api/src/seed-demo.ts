import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { AppModule } from './app.module.js';
import { EmailSender, MemoryEmailSender } from './auth/email-sender.js';
import { ENV, type Env } from './config/env.js';
import { configureApp } from './security/http.js';

/**
 * Development only: a demo business with three people and some sample books, made through the real API exactly as a person
 * would make them (sign up, confirm the e-mail, invite, accept), so nothing here could not happen for real.
 * Safe to run twice: if the demo owner already exists it says so and stops. Refuses anything that is not this machine.
 */
const PASSWORD = 'Harmattan-wind-2026';
const PEOPLE = {
  owner: { email: 'owner@demo.example.ng', name: 'Demo Owner' },
  accountant: { email: 'accountant@demo.example.ng', name: 'Demo Accountant' },
  readonly: { email: 'readonly@demo.example.ng', name: 'Demo Viewer' },
};

const host = new URL(process.env.DATABASE_APP_URL ?? 'postgres://x@nowhere/x').hostname;
if (process.env.NODE_ENV === 'production' || !['localhost', '127.0.0.1'].includes(host))
  throw new Error('The demo data may only be created on a development database on this machine');
process.env.RATE_LIMIT_SCALE = '1000'; // creating the data quickly is not abuse
process.env.LOG_LEVEL = 'silent';

const mail = new MemoryEmailSender();
const mod = await Test.createTestingModule({ imports: [AppModule] })
  .overrideProvider(EmailSender)
  .useValue(mail)
  .compile();
const app = mod.createNestApplication();
configureApp(app, app.get<Env>(ENV));
await app.listen(0);
const base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;

async function call<T = Record<string, any>>(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
  expect: number[] = [200, 201, 202, 204],
): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!expect.includes(res.status))
    throw new Error(`${method} ${path} answered ${res.status}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

const naira = (n: number) => String(n * 100);
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', {
    timeZone: 'Africa/Lagos',
  });
const login = async (email: string) =>
  (await call<{ accessToken: string }>('POST', '/auth/login', { email, password: PASSWORD }))
    .accessToken;

async function main() {
  const existing = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: PEOPLE.owner.email, password: PASSWORD }),
  });
  if (existing.status === 200) {
    console.log('The demo business already exists. Nothing was changed.');
    return report();
  }

  // The owner signs up and confirms the e-mail.
  await call('POST', '/auth/register', {
    businessName: 'Demo Traders Ltd',
    ownerName: PEOPLE.owner.name,
    email: PEOPLE.owner.email,
    phone: '+234 803 000 0000',
    password: PASSWORD,
  });
  await call('POST', '/auth/verify-email', {
    token: mail.last('verify_email', PEOPLE.owner.email)!.token,
  });
  const owner = await login(PEOPLE.owner.email);

  // Two colleagues, invited and accepted through the real flow.
  const roles = (
    await call<{ roles: Array<{ id: string; key: string }> }>('GET', '/org/roles', undefined, owner)
  ).roles;
  for (const [key, who] of [
    ['accountant', PEOPLE.accountant],
    ['read_only', PEOPLE.readonly],
  ] as const) {
    const roleId = roles.find((r) => r.key === key)?.id;
    if (!roleId) throw new Error(`The ${key} role was not found`);
    await call('POST', '/org/invitations', { email: who.email, roleId }, owner);
    await call('POST', '/org/invitations/accept', {
      token: mail.last('invitation', who.email)!.token,
      name: who.name,
      password: PASSWORD,
    });
  }

  // Customers and suppliers.
  const customer = async (name: string, phone: string) =>
    (
      await call<{ id: string }>(
        'POST',
        '/accounting/contacts',
        { name, phone, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.ng` },
        owner,
      )
    ).id;
  const supplier = async (name: string) =>
    (
      await call<{ id: string }>(
        'POST',
        '/accounting/contacts',
        { name, isSupplier: true, isCustomer: false },
        owner,
      )
    ).id;
  const yaba = await customer('Yaba Traders', '0803 111 2222');
  const ikeja = await customer('Ikeja Foods', '0802 333 4444');
  const kano = await customer('Kano Textiles', '0805 555 6666');
  await customer('Lekki Stores', '0809 777 8888');
  const cement = await supplier('Dangote Cement Supplies');
  await supplier('Lagos Packaging Co');

  // Sales invoices in different states.
  const invoice = async (
    contactId: string,
    issueDate: string,
    dueDate: string | undefined,
    lines: Array<[string, string, number]>,
    issue = true,
  ) => {
    const inv = await call<{ id: string }>(
      'POST',
      '/accounting/invoices',
      {
        contactId,
        issueDate,
        ...(dueDate ? { dueDate } : {}),
        lines: lines.map(([description, quantity, price]) => ({
          description,
          quantity,
          unitPrice: naira(price),
          taxRateBp: 750,
        })),
      },
      owner,
    );
    if (issue) await call('POST', `/accounting/invoices/${inv.id}/issue`, {}, owner);
    return inv.id;
  };
  const paidInv = await invoice(yaba, day(-20), day(10), [['Bags of rice (50kg)', '10', 52000]]);
  const partInv = await invoice(ikeja, day(-12), day(18), [
    ['Vegetable oil, 25 litres', '20', 38000],
    ['Delivery', '1', 15000],
  ]);
  await invoice(kano, day(-50), day(-20), [['Ankara fabric, 12 yards', '30', 24000]]); // overdue
  await invoice(yaba, day(-2), undefined, [['Bags of sugar (50kg)', '5', 61000]]);
  await invoice(ikeja, day(0), undefined, [['Tomato paste, carton', '12', 14500]], false); // a draft

  // Payments: one invoice paid in full, one in part.
  const receipt = (contactId: string, invoiceId: string, amount: number) =>
    call(
      'POST',
      '/accounting/receipts',
      {
        contactId,
        receivedDate: day(-5),
        method: 'bank_transfer',
        amount: naira(amount),
        allocations: [{ invoiceId, amount: naira(amount) }],
      },
      owner,
    );
  await receipt(yaba, paidInv, Math.round(520000 * 1.075));
  await receipt(ikeja, partInv, 400000);

  // A till sale, and a supplier bill recorded in the books.
  await call(
    'POST',
    '/accounting/quick-sales',
    {
      method: 'cash',
      amountTendered: naira(10000),
      lines: [
        {
          description: 'Bottled water, pack',
          quantity: '4',
          unitPrice: naira(1800),
          taxRateBp: 750,
        },
      ],
    },
    owner,
  );
  const expense = (
    await call<{ accounts: Array<{ id: string }> }>(
      'GET',
      '/accounting/accounts?type=expense&active=true',
      undefined,
      owner,
    )
  ).accounts[0]!.id;
  const bill = await call<{ id: string }>(
    'POST',
    '/accounting/bills',
    {
      contactId: cement,
      billDate: day(-8),
      supplierRef: 'DC-1042',
      lines: [
        {
          description: 'Cement, 100 bags',
          accountId: expense,
          quantity: '100',
          unitPrice: naira(5200),
          taxRateBp: 750,
        },
      ],
    },
    owner,
  );
  await call('POST', `/accounting/bills/${bill.id}/post`, {}, owner);
  report();
}

function report() {
  console.log(`
Demo logins (development only). Everyone's password is: ${PASSWORD}

  Owner       ${PEOPLE.owner.email}        sees and does everything in the business
  Accountant  ${PEOPLE.accountant.email}   works with the books and can approve payments
  Read-only   ${PEOPLE.readonly.email}     can look, cannot change anything

Sign in at http://localhost:3001/login`);
}

try {
  await main();
} finally {
  await app.close();
}
