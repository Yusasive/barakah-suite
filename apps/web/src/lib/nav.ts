export interface NavItem {
  label: string;
  href: string;
  icon: string;
  module: string;
  permission: string;

  match: string;
}
export type NavEntry = NavItem | { label: string; group: true };

export const NAV: NavEntry[] = [
  {
    label: 'Dashboard',
    href: '/dashboard',
    icon: 'layout-dashboard',
    module: 'dashboard',
    permission: '',
    match: '/dashboard',
  },
  {
    label: 'Accounting',
    href: '/accounting/invoices',
    icon: 'receipt',
    module: 'accounting',
    permission: 'accounting:invoice:read',
    match: '/accounting',
  },
  {
    label: 'Banking',
    href: '/banking/accounts',
    icon: 'landmark',
    module: 'accounting',
    permission: 'accounting:bank_reconciliation:read',
    match: '/banking',
  },
  {
    label: 'Inventory',
    href: '/inventory',
    icon: 'package',
    module: 'inventory',
    permission: 'inventory:item:read',
    match: '/inventory',
  },
  {
    label: 'HR',
    // everyone has My HR (clock in, leave, appraisals); HR staff reach the rest from its tabs
    href: '/hr/me',
    icon: 'users',
    module: 'hr',
    permission: 'hr:self:read',
    match: '/hr',
  },
  {
    label: 'Payroll',
    href: '/payroll',
    icon: 'wallet',
    module: 'payroll',
    permission: 'payroll:run:read',
    match: '/payroll',
  },
  {
    label: 'CRM',
    href: '/crm',
    icon: 'handshake',
    module: 'crm',
    permission: 'crm:lead:read',
    match: '/crm',
  },
  {
    label: 'Fixed assets',
    href: '/assets',
    icon: 'building-2',
    module: 'assets',
    permission: 'assets:asset:read',
    match: '/assets',
  },
  {
    label: 'Projects',
    href: '/projects',
    icon: 'folder-kanban',
    module: 'projects',
    permission: 'projects:project:read',
    match: '/projects',
  },
  {
    label: 'Approvals',
    href: '/approvals',
    icon: 'check-check',
    module: 'dashboard',
    permission: '',
    match: '/approvals',
  },
  {
    label: 'Halal Finance',
    href: '/halal-finance/funding',
    icon: 'moon',
    module: 'dashboard',
    permission: 'funding:readiness:read',
    match: '/halal-finance',
  },
  {
    label: 'Procurement',
    href: '/procurement',
    icon: 'shopping-cart',
    module: 'dashboard',
    permission: '',
    match: '/procurement',
  },
  {
    label: 'Budgeting',
    href: '/budgeting',
    icon: 'pie-chart',
    module: 'dashboard',
    permission: '',
    match: '/budgeting',
  },
  {
    label: 'Documents',
    href: '/documents',
    icon: 'file-text',
    module: 'dashboard',
    permission: '',
    match: '/documents',
  },
  {
    label: 'QHSE',
    href: '/qhse',
    icon: 'shield-check',
    module: 'dashboard',
    permission: '',
    match: '/qhse',
  },
  {
    label: 'Reports Hub',
    href: '/reports',
    icon: 'bar-chart-3',
    module: 'dashboard',
    permission: '',
    match: '/reports',
  },
  {
    label: 'Support',
    href: '/support',
    icon: 'life-buoy',
    module: 'dashboard',
    permission: '',
    match: '/support',
  },
  { label: 'Settings', group: true },
  {
    label: 'Organization',
    href: '/settings/users',
    icon: 'user-cog',
    module: 'org',
    permission: 'org:user:read',
    match: '/settings',
  },
  {
    label: 'Plan and billing',
    href: '/billing',
    icon: 'credit-card',
    module: 'billing',
    permission: 'billing:subscription:read',
    match: '/billing',
  },
];

/**
 * The Zakah & Waqf plan (NGOs, foundations, Islamic charities) gets its own menu, in the words of charity work. Its
 * plan carries the 'foundation' module; trading screens (invoicing first, stock, CRM) are not offered, while HR,
 * Payroll, and Finance & accounts are available when enabled on the plan.
 */
export const FOUNDATION_NAV: NavEntry[] = [
  {
    label: 'Dashboard',
    href: '/dashboard',
    icon: 'layout-dashboard',
    module: 'dashboard',
    permission: '',
    match: '/dashboard',
  },
  { label: 'Giving', group: true },
  {
    label: 'Donations received',
    href: '/foundation/donations',
    icon: 'hand-coins',
    module: 'foundation',
    permission: 'islamic:donation:read',
    match: '/foundation/donations',
  },
  {
    label: 'Donors',
    href: '/foundation/donors',
    icon: 'users',
    module: 'foundation',
    permission: 'islamic:donation:read',
    match: '/foundation/donors',
  },
  { label: 'Funds', group: true },
  {
    label: 'Zakah fund',
    href: '/foundation/zakah',
    icon: 'moon',
    module: 'foundation',
    permission: 'islamic:fund:read',
    match: '/foundation/zakah',
  },
  {
    label: 'Waqf fund',
    href: '/foundation/waqf',
    icon: 'landmark',
    module: 'foundation',
    permission: 'islamic:fund:read',
    match: '/foundation/waqf',
  },
  {
    label: 'Allocation and distribution',
    href: '/foundation/allocation',
    icon: 'scale',
    module: 'foundation',
    permission: 'islamic:fund:read',
    match: '/foundation/allocation',
  },
  { label: 'Welfare', group: true },
  {
    label: 'Beneficiaries',
    href: '/foundation/beneficiaries',
    icon: 'heart-handshake',
    module: 'foundation',
    permission: 'islamic:disbursement:read',
    match: '/foundation/beneficiaries',
  },
  {
    label: 'Disbursements',
    href: '/foundation/disbursements',
    icon: 'send',
    module: 'foundation',
    permission: 'islamic:disbursement:read',
    match: '/foundation/disbursements',
  },
  {
    label: 'Projects and programmes',
    href: '/projects',
    icon: 'folder-kanban',
    module: 'projects',
    permission: 'projects:project:read',
    match: '/projects',
  },
  { label: 'People', group: true },
  {
    label: 'HR',
    href: '/hr/me',
    icon: 'users',
    module: 'hr',
    permission: 'hr:self:read',
    match: '/hr',
  },
  {
    label: 'Payroll',
    href: '/payroll',
    icon: 'wallet',
    module: 'payroll',
    permission: 'payroll:run:read',
    match: '/payroll',
  },
  { label: 'Finance', group: true },
  {
    label: 'Halal Finance',
    href: '/halal-finance/funding',
    icon: 'banknote',
    module: 'foundation',
    permission: 'funding:readiness:read',
    match: '/halal-finance',
  },
  {
    label: 'Reports',
    href: '/foundation/reports',
    icon: 'file-check',
    module: 'foundation',
    permission: 'islamic:fund:read',
    match: '/foundation/reports',
  },
  {
    label: 'Accreditation and listing',
    href: '/foundation/listing',
    icon: 'shield-check',
    module: 'foundation',
    permission: 'islamic:fund:read',
    match: '/foundation/listing',
  },
  {
    label: 'Finance and accounts',
    href: '/accounting/receipts',
    icon: 'calculator',
    module: 'accounting',
    permission: 'accounting:payment:read',
    match: '/accounting',
  },
  {
    label: 'Banking',
    href: '/banking/accounts',
    icon: 'landmark',
    module: 'accounting',
    permission: 'accounting:bank_reconciliation:read',
    match: '/banking',
  },
  {
    label: 'Approvals',
    href: '/approvals',
    icon: 'check-check',
    module: 'dashboard',
    permission: '',
    match: '/approvals',
  },
  {
    label: 'Support',
    href: '/support',
    icon: 'life-buoy',
    module: 'dashboard',
    permission: '',
    match: '/support',
  },
  { label: 'Settings', group: true },
  {
    label: 'Organization',
    href: '/settings/users',
    icon: 'user-cog',
    module: 'org',
    permission: 'org:user:read',
    match: '/settings',
  },
  {
    label: 'Plan and billing',
    href: '/billing',
    icon: 'credit-card',
    module: 'billing',
    permission: 'billing:subscription:read',
    match: '/billing',
  },
];

/** The charity workspace is on: the plan is the Zakah & Waqf plan (or another with the 'foundation' module). */
export const isFoundation = (hasModule: (m: string) => boolean) => hasModule('foundation');

export function visibleNav(
  can: (p: string) => boolean,
  hasModule: (m: string) => boolean,
): NavEntry[] {
  const menu = isFoundation(hasModule) ? FOUNDATION_NAV : NAV;
  const shown = menu.filter(
    (e) => 'group' in e || (hasModule(e.module) && (e.permission === '' || can(e.permission))),
  );
  // Drop group labels with nothing under them, and doubled labels.
  return shown.filter((e, i) => !('group' in e) || (shown[i + 1] && !('group' in shown[i + 1]!)));
}

/** the message key a menu label is translated under (messages nav.*): "Plan and billing" is planAndBilling */
export const navKey = (label: string): string =>
  label
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w, i) => (i === 0 ? w.toLowerCase() : w[0]!.toUpperCase() + w.slice(1).toLowerCase()))
    .join('');

export const isCurrent = (item: NavItem, path: string) =>
  path === item.match || path.startsWith(`${item.match}/`);
