import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, type Platform } from './platform-helpers.js';

let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

describe("a new partner's own pages", () => {
  it('open for someone who has just applied: the dashboard and the referred businesses list', async () => {
    const applied = await P.http
      .post('/partner/auth/apply')
      .send({
        name: 'Musa Danjuma',
        email: `musa.${P.stamp}@partner.test`,
        password: 'Harmattan-wind-2026',
        category: 'referral',
        locationState: 'Kano',
      })
      .expect(201);
    const token = applied.body.accessToken as string;
    expect(token).toBeTruthy();

    // both read the plan a referred business is on; they once asked plan_versions for a name it does not have
    const dash = await P.get(token, '/partner/dashboard').expect(200);
    expect(dash.body).toBeTruthy();
    const refs = await P.get(token, '/partner/referrals').expect(200);
    expect(refs.body).toBeTruthy();
  });
});
