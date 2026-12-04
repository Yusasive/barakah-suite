export type KpiKind = 'numeric' | 'milestone' | 'rating';
export interface Band {
  min: number;
  label: string;
}

export const DEFAULT_BANDS: Band[] = [
  { min: 90, label: 'Outstanding' },
  { min: 80, label: 'Exceeds Expectations' },
  { min: 70, label: 'Meets Expectations' },
  { min: 50, label: 'Needs Improvement' },
  { min: 0, label: 'Unsatisfactory' },
];

const round2 = (n: number) => Math.round(n * 100) / 100;

export function kpiAchievement(k: {
  kind: KpiKind;
  target: number;
  actual: number | null;
  higherIsBetter: boolean;
}): number | null {
  if (k.actual === null || k.actual === undefined) return null;
  if (!(k.target > 0)) return null;
  if (k.kind === 'milestone') return k.actual >= 1 ? 100 : 0;
  if (k.kind === 'rating' || k.higherIsBetter) return round2((k.actual / k.target) * 100);
  if (k.actual <= 0) return 100;
  return round2((k.target / k.actual) * 100);
}

export function kpiScore(
  kpis: Array<{ weight: number; achievement: number | null }>,
): number | null {
  const total = kpis.reduce((t, k) => t + k.weight, 0);
  if (total <= 0) return null;
  const sum = kpis.reduce(
    (t, k) => t + k.weight * Math.min(100, Math.max(0, k.achievement ?? 0)),
    0,
  );
  return round2(sum / total);
}

export function criteriaScore(
  criteria: Array<{ key: string; weight: number }>,
  ratings: Record<string, { rating: number | null } | undefined>,
): number | null {
  let weight = 0;
  let sum = 0;
  for (const c of criteria) {
    const r = ratings[c.key]?.rating;
    if (r === null || r === undefined || c.weight <= 0) continue;
    weight += c.weight;
    sum += c.weight * (Math.min(5, Math.max(1, r)) / 5) * 100;
  }
  return weight > 0 ? round2(sum / weight) : null;
}

export function overallScore(
  kpiWeight: number,
  kpi: number | null,
  criteria: number | null,
): number | null {
  if (kpi === null && criteria === null) return null;
  if (kpi === null) return criteria;
  if (criteria === null) return kpi;
  const w = Math.min(100, Math.max(0, kpiWeight)) / 100;
  return round2(w * kpi + (1 - w) * criteria);
}

export function ratingFor(score: number | null, bands: Band[] = DEFAULT_BANDS): string | null {
  if (score === null) return null;
  const sorted = [...bands].sort((a, b) => b.min - a.min);
  return sorted.find((b) => score >= b.min)?.label ?? sorted.at(-1)?.label ?? null;
}

export type Stage =
  | 'self_review'
  | 'manager_review'
  | 'hr_review'
  | 'final_approval'
  | 'acknowledgement'
  | 'completed';

export interface Flow {
  hrReview: boolean;
  finalApprover: boolean;
  acknowledgement: boolean;
}

export function nextStage(stage: Stage, f: Flow): Stage {
  const after = (s: Stage): Stage => {
    if (s === 'manager_review' && f.hrReview) return 'hr_review';
    if ((s === 'manager_review' || s === 'hr_review') && f.finalApprover) return 'final_approval';
    if (s !== 'acknowledgement' && f.acknowledgement) return 'acknowledgement';
    return 'completed';
  };
  if (stage === 'self_review') return 'manager_review';
  if (stage === 'completed') return 'completed';
  return after(stage);
}

export function previousStage(stage: Stage, f: Flow): Stage {
  if (stage === 'manager_review') return 'self_review';
  if (stage === 'hr_review') return 'manager_review';
  if (stage === 'final_approval') return f.hrReview ? 'hr_review' : 'manager_review';
  return stage;
}
