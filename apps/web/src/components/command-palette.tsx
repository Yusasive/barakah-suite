'use client';
import { Icon, Modal } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { navKey } from '@/lib/nav';
import { useSession } from '@/lib/session';

interface CommandItem {
  id: string;
  label: string;
  group: string;
  href: string;
  icon: string;
  keywords?: string;
  module?: string;
  permission?: string;
  /** hidden when the plan has this module (trading shortcuts in the charity workspace) */
  hideWith?: string;
}

const COMMANDS: CommandItem[] = [
  // Zakah & Waqf workspace (charities)
  ...(
    [
      [
        'f-donations',
        'Donations received',
        '/foundation/donations',
        'hand-coins',
        'gift receipt sadaqah',
        'islamic:donation:read',
      ],
      [
        'f-donors',
        'Donors',
        '/foundation/donors',
        'users',
        'giver supporter',
        'islamic:donation:read',
      ],
      [
        'f-beneficiaries',
        'Beneficiaries',
        '/foundation/beneficiaries',
        'heart-handshake',
        'asnaf recipient needy household',
        'islamic:disbursement:read',
      ],
      [
        'f-disbursements',
        'Disbursements',
        '/foundation/disbursements',
        'send',
        'pay out approve distribution',
        'islamic:disbursement:read',
      ],
      ['f-zakah', 'Zakah fund', '/foundation/zakah', 'moon', 'asnaf zakat', 'islamic:fund:read'],
      [
        'f-waqf',
        'Waqf fund',
        '/foundation/waqf',
        'landmark',
        'endowment awqaf',
        'islamic:fund:read',
      ],
      [
        'f-allocation',
        'Allocation and distribution',
        '/foundation/allocation',
        'scale',
        'programme earmark budget',
        'islamic:fund:read',
      ],
      [
        'f-reports',
        'Charity reports',
        '/foundation/reports',
        'file-check',
        'trustees donors statement',
        'islamic:fund:read',
      ],
    ] as const
  ).map(([id, label, href, icon, keywords, permission]) => ({
    id,
    label,
    group: 'Zakah & Waqf',
    href,
    icon,
    keywords,
    module: 'foundation',
    permission,
  })),
  // Quick actions
  {
    id: 'new-invoice',
    label: 'New invoice',
    group: 'Quick actions',
    href: '/accounting/invoices/new',
    icon: 'plus',
    keywords: 'create bill customer sale',
    module: 'accounting',
    permission: 'accounting:invoice:create',
  },
  {
    id: 'quick-sale',
    label: 'Quick sale (till / POS)',
    group: 'Quick actions',
    href: '/accounting/quick-sale',
    icon: 'shopping-cart',
    keywords: 'pos cash sale receipt',
    module: 'accounting',
    permission: 'accounting:quick_sale:create',
    hideWith: 'foundation',
  },
  {
    id: 'new-receipt',
    label: 'Record customer receipt',
    group: 'Quick actions',
    href: '/accounting/receipts/new',
    icon: 'hand-coins',
    keywords: 'payment in collect money',
    module: 'accounting',
    permission: 'accounting:payment:create',
  },
  {
    id: 'new-bill',
    label: 'New supplier bill',
    group: 'Quick actions',
    href: '/accounting/bills/new',
    icon: 'file-text',
    keywords: 'vendor purchase payable',
    module: 'accounting',
    permission: 'accounting:bill:create',
  },
  {
    id: 'new-expense',
    label: 'Record expense',
    group: 'Quick actions',
    href: '/accounting/expenses/new',
    icon: 'receipt',
    keywords: 'spend petty cash cost',
    module: 'accounting',
    permission: 'accounting:expense:create',
  },
  {
    id: 'new-stock',
    label: 'New stock entry',
    group: 'Quick actions',
    href: '/inventory/entries/new',
    icon: 'package',
    keywords: 'receive transfer adjust stock',
    module: 'inventory',
    permission: 'inventory:stock_entry:create',
  },
  // Core navigation
  {
    id: 'dashboard',
    label: 'Dashboard',
    group: 'Pages',
    href: '/dashboard',
    icon: 'layout-dashboard',
  },
  { id: 'approvals', label: 'Approvals', group: 'Pages', href: '/approvals', icon: 'check-check' },
  {
    id: 'notifications',
    label: 'Notifications',
    group: 'Pages',
    href: '/notifications',
    icon: 'bell',
  },
  {
    id: 'profile',
    label: 'My profile',
    group: 'Pages',
    href: '/profile',
    icon: 'circle-user-round',
  },
  // Accounting
  {
    id: 'invoices',
    label: 'Invoices',
    group: 'Accounting',
    href: '/accounting/invoices',
    icon: 'receipt',
    module: 'accounting',
    permission: 'accounting:invoice:read',
  },
  {
    id: 'receipts',
    label: 'Receipts',
    group: 'Accounting',
    href: '/accounting/receipts',
    icon: 'hand-coins',
    module: 'accounting',
    permission: 'accounting:payment:read',
  },
  {
    id: 'customers',
    label: 'Customers',
    group: 'Accounting',
    href: '/accounting/customers',
    icon: 'users',
    module: 'accounting',
    permission: 'accounting:contact:read',
  },
  {
    id: 'items',
    label: 'Item catalogue',
    group: 'Accounting',
    href: '/accounting/items',
    icon: 'tag',
    module: 'accounting',
    permission: 'accounting:item:read',
  },
  {
    id: 'waybills',
    label: 'Waybills',
    group: 'Accounting',
    href: '/accounting/waybills',
    icon: 'truck',
    module: 'accounting',
    permission: 'accounting:waybill:read',
  },
  {
    id: 'bills',
    label: 'Supplier bills',
    group: 'Accounting',
    href: '/accounting/bills',
    icon: 'file-text',
    module: 'accounting',
    permission: 'accounting:bill:read',
  },
  {
    id: 'suppliers',
    label: 'Suppliers',
    group: 'Accounting',
    href: '/accounting/suppliers',
    icon: 'users',
    module: 'accounting',
    permission: 'accounting:contact:read',
  },
  {
    id: 'supplier-payments',
    label: 'Payments out',
    group: 'Accounting',
    href: '/accounting/supplier-payments',
    icon: 'banknote',
    module: 'accounting',
    permission: 'accounting:payment:read',
  },
  {
    id: 'requisitions',
    label: 'Requisitions',
    group: 'Accounting',
    href: '/accounting/requisitions',
    icon: 'clipboard-list',
    module: 'accounting',
    permission: 'accounting:requisition:read',
  },
  {
    id: 'expenses',
    label: 'Expenses',
    group: 'Accounting',
    href: '/accounting/expenses',
    icon: 'receipt',
    module: 'accounting',
    permission: 'accounting:expense:read',
  },
  {
    id: 'banking',
    label: 'Cash and bank',
    group: 'Banking',
    href: '/banking/accounts',
    icon: 'landmark',
    module: 'accounting',
    permission: 'accounting:bank_reconciliation:read',
    keywords: 'bank reconciliation cash book transfer',
  },
  {
    id: 'banking-virtual-account',
    label: 'Virtual account',
    group: 'Banking',
    href: '/banking/virtual-account',
    icon: 'landmark',
    module: 'accounting',
    permission: 'accounting:bank_reconciliation:read',
  },
  {
    id: 'banking-wallet',
    label: 'Wallet',
    group: 'Banking',
    href: '/banking/wallet',
    icon: 'wallet',
    module: 'accounting',
    permission: 'accounting:bank_reconciliation:read',
  },
  {
    id: 'banking-pos',
    label: 'POS transactions',
    group: 'Banking',
    href: '/banking/pos',
    icon: 'landmark',
    module: 'accounting',
    permission: 'accounting:quick_sale:read',
  },
  {
    id: 'journal-entries',
    label: 'Journal entries',
    group: 'Accounting',
    href: '/accounting/journal-entries',
    icon: 'book-open-text',
    module: 'accounting',
    permission: 'accounting:journal:read',
  },
  {
    id: 'chart',
    label: 'Chart of accounts',
    group: 'Accounting',
    href: '/accounting/chart',
    icon: 'scale',
    module: 'accounting',
    permission: 'accounting:account:read',
  },
  {
    id: 'accounting-reports',
    label: 'Financial reports',
    group: 'Accounting',
    href: '/accounting/reports',
    icon: 'trending-up',
    keywords: 'profit loss balance sheet trial balance ageing',
    module: 'accounting',
    permission: 'reports:report:read',
  },
  // Operations
  {
    id: 'inventory',
    label: 'Inventory items',
    group: 'Inventory',
    href: '/inventory',
    icon: 'package',
    module: 'inventory',
    permission: 'inventory:item:read',
  },
  {
    id: 'inventory-waybills',
    label: 'Waybills (dispatch & delivery)',
    group: 'Inventory',
    href: '/inventory/waybills',
    icon: 'truck',
    keywords: 'waybill pack dispatch delivery movement goods',
    module: 'inventory',
    permission: 'inventory:stock_entry:read',
  },
  {
    id: 'warehouses',
    label: 'Warehouses',
    group: 'Inventory',
    href: '/inventory/warehouses',
    icon: 'building',
    module: 'inventory',
    permission: 'inventory:warehouse:read',
  },
  {
    id: 'inventory-reports',
    label: 'Inventory reports',
    group: 'Inventory',
    href: '/inventory/reports',
    icon: 'trending-up',
    module: 'inventory',
    permission: 'inventory:item:read',
  },
  {
    id: 'hr-me',
    label: 'My HR (clock in & leave)',
    group: 'HR',
    href: '/hr/me',
    icon: 'users',
    module: 'hr',
    permission: 'hr:self:read',
  },
  {
    id: 'hr-announcements',
    label: 'HR announcements & memos',
    group: 'HR',
    href: '/hr/announcements',
    icon: 'bell',
    keywords: 'memo notice policy news',
    module: 'hr',
    permission: 'hr:employee:read',
  },
  {
    id: 'hr-employees',
    label: 'Employees directory',
    group: 'HR',
    href: '/hr',
    icon: 'users',
    module: 'hr',
    permission: 'hr:employee:read',
  },
  {
    id: 'hr-leave',
    label: 'Leave requests',
    group: 'HR',
    href: '/hr/leave',
    icon: 'calendar',
    module: 'hr',
    permission: 'hr:leave:read',
  },
  {
    id: 'hr-attendance',
    label: 'Attendance',
    group: 'HR',
    href: '/hr/attendance',
    icon: 'clock',
    module: 'hr',
    permission: 'hr:attendance:read',
  },
  {
    id: 'payroll',
    label: 'Payroll schedule',
    group: 'Payroll',
    href: '/payroll',
    icon: 'wallet',
    module: 'payroll',
    permission: 'payroll:run:read',
  },
  {
    id: 'my-payslips',
    label: 'My payslips',
    group: 'Payroll',
    href: '/payroll/my-payslips',
    icon: 'file-text',
    module: 'payroll',
    permission: 'payroll:payslip:read',
  },
  {
    id: 'payroll-structures',
    label: 'Salaries & structures',
    group: 'Payroll',
    href: '/payroll/structures',
    icon: 'calculator',
    module: 'payroll',
    permission: 'payroll:setup:read',
  },
  {
    id: 'payroll-statutory',
    label: 'Statutory tables (PAYE / Pension)',
    group: 'Payroll',
    href: '/payroll/statutory',
    icon: 'scale',
    module: 'payroll',
    permission: 'payroll:setup:read',
  },
  {
    id: 'crm',
    label: 'CRM sales pipeline',
    group: 'CRM',
    href: '/crm',
    icon: 'handshake',
    keywords: 'leads kanban deals',
    module: 'crm',
    permission: 'crm:lead:read',
  },
  {
    id: 'crm-prospects',
    label: 'CRM prospects (potential customers)',
    group: 'CRM',
    href: '/crm/prospects',
    icon: 'users',
    keywords: 'potential customers convert lead',
    module: 'crm',
    permission: 'crm:lead:read',
  },
  {
    id: 'crm-activities',
    label: 'CRM activities',
    group: 'CRM',
    href: '/crm/activities',
    icon: 'calendar',
    module: 'crm',
    permission: 'crm:lead:read',
  },
  {
    id: 'assets',
    label: 'Fixed assets register',
    group: 'Fixed assets',
    href: '/assets',
    icon: 'building-2',
    module: 'assets',
    permission: 'assets:asset:read',
  },
  {
    id: 'assets-dep',
    label: 'Depreciation Schedule',
    group: 'Fixed assets',
    href: '/assets/depreciation',
    icon: 'calculator',
    module: 'assets',
    permission: 'assets:asset:read',
  },
  {
    id: 'projects',
    label: 'Projects',
    group: 'Projects',
    href: '/projects',
    icon: 'folder-kanban',
    module: 'projects',
    permission: 'projects:project:read',
  },
  // Halal Finance
  {
    id: 'halal-finance-funding',
    label: 'Funding & Amanah Index',
    group: 'Halal Finance',
    href: '/halal-finance/funding',
    icon: 'moon',
    keywords: 'amanah index kyc halal finance funding murabahah',
    module: 'dashboard',
    permission: 'funding:readiness:read',
  },
  // Settings & Billing
  {
    id: 'settings-company',
    label: 'Company settings',
    group: 'Settings',
    href: '/settings/company',
    icon: 'settings',
    module: 'org',
    permission: 'org:settings:read',
  },
  {
    id: 'settings-kyc',
    label: 'KYC & Business Verification',
    group: 'Settings',
    href: '/settings/kyc',
    icon: 'shield-check',
    keywords: 'kyc verification cac nin bvn tin amanah vendor',
    module: 'org',
    permission: 'org:settings:read',
  },
  {
    id: 'settings-attendance-devices',
    label: 'Attendance devices',
    group: 'Settings',
    href: '/settings/attendance-devices',
    icon: 'fingerprint',
    keywords: 'attendance clock in biometric zkteco device fingerprint',
    module: 'hr',
    permission: 'hr:attendance:read',
  },
  {
    id: 'settings-payment-methods',
    label: 'Payment methods',
    group: 'Settings',
    href: '/settings/payment-methods',
    icon: 'wallet',
    keywords: 'payment methods cash transfer pos opay moniepoint default',
    module: 'org',
    permission: 'org:settings:read',
  },
  {
    id: 'settings-developer',
    label: 'API keys and webhooks',
    group: 'Settings',
    href: '/settings/developer',
    icon: 'key-round',
    keywords: 'api key webhook integration developer connect',
    module: 'org',
    permission: 'org:settings:edit',
  },
  {
    id: 'settings-users',
    label: 'Users & invitations',
    group: 'Settings',
    href: '/settings/users',
    icon: 'user-cog',
    module: 'org',
    permission: 'org:user:read',
  },
  {
    id: 'settings-roles',
    label: 'Roles & permissions',
    group: 'Settings',
    href: '/settings/roles',
    icon: 'shield-check',
    module: 'org',
    permission: 'org:role:read',
  },
  {
    id: 'billing',
    label: 'Plan & billing',
    group: 'Settings',
    href: '/billing',
    icon: 'credit-card',
    module: 'billing',
    permission: 'billing:subscription:read',
  },
];

export function CommandPalette() {
  const { can, hasModule } = useSession();
  const t = useTranslations('palette');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [remoteResults, setRemoteResults] = useState<
    Array<{ id: string; type: string; title: string; subtitle: string; href: string }>
  >([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) {
      setRemoteResults([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      api<{
        results: Array<{ id: string; type: string; title: string; subtitle: string; href: string }>;
      }>(`/dashboard/search?q=${encodeURIComponent(q)}`)
        .then((res) => {
          if (alive) setRemoteResults(res.results);
        })
        .catch(() => {
          if (alive) setRemoteResults([]);
        });
    }, 180);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [open, query]);

  // labels and groups in the page's language (the English in COMMANDS when a translation is missing)
  const say = (key: string, english: string) => {
    const k = key as Parameters<typeof t>[0];
    return t.has(k) ? t(k) : english;
  };
  const permitted = useMemo(
    () =>
      COMMANDS.filter(
        (c) =>
          (!c.module || hasModule(c.module)) &&
          (!c.hideWith || !hasModule(c.hideWith)) &&
          (!c.permission || can(c.permission)),
      ).map((c) => {
        const label = say(`items.${c.id}`, c.label);
        const group = say(`groups.${navKey(c.group)}`, c.group);
        // search finds a page by its name in either language, and by the English search words
        return { ...c, label, group, keywords: `${c.label} ${c.group} ${c.keywords ?? ''}` };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [can, hasModule, t],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return permitted.slice(0, 14);
    return permitted
      .filter((c) => `${c.label} ${c.group} ${c.keywords ?? ''}`.toLowerCase().includes(q))
      .slice(0, 16);
  }, [permitted, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) {
      setQuery('');
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <>
      <button
        type="button"
        className="cmd-trigger"
        aria-label={`${t('trigger')} ⌘K`}
        aria-keyshortcuts="Meta+K Control+K"
        onClick={() => setOpen(true)}
      >
        <Icon name="search" size="sm" />
        <span className="cmd-trigger-text">{t('trigger')}</span>
        <kbd className="cmd-kbd">⌘K</kbd>
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title={t('title')}>
        <div className="cmd-palette">
          <div className="cmd-input-wrap">
            <Icon name="search" size="sm" />
            <input
              ref={inputRef}
              type="search"
              className="cmd-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('placeholder')}
              aria-label={t('searchLabel')}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveIdx((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter' && filtered[activeIdx]) {
                  e.preventDefault();
                  go(filtered[activeIdx].href);
                }
              }}
            />
          </div>
          {filtered.length === 0 && remoteResults.length === 0 ? (
            <p className="muted small" style={{ padding: '12px 4px' }}>
              {t('none')}
            </p>
          ) : (
            <ul className="cmd-list" role="listbox" aria-label={t('listLabel')}>
              {filtered.map((item, idx) => (
                <li key={item.id} role="option" aria-selected={idx === activeIdx}>
                  <button
                    type="button"
                    className={`cmd-row${idx === activeIdx ? ' active' : ''}`}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => go(item.href)}
                  >
                    <Icon name={item.icon} size="sm" />
                    <span className="cmd-row-label">{item.label}</span>
                    <span className="cmd-row-group">{item.group}</span>
                  </button>
                </li>
              ))}
              {remoteResults.map((r) => (
                <li key={`${r.type}-${r.id}`} role="option" aria-selected={false}>
                  <button type="button" className="cmd-row" onClick={() => go(r.href)}>
                    <Icon name="search" size="sm" />
                    <span className="cmd-row-label">
                      {r.title} {r.subtitle ? `· ${r.subtitle}` : ''}
                    </span>
                    <span className="cmd-row-group">{r.type}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>
    </>
  );
}
