import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { API, apiLogin, expectNoHorizontalScroll, signUpAndLogIn } from './helpers';

/** Everything wider than the screen, so a failure says which element is to blame rather than only that the page scrolls. */
async function overflowing(page: Page) {
  return page.evaluate(() => {
    const w = window.innerWidth;
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (
        r.right > w + 1 &&
        !el.closest('.table-wrap, [role="region"], pre, .visually-hidden, nav.tabs, .subnav-items')
      ) {
        out.push(
          `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} right=${Math.round(r.right)} "${(el.textContent ?? '').trim().slice(0, 30)}"`,
        );
      }
    }
    return out.slice(0, 8);
  });
}

const PHONES = [
  { width: 390, height: 800 },
  { width: 360, height: 740 },
  { width: 320, height: 640 }, // the smallest phones still in use
  { width: 768, height: 1024 }, // a tablet
];

test.describe('the new and changed screens on a phone', () => {
  test('every screen fits, and dialogs fit', async ({ page, request }) => {
    test.setTimeout(240_000);
    const owner = await signUpAndLogIn(page, { business: 'Phone Co', owner: 'Pita Phone' });
    const h = await apiLogin(request, owner);
    const post = async (path: string, data: unknown) =>
      (await (await request.post(`${API}${path}`, { headers: h, data })).json()) as Record<
        string,
        any
      >;
    const cust = await post('/accounting/contacts', {
      name: 'A Rather Long Customer Name Limited',
      category: 'Wholesale Customer',
    });
    await post('/accounting/contacts', {
      name: 'Distributor With A Long Name Ltd',
      isSupplier: true,
      isCustomer: false,
      category: 'Distributor',
    });
    const item = await post('/accounting/items', {
      name: 'Rice 50kg bag premium',
      unit: 'bag',
      unitPrice: '500000',
      costPrice: '300000',
      taxRateBp: 0,
      trackStock: true,
    });
    // checked with the bank, so its row carries the longest line: bank, number and the holder's name
    await post('/accounting/bank-accounts', {
      name: 'GTBank current account for operations',
      bankCode: '058',
      accountNumber: '0123456789',
    });
    const d = await post('/accounting/invoices', {
      contactId: cust.id,
      issueDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }),
      lines: [
        {
          description: 'Rice 50kg bag premium',
          itemId: item.id,
          quantity: '1',
          unitPrice: '500000',
          taxRateBp: 0,
        },
      ],
    });
    // a big sale, so the profit and loss carries figures as large as a real business's
    const big = await post('/accounting/invoices', {
      contactId: cust.id,
      issueDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }),
      lines: [{ description: 'Bulk order', quantity: '1', unitPrice: '274720000', taxRateBp: 0 }],
    });
    await request.post(`${API}/accounting/invoices/${big.id}/issue`, { headers: h, data: {} });
    const cats = (await (
      await request.get(`${API}/accounting/expense-categories`, { headers: h })
    ).json()) as { categories: Array<{ id: string }> };
    const exp = await post('/accounting/expenses', {
      categoryId: cats.categories[0]!.id,
      amount: '250000',
      expenseDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }),
      description: 'Fuel for the delivery van to the warehouse',
      paidBy: 'employee',
      method: 'card',
    });

    const pages: Array<[string, string]> = [
      ['banking', '/accounting/banking'],
      ['chart of accounts', '/accounting/chart'],
      ['items', '/accounting/items'],
      ['customers', '/accounting/customers'],
      ['suppliers', '/accounting/suppliers'],
      ['expenses', '/accounting/expenses'],
      ['new expense', '/accounting/expenses/new'],
      ['an expense', `/accounting/expenses/${exp.id}`],
      ['new invoice', '/accounting/invoices/new'],
      ['an invoice', `/accounting/invoices/${d.id}`],
      ['new bill', '/accounting/bills/new'],
      ['payment out', '/accounting/supplier-payments/new'],
      ['new receipt', '/accounting/receipts/new'],
      ['new requisition', '/accounting/requisitions/new'],
      ['waybills', '/accounting/waybills'],
      ['quick sale', '/accounting/quick-sale'],
      ['profit and loss', '/accounting/reports?r=profit-and-loss'],
      ['cash flow', '/accounting/reports?r=cash-flow'],
      ['general ledger', '/accounting/reports?r=general-ledger'],
      ['company settings', '/settings/company'],
      ['approvals', '/approvals'],
    ];
    const problems: string[] = [];
    for (const vp of PHONES) {
      await page.setViewportSize(vp);
      for (const [name, url] of pages) {
        await page.goto(url);
        await page.waitForLoadState('networkidle');
        const over = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        if (name === 'profit and loss' || name === 'cash flow') {
          // every figure sits inside the statement's card, not past its edge
          const spill = await page.evaluate(() => {
            const card = document.querySelector('.pl-statement')?.getBoundingClientRect();
            if (!card) return 'no statement';
            const bad = Array.from(
              document.querySelectorAll(
                '.pl-statement .pl-big, .pl-statement .pl-amount, .pl-statement .pl-big-sm',
              ),
            ).filter((e) => {
              const r = e.getBoundingClientRect();
              return r.right > card.right + 0.5 || r.left < card.left - 0.5;
            });
            return bad.length ? `${bad.length} figures spill out of the card` : '';
          });
          if (spill) problems.push(`${vp.width}px ${name}: ${spill}`);
        }
        if (over > 0)
          problems.push(
            `${vp.width}px ${name}: page is ${over}px too wide. ${(await overflowing(page)).join(' | ')}`,
          );
      }
    }

    // dialogs: they must fit and the buttons must be reachable
    await page.setViewportSize(PHONES[1]!);
    const dialogs: Array<[string, string, string]> = [
      ['new bank account', '/accounting/banking', 'Add bank account'],
      ['new item', '/accounting/items', 'Add item'],
      ['new customer', '/accounting/customers', 'Add customer'],
      ['new account', '/accounting/chart', 'New account'],
    ];
    for (const [name, url, button] of dialogs) {
      await page.goto(url);
      await page.getByRole('button', { name: button }).first().click();
      const dlg = page.getByRole('dialog');
      await expect(dlg).toBeVisible();
      const box = await dlg.boundingBox();
      if (!box || box.x < -1 || box.x + box.width > 361)
        problems.push(`360px dialog "${name}" spills off screen: ${JSON.stringify(box)}`);
      await page.keyboard.press('Escape');
    }
    expect(problems).toEqual([]);
    await expectNoHorizontalScroll(page);
  });
});
