export interface Section {
  key: string;

  group?: string;
  label: string;

  short?: string;
  icon: string;
  /** the staff permission the section's API needs; staff without it never see the section (SEC-08) */
  permission?: string;
  built: boolean;
  summary: string;

  will: string[];
}

export const SECTIONS: Section[] = [
  {
    key: 'overview',
    label: 'Overview',
    icon: 'layout-dashboard',
    built: true,
    summary: 'The platform at a glance.',
    will: [],
  },
  {
    key: 'companies',
    permission: 'companies:read',
    label: 'Companies',
    icon: 'building-2',
    built: true,
    summary: 'Every business on the platform.',
    will: [],
  },
  {
    key: 'requests',
    permission: 'support:tickets',
    label: 'Demo requests',
    icon: 'inbox',
    built: true,
    summary: 'Contact and demo requests from the public site.',
    will: [],
  },
  {
    key: 'professional-services',
    permission: 'companies:read',
    label: 'Professional Services',
    short: 'Pro Services',
    icon: 'briefcase',
    built: true,
    summary: 'Accountant and lawyer service requests, directory, and assignments.',
    will: [],
  },
  {
    key: 'plans',
    permission: 'plans:manage',
    label: 'Plans and pricing',
    icon: 'credit-card',
    built: true,
    summary: 'What each plan includes and costs.',
    will: [],
  },
  {
    key: 'finance',
    permission: 'finance:read',
    label: 'Finance',
    icon: 'landmark',
    built: true,
    summary: 'Subscription revenue and settlement.',
    will: [],
  },
  {
    key: 'analytics',
    permission: 'finance:read',
    label: 'Analytics',
    icon: 'trending-up',
    built: true,
    summary: 'Revenue trend, churn, trial conversion and module usage.',
    will: [],
  },
  {
    key: 'approvals',
    permission: 'approvals:decide',
    group: 'Review',
    label: 'Approvals',
    icon: 'check-check',
    built: true,
    summary: 'Sensitive changes waiting for a second person.',
    will: [],
  },
  {
    key: 'kyc',
    permission: 'kyc:review',
    group: 'Review',
    label: 'KYC review',
    icon: 'shield-check',
    built: true,
    summary: 'Identity and business verification checks waiting for a decision.',
    will: [],
  },
  {
    key: 'vendors',
    permission: 'vendors:manage',
    group: 'Review',
    label: 'Vendor management',
    short: 'Vendors',
    icon: 'store',
    built: true,
    summary: 'Approve, suspend, and govern Barakah Vendor Network members.',
    will: [],
  },
  {
    key: 'funding',
    permission: 'funding:review',
    group: 'Review',
    label: 'Funding and investments',
    short: 'Funding',
    icon: 'hand-coins',
    built: true,
    summary: 'Financing applications, AFCR compliance, facilities, and partner institutions.',
    will: [],
  },
  {
    key: 'zakah-remittances',
    permission: 'funding:review',
    group: 'Review',
    label: 'Zakah remittances',
    short: 'Zakah',
    icon: 'heart-handshake',
    built: true,
    summary: 'Verify tenant Zakah remittances to recognised foundations.',
    will: [],
  },
  {
    key: 'funding-terms',
    permission: 'funding:review',
    group: 'Review',
    label: 'Funding terms',
    short: 'Funding terms',
    icon: 'scale',
    built: true,
    summary: 'Edit and publish the Funding Terms and Conditions businesses agree to.',
    will: [],
  },
  {
    key: 'partners',
    permission: 'partners:read',
    group: 'Partners',
    label: 'Partner Hub',
    short: 'Partners',
    icon: 'handshake',
    built: true,
    summary:
      'Manage partner onboarding, KYC, L1/L2 commissions, settlements, payouts, disputes, and tickets.',
    will: [],
  },
  {
    key: 'referrals',
    permission: 'partners:read',
    group: 'Partners',
    label: 'Referrals',
    icon: 'handshake',
    built: true,
    summary: 'Businesses brought in by each referral code.',
    will: [],
  },
  {
    key: 'support',
    permission: 'support:tickets',
    group: 'Operations',
    label: 'Support',
    icon: 'life-buoy',
    built: true,
    summary: 'Tickets and support access.',
    will: [],
  },
  {
    key: 'broadcasts',
    permission: 'broadcasts:send',
    group: 'Operations',
    label: 'Broadcasts',
    icon: 'bell',
    built: true,
    summary: 'Messages to businesses.',
    will: [],
  },
  {
    key: 'linked-accounts',
    permission: 'finance:read',
    group: 'Operations',
    label: 'Linked accounts',
    short: 'Bank Links',
    icon: 'credit-card',
    built: true,
    summary: 'Masked tenant settlement accounts and audited revocations.',
    will: [],
  },
  {
    key: 'customers',
    permission: 'companies:read',
    group: 'Operations',
    label: 'Customers directory',
    short: 'Customers',
    icon: 'users',
    built: true,
    summary: 'Read-only cross-tenant customer directory with CSV export.',
    will: [],
  },
  {
    key: 'permissions',
    permission: 'settings:manage',
    group: 'Operations',
    label: 'Roles & permissions',
    short: 'Permissions',
    icon: 'shield-check',
    built: true,
    summary: 'Manage admin roles and dynamic staff permission matrices.',
    will: [],
  },
  {
    key: 'monitoring',
    permission: 'system:read',
    group: 'Operations',
    label: 'System health',
    icon: 'activity',
    built: true,
    summary: 'Errors and background queues, with alerts when something breaks.',
    will: [],
  },
  {
    key: 'staff-performance',
    permission: 'finance:read',
    group: 'Operations',
    label: 'Staff performance',
    short: 'Staff KPIs',
    icon: 'trending-up',
    built: true,
    summary: 'Sales, implementation, and customer service staff KPIs, commissions, and targets.',
    will: [],
  },
  {
    key: 'audit',
    permission: 'audit:read',
    group: 'Operations',
    label: 'Audit log',
    icon: 'file-check',
    built: true,
    summary: 'Everything staff have done.',
    will: ['Search the platform audit trail', 'Export it'],
  },
  {
    key: 'settings',
    permission: 'settings:manage',
    group: 'Operations',
    label: 'Settings and staff',
    short: 'Settings',
    icon: 'settings',
    built: true,
    summary: 'Staff, roles and platform settings.',
    will: [],
  },
];

export const showUpcoming = (
  flag = process.env.NEXT_PUBLIC_ADMIN_SHOW_UPCOMING,
  env = process.env.NODE_ENV,
): boolean => (flag === 'true' ? true : flag === 'false' ? false : env !== 'production');

/**
 * The sections this staff member can open. `permissions` comes with the session; when it is missing (an older
 * session shape) every section shows and the API still refuses what the role may not do.
 */
export const visibleSections = (
  upcoming = showUpcoming(),
  permissions?: readonly string[],
): Section[] =>
  SECTIONS.filter(
    (s) =>
      (s.built || upcoming) &&
      (!s.permission || !permissions || permissions.includes(s.permission)),
  );

export const sectionOf = (key: string) => SECTIONS.find((s) => s.key === key);
