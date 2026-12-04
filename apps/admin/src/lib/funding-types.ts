export type FundingProductKey =
  | 'murabaha'
  | 'micro_murabaha'
  | 'ijarah'
  | 'istisna'
  | 'qard_hasan'
  | 'salam'
  | 'musharakah'
  | 'mudarabah';

export const FUNDING_PRODUCTS: Array<{ key: FundingProductKey; name: string }> = [
  { key: 'murabaha', name: 'Murabaha' },
  { key: 'micro_murabaha', name: 'Micro-Murabaha' },
  { key: 'ijarah', name: 'Ijarah' },
  { key: 'istisna', name: 'Istisna' },
  { key: 'qard_hasan', name: 'Qard Hasan' },
  { key: 'salam', name: 'Salam' },
  { key: 'musharakah', name: 'Musharakah' },
  { key: 'mudarabah', name: 'Mudarabah' },
];

export const FUNDING_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'additional_info_required',
  'approved',
  'declined',
  'withdrawn',
] as const;

export type FundingApplicationStatus = (typeof FUNDING_STATUSES)[number];

export interface FundingConfig {
  microMurabahaMaxKobo: number;
  microMurabahaSimplified: boolean;
  ijarahLeaseDurations: number[];
  allowWithdrawalStatuses: FundingApplicationStatus[];
  reviewStages: string[];
  approvalRoles: string[];
}
