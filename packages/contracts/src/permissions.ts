export const ACTIONS = ['read', 'create', 'edit', 'delete', 'approve', 'export'] as const;
export type Action = (typeof ACTIONS)[number];

export interface ResourceDef {
  module: string;
  resource: string;
  actions: readonly Action[];
}

const R = (module: string, resource: string, actions: readonly Action[]): ResourceDef => ({
  module,
  resource,
  actions,
});
const ALL: readonly Action[] = ['read', 'create', 'edit', 'delete', 'approve', 'export'];
const NO_APPROVE: readonly Action[] = ['read', 'create', 'edit', 'delete', 'export'];
const WORKFLOW: readonly Action[] = ['read', 'create', 'edit', 'approve', 'export'];

export const AREAS = {
  dashboard: [R('dashboard', 'overview', ['read'])],
  sales: [
    R('accounting', 'invoice', ALL),
    R('accounting', 'credit_note', WORKFLOW),
    R('accounting', 'waybill', NO_APPROVE),
    R('accounting', 'quick_sale', ['read', 'create']),
    R('accounting', 'contact', NO_APPROVE),

    R('accounting', 'item', NO_APPROVE),
  ],
  purchases_payments: [
    R('accounting', 'bill', ALL),
    R('accounting', 'payment', WORKFLOW),
    R('accounting', 'bank_reconciliation', WORKFLOW),
  ],

  requisitions: [R('accounting', 'requisition', ALL)],

  expenses: [R('accounting', 'expense', WORKFLOW)],
  journals: [
    R('accounting', 'journal', WORKFLOW),
    R('accounting', 'period', ['read', 'create', 'edit', 'approve']),
    R('accounting', 'account', ['read', 'create', 'edit', 'export']),
  ],
  inventory: [
    R('inventory', 'item', NO_APPROVE),
    R('inventory', 'stock_entry', WORKFLOW),
    R('inventory', 'warehouse', ['read', 'create', 'edit', 'delete']),
  ],
  hr: [
    R('hr', 'employee', NO_APPROVE),
    R('hr', 'leave', WORKFLOW),
    R('hr', 'attendance', ['read', 'create', 'edit', 'export']),
  ],

  self_service: [R('hr', 'self', ['read', 'create'])],

  recruitment: [R('hr', 'recruitment', ALL)],

  performance: [R('hr', 'appraisal', ALL)],
  payroll: [
    R('payroll', 'run', WORKFLOW),
    R('payroll', 'setup', ['read', 'create', 'edit', 'export']),
    R('payroll', 'payslip', ['read', 'export']),
  ],
  crm: [R('crm', 'contact', NO_APPROVE), R('crm', 'lead', NO_APPROVE)],
  assets: [R('assets', 'asset', ALL)],
  projects: [R('projects', 'project', ALL)],
  halal_finance: [
    R('islamic', 'zakah', WORKFLOW),
    R('islamic', 'fund', NO_APPROVE),
    R('islamic', 'donation', ['read', 'create', 'edit', 'export']),
    R('islamic', 'disbursement', WORKFLOW),
    R('islamic', 'waqf', ['read', 'create', 'edit', 'export']),
    R('islamic', 'qard_hasan', WORKFLOW),
  ],
  funding: [
    R('funding', 'application', WORKFLOW),
    R('funding', 'investment', ['read', 'create', 'edit', 'export']),
    R('funding', 'readiness', ['read']),
  ],
  reports: [R('reports', 'report', ['read', 'export'])],
  settings: [
    R('org', 'settings', ['read', 'create', 'edit']),
    R('org', 'branch', ['read', 'create', 'edit']),
  ],
  users_roles: [
    R('org', 'user', ['read', 'create', 'edit', 'delete', 'approve']),
    R('org', 'role', ['read', 'create', 'edit', 'delete', 'approve']),
  ],
  billing: [R('billing', 'subscription', ['read', 'create', 'edit', 'approve'])],
  audit: [R('org', 'audit_log', ['read', 'export'])],
} as const satisfies Record<string, readonly ResourceDef[]>;

export type AreaKey = keyof typeof AREAS;

export const permissionKey = (module: string, resource: string, action: Action | '*'): string =>
  `${module}:${resource}:${action}`;

export const PERMISSION_CATALOGUE: readonly string[] = Object.values(AREAS)
  .flat()
  .flatMap((r) => r.actions.map((a) => permissionKey(r.module, r.resource, a)))
  .sort();

const CATALOGUE_SET = new Set(PERMISSION_CATALOGUE);
export const isPermission = (key: string): boolean => CATALOGUE_SET.has(key);

export function expandPermissions(granted: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const g of granted) {
    if (!g.includes('*')) {
      if (CATALOGUE_SET.has(g)) out.add(g);
      continue;
    }
    const re = new RegExp(
      '^' +
        g
          .split(':')
          .map((p) => (p === '*' ? '[a-z_]+' : p))
          .join(':') +
        '$',
    );
    for (const p of PERMISSION_CATALOGUE) if (re.test(p)) out.add(p);
  }
  return out;
}

export const isValidGrant = (g: string): boolean =>
  /^[a-z_*]+:[a-z_*]+:[a-z*]+$/.test(g) && expandPermissions([g]).size > 0;

// ---------------------------------------------------------------- default roles

export const DEFAULT_ROLE_KEYS = [
  'owner',
  'admin',
  'accountant',
  'hr_officer',
  'payroll_officer',
  'store_officer',
  'sales',
  'project_manager',
  'foundation_admin',
  'read_only',

  'staff',
] as const;
export type DefaultRoleKey = (typeof DEFAULT_ROLE_KEYS)[number];

const MATRIX: Record<AreaKey, string> = {
  dashboard: 'V V V V V V V V V V V',
  sales: 'VCAXD VCAX VCAX - - V VC V V V -',
  purchases_payments: 'VCAXD VCAX VCAX - - V - VC V V -',
  requisitions: 'VCAXD VCAX VCAX VC VC VC VC VC VC V VC',
  expenses: 'VCAXD VCAX VCAX VC VC VC VC VCA VC V VC',
  journals: 'VCAX VC VCAX - - - - - - V -',
  inventory: 'VCAXD VCAX VX - - VCAX V V - V -',
  hr: 'VCAXD VCAX - VCAX V - - - - V -',
  self_service: 'VC VC VC VC VC VC VC VC VC VC VC',
  recruitment: 'VCAXD VCAX - VCAXD - - - - - - -',
  performance: 'VCAXD VCAX - VCAXD - - - - - - -',
  payroll: 'VCAX VCX V V VCAX - - - - V -',
  crm: 'VCAXD VCAX V - - - VCX V - V -',
  assets: 'VCAXD VCAX VCAX - - V - V - V -',
  projects: 'VCAXD VCAX V - - - - VCAX - V -',
  halal_finance: 'VCAX VCX VCX - - - - - VCAXD V -',
  funding: 'VCAX VCX VC - - - - - VC V -',
  reports: 'VX VX VX VX VX VX VX VX VX VX -',
  settings: 'VC VC - - - - - - - - -',
  users_roles: 'VCAD VC - - - - - - - - -',
  billing: 'VCA V - - - - - - - - -',
  audit: 'VX VX - - - - - - - - -',
};

const LETTER_TO_ACTIONS: Record<string, Action[]> = {
  V: ['read'],
  C: ['create', 'edit'],
  A: ['approve'],
  X: ['export'],
  D: ['delete'],
};

const EXTRA_GRANTS: Partial<Record<DefaultRoleKey, string[]>> = {
  hr_officer: ['org:user:read', 'org:user:create', 'org:user:edit'],
};

export function defaultRolePermissions(role: DefaultRoleKey): string[] {
  if (role === 'owner') return [...PERMISSION_CATALOGUE];
  const col = DEFAULT_ROLE_KEYS.indexOf(role);
  const out = new Set<string>();
  for (const [area, row] of Object.entries(MATRIX) as Array<[AreaKey, string]>) {
    const letters = row.split(/\s+/)[col]!;
    if (letters === '-') continue;
    const actions = new Set(letters.split('').flatMap((l) => LETTER_TO_ACTIONS[l] ?? []));
    for (const r of AREAS[area])
      for (const a of r.actions)
        if (actions.has(a)) out.add(permissionKey(r.module, r.resource, a));
  }
  for (const p of EXTRA_GRANTS[role] ?? []) out.add(p);
  return [...out].sort();
}

export function catalogueTree(): Array<{
  module: string;
  resources: Array<{ resource: string; actions: Action[] }>;
}> {
  const byModule = new Map<string, Map<string, Set<Action>>>();
  for (const r of Object.values(AREAS).flat()) {
    const m = byModule.get(r.module) ?? new Map<string, Set<Action>>();
    const s = m.get(r.resource) ?? new Set<Action>();
    r.actions.forEach((a) => s.add(a));
    m.set(r.resource, s);
    byModule.set(r.module, m);
  }
  return [...byModule].map(([module, rs]) => ({
    module,
    resources: [...rs].map(([resource, a]) => ({
      resource,
      actions: ACTIONS.filter((x) => a.has(x)),
    })),
  }));
}
