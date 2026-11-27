/**
 * Performance scoring: KPI achievement, criteria ratings, the overall score and its rating, and the order an appraisal moves
 * through. Pure, so it is tested on its own and the screens can show exactly what the server will compute.
 */

export type KpiKind = 'numeric' | 'milestone' | 'rating';
export interface Band {
  min: number;
  label: string;
}

/** The default rating structure. A company can set its own ranges. */
export const DEFAULT_BANDS: Band[] = [
  { min: 90, label: 'Outstanding' },
  { min: 80, label: 'Exceeds Expectations' },
  { min: 70, label: 'Meets Expectations' },
  { min: 50, label: 'Needs Improvement' },
  { min: 0, label: 'Unsatisfactory' },
];

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * How much of a KPI was achieved, as a percentage, before any cap: ₦800,000 against a ₦1,000,000 target is 80. For a KPI to keep
 * low (complaints, late deliveries) it is the other way round: 4 complaints against a limit of 5 is 125, and none at all counts
 * as fully achieved. A milestone is done (100) or not (0). Null when nothing has been recorded yet.
 */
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

/**
 * The KPI part of the score: each KPI's achievement (capped at 100, so over-achieving one target cannot hide missing another)
 * weighted by its weight. A KPI with nothing recorded counts as 0. Null when there are no weighted KPIs.
 */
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

/** The criteria part of the score: ratings of 1 to 5 as 20 to 100, weighted. Only rated criteria count. Null when none is rated. */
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

/** The overall score: the template's KPI share from KPIs, the rest from the criteria. Either part alone stands for the whole. */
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

/** The rating a score earns: the band with the highest starting point the score reaches. */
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

/** Where an appraisal goes when the person at `stage` passes it on: Employee → Line manager → HR → Final approver → Employee. */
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

/** Where an appraisal goes when it is sent back for clarification: one step back. */
export function previousStage(stage: Stage, f: Flow): Stage {
  if (stage === 'manager_review') return 'self_review';
  if (stage === 'hr_review') return 'manager_review';
  if (stage === 'final_approval') return f.hrReview ? 'hr_review' : 'manager_review';
  return stage;
}
