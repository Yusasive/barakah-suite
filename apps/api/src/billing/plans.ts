/**
 * The default plan catalogue, from the PRD module matrix (section 7.3). Used to seed development and test databases.
 * PRICES BELOW ARE EXAMPLES, not confirmed commercial figures: the Client sets real prices through the admin console
 * (BILL-001), which creates new plan versions. Partner prices default to one third of the platform price (TRD 7.6).
 */
export interface PlanDef {
  key: string;
  name: string;
  tier: 'starter' | 'growth' | 'enterprise' | 'foundation';
  description: string;
  userLimit: number | null;
  modules: string[];
  features: { multi_currency: boolean; api_access: boolean };
  monthly: bigint; // kobo
  yearly: bigint;
}

/** Always present, whatever the plan: you cannot buy a plan without a dashboard, reports, settings or billing. */
export const CORE_MODULES = ['dashboard', 'reports', 'org', 'billing'];
const BASE = [...CORE_MODULES, 'accounting', 'hr', 'payroll', 'inventory', 'islamic'];
const CRM = [...BASE, 'crm'];
const OPS = [...CRM, 'assets', 'projects', 'documents'];
const FUNDING = [...OPS, 'funding'];
const ENTERPRISE = [...FUNDING, 'budgeting', 'qhse'];
const naira = (n: number) => BigInt(n) * 100n;

export const DEFAULT_PLANS: PlanDef[] = [
  {
    key: 'starter-basic',
    name: 'Starter Basic',
    tier: 'starter',
    description: 'Books, stock, staff and zakah for a very small business',
    userLimit: 1,
    modules: BASE,
    features: { multi_currency: false, api_access: false },
    monthly: naira(6000),
    yearly: naira(60000),
  },
  {
    key: 'starter-standard',
    name: 'Starter Standard',
    tier: 'starter',
    description: 'Adds CRM and up to ten users',
    userLimit: 10,
    modules: CRM,
    features: { multi_currency: false, api_access: false },
    monthly: naira(12000),
    yearly: naira(120000),
  },
  {
    key: 'starter-premium',
    name: 'Starter Premium',
    tier: 'starter',
    description: 'Unlimited users and multi-currency',
    userLimit: null,
    modules: CRM,
    features: { multi_currency: true, api_access: false },
    monthly: naira(20000),
    yearly: naira(200000),
  },
  {
    key: 'growth-basic',
    name: 'Growth Basic',
    tier: 'growth',
    description: 'Adds fixed assets and projects',
    userLimit: 2,
    modules: [
      'dashboard',
      'reports',
      'org',
      'billing',
      'accounting',
      'hr',
      'payroll',
      'inventory',
      'islamic',
      'assets',
      'projects',
      'documents',
    ],
    features: { multi_currency: false, api_access: false },
    monthly: naira(15000),
    yearly: naira(150000),
  },
  {
    key: 'growth-standard',
    name: 'Growth Standard',
    tier: 'growth',
    description: 'Adds CRM, funding applications and API access',
    userLimit: 10,
    modules: FUNDING,
    features: { multi_currency: false, api_access: true },
    monthly: naira(25000),
    yearly: naira(250000),
  },
  {
    key: 'growth-premium',
    name: 'Growth Premium',
    tier: 'growth',
    description: 'Unlimited users and multi-currency',
    userLimit: null,
    modules: FUNDING,
    features: { multi_currency: true, api_access: true },
    monthly: naira(40000),
    yearly: naira(400000),
  },
  {
    key: 'enterprise-basic',
    name: 'Enterprise Basic',
    tier: 'enterprise',
    description: 'Everything, for a larger team',
    userLimit: 5,
    modules: ENTERPRISE,
    features: { multi_currency: false, api_access: false },
    monthly: naira(45000),
    yearly: naira(450000),
  },
  {
    key: 'enterprise-standard',
    name: 'Enterprise Standard',
    tier: 'enterprise',
    description: 'Everything, multi-currency and API access',
    userLimit: 10,
    modules: ENTERPRISE,
    features: { multi_currency: true, api_access: true },
    monthly: naira(60000),
    yearly: naira(600000),
  },
  {
    key: 'enterprise-premium',
    name: 'Enterprise Premium',
    tier: 'enterprise',
    description: 'Everything with unlimited users',
    userLimit: null,
    modules: ENTERPRISE,
    features: { multi_currency: true, api_access: true },
    monthly: naira(90000),
    yearly: naira(900000),
  },
  {
    key: 'zakah-waqf-foundation',
    name: 'Zakah and Waqf Foundation',
    tier: 'foundation',
    description: 'For zakah, waqf and charity bodies',
    userLimit: 10,
    modules: FUNDING,
    features: { multi_currency: false, api_access: false },
    monthly: naira(10000),
    yearly: naira(100000),
  },
];

export const DEFAULT_TRIAL_PLAN = 'growth-standard';
