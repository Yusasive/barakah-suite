import { describe, expect, it } from 'vitest';
import {
  criteriaScore,
  DEFAULT_BANDS,
  kpiAchievement,
  kpiScore,
  nextStage,
  overallScore,
  previousStage,
  ratingFor,
} from '../src/hr/performance.logic.js';

describe('KPI achievement', () => {
  it('₦800,000 against a ₦1,000,000 target is 80%', () => {
    expect(
      kpiAchievement({ kind: 'numeric', target: 1_000_000, actual: 800_000, higherIsBetter: true }),
    ).toBe(80);
  });
  it('for something to keep low, fewer is better and none at all is full marks', () => {
    expect(kpiAchievement({ kind: 'numeric', target: 5, actual: 4, higherIsBetter: false })).toBe(
      125,
    );
    expect(kpiAchievement({ kind: 'numeric', target: 5, actual: 10, higherIsBetter: false })).toBe(
      50,
    );
    expect(kpiAchievement({ kind: 'numeric', target: 5, actual: 0, higherIsBetter: false })).toBe(
      100,
    );
  });
  it('a milestone is done or not, and a rating is out of its target', () => {
    expect(kpiAchievement({ kind: 'milestone', target: 1, actual: 1, higherIsBetter: true })).toBe(
      100,
    );
    expect(kpiAchievement({ kind: 'milestone', target: 1, actual: 0, higherIsBetter: true })).toBe(
      0,
    );
    expect(kpiAchievement({ kind: 'rating', target: 5, actual: 4, higherIsBetter: true })).toBe(80);
  });
  it('nothing recorded yet is no figure at all', () => {
    expect(
      kpiAchievement({ kind: 'numeric', target: 10, actual: null, higherIsBetter: true }),
    ).toBeNull();
  });
});

describe('scores', () => {
  it('weights KPIs, caps over-achievement at 100 and counts unrecorded ones as 0', () => {
    expect(
      kpiScore([
        { weight: 60, achievement: 80 },
        { weight: 40, achievement: 150 },
      ]),
    ).toBe(88);
    expect(
      kpiScore([
        { weight: 50, achievement: null },
        { weight: 50, achievement: 100 },
      ]),
    ).toBe(50);
    expect(kpiScore([])).toBeNull();
  });
  it('turns 1–5 ratings into percentages, weighted, ignoring unrated criteria', () => {
    const c = [
      { key: 'quality', weight: 50 },
      { key: 'teamwork', weight: 30 },
      { key: 'initiative', weight: 20 },
    ];
    expect(criteriaScore(c, { quality: { rating: 5 }, teamwork: { rating: 3 } })).toBe(85);
    expect(criteriaScore(c, {})).toBeNull();
  });
  it('blends the two by the template’s KPI share, or uses whichever exists', () => {
    expect(overallScore(60, 80, 90)).toBe(84);
    expect(overallScore(60, null, 90)).toBe(90);
    expect(overallScore(60, 70, null)).toBe(70);
    expect(overallScore(60, null, null)).toBeNull();
  });
  it('gives the default ratings, and a company’s own', () => {
    expect(ratingFor(95)).toBe('Outstanding');
    expect(ratingFor(89.99)).toBe('Exceeds Expectations');
    expect(ratingFor(70)).toBe('Meets Expectations');
    expect(ratingFor(50)).toBe('Needs Improvement');
    expect(ratingFor(12)).toBe('Unsatisfactory');
    expect(
      ratingFor(65, [
        { min: 0, label: 'Low' },
        { min: 60, label: 'Good' },
      ]),
    ).toBe('Good');
    expect(DEFAULT_BANDS).toHaveLength(5);
  });
});

describe('the appraisal moves Employee → Line manager → HR → Final approver → Employee', () => {
  const all = { hrReview: true, finalApprover: true, acknowledgement: true };
  it('goes through every step the cycle asks for', () => {
    expect(nextStage('self_review', all)).toBe('manager_review');
    expect(nextStage('manager_review', all)).toBe('hr_review');
    expect(nextStage('hr_review', all)).toBe('final_approval');
    expect(nextStage('final_approval', all)).toBe('acknowledgement');
    expect(nextStage('acknowledgement', all)).toBe('completed');
  });
  it('skips the steps the cycle leaves out', () => {
    const lean = { hrReview: false, finalApprover: false, acknowledgement: false };
    expect(nextStage('manager_review', lean)).toBe('completed');
    expect(nextStage('manager_review', { ...lean, finalApprover: true })).toBe('final_approval');
    expect(nextStage('hr_review', { ...lean, hrReview: true, acknowledgement: true })).toBe(
      'acknowledgement',
    );
  });
  it('goes one step back when returned for clarification', () => {
    expect(previousStage('manager_review', all)).toBe('self_review');
    expect(previousStage('hr_review', all)).toBe('manager_review');
    expect(previousStage('final_approval', all)).toBe('hr_review');
    expect(previousStage('final_approval', { ...all, hrReview: false })).toBe('manager_review');
  });
});
