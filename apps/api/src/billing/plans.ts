export interface PlanDef {
  key: string;
  name: string;
  tier: 'free' | 'starter' | 'growth' | 'enterprise' | 'foundation';
  description: string;
  userLimit: number | null;
  modules: string[];
  features: {
    multi_currency: boolean;
    api_access: boolean;
    priority_support?: boolean;
    custom_pricing?: boolean;
  };
  monthly: bigint; // kobo
  yearly: bigint;
}

export const CORE_MODULES = ['dashboard', 'reports', 'org', 'billing'];
export const FREE_BOOKS = [...CORE_MODULES, 'accounting'];
export const FREE_PLAN_KEY = 'free-bookkeeping';
const BASE = [...CORE_MODULES, 'accounting', 'hr', 'payroll', 'inventory', 'islamic'];
const CRM = [...BASE, 'crm'];
const OPS = [...BASE, 'assets', 'projects', 'documents'];
const FUNDING = [...CRM, 'assets', 'projects', 'documents', 'funding'];
const ENTERPRISE = [...FUNDING, 'budgeting', 'qhse'];
/**
 * NGOs, foundations and Islamic charities. 'foundation' switches the web app to the charity workspace (donors,
 * donations, beneficiaries, Zakah and Waqf funds, allocation, programmes); accounting stays for the books behind it,
 * projects are shown as programmes, and HR & payroll cover foundation staff. Trading modules (inventory, CRM, fixed
 * assets) are left out.
 */
export const FOUNDATION = [
  ...CORE_MODULES,
  'accounting',
  'hr',
  'payroll',
  'islamic',
  'projects',
  'funding',
  'foundation',
];

export const DEFAULT_PLANS: PlanDef[] = [
  {
    key: 'free-bookkeeping',
    name: 'Free Bookkeeping',
    tier: 'free',
    description: 'Bookkeeping features and limits',
    userLimit: 1,
    modules: FREE_BOOKS,
    features: { multi_currency: false, api_access: false, priority_support: false },
    monthly: 0n,
    yearly: 0n,
  },
  {
    key: 'starter-basic',
    name: 'Starter Basic',
    tier: 'starter',
    description: 'Accounting, HR, payroll and inventory',
    userLimit: 1,
    modules: BASE,
    features: { multi_currency: false, api_access: false },
    monthly: 764_400n,
    yearly: 8_255_520n,
  },
  {
    key: 'starter-standard',
    name: 'Starter Standard',
    tier: 'starter',
    description: 'Starter modules plus CRM',
    userLimit: 10,
    modules: CRM,
    features: { multi_currency: false, api_access: false },
    monthly: 1_146_600n,
    yearly: 12_383_280n,
  },
  {
    key: 'starter-premium',
    name: 'Starter Premium',
    tier: 'starter',
    description: 'Full Starter suite',
    userLimit: null,
    modules: CRM,
    features: { multi_currency: true, api_access: false },
    monthly: 1_822_800n,
    yearly: 19_686_240n,
  },
  {
    key: 'growth-basic',
    name: 'Growth Basic',
    tier: 'growth',
    description: 'Starter modules plus assets, projects and documents',
    userLimit: 2,
    modules: OPS,
    features: { multi_currency: false, api_access: false },
    monthly: 1_411_200n,
    yearly: 15_240_960n,
  },
  {
    key: 'growth-standard',
    name: 'Growth Standard',
    tier: 'growth',
    description: 'All Growth Basic modules',
    userLimit: 10,
    modules: FUNDING,
    features: { multi_currency: false, api_access: true },
    monthly: 2_175_600n,
    yearly: 23_496_480n,
  },
  {
    key: 'growth-premium',
    name: 'Growth Premium',
    tier: 'growth',
    description: 'Full Growth suite with priority support',
    userLimit: null,
    modules: FUNDING,
    features: { multi_currency: true, api_access: true, priority_support: true },
    monthly: 2_646_000n,
    yearly: 28_576_800n,
  },
  {
    key: 'enterprise-basic',
    name: 'Enterprise Basic',
    tier: 'enterprise',
    description: 'Growth modules plus QHSE, budgeting, branches and finance',
    userLimit: 5,
    modules: ENTERPRISE,
    features: { multi_currency: false, api_access: false },
    monthly: 2_646_000n,
    yearly: 28_576_800n,
  },
  {
    key: 'enterprise-standard',
    name: 'Enterprise Standard',
    tier: 'enterprise',
    description: 'All Enterprise Basic modules',
    userLimit: 10,
    modules: ENTERPRISE,
    features: { multi_currency: true, api_access: true },
    monthly: 3_234_000n,
    yearly: 34_927_200n,
  },
  {
    key: 'enterprise-premium',
    name: 'Enterprise Premium',
    tier: 'enterprise',
    description: 'Complete platform, multi-currency and priority support',
    userLimit: null,
    modules: ENTERPRISE,
    features: { multi_currency: true, api_access: true, priority_support: true },
    monthly: 3_998_400n,
    yearly: 43_182_720n,
  },
  {
    key: 'zakah-waqf-foundation',
    name: 'Zakah & Waqf',
    tier: 'foundation',
    description:
      'For NGOs, foundations and Islamic charities: donors, donations, beneficiaries, Zakah and Waqf funds, programmes and reports. Custom organisation pricing available.',
    userLimit: 10,
    modules: FOUNDATION,
    features: { multi_currency: false, api_access: false, custom_pricing: true },
    monthly: 2_175_600n,
    yearly: 23_496_480n,
  },
];

export const DEFAULT_TRIAL_PLAN = 'growth-standard';
