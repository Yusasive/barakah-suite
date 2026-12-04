import { describe, expect, it } from 'vitest';
import { assetTagProblem, fixedAssetSchema, updateFixedAssetSchema } from './assets.js';

describe('asset tag codes', () => {
  it('accepts codes as printed on labels', () => {
    for (const ok of ['LAP-0042', 'lap-007', '00017', 'A', 'HQ/IT/0001', 'VEH_12.3', 'RM 12-004'])
      expect(assetTagProblem(ok)).toBeNull();
  });

  it('refuses codes a scanner or a person could not match reliably', () => {
    for (const bad of ['', '   ', '-LAP', 'LAP-', 'LAP#1', 'LAP  1', 'LAP\t1', 'x'.repeat(61)])
      expect(assetTagProblem(bad)).not.toBeNull();
  });

  it('keeps case, hyphens and leading zeros, only trimming the ends', () => {
    const base = {
      code: 'FA-1',
      name: 'Laptop',
      categoryId: '00000000-0000-4000-8000-000000000000',
      purchaseDate: '2025-01-01',
      purchaseCost: '100',
    };
    expect(fixedAssetSchema.parse({ ...base, tagCode: '  lap-0042 ' }).tagCode).toBe('lap-0042');
    expect(fixedAssetSchema.parse({ ...base, tagCode: '000123' }).tagCode).toBe('000123');
    expect(fixedAssetSchema.parse(base).tagCode).toBeUndefined();
    expect(updateFixedAssetSchema.parse({ tagCode: null }).tagCode).toBeNull();
    expect(updateFixedAssetSchema.safeParse({ tagCode: 'LAP#1' }).success).toBe(false);
  });
});
