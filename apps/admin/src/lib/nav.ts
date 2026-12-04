/** The console's sections as designed (design/screens/admin-*.html). Only the overview is built in Milestone 3; the rest arrive in M5. */
export interface Section {
  key: string;
  /** The heading it sits under in the sidebar (none for the first set). */
  group?: string;
  label: string;
  /** A shorter name for the sidebar, where space is tight. */
  short?: string;
  icon: string;
  built: boolean;
  summary: string;
  /** What staff will do there, from the PRD's admin console requirements (section 12). */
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
    label: 'Companies',
    icon: 'building-2',
    built: true,
    summary: 'Every business on the platform.',
    will: [],
  },
  {
    key: 'requests',
    label: 'Requests',
    icon: 'inbox',
    built: true,
    summary: 'Contact and demo requests from the public site.',
    will: [],
  },
  {
    key: 'plans',
    label: 'Plans and pricing',
    icon: 'credit-card',
    built: true,
    summary: 'What each plan includes and costs.',
    will: [],
  },
  {
    key: 'finance',
    label: 'Finance',
    icon: 'landmark',
    built: true,
    summary: 'Subscription revenue and settlement.',
    will: [],
  },
  {
    key: 'approvals',
    group: 'Review',
    label: 'Approvals',
    icon: 'check-check',
    built: true,
    summary: 'Sensitive changes waiting for a second person.',
    will: [],
  },
  {
    key: 'kyc',
    group: 'Review',
    label: 'KYC review',
    icon: 'shield-check',
    built: true,
    summary: 'Identity and business verification checks waiting for a decision.',
    will: [],
  },
  {
    key: 'vendors',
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
    group: 'Review',
    label: 'Zakah remittances',
    short: 'Zakah',
    icon: 'heart-handshake',
    built: true,
    summary: 'Verify tenant Zakah remittances to recognised foundations.',
    will: [],
  },
  {
    key: 'referrals',
    group: 'Partners',
    label: 'Referrals',
    icon: 'handshake',
    built: true,
    summary: 'Businesses brought in by each referral code.',
    will: [],
  },
  {
    key: 'agents',
    group: 'Partners',
    label: 'Agents and commissions',
    short: 'Agents',
    icon: 'handshake',
    built: true,
    summary: 'Agents and their commissions.',
    will: [],
  },
  {
    key: 'support',
    group: 'Operations',
    label: 'Support',
    icon: 'life-buoy',
    built: true,
    summary: 'Tickets and support access.',
    will: [],
  },
  {
    key: 'broadcasts',
    group: 'Operations',
    label: 'Broadcasts',
    icon: 'bell',
    built: true,
    summary: 'Messages to businesses.',
    will: [],
  },
  {
    key: 'linked-accounts',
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
    group: 'Operations',
    label: 'Roles & permissions',
    short: 'Permissions',
    icon: 'shield-check',
    built: true,
    summary: 'Manage admin roles and dynamic staff permission matrices.',
    will: [],
  },
  {
    key: 'audit',
    group: 'Operations',
    label: 'Audit log',
    icon: 'file-check',
    built: true,
    summary: 'Everything staff have done.',
    will: ['Search the platform audit trail', 'Export it'],
  },
  {
    key: 'settings',
    group: 'Operations',
    label: 'Settings and staff',
    short: 'Settings',
    icon: 'settings',
    built: true,
    summary: 'Staff, roles and platform settings.',
    will: [],
  },
];

/**
 * Sections not built yet are shown in development and in the browser tests so the shape of the console is visible, and hidden in
 * production, so staff are never shown a menu of things that do nothing. NEXT_PUBLIC_ADMIN_SHOW_UPCOMING overrides either way.
 */
export const showUpcoming = (
  flag = process.env.NEXT_PUBLIC_ADMIN_SHOW_UPCOMING,
  env = process.env.NODE_ENV,
): boolean => (flag === 'true' ? true : flag === 'false' ? false : env !== 'production');

export const visibleSections = (upcoming = showUpcoming()): Section[] =>
  SECTIONS.filter((s) => s.built || upcoming);

export const sectionOf = (key: string) => SECTIONS.find((s) => s.key === key);
