import { expect, test } from '@playwright/test';
import { expectAccessible, signUpAndLogIn } from './helpers';

test('Milestone 4 core business operations: Inventory, HR, Payroll, CRM, Fixed Assets, and Projects', async ({
  page,
}) => {
  await signUpAndLogIn(page, { business: 'Barakah Ops Ltd', owner: 'Amina Operations' });

  // 1. Inventory: add stock item
  await page.goto('/inventory');
  await expect(page.getByRole('heading', { name: 'Inventory items', exact: true })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Add item' }).click();
  const invDialog = page.getByRole('dialog');
  await invDialog.getByLabel('Name').fill('Solar Inverter 5kVA');
  await invDialog.getByLabel('SKU / Code').fill('INV-5K');
  await invDialog.getByLabel('Sales price (NGN)').fill('450000');
  await invDialog.getByLabel('Purchase / Cost price (NGN)').fill('350000');
  await invDialog.getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByText('Solar Inverter 5kVA', { exact: true })).toBeVisible();

  // 2. HR: add employee
  await page.goto('/hr');
  await expect(page.getByRole('heading', { name: 'Employees', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add employee' }).click();
  const hrDialog = page.getByRole('dialog');
  await hrDialog.getByLabel('Staff number').fill('EMP-001');
  await hrDialog.getByLabel('Full name').fill('Musa Ibrahim');
  await hrDialog.getByRole('button', { name: 'Add employee' }).click();
  await expect(page.getByText('Musa Ibrahim', { exact: true })).toBeVisible(); // not the "added to staff" toast

  // 3. Payroll: verify runs & statutory tables pages load cleanly
  await page.goto('/payroll');
  await expect(page.getByRole('heading', { name: 'Payroll runs', exact: true })).toBeVisible();
  await page.goto('/payroll/statutory');
  await expect(page.getByRole('heading', { name: 'Statutory tables', exact: true })).toBeVisible();

  // 4. CRM: create a lead in the pipeline
  await page.goto('/crm');
  await expect(page.getByRole('heading', { name: 'Sales pipeline', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New lead' }).click();
  const crmDialog = page.getByRole('dialog');
  await crmDialog.getByLabel('Lead title').fill('Kano Solar Retrofit');
  await crmDialog.getByLabel('Prospect name').fill('Al-Noor Plaza');
  await crmDialog.getByLabel('Expected value (NGN)').fill('2500000');
  await crmDialog.getByRole('button', { name: 'Save lead' }).click();
  await expect(page.getByText('Kano Solar Retrofit', { exact: true })).toBeVisible();

  // 5. Fixed Assets: register asset & view detail
  await page.goto('/assets');
  await expect(page.getByRole('heading', { name: 'Asset register', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Register asset' }).click();
  const faDialog = page.getByRole('dialog');
  await faDialog.getByLabel('Asset code').fill('FA-VAN-01');
  await faDialog.getByLabel('Asset name').fill('Toyota Hiace Van');
  await faDialog.getByLabel('Category').selectOption({ index: 1 });
  await faDialog.getByLabel('Purchase cost (NGN)').fill('12000000');
  await faDialog.getByRole('button', { name: 'Register asset' }).click();
  await expect(page.getByText('Toyota Hiace Van', { exact: true })).toBeVisible();

  // 6. Projects: create project, add task & verify profitability view
  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New project' }).click();
  const prjDialog = page.getByRole('dialog');
  await prjDialog.getByLabel('Code').fill('PRJ-SOLAR-01');
  await prjDialog.getByLabel('Project name').fill('Abuja Warehouse Solar');
  await prjDialog.getByLabel('Budget (NGN)').fill('5000000');
  await prjDialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { name: /PRJ-SOLAR-01/ })).toBeVisible();
  await page.getByRole('button', { name: 'Add task' }).click();
  const taskDialog = page.getByRole('dialog');
  await taskDialog.getByLabel('Title').fill('Install panels');
  await taskDialog.getByRole('button', { name: 'Add task' }).click();
  await expect(page.getByText('Install panels', { exact: true })).toBeVisible();
});
