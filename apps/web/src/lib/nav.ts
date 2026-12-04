/**
 * The sidebar, built from what the person may use. An item shows only when the plan includes its module AND the person holds
 * its permission, so nobody is offered a screen that would refuse them. (The API still checks every request; this is courtesy.)
 */
export interface NavItem {
  label: string;
  href: string;
  icon: string;
  module: string;
  permission: string;
  /** The first path segment(s) that mark this item as current. */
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

export function visibleNav(
  can: (p: string) => boolean,
  hasModule: (m: string) => boolean,
): NavEntry[] {
  const shown = NAV.filter(
    (e) => 'group' in e || (hasModule(e.module) && (e.permission === '' || can(e.permission))),
  );
  // Drop group labels with nothing under them, and doubled labels.
  return shown.filter((e, i) => !('group' in e) || (shown[i + 1] && !('group' in shown[i + 1]!)));
}

export const isCurrent = (item: NavItem, path: string) =>
  path === item.match || path.startsWith(`${item.match}/`);
